import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { supabaseAdmin } from '../lib/supabaseAdmin.ts';
import {
  convertCatLocalToUtcIso,
  isValidEmailAddress,
} from '../lib/emailScheduler.ts';
import { dispatchTransactionalNotificationAndPush } from '../lib/notificationsHelper.ts';

interface AdminAuthResult {
  valid: boolean;
  username?: string;
  userId?: string;
}

export function createAdminEmailsRouter(deps: {
  verifyAdmin: (authHeader: string | undefined) => Promise<AdminAuthResult>;
}) {
  const router = express.Router();

  async function resolveAdminActorId(
    authHeader: string | undefined,
    verified: AdminAuthResult
  ): Promise<string> {
    if (verified.userId) return verified.userId;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (token && token.split('.').length === 3) {
      try {
        const { data } = await supabaseAdmin.auth.getUser(token);
        if (data.user?.id) return data.user.id;
      } catch {
        // Fallback to admin username label
      }
    }
    return verified.username ? `admin:${verified.username}` : 'admin';
  }

  router.get('/api/admin/scheduled-emails', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('email_deliveries')
        .select(
          'id, dedupe_key, email_type, recipient_email, user_id, subject, status, provider, provider_message_id, scheduled_for, sent_at, error_message, payload, created_by, created_at, updated_at'
        )
        .eq('email_type', 'admin_scheduled')
        .order('scheduled_for', { ascending: false })
        .limit(100);

      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          res.json({
            emails: [],
            warning:
              'Run migration 20261230060000_admin_dm_email_scheduler_and_notifications.sql to enable scheduled emails.',
          });
          return;
        }
        if (error.code === '42703' || error.code === 'PGRST204') {
          const retry = await supabaseAdmin
            .from('email_deliveries')
            .select('*')
            .eq('email_type', 'admin_scheduled')
            .order('created_at', { ascending: false })
            .limit(100);
          if (retry.error) {
            res.status(500).json({ error: retry.error.message });
            return;
          }
          res.json({
            emails: retry.data ?? [],
            warning:
              'Some email_deliveries scheduler columns are missing. Run migration 20261230060000_admin_dm_email_scheduler_and_notifications.sql.',
          });
          return;
        }
        res.status(500).json({ error: error.message || 'Unable to load scheduled emails.' });
        return;
      }

      res.json({ emails: data ?? [] });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load scheduled emails.',
      });
    }
  });

  router.post('/api/admin/scheduled-emails', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const body = (req.body ?? {}) as {
      recipientMode?: 'user' | 'role' | 'manual';
      recipientUserId?: string;
      recipientRole?: 'student' | 'lecturer' | 'admin' | 'all';
      manualEmail?: string;
      subject?: string;
      message?: string;
      sendMode?: 'now' | 'schedule';
      scheduleDate?: string;
      scheduleTime?: string;
      inAppNotify?: boolean;
    };

    const recipientMode = body.recipientMode || 'manual';
    const subject = String(body.subject ?? '').trim();
    const message = String(body.message ?? '').trim();
    const sendMode = body.sendMode === 'schedule' ? 'schedule' : 'now';
    const inAppNotify = Boolean(body.inAppNotify);

    if (subject.length < 2 || subject.length > 160) {
      res.status(400).json({ error: 'Subject must be between 2 and 160 characters.' });
      return;
    }
    if (message.length < 2 || message.length > 8000) {
      res.status(400).json({ error: 'Message body must be between 2 and 8,000 characters.' });
      return;
    }

    let scheduledForIso = new Date().toISOString();
    let status: 'pending' | 'scheduled' = 'pending';

    if (sendMode === 'schedule') {
      const utcIso = convertCatLocalToUtcIso(body.scheduleDate ?? '', body.scheduleTime ?? '');
      if (!utcIso) {
        res.status(400).json({ error: 'Provide a valid date and time in CAT (UTC+2).' });
        return;
      }
      if (Date.parse(utcIso) < Date.now() - 60_000) {
        res.status(400).json({ error: 'Scheduled time must be in the future.' });
        return;
      }
      scheduledForIso = utcIso;
      status = 'scheduled';
    }

    const createdBy = await resolveAdminActorId(req.headers.authorization, auth);

    interface TargetRecipient {
      userId: string | null;
      email: string;
      name: string | null;
    }

    const targets: TargetRecipient[] = [];
    const seenEmails = new Set<string>();

    try {
      if (recipientMode === 'manual') {
        const cleanEmail = String(body.manualEmail ?? '').trim().toLowerCase();
        if (!isValidEmailAddress(cleanEmail)) {
          res.status(400).json({ error: 'Enter a valid recipient email address.' });
          return;
        }
        targets.push({ userId: null, email: cleanEmail, name: null });
      } else if (recipientMode === 'user') {
        const targetId = String(body.recipientUserId ?? '').trim();
        if (!targetId) {
          res.status(400).json({ error: 'Select a registered recipient.' });
          return;
        }
        const { data: prof, error: profErr } = await supabaseAdmin
          .from('profiles')
          .select('id, email, correspondence_email, full_name, username')
          .eq('id', targetId)
          .maybeSingle();

        if (profErr || !prof) {
          res.status(404).json({ error: 'Selected user profile not found.' });
          return;
        }
        const row = prof as {
          id: string;
          email?: string | null;
          correspondence_email?: string | null;
          full_name?: string | null;
          username?: string | null;
        };
        const resolvedEmail = String(row.correspondence_email || row.email || '').trim().toLowerCase();
        if (!isValidEmailAddress(resolvedEmail)) {
          res.status(400).json({ error: 'The selected user does not have a valid email address.' });
          return;
        }
        targets.push({
          userId: row.id,
          email: resolvedEmail,
          name: String(row.full_name || row.username || '').trim() || null,
        });
      } else if (recipientMode === 'role') {
        const roleFilter = String(body.recipientRole ?? 'student').trim().toLowerCase();
        let query = supabaseAdmin
          .from('profiles')
          .select('id, email, correspondence_email, full_name, username, role')
          .limit(500);
        if (roleFilter !== 'all') {
          query = query.eq('role', roleFilter);
        }
        const { data: profs, error: profsErr } = await query;
        if (profsErr) {
          res.status(500).json({ error: profsErr.message || 'Unable to fetch role recipients.' });
          return;
        }
        for (const raw of (profs ?? []) as Array<{
          id: string;
          email?: string | null;
          correspondence_email?: string | null;
          full_name?: string | null;
          username?: string | null;
        }>) {
          const resolvedEmail = String(raw.correspondence_email || raw.email || '').trim().toLowerCase();
          if (!isValidEmailAddress(resolvedEmail) || seenEmails.has(resolvedEmail)) continue;
          seenEmails.add(resolvedEmail);
          targets.push({
            userId: raw.id,
            email: resolvedEmail,
            name: String(raw.full_name || raw.username || '').trim() || null,
          });
        }
        if (targets.length === 0) {
          res.status(400).json({ error: 'No registered users with valid emails match that role.' });
          return;
        }
      } else {
        res.status(400).json({ error: 'Invalid recipient mode.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const rowsToInsert = targets.map((t) => ({
        dedupe_key: `admin_scheduled:${crypto.randomUUID()}`,
        email_type: 'admin_scheduled',
        provider: 'brevo',
        status,
        recipient_email: t.email,
        user_id: t.userId,
        scheduled_for: scheduledForIso,
        subject,
        created_by: createdBy,
        payload: {
          subject,
          text: message,
          recipient_name: t.name,
          timezone_display: 'CAT (UTC+2)',
          in_app_notify: inAppNotify,
          recipient_mode: recipientMode,
        },
        updated_at: nowIso,
      }));

      const { data: inserted, error: insertErr } = await supabaseAdmin
        .from('email_deliveries')
        .insert(rowsToInsert)
        .select('id, recipient_email, status, scheduled_for, subject, dedupe_key');

      if (insertErr) {
        res.status(500).json({
          error: insertErr.message || 'Unable to queue email deliveries.',
          code: insertErr.code ?? null,
        });
        return;
      }

      // If sending now and in-app notify is checked, emit admin notifications immediately
      if (sendMode === 'now' && inAppNotify) {
        for (const t of targets) {
          if (!t.userId) continue;
          void dispatchTransactionalNotificationAndPush({
            userId: t.userId,
            category: 'admin',
            title: subject,
            body: message.slice(0, 260),
            linkSection: 'dashboard',
            actionUrl: '/dashboard',
            metadata: { source: 'admin_scheduled_email' },
          });
        }
      }

      res.status(201).json({
        ok: true,
        queuedCount: (inserted ?? []).length,
        status,
        scheduledFor: scheduledForIso,
        emails: inserted ?? [],
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to schedule emails.',
      });
    }
  });

  router.post('/api/admin/scheduled-emails/:id/cancel', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const id = String(req.params.id ?? '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      res.status(400).json({ error: 'Valid scheduled email id is required.' });
      return;
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('email_deliveries')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('email_type', 'admin_scheduled')
        .eq('status', 'scheduled')
        .select('id, status')
        .maybeSingle();

      if (error) {
        res.status(500).json({ error: error.message || 'Unable to cancel scheduled email.' });
        return;
      }
      if (!data) {
        res.status(404).json({
          error: 'Email not found or is no longer in scheduled status.',
        });
        return;
      }
      res.json({ ok: true, id: data.id, status: data.status });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to cancel scheduled email.',
      });
    }
  });

  return router;
}

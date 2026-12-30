import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { supabaseAdmin } from '../lib/supabaseAdmin.ts';
import { isValidEmailAddress } from '../lib/emailScheduler.ts';

interface AdminAuthResult {
  valid: boolean;
  username?: string;
  userId?: string;
}

export function createReminderSettingsRouter(deps: {
  verifyAdmin: (authHeader: string | undefined) => Promise<AdminAuthResult>;
}) {
  const router = express.Router();

  async function loadSettings(): Promise<{
    reminder_channel: string;
    whatsapp_paused: boolean;
    updated_at: string | null;
  } | null> {
    const { data } = await supabaseAdmin
      .from('reminder_settings')
      .select('reminder_channel, whatsapp_paused, updated_at')
      .eq('id', 1)
      .maybeSingle();
    if (data) return data as { reminder_channel: string; whatsapp_paused: boolean; updated_at: string | null };
    return null;
  }

  router.get('/api/admin/reminder-settings', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    try {
      const settings = await loadSettings();
      res.json({
        settings:
          settings ?? { reminder_channel: 'email', whatsapp_paused: true, updated_at: null },
        defaultsApplied: settings === null,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load reminder settings.',
      });
    }
  });

  router.post('/api/admin/reminder-settings', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const body = (req.body ?? {}) as { reminderChannel?: string };
    const channel = String(body.reminderChannel ?? '').trim().toLowerCase();
    if (channel !== 'email' && channel !== 'whatsapp') {
      res.status(400).json({ error: 'reminderChannel must be "email" or "whatsapp".' });
      return;
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('reminder_settings')
        .update({ reminder_channel: channel, updated_at: new Date().toISOString() })
        .eq('id', 1)
        .select('reminder_channel, whatsapp_paused, updated_at')
        .maybeSingle();

      if (error || !data) {
        res.status(500).json({ error: error?.message || 'Unable to save reminder settings.' });
        return;
      }
      res.json({ ok: true, settings: data });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to save reminder settings.',
      });
    }
  });

  router.post('/api/admin/send-test-reminder', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const body = (req.body ?? {}) as { email?: string };
    const toEmail = String(body.email ?? '').trim().toLowerCase();
    if (!isValidEmailAddress(toEmail)) {
      res.status(400).json({ error: 'Provide a valid recipient email address.' });
      return;
    }

    const settings = await loadSettings();
    const channel = settings?.reminder_channel === 'whatsapp' ? 'whatsapp' : 'email';
    if (channel === 'whatsapp' && settings?.whatsapp_paused !== false) {
      res.status(409).json({
        error:
          'WhatsApp reminders are currently paused. Switch the Reminder Channel back to Email (Brevo) to send test reminders.',
      });
      return;
    }

    const dedupeKey = `test_reminder:${crypto.randomUUID()}`;
    const insertRow = {
      user_id: auth.userId && auth.userId.includes('@') === false ? auth.userId : null,
      recipient_email: toEmail,
      recipient_name: auth.username ? `Admin (${auth.username})` : 'My Scholar Admin',
      reminder_type: 'test',
      channel: 'email',
      status: 'pending',
      subject: 'My Scholar Test Reminder',
      body_text:
        'This is a test reminder from your My Scholar admin portal. Reminder emails are delivered through Brevo and this message confirms the channel is working end to end.',
      deep_link: 'https://my-scholar.fly.dev',
      dedupe_key: dedupeKey,
      provider: 'brevo',
      scheduled_for: new Date().toISOString(),
    };

    try {
      const { data, error } = await supabaseAdmin
        .from('reminder_logs')
        .insert(insertRow)
        .select('id, status, scheduled_for')
        .maybeSingle();

      if (error || !data) {
        res.status(500).json({ error: error?.message || 'Unable to queue the test reminder.' });
        return;
      }

      res.status(201).json({
        ok: true,
        reminderId: data.id,
        status: data.status,
        dedupeKey,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to queue the test reminder.',
      });
    }
  });

  router.get('/api/admin/reminder-logs', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('reminder_logs')
        .select(
          'id, recipient_email, recipient_name, reminder_type, channel, status, provider, provider_message_id, scheduled_for, sent_at, last_error, attempt_count, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        res.status(500).json({ error: error.message || 'Unable to load reminder logs.' });
        return;
      }
      res.json({ logs: data ?? [] });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load reminder logs.',
      });
    }
  });

  return router;
}

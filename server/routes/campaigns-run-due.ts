import express, { type Request, type Response } from 'express';
import { supabaseAdmin } from '../lib/supabaseAdmin.ts';
import {
  escapeEmailHtml,
  runExpiringSubscriptions3dReminders,
} from '../lib/brevoEmailService.ts';

function buildSubscriptionReminderBodies(params: {
  fullName: string;
  daysRemaining: number;
  amountZmw: number;
  isGracePeriod: boolean;
}): { subject: string; textBody: string; htmlBody: string } {
  const safeName = params.fullName.trim() || 'Scholar';
  const subject = params.isGracePeriod
    ? 'My Scholar Subscription Grace Period · Renew to Keep Access'
    : `My Scholar Renewal Reminder · Expires in ${params.daysRemaining} Days`;

  const headline = params.isGracePeriod
    ? 'Your My Scholar subscription is in its grace period.'
    : `Your My Scholar Unlimited Subscription expires in ${params.daysRemaining} days.`;

  const textBody = [
    `Hello ${safeName},`,
    '',
    headline,
    `Renew now for ZMW ${params.amountZmw} to maintain uninterrupted access to the File Hub, Video Hub, Kuzipa AI, and Practice Exams.`,
    '',
    'Renew at: https://my-scholar.fly.dev/?section=payments',
    'Support: myscholarsupport@axiomtech.run.place',
    '',
    'My Scholar · my-scholar.fly.dev · axiomtech.run.place',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
        <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">My Scholar · Subscription Reminder</p>
        <h1 style="margin: 0 0 12px; font-size: 20px; color: #0f172a;">${escapeEmailHtml(subject)}</h1>
        <p style="margin: 0 0 12px; font-size: 14px; color: #334155;">Hello ${escapeEmailHtml(safeName)},</p>
        <p style="margin: 0 0 14px; font-size: 14px; line-height: 1.6; color: #1e293b;">${escapeEmailHtml(headline)}</p>
        <p style="margin: 0 0 18px; font-size: 14px; line-height: 1.6; color: #1e293b;">Renew now for <strong>ZMW ${params.amountZmw}</strong> to maintain uninterrupted access to the File Hub, Video Hub, Kuzipa AI, and Practice Exams.</p>
        <p style="margin: 0 0 18px;"><a href="https://my-scholar.fly.dev/?section=payments" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 18px; border-radius: 8px;">Renew Subscription (ZMW ${params.amountZmw})</a></p>
        <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 18px 0;" />
        <p style="margin: 0; font-size: 12px; color: #64748b;">Support: <strong>myscholarsupport@axiomtech.run.place</strong> · my-scholar.fly.dev</p>
      </div>
    </div>
  `.trim();

  return { subject, textBody, htmlBody };
}

async function queueEmailReminder(params: {
  userId: string;
  email: string | null;
  dedupeKey: string;
  reminderType: 'renewal_reminder_3d' | 'grace_period';
  subject: string;
  htmlBody: string;
  textBody: string;
}): Promise<{ ok: boolean; duplicate?: boolean; error?: string }> {
  const { error } = await supabaseAdmin.from('email_reminders').insert({
    user_id: params.userId,
    recipient_email: params.email,
    dedupe_key: params.dedupeKey,
    reminder_type: params.reminderType,
    channel: 'both',
    subject: params.subject,
    html_body: params.htmlBody,
    text_body: params.textBody,
    scheduled_for: new Date().toISOString(),
    status: 'pending',
  });

  if (error) {
    if (error.code === '23505') return { ok: true, duplicate: true };
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function handleRunDueCampaigns(req: Request, res: Response): Promise<void> {
  const cronSecret = req.headers['x-cron-secret'];
  const expectedCron = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.authorization;
  const bearerSecret = authHeader?.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : '';
  const isAuthorized = Boolean(
    expectedCron && (cronSecret === expectedCron || bearerSecret === expectedCron)
  );

  if (!isAuthorized) {
    res.status(401).json({ error: 'Unauthorized campaign cron dispatch request.' });
    return;
  }

  const results: Array<{ campaign: string; userId: string; status: string; error?: string }> = [];

  try {
    // 1. Due 3-day renewal reminders -> enqueue Brevo email_reminders
    const { data: due3dRows, error: due3dError } = await supabaseAdmin
      .from('due_renewal_reminders_3d')
      .select('*');

    if (!due3dError && Array.isArray(due3dRows)) {
      for (const row of due3dRows) {
        const userId = String(row.user_id || '');
        const fullName = typeof row.full_name === 'string' ? row.full_name : 'Scholar';
        const recipientEmail =
          (typeof row.correspondence_email === 'string' && row.correspondence_email.trim()) ||
          (typeof row.email === 'string' && row.email.trim()) ||
          null;
        const expiresAt = String(row.subscription_expires_at || '');
        const dedupeKey = `renewal_3d_${userId}_${expiresAt.slice(0, 10)}`;

        const { data: inserted, error: insertError } = await supabaseAdmin
          .from('campaign_deliveries')
          .insert({
            user_id: userId,
            campaign_type: 'renewal_reminder_3d',
            dedupe_key: dedupeKey,
            status: 'queued',
          })
          .select('id')
          .single();

        if (insertError && insertError.code === '23505') {
          continue;
        }

        const deliveryId = inserted?.id;
        const bodies = buildSubscriptionReminderBodies({
          fullName,
          daysRemaining: 3,
          amountZmw: 30,
          isGracePeriod: false,
        });

        const queued = await queueEmailReminder({
          userId,
          email: recipientEmail,
          dedupeKey,
          reminderType: 'renewal_reminder_3d',
          subject: bodies.subject,
          htmlBody: bodies.htmlBody,
          textBody: bodies.textBody,
        });

        if (queued.ok) {
          if (deliveryId) {
            await supabaseAdmin.rpc('mark_campaign_delivery_sent', {
              p_delivery_id: deliveryId,
              p_mark_reminder_3d: true,
            });
          }
          results.push({
            campaign: 'renewal_reminder_3d',
            userId,
            status: queued.duplicate ? 'already_queued' : 'queued_email',
          });
        } else {
          if (deliveryId) {
            await supabaseAdmin.rpc('mark_campaign_delivery_failed', {
              p_delivery_id: deliveryId,
              p_error: queued.error || 'Failed to queue email reminder',
            });
          }
          results.push({
            campaign: 'renewal_reminder_3d',
            userId,
            status: 'failed',
            error: queued.error,
          });
        }
      }
    }

    // 2. Due grace period reminders -> enqueue Brevo email_reminders
    const { data: graceRows, error: graceError } = await supabaseAdmin
      .from('due_grace_period_reminders')
      .select('*');

    if (!graceError && Array.isArray(graceRows)) {
      for (const row of graceRows) {
        const userId = String(row.user_id || '');
        const fullName = typeof row.full_name === 'string' ? row.full_name : 'Scholar';
        const recipientEmail =
          (typeof row.correspondence_email === 'string' && row.correspondence_email.trim()) ||
          (typeof row.email === 'string' && row.email.trim()) ||
          null;
        const expiresAt = String(row.subscription_expires_at || '');
        const dedupeKey = `grace_period_${userId}_${expiresAt.slice(0, 10)}`;

        const { data: inserted, error: insertError } = await supabaseAdmin
          .from('campaign_deliveries')
          .insert({
            user_id: userId,
            campaign_type: 'grace_period',
            dedupe_key: dedupeKey,
            status: 'queued',
          })
          .select('id')
          .single();

        if (insertError && insertError.code === '23505') {
          continue;
        }

        const deliveryId = inserted?.id;
        const bodies = buildSubscriptionReminderBodies({
          fullName,
          daysRemaining: 0,
          amountZmw: 30,
          isGracePeriod: true,
        });

        const queued = await queueEmailReminder({
          userId,
          email: recipientEmail,
          dedupeKey,
          reminderType: 'grace_period',
          subject: bodies.subject,
          htmlBody: bodies.htmlBody,
          textBody: bodies.textBody,
        });

        if (queued.ok) {
          if (deliveryId) {
            await supabaseAdmin.rpc('mark_campaign_delivery_sent', {
              p_delivery_id: deliveryId,
              p_mark_reminder_3d: false,
            });
          }
          results.push({
            campaign: 'grace_period',
            userId,
            status: queued.duplicate ? 'already_queued' : 'queued_email',
          });
        } else {
          if (deliveryId) {
            await supabaseAdmin.rpc('mark_campaign_delivery_failed', {
              p_delivery_id: deliveryId,
              p_error: queued.error || 'Failed to queue grace period email reminder',
            });
          }
          results.push({
            campaign: 'grace_period',
            userId,
            status: 'failed',
            error: queued.error,
          });
        }
      }
    }

    // 3. Due day 3 study onboarding emails
    const { data: day3Rows, error: day3Error } = await supabaseAdmin
      .from('due_day3_study_emails')
      .select('*');

    if (!day3Error && Array.isArray(day3Rows)) {
      for (const row of day3Rows) {
        const userId = String(row.user_id || '');
        const dedupeKey = `day_3_after_signup_${userId}`;

        const { data: inserted, error: insertError } = await supabaseAdmin
          .from('campaign_deliveries')
          .insert({
            user_id: userId,
            campaign_type: 'day_3_after_signup',
            dedupe_key: dedupeKey,
            status: 'queued',
          })
          .select('id')
          .single();

        if (insertError && insertError.code === '23505') {
          continue;
        }

        const deliveryId = inserted?.id;
        if (deliveryId) {
          await supabaseAdmin.rpc('mark_campaign_delivery_sent', {
            p_delivery_id: deliveryId,
            p_mark_reminder_3d: false,
          });
          results.push({ campaign: 'day_3_after_signup', userId, status: 'sent_email' });
        }
      }
    }

    // 4. Brevo 3-day expiring subscription email reminders (expiring_subscriptions_3d)
    const expirySummary = await runExpiringSubscriptions3dReminders();
    for (const r of expirySummary.results) {
      results.push({
        campaign: 'subscription_expiry_reminder',
        userId: r.userId,
        status: r.status,
        ...(r.error ? { error: r.error } : {}),
      });
    }

    res.json({
      success: true,
      processed: results.length,
      expiryReminders: expirySummary,
      details: results,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to process due campaign deliveries.',
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

const router = express.Router();
router.post('/api/campaigns/run-due', handleRunDueCampaigns);
export default router;

import express, { type Request, type Response } from 'express';
import { supabaseAdmin } from '../lib/supabaseAdmin.ts';
import { dispatchWhatsAppReminder } from '../lib/whatsappReminders.ts';
import { runExpiringSubscriptions3dReminders } from '../lib/brevoEmailService.ts';

// WhatsApp reminders are paused by default; email (Brevo) is the primary channel.
// Setting REMINDER_CHANNEL=email or REMINDER_WHATSAPP_PAUSED=true keeps WhatsApp off.
const WHATSAPP_PAUSED =
  (process.env.REMINDER_WHATSAPP_PAUSED ?? 'true').toLowerCase() !== 'false' ||
  (process.env.REMINDER_CHANNEL ?? 'email').toLowerCase() !== 'whatsapp';

export async function handleRunDueCampaigns(req: Request, res: Response): Promise<void> {
  const cronSecret = req.headers['x-cron-secret'];
  const expectedCron = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.authorization;
  const bearerSecret = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  const isAuthorized = Boolean(
    expectedCron && (cronSecret === expectedCron || bearerSecret === expectedCron)
  );

  if (!isAuthorized) {
    res.status(401).json({ error: 'Unauthorized campaign cron dispatch request.' });
    return;
  }

  const results: Array<{ campaign: string; userId: string; status: string; error?: string }> = [];

  try {
    // 1. Due 3-day renewal reminders
    const { data: due3dRows, error: due3dError } = await supabaseAdmin
      .from('due_renewal_reminders_3d')
      .select('*');

    if (!due3dError && Array.isArray(due3dRows)) {
      for (const row of due3dRows) {
        const userId = String(row.user_id || '');
        const phone = typeof row.whatsapp_phone === 'string' ? row.whatsapp_phone.trim() : '';
        const fullName = typeof row.full_name === 'string' ? row.full_name : 'Scholar';
        const optInWa = Boolean(row.whatsapp_opt_in);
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

        if (optInWa && phone) {
          const waResult = await dispatchWhatsAppReminder({
            fullName,
            phone,
            daysRemaining: 3,
            amountZmw: 30,
            dryRun: Boolean(process.env.DRY_RUN_REMINDERS),
          });

          if (waResult.success) {
            if (deliveryId) {
              await supabaseAdmin.rpc('mark_campaign_delivery_sent', {
                p_delivery_id: deliveryId,
                p_mark_reminder_3d: true,
              });
            }
            results.push({ campaign: 'renewal_reminder_3d', userId, status: 'sent_whatsapp' });
          } else {
            if (deliveryId) {
              await supabaseAdmin.rpc('mark_campaign_delivery_failed', {
                p_delivery_id: deliveryId,
                p_error: waResult.error || 'WhatsApp dispatch failed',
              });
            }
            results.push({ campaign: 'renewal_reminder_3d', userId, status: 'failed', error: waResult.error });
          }
        }
      }
    }

    // 2. Due grace period reminders
    const { data: graceRows, error: graceError } = await supabaseAdmin
      .from('due_grace_period_reminders')
      .select('*');

    if (!graceError && Array.isArray(graceRows)) {
      for (const row of graceRows) {
        const userId = String(row.user_id || '');
        const phone = typeof row.whatsapp_phone === 'string' ? row.whatsapp_phone.trim() : '';
        const fullName = typeof row.full_name === 'string' ? row.full_name : 'Scholar';
        const optInWa = Boolean(row.whatsapp_opt_in);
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

        if (optInWa && phone) {
          const waResult = await dispatchWhatsAppReminder({
            fullName,
            phone,
            daysRemaining: 0,
            amountZmw: 30,
            dryRun: Boolean(process.env.DRY_RUN_REMINDERS),
          });

          if (waResult.success) {
            if (deliveryId) {
              await supabaseAdmin.rpc('mark_campaign_delivery_sent', {
                p_delivery_id: deliveryId,
                p_mark_reminder_3d: false,
              });
            }
            results.push({ campaign: 'grace_period', userId, status: 'sent_whatsapp' });
          } else {
            if (deliveryId) {
              await supabaseAdmin.rpc('mark_campaign_delivery_failed', {
                p_delivery_id: deliveryId,
                p_error: waResult.error || 'WhatsApp grace period dispatch failed',
              });
            }
            results.push({ campaign: 'grace_period', userId, status: 'failed', error: waResult.error });
          }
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

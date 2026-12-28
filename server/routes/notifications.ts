import express, { type Request, type Response } from 'express';
import { supabaseAdmin } from '../lib/supabaseAdmin.ts';
import {
  getPublicVapidKey,
  sanitizePushSubscriptionInput,
} from '../lib/notificationsHelper.ts';

const router = express.Router();

async function getVerifiedUserId(req: Request): Promise<string | null> {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice('Bearer '.length).trim();
  if (!token || token.split('.').length !== 3) return null;

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user?.id) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(String(err.message ?? ''))
  );
}

router.get('/api/notifications', async (req: Request, res: Response) => {
  const userId = await getVerifiedUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const limitRaw = Number(req.query.limit ?? 30);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 100) : 30;
  const vapidPublicKey = getPublicVapidKey();

  try {
    const { data, error } = await supabaseAdmin
      .from('in_app_notifications')
      .select('id, title, body, category, link_section, metadata, read_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      if (isMissingTableError(error)) {
        res.json({
          notifications: [],
          unreadCount: 0,
          pushConfigured: Boolean(vapidPublicKey),
          vapidPublicKey,
        });
        return;
      }
      res.status(500).json({ error: 'Failed to load notifications.' });
      return;
    }

    const notifications = data ?? [];
    const unreadCount = notifications.filter((item) => !item.read_at).length;

    res.json({
      notifications,
      unreadCount,
      pushConfigured: Boolean(vapidPublicKey),
      vapidPublicKey,
    });
  } catch {
    res.status(500).json({ error: 'Unable to fetch notifications right now.' });
  }
});

router.post('/api/notifications/read', async (req: Request, res: Response) => {
  const userId = await getVerifiedUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const body = (req.body ?? {}) as { ids?: unknown; markAll?: boolean };
  const ids = Array.isArray(body.ids)
    ? body.ids
        .map((id) => String(id ?? '').trim())
        .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
        .slice(0, 100)
    : [];
  const markAll = Boolean(body.markAll);

  if (!markAll && ids.length === 0) {
    res.status(400).json({ error: 'Provide notification ids or markAll: true.' });
    return;
  }

  try {
    const nowIso = new Date().toISOString();
    let query = supabaseAdmin
      .from('in_app_notifications')
      .update({ read_at: nowIso })
      .eq('user_id', userId)
      .is('read_at', null);

    if (!markAll) {
      query = query.in('id', ids);
    }

    const { error } = await query;
    if (error && !isMissingTableError(error)) {
      res.status(500).json({ error: 'Failed to mark notifications read.' });
      return;
    }

    res.json({ ok: true, readAt: nowIso });
  } catch {
    res.status(500).json({ error: 'Unable to update notifications.' });
  }
});

router.post('/api/push/subscribe', async (req: Request, res: Response) => {
  const userId = await getVerifiedUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const sanitized = sanitizePushSubscriptionInput({
    ...(typeof req.body === 'object' && req.body ? (req.body as Record<string, unknown>) : {}),
    userAgent: req.headers['user-agent'] ?? undefined,
  });

  if (!sanitized) {
    res.status(400).json({ error: 'Invalid push subscription payload.' });
    return;
  }

  try {
    const nowIso = new Date().toISOString();
    const { error } = await supabaseAdmin.from('push_subscriptions').upsert(
      {
        user_id: userId,
        endpoint: sanitized.endpoint,
        p256dh: sanitized.p256dh,
        auth: sanitized.auth,
        fcm_token: sanitized.fcmToken,
        platform: sanitized.platform,
        user_agent: sanitized.userAgent,
        last_seen_at: nowIso,
      },
      { onConflict: 'user_id,endpoint' }
    );

    if (error) {
      if (isMissingTableError(error)) {
        res.status(202).json({
          ok: true,
          persisted: false,
          note: 'Push subscription table migration pending.',
        });
        return;
      }
      res.status(500).json({ error: 'Failed to save push subscription.' });
      return;
    }

    res.status(201).json({ ok: true, persisted: true });
  } catch {
    res.status(500).json({ error: 'Unable to store push subscription.' });
  }
});

router.post('/api/push/unsubscribe', async (req: Request, res: Response) => {
  const userId = await getVerifiedUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const body = (req.body ?? {}) as { endpoint?: string };
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';

  try {
    let query = supabaseAdmin.from('push_subscriptions').delete().eq('user_id', userId);
    if (endpoint) {
      query = query.eq('endpoint', endpoint);
    }

    const { error } = await query;
    if (error && !isMissingTableError(error)) {
      res.status(500).json({ error: 'Failed to remove push subscription.' });
      return;
    }

    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Unable to remove push subscription.' });
  }
});

export default router;

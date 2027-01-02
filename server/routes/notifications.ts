import express, { type Request, type Response } from 'express';
import { supabaseAdmin } from '../lib/supabaseAdmin.ts';
import { resolveDmCaller, type DmCallerIdentity } from '../lib/dmCaller.ts';
import {
  getPublicVapidKey,
  mapToCanonicalCategory,
  resolveActionUrl,
  sanitizePushSubscriptionInput,
} from '../lib/notificationsHelper.ts';

const router = express.Router();

const ALLOWED_CATEGORY_FILTERS = new Set([
  'all',
  'peer_request',
  'message',
  'course',
  'admin',
  'system',
]);

async function getNotificationCaller(req: Request): Promise<DmCallerIdentity | null> {
  return resolveDmCaller(req);
}

function isMissingTableOrColError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    /does not exist|schema cache/i.test(String(err.message ?? ''))
  );
}

router.get('/api/notifications', async (req: Request, res: Response) => {
  const caller = await getNotificationCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const limitRaw = Number(req.query.limit ?? 40);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 100) : 40;
  const rawCat = String(req.query.category ?? 'all').trim().toLowerCase();
  const categoryFilter = ALLOWED_CATEGORY_FILTERS.has(rawCat) ? rawCat : 'all';
  const vapidPublicKey = getPublicVapidKey();

  if (caller.isFallbackProfile) {
    res.json({
      notifications: [],
      unreadCount: 0,
      source: 'none',
      pushConfigured: Boolean(vapidPublicKey),
      vapidPublicKey,
    });
    return;
  }

  try {
    let modernQuery = supabaseAdmin
      .from('notifications')
      .select('id, title, body, category, action_url, metadata, read_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (categoryFilter !== 'all') {
      modernQuery = modernQuery.eq('category', categoryFilter);
    }

    let modernRes = await modernQuery;
    if (
      modernRes.error &&
      (modernRes.error.code === '42703' ||
        modernRes.error.code === 'PGRST204' ||
        /metadata/i.test(String(modernRes.error.message ?? '')))
    ) {
      let fallbackQuery = supabaseAdmin
        .from('notifications')
        .select('id, title, body, category, action_url, read_at, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (categoryFilter !== 'all') {
        fallbackQuery = fallbackQuery.eq('category', categoryFilter);
      }
      modernRes = await fallbackQuery as typeof modernRes;
    }

    if (!modernRes.error) {
      const notifications = ((modernRes.data ?? []) as Array<Record<string, unknown>>).map(
        (item) => ({
          id: String(item.id ?? ''),
          title: String(item.title ?? ''),
          body: String(item.body ?? ''),
          category: mapToCanonicalCategory(String(item.category ?? 'system')),
          action_url:
            typeof item.action_url === 'string' && item.action_url.trim()
              ? item.action_url.trim()
              : null,
          link_section:
            typeof item.action_url === 'string' && item.action_url.startsWith('/')
              ? item.action_url.slice(1).split(/[/?#]/)[0] || null
              : null,
          metadata: (item.metadata ?? {}) as Record<string, unknown>,
          read_at: typeof item.read_at === 'string' ? item.read_at : null,
          created_at: String(item.created_at ?? new Date().toISOString()),
        })
      );
      const unreadCount = notifications.filter((item) => !item.read_at).length;

      res.json({
        notifications,
        unreadCount,
        source: 'notifications',
        pushConfigured: Boolean(vapidPublicKey),
        vapidPublicKey,
      });
      return;
    }

    if (!isMissingTableOrColError(modernRes.error)) {
      res.status(500).json({ error: 'Failed to load notifications.' });
      return;
    }

    // 2. Fallback legacy table: public.in_app_notifications
    const { data, error } = await supabaseAdmin
      .from('in_app_notifications')
      .select('id, title, body, category, link_section, metadata, read_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      if (isMissingTableOrColError(error)) {
        res.json({
          notifications: [],
          unreadCount: 0,
          source: 'none',
          pushConfigured: Boolean(vapidPublicKey),
          vapidPublicKey,
        });
        return;
      }
      res.status(500).json({ error: 'Failed to load notifications.' });
      return;
    }

    const mapped = ((data ?? []) as Array<Record<string, unknown>>)
      .map((item) => {
        const meta = (item.metadata ?? {}) as Record<string, unknown>;
        const linkSection =
          typeof item.link_section === 'string' && item.link_section.trim()
            ? item.link_section.trim()
            : null;
        const metaUrl = typeof meta.action_url === 'string' ? meta.action_url : null;
        return {
          id: String(item.id ?? ''),
          title: String(item.title ?? ''),
          body: String(item.body ?? ''),
          category: mapToCanonicalCategory(String(item.category ?? 'system')),
          action_url: resolveActionUrl(metaUrl, linkSection),
          link_section: linkSection,
          metadata: meta,
          read_at: typeof item.read_at === 'string' ? item.read_at : null,
          created_at: String(item.created_at ?? new Date().toISOString()),
        };
      })
      .filter((item) => categoryFilter === 'all' || item.category === categoryFilter);

    const unreadCount = mapped.filter((item) => !item.read_at).length;

    res.json({
      notifications: mapped,
      unreadCount,
      source: 'in_app_notifications',
      pushConfigured: Boolean(vapidPublicKey),
      vapidPublicKey,
    });
  } catch {
    res.status(500).json({ error: 'Unable to fetch notifications right now.' });
  }
});

router.post('/api/notifications/read', async (req: Request, res: Response) => {
  const caller = await getNotificationCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;
  if (caller.isFallbackProfile) {
    res.json({ ok: true, readAt: new Date().toISOString() });
    return;
  }

  const body = (req.body ?? {}) as { ids?: unknown; markAll?: boolean; unread?: boolean };
  const ids = Array.isArray(body.ids)
    ? body.ids
        .map((id) => String(id ?? '').trim())
        .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
        .slice(0, 100)
    : [];
  const markAll = Boolean(body.markAll);
  const markUnread = Boolean(body.unread);

  if (!markAll && ids.length === 0) {
    res.status(400).json({ error: 'Provide notification ids or markAll: true.' });
    return;
  }

  try {
    const nextReadAt = markUnread ? null : new Date().toISOString();

    for (const tableName of ['notifications', 'in_app_notifications'] as const) {
      let query = supabaseAdmin
        .from(tableName)
        .update({ read_at: nextReadAt })
        .eq('user_id', userId);

      if (!markAll) {
        query = query.in('id', ids);
      } else if (!markUnread) {
        query = query.is('read_at', null);
      }

      const { error } = await query;
      if (error && !isMissingTableOrColError(error)) {
        console.warn(`[notifications.read.${tableName}]`, error.code, error.message);
      }
    }

    res.json({ ok: true, readAt: nextReadAt });
  } catch {
    res.status(500).json({ error: 'Unable to update notifications.' });
  }
});

router.get('/api/notifications/preferences', async (req: Request, res: Response) => {
  const caller = await getNotificationCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const defaults = {
    peer_requests_push: true,
    messages_push: true,
    courses_push: true,
    admin_push: true,
    peer_requests: true,
    messages: true,
    courses: true,
    admin_alerts: true,
    push_enabled: true,
  };

  if (caller.isFallbackProfile) {
    res.json({ preferences: defaults, migrated: false });
    return;
  }

  try {
    let { data, error } = await supabaseAdmin
      .from('notification_preferences')
      .select(
        'peer_requests_push, messages_push, courses_push, admin_push, peer_requests, messages, courses, admin_alerts, push_enabled'
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (error && (error.code === '42703' || error.code === 'PGRST204')) {
      const legacy = await supabaseAdmin
        .from('notification_preferences')
        .select('peer_requests, messages, courses, admin_alerts, push_enabled')
        .eq('user_id', userId)
        .maybeSingle();
      data = legacy.data as typeof data;
      error = legacy.error;
    }

    if (error) {
      if (isMissingTableOrColError(error)) {
        res.json({ preferences: defaults, migrated: false });
        return;
      }
      res.status(500).json({ error: 'Failed to load notification preferences.' });
      return;
    }

    const row = (data ?? null) as Record<string, unknown> | null;
    const peerReq = row ? (row.peer_requests_push ?? row.peer_requests) !== false : true;
    const msgs = row ? (row.messages_push ?? row.messages) !== false : true;
    const courses = row ? (row.courses_push ?? row.courses) !== false : true;
    const admin = row ? (row.admin_push ?? row.admin_alerts) !== false : true;
    const pushEnabled = row ? row.push_enabled !== false : true;

    res.json({
      preferences: {
        peer_requests_push: peerReq,
        messages_push: msgs,
        courses_push: courses,
        admin_push: admin,
        peer_requests: peerReq,
        messages: msgs,
        courses,
        admin_alerts: admin,
        push_enabled: pushEnabled,
      },
      migrated: true,
    });
  } catch {
    res.status(500).json({ error: 'Unable to load notification preferences.' });
  }
});

router.put('/api/notifications/preferences', async (req: Request, res: Response) => {
  const caller = await getNotificationCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const body = (req.body ?? {}) as Record<string, unknown>;
  const peerReq = (body.peer_requests_push ?? body.peer_requests) !== false;
  const msgs = (body.messages_push ?? body.messages) !== false;
  const courses = (body.courses_push ?? body.courses) !== false;
  const admin = (body.admin_push ?? body.admin_alerts) !== false;
  const pushEnabled = body.push_enabled !== false;
  const updatedAt = new Date().toISOString();

  const modernPrefs = {
    user_id: userId,
    peer_requests_push: peerReq,
    messages_push: msgs,
    courses_push: courses,
    admin_push: admin,
    peer_requests: peerReq,
    messages: msgs,
    courses,
    admin_alerts: admin,
    push_enabled: pushEnabled,
    updated_at: updatedAt,
  };

  try {
    let { error } = await supabaseAdmin
      .from('notification_preferences')
      .upsert(modernPrefs, { onConflict: 'user_id' });

    if (error && (error.code === '42703' || error.code === 'PGRST204')) {
      const legacyRetry = await supabaseAdmin.from('notification_preferences').upsert(
        {
          user_id: userId,
          peer_requests: peerReq,
          messages: msgs,
          courses,
          admin_alerts: admin,
          push_enabled: pushEnabled,
          updated_at: updatedAt,
        },
        { onConflict: 'user_id' }
      );
      error = legacyRetry.error;
    }

    if (error) {
      if (isMissingTableOrColError(error)) {
        res.status(202).json({
          ok: true,
          persisted: false,
          preferences: modernPrefs,
          note: 'Run migration 20261230070000_push_device_key_and_prefs_ios_android.sql to persist preferences.',
        });
        return;
      }
      res.status(500).json({ error: 'Failed to save notification preferences.' });
      return;
    }

    res.json({ ok: true, persisted: true, preferences: modernPrefs });
  } catch {
    res.status(500).json({ error: 'Unable to save notification preferences.' });
  }
});

router.post('/api/push/subscribe', async (req: Request, res: Response) => {
  const caller = await getNotificationCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;
  if (caller.isFallbackProfile) {
    res.status(202).json({
      ok: true,
      persisted: false,
      note: 'Push subscription requires a Supabase user profile or SUPABASE_SERVICE_ROLE_KEY.',
    });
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
    const modernRow: Record<string, unknown> = {
      user_id: userId,
      endpoint: sanitized.endpoint,
      p256dh: sanitized.p256dh,
      auth: sanitized.auth,
      fcm_token: sanitized.fcmToken,
      platform: sanitized.platform,
      user_agent: sanitized.userAgent,
      is_active: true,
      last_seen_at: nowIso,
      ...(sanitized.deviceKey ? { device_key: sanitized.deviceKey } : {}),
    };

    // If a device_key is provided, deactivate previous stale endpoint rows for that same device slot
    if (sanitized.deviceKey) {
      await supabaseAdmin
        .from('push_subscriptions')
        .update({ is_active: false, last_seen_at: nowIso })
        .eq('user_id', userId)
        .eq('device_key', sanitized.deviceKey)
        .neq('endpoint', sanitized.endpoint)
        .then(() => undefined, () => undefined);
    }

    let { error } = await supabaseAdmin
      .from('push_subscriptions')
      .upsert(modernRow, { onConflict: 'user_id,endpoint' });

    if (error && (error.code === '42703' || error.code === 'PGRST204')) {
      const retry = await supabaseAdmin.from('push_subscriptions').upsert(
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
      error = retry.error;
    }

    if (error) {
      if (isMissingTableOrColError(error)) {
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
  const caller = await getNotificationCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;
  if (caller.isFallbackProfile) {
    res.json({ ok: true });
    return;
  }

  const body = (req.body ?? {}) as { endpoint?: string; deviceKey?: string };
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  const deviceKey = typeof body.deviceKey === 'string' ? body.deviceKey.trim() : '';

  try {
    let query = supabaseAdmin
      .from('push_subscriptions')
      .update({ is_active: false, last_seen_at: new Date().toISOString() })
      .eq('user_id', userId);
    if (endpoint) {
      query = query.eq('endpoint', endpoint);
    } else if (deviceKey) {
      query = query.eq('device_key', deviceKey);
    }

    const { error } = await query;
    if (error && (error.code === '42703' || error.code === 'PGRST204')) {
      let delQuery = supabaseAdmin.from('push_subscriptions').delete().eq('user_id', userId);
      if (endpoint) delQuery = delQuery.eq('endpoint', endpoint);
      await delQuery;
    } else if (error && !isMissingTableOrColError(error)) {
      res.status(500).json({ error: 'Failed to remove push subscription.' });
      return;
    }

    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Unable to remove push subscription.' });
  }
});

router.get('/api/push/devices/count', async (req: Request, res: Response) => {
  const caller = await getNotificationCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;
  if (caller.isFallbackProfile) {
    res.json({ count: 0 });
    return;
  }

  try {
    const { count, error } = await supabaseAdmin
      .from('push_subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('is_active', true);

    if (error) {
      if (isMissingTableOrColError(error)) {
        res.json({ count: 0 });
        return;
      }
      res.status(500).json({ error: 'Failed to count registered devices.' });
      return;
    }

    res.json({ count: count ?? 0 });
  } catch {
    res.status(500).json({ error: 'Unable to count registered devices.' });
  }
});

export default router;

import express, { type Request, type Response } from 'express';
import { supabaseAdmin, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from '../lib/supabaseAdmin.ts';
import { enforceAiRateLimit, extractClientIp } from '../../src/utils/serverRateLimit.ts';

const router = express.Router();

async function getAuthUserId(req: Request): Promise<string | null> {
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith('Bearer ')) return null;

  const token = authorization.slice('Bearer '.length).trim();
  if (!token) return null;

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    return error ? null : data.user?.id ?? null;
  } catch {
    return null;
  }
}

function requireUserId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

async function getThread(threadId: string) {
  return supabaseAdmin
    .from('dm_threads')
    .select('id, user_a, user_b')
    .eq('id', threadId)
    .maybeSingle();
}

function otherParticipant(thread: { user_a: string; user_b: string }, userId: string): string {
  return thread.user_a === userId ? thread.user_b : thread.user_a;
}

async function hasEitherUserBlocked(userId: string, peerId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('dm_blocks')
    .select('blocker_id')
    .or(
      `and(blocker_id.eq.${userId},blocked_id.eq.${peerId}),and(blocker_id.eq.${peerId},blocked_id.eq.${userId})`
    )
    .limit(1);
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

async function areUsersPeers(userId: string, peerId: string): Promise<boolean> {
  if (!userId || !peerId || userId === peerId) return false;
  try {
    const { data, error } = await supabaseAdmin.rpc('are_peers', {
      p_user_a: userId,
      p_user_b: peerId,
    });
    if (!error && typeof data === 'boolean') return data;
  } catch {
    // Fall back to direct peer_connections check if RPC not yet migrated
  }
  const { data: rows, error: pcError } = await supabaseAdmin
    .from('peer_connections')
    .select('id')
    .eq('status', 'accepted')
    .or(
      `and(requester_id.eq.${userId},addressee_id.eq.${peerId}),and(requester_id.eq.${peerId},addressee_id.eq.${userId})`
    )
    .limit(1);
  if (pcError) {
    if (pcError.code === '42P01' || pcError.code === 'PGRST205') {
      // Fail closed for DMs until peer_connections migration is applied
      return false;
    }
    throw pcError;
  }
  return (rows?.length ?? 0) > 0;
}

function applyRateLimitHeaders(res: Response, retryAfterSeconds: number): void {
  res.setHeader('Retry-After', String(retryAfterSeconds));
}

async function checkRateLimit(
  req: Request,
  res: Response,
  userId: string,
  routeKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<boolean> {
  const decision = await enforceAiRateLimit({
    userId,
    ip: extractClientIp(req),
    routeKey,
    maxRequests,
    windowSeconds,
    supabaseUrl: SUPABASE_URL,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
  });
  if (decision.allowed) return true;

  const retryAfterSeconds = Math.max(1, decision.retryAfterSeconds);
  applyRateLimitHeaders(res, retryAfterSeconds);
  res.status(429).json({
    error: 'You are performing this action too quickly. Please try again shortly.',
    retryAfterSeconds,
  });
  return false;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isMissingRelationOrColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    err.code === 'PGRST205'
  );
}

function logSocialDmError(
  route: string,
  table: string,
  err: { code?: string; message?: string; details?: string; hint?: string } | unknown,
  authPresent: boolean
): void {
  const e = (err ?? {}) as { code?: string; message?: string; details?: string; hint?: string };
  console.error(`[social-dm] ${route} (${table}) error`, {
    code: e.code ?? null,
    message: e.message ?? (err instanceof Error ? err.message : String(err)),
    details: e.details ?? null,
    hint: e.hint ?? null,
    authPresent,
  });
}

router.get('/api/social/dm/threads', async (req: Request, res: Response): Promise<void> => {
  const authPresent = Boolean(req.headers.authorization?.startsWith('Bearer '));
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  if (!isUuid(userId)) {
    res.json({ totalUnread: 0, threads: [] });
    return;
  }

  try {
    const { data: threadRows, error: threadsError } = await supabaseAdmin
      .from('dm_threads')
      .select('id, user_a, user_b, last_message_text, last_message_at, updated_at')
      .or(`user_a.eq.${userId},user_b.eq.${userId}`)
      .order('updated_at', { ascending: false });

    if (threadsError) {
      logSocialDmError('GET /api/social/dm/threads', 'dm_threads', threadsError, authPresent);
      if (isMissingRelationOrColumnError(threadsError)) {
        res.json({ totalUnread: 0, threads: [] });
        return;
      }
      res.status(500).json({
        error: 'Unable to load direct-message threads.',
        ...(process.env.NODE_ENV !== 'production'
          ? { code: threadsError.code, detail: threadsError.message }
          : {}),
      });
      return;
    }

    const threadList = threadRows ?? [];
    if (!threadList.length) {
      res.json({ totalUnread: 0, threads: [] });
      return;
    }

    const peerIds = Array.from(
      new Set(threadList.map((thread) => otherParticipant(thread, userId)))
    ).filter(Boolean);
    const threadIds = threadList.map((thread) => thread.id).filter(Boolean);

    const [profilesRes, unreadRes, blocksRes, peersRes] = await Promise.all([
      peerIds.length > 0
        ? supabaseAdmin.from('profiles').select('id, full_name, role').in('id', peerIds)
        : Promise.resolve({ data: [], error: null }),
      threadIds.length > 0
        ? supabaseAdmin
            .from('dm_messages')
            .select('thread_id')
            .in('thread_id', threadIds)
            .eq('recipient_id', userId)
            .is('read_at', null)
        : Promise.resolve({ data: [], error: null }),
      supabaseAdmin
        .from('dm_blocks')
        .select('blocker_id, blocked_id')
        .or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`),
      supabaseAdmin
        .from('peer_connections')
        .select('requester_id, addressee_id')
        .eq('status', 'accepted')
        .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`),
    ]);

    if (profilesRes.error) {
      logSocialDmError('GET /api/social/dm/threads', 'profiles', profilesRes.error, authPresent);
    }
    if (unreadRes.error) {
      logSocialDmError('GET /api/social/dm/threads', 'dm_messages', unreadRes.error, authPresent);
    }
    if (blocksRes.error) {
      logSocialDmError('GET /api/social/dm/threads', 'dm_blocks', blocksRes.error, authPresent);
    }
    if (peersRes.error && !isMissingRelationOrColumnError(peersRes.error)) {
      logSocialDmError('GET /api/social/dm/threads', 'peer_connections', peersRes.error, authPresent);
    }

    const acceptedPeerIds = new Set<string>();
    for (const row of (peersRes.data ?? []) as Array<{ requester_id: string; addressee_id: string }>) {
      acceptedPeerIds.add(row.requester_id === userId ? row.addressee_id : row.requester_id);
    }

    const profiles = new Map(
      ((profilesRes.data ?? []) as Array<{ id: string; full_name: string | null; role: string }>).map(
        (profile) => [profile.id, profile]
      )
    );
    const unreadByThread = new Map<string, number>();
    for (const row of (unreadRes.data ?? []) as Array<{ thread_id: string }>) {
      unreadByThread.set(row.thread_id, (unreadByThread.get(row.thread_id) ?? 0) + 1);
    }

    const blockedByMe = new Set<string>();
    const blockedYou = new Set<string>();
    for (const block of (blocksRes.data ?? []) as Array<{ blocker_id: string; blocked_id: string }>) {
      if (block.blocker_id === userId) blockedByMe.add(block.blocked_id);
      else blockedYou.add(block.blocker_id);
    }

    const threads = threadList.map((thread) => {
      const peerId = otherParticipant(thread, userId);
      const peer = profiles.get(peerId);
      return {
        id: thread.id,
        peer: {
          id: peerId,
          fullName: peer?.full_name || 'My Scholar user',
          role: peer?.role || 'student',
          avatarUrl: null as string | null,
        },
        isPeer: acceptedPeerIds.has(peerId),
        isBlocked: blockedByMe.has(peerId) || blockedYou.has(peerId),
        blockedByMe: blockedByMe.has(peerId),
        blockedYou: blockedYou.has(peerId),
        lastMessage: thread.last_message_text
          ? { body: thread.last_message_text, createdAt: thread.last_message_at }
          : null,
        unreadCount: unreadByThread.get(thread.id) ?? 0,
        updatedAt: thread.updated_at,
      };
    });

    res.json({
      totalUnread: threads.reduce((total, thread) => total + thread.unreadCount, 0),
      threads,
    });
  } catch (error) {
    logSocialDmError('GET /api/social/dm/threads', 'exception', error, authPresent);
    res.status(500).json({
      error: 'Unable to load direct-message threads.',
      ...(process.env.NODE_ENV !== 'production'
        ? { message: error instanceof Error ? error.message : String(error) }
        : {}),
    });
  }
});

router.get(
  '/api/social/dm/messages/:threadId',
  async (req: Request, res: Response): Promise<void> => {
    const userId = await getAuthUserId(req);
    if (!userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 40 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      res.status(400).json({ error: 'Message limit must be between 1 and 100.' });
      return;
    }

    const before = req.query.before;
    if (before !== undefined && (typeof before !== 'string' || !Number.isFinite(Date.parse(before)))) {
      res.status(400).json({ error: 'The before parameter must be a valid ISO date.' });
      return;
    }

    try {
      const { data: thread, error: threadError } = await getThread(req.params.threadId);
      if (threadError) throw threadError;
      if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
        res.status(403).json({ error: 'Access denied to this conversation.' });
        return;
      }

      let query = supabaseAdmin
        .from('dm_messages')
        .select('id, thread_id, sender_id, recipient_id, body, read_at, created_at')
        .eq('thread_id', thread.id)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (typeof before === 'string') query = query.lt('created_at', before);

      const { data: messageRows, error: messagesError } = await query;
      if (messagesError) throw messagesError;
      const messages = (messageRows ?? []).reverse();
      res.json({ messages });
    } catch (error) {
      res.status(500).json({
        error: 'Unable to load direct messages.',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
);

router.post('/api/social/dm/send', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!body || body.length > 2000) {
    res.status(400).json({ error: 'Message body must be between 1 and 2,000 characters.' });
    return;
  }

  const threadId = req.body?.threadId;
  const recipientId = req.body?.recipientId;
  if (threadId !== undefined && !requireUserId(threadId)) {
    res.status(400).json({ error: 'A valid threadId is required.' });
    return;
  }
  if (recipientId !== undefined && !requireUserId(recipientId)) {
    res.status(400).json({ error: 'A valid recipientId is required.' });
    return;
  }
  if (threadId === undefined && recipientId === undefined) {
    res.status(400).json({ error: 'Provide a threadId or recipientId.' });
    return;
  }
  try {
    if (!(await checkRateLimit(req, res, userId, 'social_dm_send', 30, 60))) return;

    let thread;
    if (typeof threadId === 'string') {
      const { data, error } = await getThread(threadId);
      if (error) throw error;
      if (!data || (data.user_a !== userId && data.user_b !== userId)) {
        res.status(403).json({ error: 'Access denied to this conversation.' });
        return;
      }
      thread = data;
    } else {
      if (recipientId === userId) {
        res.status(400).json({ error: 'You cannot message yourself.' });
        return;
      }
      const { data: recipient, error: recipientError } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('id', recipientId)
        .maybeSingle();
      if (recipientError) throw recipientError;
      if (!recipient) {
        res.status(404).json({ error: 'Recipient not found.' });
        return;
      }
      if (await hasEitherUserBlocked(userId, recipientId)) {
        res.status(403).json({ error: 'This conversation is blocked. Unblock the user to send messages.' });
        return;
      }
      if (!(await areUsersPeers(userId, recipientId))) {
        res.status(403).json({
          error: 'Send a peer request and wait for acceptance before sending direct messages.',
          code: 'NOT_PEERS',
        });
        return;
      }

      const [userA, userB] = userId < recipientId ? [userId, recipientId] : [recipientId, userId];
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('dm_threads')
        .select('id, user_a, user_b')
        .eq('user_a', userA)
        .eq('user_b', userB)
        .maybeSingle();
      if (existingError) throw existingError;
      thread = existing;

      if (!thread) {
        const now = new Date().toISOString();
        const { data: created, error: createError } = await supabaseAdmin
          .from('dm_threads')
          .insert({
            user_a: userA,
            user_b: userB,
            last_message_text: null,
            last_message_at: now,
            user_a_last_read_at: now,
            user_b_last_read_at: now,
          })
          .select('id, user_a, user_b')
          .single();
        if (createError) {
          const { data: racedThread, error: racedError } = await supabaseAdmin
            .from('dm_threads')
            .select('id, user_a, user_b')
            .eq('user_a', userA)
            .eq('user_b', userB)
            .maybeSingle();
          if (racedError || !racedThread) throw createError;
          thread = racedThread;
        } else {
          thread = created;
        }
      }
    }

    const peerId = otherParticipant(thread, userId);
    if (await hasEitherUserBlocked(userId, peerId)) {
      res.status(403).json({ error: 'This conversation is blocked. Unblock the user to send messages.' });
      return;
    }
    if (!(await areUsersPeers(userId, peerId))) {
      res.status(403).json({
        error: 'Send a peer request and wait for acceptance before sending direct messages.',
        code: 'NOT_PEERS',
      });
      return;
    }

    const now = new Date().toISOString();
    const { data: message, error: messageError } = await supabaseAdmin
      .from('dm_messages')
      .insert({
        thread_id: thread.id,
        sender_id: userId,
        recipient_id: peerId,
        body,
        created_at: now,
      })
      .select('id, thread_id, sender_id, recipient_id, body, read_at, created_at')
      .single();
    if (messageError) {
      if (messageError.code === '42501') {
        res.status(403).json({
          error: 'Direct messaging is restricted to accepted peers (blocked by security policy).',
          code: 'RLS_DENIED',
        });
        return;
      }
      throw messageError;
    }

    const isUserA = thread.user_a === userId;
    const snippet = body.length > 80 ? `${body.slice(0, 77)}...` : body;
    const { error: updateError } = await supabaseAdmin
      .from('dm_threads')
      .update({
        last_message_text: snippet,
        last_message_at: now,
        updated_at: now,
        ...(isUserA ? { user_a_last_read_at: now } : { user_b_last_read_at: now }),
      })
      .eq('id', thread.id);
    if (updateError) throw updateError;

    res.status(201).json({ message, threadId: thread.id });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    if (e?.code === '42501') {
      res.status(403).json({
        error: 'Direct messaging is restricted to accepted peers (blocked by security policy).',
        code: 'RLS_DENIED',
      });
      return;
    }
    res.status(500).json({
      error: 'Unable to send direct message.',
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

router.post('/api/social/dm/read', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const threadId = req.body?.threadId;
  if (!requireUserId(threadId)) {
    res.status(400).json({ error: 'A valid threadId is required.' });
    return;
  }

  try {
    const { data: thread, error: threadError } = await getThread(threadId);
    if (threadError) throw threadError;
    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied to this conversation.' });
      return;
    }

    const now = new Date().toISOString();
    const isUserA = thread.user_a === userId;
    const [
      { error: messagesError },
      { error: updateError },
    ] = await Promise.all([
      supabaseAdmin
        .from('dm_messages')
        .update({ read_at: now })
        .eq('thread_id', threadId)
        .eq('recipient_id', userId)
        .is('read_at', null),
      supabaseAdmin
        .from('dm_threads')
        .update(isUserA ? { user_a_last_read_at: now } : { user_b_last_read_at: now })
        .eq('id', threadId),
    ]);
    if (messagesError) throw messagesError;
    if (updateError) throw updateError;
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({
      error: 'Unable to mark direct messages as read.',
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

router.post('/api/social/dm/block', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const { targetUserId, action } = req.body ?? {};
  if (!requireUserId(targetUserId) || targetUserId === userId || !['block', 'unblock'].includes(action)) {
    res.status(400).json({ error: 'A valid targetUserId and block action are required.' });
    return;
  }

  try {
    const result =
      action === 'block'
        ? await supabaseAdmin.from('dm_blocks').upsert(
            { blocker_id: userId, blocked_id: targetUserId },
            { onConflict: 'blocker_id,blocked_id' }
          )
        : await supabaseAdmin
            .from('dm_blocks')
            .delete()
            .eq('blocker_id', userId)
            .eq('blocked_id', targetUserId);
    if (result.error) throw result.error;
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({
      error: 'Unable to update the block setting.',
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

router.post('/api/social/dm/report', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const { threadId, messageId } = req.body ?? {};
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!requireUserId(threadId) || (messageId !== undefined && !requireUserId(messageId))) {
    res.status(400).json({ error: 'A valid threadId and optional messageId are required.' });
    return;
  }
  if (reason.length < 3 || reason.length > 500) {
    res.status(400).json({ error: 'Report reason must be between 3 and 500 characters.' });
    return;
  }
  try {
    if (!(await checkRateLimit(req, res, userId, 'social_dm_report', 5, 3600))) return;

    const { data: thread, error: threadError } = await getThread(threadId);
    if (threadError) throw threadError;
    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied to this conversation.' });
      return;
    }

    const reportedUserId = otherParticipant(thread, userId);
    if (messageId !== undefined) {
      const { data: message, error: messageError } = await supabaseAdmin
        .from('dm_messages')
        .select('id, thread_id, sender_id')
        .eq('id', messageId)
        .maybeSingle();
      if (messageError) throw messageError;
      if (!message || message.thread_id !== threadId || message.sender_id !== reportedUserId) {
        res.status(400).json({ error: 'The reported message must be from the other participant in this thread.' });
        return;
      }
    }

    const { data: report, error: reportError } = await supabaseAdmin
      .from('dm_reports')
      .insert({
        reporter_id: userId,
        reported_user_id: reportedUserId,
        thread_id: threadId,
        message_id: messageId ?? null,
        reason,
        status: 'open',
      })
      .select('id')
      .single();
    if (reportError) throw reportError;
    res.status(201).json({ ok: true, reportId: report.id });
  } catch (error) {
    res.status(500).json({
      error: 'Unable to submit the direct-message report.',
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

export default router;

import express, { type Request, type Response } from 'express';
import {
  createScopedSupabaseClient,
  supabaseAdmin,
  SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_URL,
} from '../lib/supabaseAdmin.ts';
import {
  createOrGetThreadBetweenUsers,
  fetchThreadById,
  fetchThreadMessages,
  fetchThreadMessageStats,
  fetchUserDmThreads,
  isMissingRelationOrColumnError,
  markThreadMessagesRead,
  otherThreadParticipant,
  sendMessageInThread,
} from '../lib/dmHelpers.ts';
import { enforceAiRateLimit, extractClientIp } from '../../src/utils/serverRateLimit.ts';
import type { SupabaseClient } from '@supabase/supabase-js';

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

async function hasEitherUserBlocked(
  db: SupabaseClient,
  userId: string,
  peerId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('dm_blocks')
    .select('blocker_id')
    .or(
      `and(blocker_id.eq.${userId},blocked_id.eq.${peerId}),and(blocker_id.eq.${peerId},blocked_id.eq.${userId})`
    )
    .limit(1);
  if (error) {
    if (isMissingRelationOrColumnError(error)) return false;
    throw error;
  }
  return (data?.length ?? 0) > 0;
}

async function areUsersPeers(
  db: SupabaseClient,
  userId: string,
  peerId: string
): Promise<boolean> {
  if (!userId || !peerId || userId === peerId) return false;
  try {
    const { data, error } = await db.rpc('are_peers', {
      p_user_a: userId,
      p_user_b: peerId,
    });
    if (!error && typeof data === 'boolean') return data;
  } catch {
    // Fall back to direct peer_connections check if RPC not yet migrated
  }
  const { data: rows, error: pcError } = await db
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

  const db = createScopedSupabaseClient(req.headers.authorization);

  try {
    const { threads: threadList, variant, error: threadsError } = await fetchUserDmThreads(
      db,
      userId
    );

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

    if (!threadList.length) {
      res.json({ totalUnread: 0, threads: [] });
      return;
    }

    const peerIds = Array.from(
      new Set(threadList.map((thread) => otherThreadParticipant(thread, userId)))
    ).filter(Boolean);
    const threadIds = threadList.map((thread) => thread.id).filter(Boolean);

    const [profilesRes, msgStats, blocksRes, peersRes] = await Promise.all([
      peerIds.length > 0
        ? db.from('profiles').select('id, full_name, role').in('id', peerIds)
        : Promise.resolve({ data: [], error: null }),
      fetchThreadMessageStats(db, threadIds, userId, threadList, variant),
      db
        .from('dm_blocks')
        .select('blocker_id, blocked_id')
        .or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`),
      db
        .from('peer_connections')
        .select('requester_id, addressee_id')
        .eq('status', 'accepted')
        .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`),
    ]);

    if (profilesRes.error) {
      logSocialDmError('GET /api/social/dm/threads', 'profiles', profilesRes.error, authPresent);
    }
    if (msgStats.error && !isMissingRelationOrColumnError(msgStats.error)) {
      logSocialDmError('GET /api/social/dm/threads', 'dm_messages', msgStats.error, authPresent);
    }
    if (blocksRes.error && !isMissingRelationOrColumnError(blocksRes.error)) {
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

    const blockedByMe = new Set<string>();
    const blockedYou = new Set<string>();
    for (const block of (blocksRes.data ?? []) as Array<{ blocker_id: string; blocked_id: string }>) {
      if (block.blocker_id === userId) blockedByMe.add(block.blocked_id);
      else blockedYou.add(block.blocker_id);
    }

    const threads = threadList.map((thread) => {
      const peerId = otherThreadParticipant(thread, userId);
      const peer = profiles.get(peerId);
      const lastMessage =
        msgStats.lastMessageByThread.get(thread.id) ??
        (thread.last_message_text
          ? { body: thread.last_message_text, createdAt: thread.last_message_at }
          : null);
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
        lastMessage,
        unreadCount: msgStats.unreadByThread.get(thread.id) ?? 0,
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

    const db = createScopedSupabaseClient(req.headers.authorization);

    try {
      const { thread, error: threadError } = await fetchThreadById(db, req.params.threadId);
      if (threadError) throw threadError;
      if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
        res.status(403).json({ error: 'Access denied to this conversation.' });
        return;
      }

      const { messages, error: messagesError } = await fetchThreadMessages(db, thread, {
        limit,
        before: typeof before === 'string' ? before : undefined,
      });
      if (messagesError) throw messagesError;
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

  const db = createScopedSupabaseClient(req.headers.authorization);

  try {
    if (!(await checkRateLimit(req, res, userId, 'social_dm_send', 30, 60))) return;

    let thread;
    if (typeof threadId === 'string') {
      const { thread: found, error } = await fetchThreadById(db, threadId);
      if (error) throw error;
      if (!found || (found.user_a !== userId && found.user_b !== userId)) {
        res.status(403).json({ error: 'Access denied to this conversation.' });
        return;
      }
      thread = found;
    } else {
      if (recipientId === userId) {
        res.status(400).json({ error: 'You cannot message yourself.' });
        return;
      }
      const { data: recipient, error: recipientError } = await db
        .from('profiles')
        .select('id')
        .eq('id', recipientId)
        .maybeSingle();
      if (recipientError) throw recipientError;
      if (!recipient) {
        res.status(404).json({ error: 'Recipient not found.' });
        return;
      }
      if (await hasEitherUserBlocked(db, userId, recipientId)) {
        res.status(403).json({ error: 'This conversation is blocked. Unblock the user to send messages.' });
        return;
      }
      if (!(await areUsersPeers(db, userId, recipientId))) {
        res.status(403).json({
          error: 'Send a peer request and wait for acceptance before sending direct messages.',
          code: 'NOT_PEERS',
        });
        return;
      }

      const { thread: createdOrExisting, error: threadCreateError } =
        await createOrGetThreadBetweenUsers(db, userId, recipientId);
      if (threadCreateError || !createdOrExisting) {
        throw threadCreateError ?? new Error('Unable to initialize direct-message thread.');
      }
      thread = createdOrExisting;
    }

    const peerId = otherThreadParticipant(thread, userId);
    if (await hasEitherUserBlocked(db, userId, peerId)) {
      res.status(403).json({ error: 'This conversation is blocked. Unblock the user to send messages.' });
      return;
    }
    if (!(await areUsersPeers(db, userId, peerId))) {
      res.status(403).json({
        error: 'Send a peer request and wait for acceptance before sending direct messages.',
        code: 'NOT_PEERS',
      });
      return;
    }

    const { message, error: messageError } = await sendMessageInThread(
      db,
      thread,
      userId,
      peerId,
      body
    );
    if (messageError || !message) {
      if (messageError?.code === '42501') {
        res.status(403).json({
          error: 'Direct messaging is restricted to accepted peers (blocked by security policy).',
          code: 'RLS_DENIED',
        });
        return;
      }
      throw messageError ?? new Error('Unable to send direct message.');
    }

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

  const db = createScopedSupabaseClient(req.headers.authorization);

  try {
    const { thread, error: threadError } = await fetchThreadById(db, threadId);
    if (threadError) throw threadError;
    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied to this conversation.' });
      return;
    }

    const { error: readError } = await markThreadMessagesRead(db, thread, userId);
    if (readError) throw readError;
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

  const db = createScopedSupabaseClient(req.headers.authorization);

  try {
    const result =
      action === 'block'
        ? await db.from('dm_blocks').upsert(
            { blocker_id: userId, blocked_id: targetUserId },
            { onConflict: 'blocker_id,blocked_id' }
          )
        : await db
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

  const { threadId, messageId, reportedUserId: bodyReportedUserId } = req.body ?? {};
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  const hasThreadId = threadId !== undefined && threadId !== null && String(threadId).trim() !== '';
  const hasDirectTarget =
    bodyReportedUserId !== undefined &&
    bodyReportedUserId !== null &&
    String(bodyReportedUserId).trim() !== '';

  if ((!hasThreadId && !hasDirectTarget) || (hasThreadId && !requireUserId(threadId)) || (hasDirectTarget && !requireUserId(bodyReportedUserId)) || (messageId !== undefined && !requireUserId(messageId))) {
    res.status(400).json({ error: 'Provide a valid threadId or reportedUserId, and optional messageId.' });
    return;
  }
  if (hasDirectTarget && bodyReportedUserId === userId) {
    res.status(400).json({ error: 'You cannot report your own account.' });
    return;
  }
  if (reason.length < 3 || reason.length > 500) {
    res.status(400).json({ error: 'Report reason must be between 3 and 500 characters.' });
    return;
  }

  const db = createScopedSupabaseClient(req.headers.authorization);

  try {
    if (!(await checkRateLimit(req, res, userId, 'social_dm_report', 5, 3600))) return;

    let resolvedReportedUserId: string;
    let resolvedThreadId: string | null = null;

    if (hasThreadId) {
      const { thread, error: threadError } = await fetchThreadById(db, threadId);
      if (threadError) throw threadError;
      if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
        res.status(403).json({ error: 'Access denied to this conversation.' });
        return;
      }
      resolvedThreadId = threadId;
      resolvedReportedUserId = otherThreadParticipant(thread, userId);

      if (messageId !== undefined) {
        const { data: message, error: messageError } = await db
          .from('dm_messages')
          .select('id, thread_id, sender_id')
          .eq('id', messageId)
          .maybeSingle();
        if (messageError) throw messageError;
        if (!message || message.thread_id !== threadId || message.sender_id !== resolvedReportedUserId) {
          res.status(400).json({ error: 'The reported message must be from the other participant in this thread.' });
          return;
        }
      }
    } else {
      resolvedReportedUserId = String(bodyReportedUserId).trim();
    }

    const { data: report, error: reportError } = await db
      .from('dm_reports')
      .insert({
        reporter_id: userId,
        reported_user_id: resolvedReportedUserId,
        thread_id: resolvedThreadId,
        message_id: hasThreadId ? (messageId ?? null) : null,
        reason,
        status: 'open',
      })
      .select('id')
      .single();
    if (reportError) {
      if (isMissingRelationOrColumnError(reportError)) {
        res.status(503).json({
          error: 'User reporting is not yet enabled on this database.',
        });
        return;
      }
      throw reportError;
    }
    res.status(201).json({ ok: true, reportId: report.id });
  } catch (error) {
    res.status(500).json({
      error: 'Unable to submit the direct-message report.',
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

export default router;

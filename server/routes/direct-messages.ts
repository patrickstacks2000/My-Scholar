import express, { type Request, type Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createScopedSupabaseClient,
  supabaseAdmin,
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
} from '../lib/supabaseAdmin.ts';
import {
  createOrGetThreadBetweenUsers,
  fetchThreadById,
  fetchThreadMessages,
  fetchThreadMessageStats,
  fetchUserDmThreads,
  isMissingColumnError,
  isMissingRelationOrColumnError,
  markThreadMessagesRead,
  otherThreadParticipant,
  sendMessageInThread,
} from '../lib/dmHelpers.ts';
import { enforceAiRateLimit, extractClientIp } from '../../src/utils/serverRateLimit.ts';
import { resolveDmCaller } from '../lib/dmCaller.ts';

const router = express.Router();

export interface SanitizedPeerProfile {
  id: string;
  username: string;
  full_name: string | null;
  role: string;
  program_id?: string | null;
  year_of_study?: number | null;
  institution_name?: string | null;
  lecturer_verified?: boolean;
}

function sanitizeProfile(row: Record<string, unknown> | null | undefined): SanitizedPeerProfile {
  return {
    id: String(row?.id || ''),
    username: String(row?.username || 'user'),
    full_name: typeof row?.full_name === 'string' ? row.full_name : null,
    role: String(row?.role || 'student'),
    program_id: typeof row?.program_id === 'string' ? row.program_id : null,
    year_of_study: typeof row?.year_of_study === 'number' ? row.year_of_study : null,
    institution_name: typeof row?.institution_name === 'string' ? row.institution_name : null,
    lecturer_verified: Boolean(row?.lecturer_verified),
  };
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function logDmError(
  route: string,
  table: string,
  err: { code?: string; message?: string; details?: string; hint?: string } | unknown,
  authPresent: boolean
): void {
  const e = (err ?? {}) as { code?: string; message?: string; details?: string; hint?: string };
  console.error(`[dm] ${route} (${table}) error`, {
    code: e.code ?? null,
    message: e.message ?? (err instanceof Error ? err.message : String(err)),
    details: e.details ?? null,
    hint: e.hint ?? null,
    authPresent,
  });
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
    // Fall back to peer_connections table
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
    if (isMissingRelationOrColumnError(pcError)) return false;
    throw pcError;
  }
  return (rows?.length ?? 0) > 0;
}

// 1. GET /api/dm/threads - List user's DM threads with unread counts
router.get('/api/dm/threads', async (req: Request, res: Response): Promise<void> => {
  const authPresent = Boolean(req.headers.authorization?.startsWith('Bearer '));
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  if (!isUuid(userId)) {
    res.json({ threads: [] });
    return;
  }

  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    const { threads, variant, error } = await fetchUserDmThreads(db, userId);

    if (error) {
      logDmError('GET /api/dm/threads', 'dm_threads', error, authPresent);
      if (isMissingRelationOrColumnError(error)) {
        res.json({ threads: [] });
        return;
      }
      res.status(500).json({
        error: 'Unable to load direct-message threads.',
        ...(process.env.NODE_ENV !== 'production' ? { code: error.code, detail: error.message } : {}),
      });
      return;
    }

    if (threads.length === 0) {
      res.json({ threads: [] });
      return;
    }

    const peerIds = new Set<string>();
    const threadIds: string[] = [];
    threads.forEach((t) => {
      if (t.id) threadIds.push(t.id);
      const peerId = otherThreadParticipant(t, userId);
      if (peerId) peerIds.add(peerId);
    });

    const [profilesRes, msgStats, blocksRes, peersRes] = await Promise.all([
      peerIds.size > 0
        ? db
            .from('profiles')
            .select(
              'id, username, full_name, role, program_id, year_of_study, institution_name, lecturer_verified'
            )
            .in('id', Array.from(peerIds))
        : Promise.resolve({ data: [], error: null }),
      fetchThreadMessageStats(db, threadIds, userId, threads, variant),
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
      logDmError('GET /api/dm/threads', 'profiles', profilesRes.error, authPresent);
    }
    if (msgStats.error && !isMissingRelationOrColumnError(msgStats.error)) {
      logDmError('GET /api/dm/threads', 'dm_messages', msgStats.error, authPresent);
    }
    if (blocksRes.error && !isMissingRelationOrColumnError(blocksRes.error)) {
      logDmError('GET /api/dm/threads', 'dm_blocks', blocksRes.error, authPresent);
    }
    if (peersRes.error && !isMissingRelationOrColumnError(peersRes.error)) {
      logDmError('GET /api/dm/threads', 'peer_connections', peersRes.error, authPresent);
    }

    const profileMap = new Map<string, SanitizedPeerProfile>();
    ((profilesRes.data ?? []) as Record<string, unknown>[]).forEach((p) => {
      profileMap.set(String(p.id), sanitizeProfile(p));
    });

    const blockedUsers = new Set<string>();
    ((blocksRes.data ?? []) as Array<{ blocker_id: string; blocked_id: string }>).forEach((b) => {
      blockedUsers.add(b.blocker_id === userId ? b.blocked_id : b.blocker_id);
    });

    const acceptedPeerIds = new Set<string>();
    ((peersRes.data ?? []) as Array<{ requester_id: string; addressee_id: string }>).forEach((r) => {
      acceptedPeerIds.add(r.requester_id === userId ? r.addressee_id : r.requester_id);
    });

    const formattedThreads = threads.map((t) => {
      const peerId = otherThreadParticipant(t, userId);
      const peer = profileMap.get(peerId) || {
        id: peerId,
        username: 'User',
        full_name: null,
        role: 'student',
      };
      const lastMsg = msgStats.lastMessageByThread.get(t.id);
      const peerIsAdmin = String(peer.role ?? '').trim().toLowerCase() === 'admin';
      return {
        id: t.id,
        user_a: t.user_a,
        user_b: t.user_b,
        peer,
        last_message_text: t.last_message_text ?? lastMsg?.body ?? null,
        last_message_at: t.last_message_at ?? lastMsg?.createdAt ?? null,
        unread_count: msgStats.unreadByThread.get(t.id) || 0,
        is_peer: caller.isAdmin || peerIsAdmin || acceptedPeerIds.has(peerId),
        is_blocked: blockedUsers.has(peerId),
        updated_at: t.updated_at,
      };
    });

    res.json({ threads: formattedThreads });
  } catch (err) {
    logDmError('GET /api/dm/threads', 'exception', err, authPresent);
    res.status(500).json({
      error: 'Unable to load direct-message threads.',
      ...(process.env.NODE_ENV !== 'production'
        ? { detail: err instanceof Error ? err.message : String(err) }
        : {}),
    });
  }
});

// 2. POST /api/dm/threads - Thread opener with ordered (user_a, user_b) and block guard
router.post('/api/dm/threads', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const { targetUserId } = req.body as { targetUserId?: string };
  if (!targetUserId || targetUserId === userId) {
    res.status(400).json({ error: 'A valid different peer targetUserId is required.' });
    return;
  }

  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    if (!caller.isAdmin) {
      const { data: blockRows } = await db
        .from('dm_blocks')
        .select('blocker_id')
        .or(
          `and(blocker_id.eq.${userId},blocked_id.eq.${targetUserId}),and(blocker_id.eq.${targetUserId},blocked_id.eq.${userId})`
        )
        .limit(1);

      if (blockRows && blockRows.length > 0) {
        res.status(403).json({
          error: 'Cannot start or send messages: this user is blocked or has blocked communications.',
        });
        return;
      }

      const { data: targetProf } = await supabaseAdmin
        .from('profiles')
        .select('id, role')
        .eq('id', targetUserId)
        .maybeSingle();
      const targetIsAdmin =
        String((targetProf as { role?: string | null } | null)?.role ?? '').trim().toLowerCase() ===
        'admin';

      const peerCheck = targetIsAdmin || (await areUsersPeers(db, userId, targetUserId));
      if (!peerCheck) {
        res.status(403).json({
          error: 'Send a peer request and wait for acceptance before sending direct messages.',
          code: 'NOT_PEERS',
        });
        return;
      }
    }

    const { thread, error: threadError } = await createOrGetThreadBetweenUsers(
      db,
      userId,
      targetUserId
    );
    if (threadError || !thread) {
      res.status(500).json({ error: 'Failed to initialize DM thread.' });
      return;
    }

    const { data: peerProfile } = await db
      .from('profiles')
      .select(
        'id, username, full_name, role, program_id, year_of_study, institution_name, lecturer_verified'
      )
      .eq('id', targetUserId)
      .maybeSingle();

    res.json({
      thread: {
        ...thread,
        peer: sanitizeProfile(peerProfile as Record<string, unknown> | null),
        unread_count: 0,
        is_blocked: false,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create DM thread' });
  }
});

// 3. GET /api/dm/threads/:id/messages - Get messages for thread
router.get('/api/dm/threads/:id/messages', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const threadId = req.params.id;
  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    const { thread, error: threadError } = await fetchThreadById(db, threadId);
    if (threadError) {
      res.status(500).json({ error: threadError.message || 'Unable to load thread.' });
      return;
    }
    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied to this conversation thread.' });
      return;
    }

    const { messages, error } = await fetchThreadMessages(db, thread, { limit: 200 });
    if (error) {
      res.status(500).json({ error: error.message || 'Failed to fetch messages.' });
      return;
    }

    await markThreadMessagesRead(db, thread, userId);

    res.json({ messages });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch messages' });
  }
});

// 4. POST /api/dm/threads/:id/messages - Send message with 429 rate limit & 1-2000 chars guard
router.post('/api/dm/threads/:id/messages', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const threadId = req.params.id;
  const bodyText = typeof req.body.body === 'string' ? req.body.body.trim() : '';

  if (!bodyText || bodyText.length < 1 || bodyText.length > 2000) {
    res.status(400).json({ error: 'Message body must be between 1 and 2,000 characters.' });
    return;
  }

  const clientIp = extractClientIp(req);
  const rateLimitDecision = await enforceAiRateLimit({
    userId,
    ip: clientIp,
    routeKey: 'dm_messages_send',
    maxRequests: 30,
    windowSeconds: 60,
    supabaseUrl: SUPABASE_URL,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
  });

  if (!rateLimitDecision.allowed) {
    res.status(429).json({
      error: 'You are sending messages too quickly. Please wait a few moments before trying again.',
      retryAfterSeconds: rateLimitDecision.retryAfterSeconds,
    });
    return;
  }

  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    const { thread, error: threadError } = await fetchThreadById(db, threadId);
    if (threadError) {
      res.status(500).json({ error: threadError.message || 'Unable to load thread.' });
      return;
    }

    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied to this conversation thread.' });
      return;
    }

    const recipientId = otherThreadParticipant(thread, userId);

    if (!caller.isAdmin) {
      const { data: blockRows } = await db
        .from('dm_blocks')
        .select('blocker_id')
        .or(
          `and(blocker_id.eq.${userId},blocked_id.eq.${recipientId}),and(blocker_id.eq.${recipientId},blocked_id.eq.${userId})`
        )
        .limit(1);

      if (blockRows && blockRows.length > 0) {
        res.status(403).json({ error: 'Cannot send message: this conversation is blocked.' });
        return;
      }

      const { data: recipientProf } = await supabaseAdmin
        .from('profiles')
        .select('id, role')
        .eq('id', recipientId)
        .maybeSingle();
      const recipientIsAdmin =
        String((recipientProf as { role?: string | null } | null)?.role ?? '').trim().toLowerCase() ===
        'admin';

      if (!recipientIsAdmin && !(await areUsersPeers(db, userId, recipientId))) {
        res.status(403).json({
          error: 'Send a peer request and wait for acceptance before sending direct messages.',
          code: 'NOT_PEERS',
        });
        return;
      }
    }

    const { message, error: insertError } = await sendMessageInThread(
      db,
      thread,
      userId,
      recipientId,
      bodyText
    );

    if (insertError || !message) {
      if (insertError?.code === '42501') {
        res.status(403).json({
          error: 'Direct messaging is restricted to accepted peers (blocked by security policy).',
          code: 'RLS_DENIED',
        });
        return;
      }
      res.status(500).json({ error: insertError?.message || 'Unable to send direct message.' });
      return;
    }

    res.json({ message });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to send message' });
  }
});

// 5. POST /api/dm/threads/:id/read - Mark thread as read
router.post('/api/dm/threads/:id/read', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const threadId = req.params.id;
  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    const { thread, error: threadError } = await fetchThreadById(db, threadId);
    if (threadError) {
      res.status(500).json({ error: threadError.message || 'Unable to load thread.' });
      return;
    }

    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const { readAt, error: readError } = await markThreadMessagesRead(db, thread, userId);
    if (readError) {
      res.status(500).json({ error: readError.message || 'Failed to mark thread as read.' });
      return;
    }

    res.json({ success: true, read_at: readAt });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to mark thread as read' });
  }
});

// 6. Block & Report User endpoints
router.post('/api/dm/blocks', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const { targetUserId, reason } = req.body as { targetUserId?: string; reason?: string };
  if (!targetUserId || targetUserId === userId) {
    res.status(400).json({ error: 'Valid target user ID required.' });
    return;
  }

  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    const withReason = await db.from('dm_blocks').upsert(
      {
        blocker_id: userId,
        blocked_id: targetUserId,
        reason: reason?.trim() || null,
        created_at: new Date().toISOString(),
      },
      { onConflict: 'blocker_id,blocked_id' }
    );

    if (withReason.error && isMissingColumnError(withReason.error)) {
      const minimal = await db.from('dm_blocks').upsert(
        {
          blocker_id: userId,
          blocked_id: targetUserId,
        },
        { onConflict: 'blocker_id,blocked_id' }
      );
      if (minimal.error) {
        res.status(500).json({ error: minimal.error.message });
        return;
      }
    } else if (withReason.error) {
      res.status(500).json({ error: withReason.error.message });
      return;
    }

    res.json({ success: true, blockedUserId: targetUserId });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to block user' });
  }
});

router.delete('/api/dm/blocks/:targetUserId', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

  const targetUserId = req.params.targetUserId;
  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    const { error } = await db
      .from('dm_blocks')
      .delete()
      .eq('blocker_id', userId)
      .eq('blocked_id', targetUserId);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ success: true, unblockedUserId: targetUserId });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to unblock user' });
  }
});

export default router;

import express, { type Request, type Response } from 'express';
import { supabaseAdmin, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY } from '../lib/supabaseAdmin.ts';
import { enforceAiRateLimit, extractClientIp } from '../../src/utils/serverRateLimit.ts';

const router = express.Router();

async function getAuthUserId(req: Request): Promise<string | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: string };
    return data?.id || null;
  } catch {
    return null;
  }
}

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

// 1. GET /api/dm/threads - List user's DM threads with unread counts
router.get('/api/dm/threads', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  try {
    const { data: threads, error } = await supabaseAdmin
      .from('dm_threads')
      .select('*')
      .or(`user_a.eq.${userId},user_b.eq.${userId}`)
      .order('updated_at', { ascending: false });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    if (!threads || threads.length === 0) {
      res.json({ threads: [] });
      return;
    }

    // Collect peer IDs
    const peerIds = new Set<string>();
    threads.forEach((t) => {
      const peerId = t.user_a === userId ? t.user_b : t.user_a;
      if (peerId) peerIds.add(peerId);
    });

    const { data: profiles } = await supabaseAdmin
      .from('profiles')
      .select('id, username, full_name, role, program_id, year_of_study, institution_name, lecturer_verified')
      .in('id', Array.from(peerIds));

    const profileMap = new Map<string, SanitizedPeerProfile>();
    profiles?.forEach((p) => {
      profileMap.set(p.id, sanitizeProfile(p));
    });

    // Unread count per thread for current user
    const { data: unreadRows } = await supabaseAdmin
      .from('dm_messages')
      .select('thread_id')
      .eq('recipient_id', userId)
      .is('read_at', null);

    const unreadMap = new Map<string, number>();
    unreadRows?.forEach((msg) => {
      unreadMap.set(msg.thread_id, (unreadMap.get(msg.thread_id) || 0) + 1);
    });

    // Check blocks
    const { data: blockRows } = await supabaseAdmin
      .from('dm_blocks')
      .select('blocker_id, blocked_id')
      .or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`);

    const blockedUsers = new Set<string>();
    blockRows?.forEach((b) => {
      blockedUsers.add(b.blocker_id === userId ? b.blocked_id : b.blocker_id);
    });

    const formattedThreads = threads.map((t) => {
      const peerId = t.user_a === userId ? t.user_b : t.user_a;
      const peer = profileMap.get(peerId) || {
        id: peerId,
        username: 'User',
        full_name: null,
        role: 'student',
      };
      return {
        id: t.id,
        user_a: t.user_a,
        user_b: t.user_b,
        peer,
        last_message_text: t.last_message_text,
        last_message_at: t.last_message_at,
        unread_count: unreadMap.get(t.id) || 0,
        is_blocked: blockedUsers.has(peerId),
        updated_at: t.updated_at,
      };
    });

    res.json({ threads: formattedThreads });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch DM threads' });
  }
});

// 2. POST /api/dm/threads - Thread opener with ordered (user_a, user_b) and block guard
router.post('/api/dm/threads', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const { targetUserId } = req.body as { targetUserId?: string };
  if (!targetUserId || targetUserId === userId) {
    res.status(400).json({ error: 'A valid different peer targetUserId is required.' });
    return;
  }

  try {
    // Check if either user has blocked the other
    const { data: blockRows } = await supabaseAdmin
      .from('dm_blocks')
      .select('id')
      .or(
        `and(blocker_id.eq.${userId},blocked_id.eq.${targetUserId}),and(blocker_id.eq.${targetUserId},blocked_id.eq.${userId})`
      )
      .limit(1);

    if (blockRows && blockRows.length > 0) {
      res.status(403).json({ error: 'Cannot start or send messages: this user is blocked or has blocked communications.' });
      return;
    }

    // Deterministic ordering so user_a < user_b
    const [userA, userB] = userId < targetUserId ? [userId, targetUserId] : [targetUserId, userId];

    // Check if thread already exists
    const { data: existingThreads } = await supabaseAdmin
      .from('dm_threads')
      .select('*')
      .eq('user_a', userA)
      .eq('user_b', userB)
      .limit(1);

    let thread = existingThreads?.[0];

    if (!thread) {
      const { data: created, error: createError } = await supabaseAdmin
        .from('dm_threads')
        .insert({
          user_a: userA,
          user_b: userB,
          last_message_text: null,
          last_message_at: new Date().toISOString(),
          user_a_last_read_at: new Date().toISOString(),
          user_b_last_read_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      if (createError) {
        // If unique constraint collided, fetch existing
        const { data: refetched } = await supabaseAdmin
          .from('dm_threads')
          .select('*')
          .eq('user_a', userA)
          .eq('user_b', userB)
          .single();
        thread = refetched;
      } else {
        thread = created;
      }
    }

    if (!thread) {
      res.status(500).json({ error: 'Failed to initialize DM thread.' });
      return;
    }

    const { data: peerProfile } = await supabaseAdmin
      .from('profiles')
      .select('id, username, full_name, role, program_id, year_of_study, institution_name, lecturer_verified')
      .eq('id', targetUserId)
      .single();

    res.json({
      thread: {
        ...thread,
        peer: sanitizeProfile(peerProfile),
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
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const threadId = req.params.id;
  try {
    const { data: thread } = await supabaseAdmin
      .from('dm_threads')
      .select('id, user_a, user_b')
      .eq('id', threadId)
      .single();

    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied to this conversation thread.' });
      return;
    }

    const { data: messages, error } = await supabaseAdmin
      .from('dm_messages')
      .select('*')
      .eq('thread_id', threadId)
      .order('created_at', { ascending: true })
      .limit(200);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    // Auto mark received messages as read
    const isUserA = thread.user_a === userId;
    const nowIso = new Date().toISOString();
    await Promise.all([
      supabaseAdmin
        .from('dm_messages')
        .update({ read_at: nowIso })
        .eq('thread_id', threadId)
        .eq('recipient_id', userId)
        .is('read_at', null),
      supabaseAdmin
        .from('dm_threads')
        .update(isUserA ? { user_a_last_read_at: nowIso } : { user_b_last_read_at: nowIso })
        .eq('id', threadId),
    ]);

    res.json({ messages: messages || [] });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch messages' });
  }
});

// 4. POST /api/dm/threads/:id/messages - Send message with 429 rate limit & 1-2000 chars guard
router.post('/api/dm/threads/:id/messages', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const threadId = req.params.id;
  const bodyText = typeof req.body.body === 'string' ? req.body.body.trim() : '';

  if (!bodyText || bodyText.length < 1 || bodyText.length > 2000) {
    res.status(400).json({ error: 'Message body must be between 1 and 2,000 characters.' });
    return;
  }

  // Rate limit: max 30 sends per 60s window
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

  try {
    const { data: thread } = await supabaseAdmin
      .from('dm_threads')
      .select('id, user_a, user_b')
      .eq('id', threadId)
      .single();

    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied to this conversation thread.' });
      return;
    }

    const recipientId = thread.user_a === userId ? thread.user_b : thread.user_a;

    // Check blocks
    const { data: blockRows } = await supabaseAdmin
      .from('dm_blocks')
      .select('id')
      .or(
        `and(blocker_id.eq.${userId},blocked_id.eq.${recipientId}),and(blocker_id.eq.${recipientId},blocked_id.eq.${userId})`
      )
      .limit(1);

    if (blockRows && blockRows.length > 0) {
      res.status(403).json({ error: 'Cannot send message: this conversation is blocked.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const isUserA = thread.user_a === userId;

    const { data: message, error: insertError } = await supabaseAdmin
      .from('dm_messages')
      .insert({
        thread_id: threadId,
        sender_id: userId,
        recipient_id: recipientId,
        body: bodyText,
        created_at: nowIso,
      })
      .select('*')
      .single();

    if (insertError) {
      res.status(500).json({ error: insertError.message });
      return;
    }

    // Update thread summary & sender last read
    const snippet = bodyText.length > 80 ? bodyText.slice(0, 77) + '...' : bodyText;
    await supabaseAdmin
      .from('dm_threads')
      .update({
        last_message_text: snippet,
        last_message_at: nowIso,
        updated_at: nowIso,
        ...(isUserA ? { user_a_last_read_at: nowIso } : { user_b_last_read_at: nowIso }),
      })
      .eq('id', threadId);

    res.json({ message });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to send message' });
  }
});

// 5. POST /api/dm/threads/:id/read - Mark thread as read
router.post('/api/dm/threads/:id/read', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const threadId = req.params.id;
  try {
    const { data: thread } = await supabaseAdmin
      .from('dm_threads')
      .select('id, user_a, user_b')
      .eq('id', threadId)
      .single();

    if (!thread || (thread.user_a !== userId && thread.user_b !== userId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const isUserA = thread.user_a === userId;
    const nowIso = new Date().toISOString();

    await Promise.all([
      supabaseAdmin
        .from('dm_messages')
        .update({ read_at: nowIso })
        .eq('thread_id', threadId)
        .eq('recipient_id', userId)
        .is('read_at', null),
      supabaseAdmin
        .from('dm_threads')
        .update(isUserA ? { user_a_last_read_at: nowIso } : { user_b_last_read_at: nowIso })
        .eq('id', threadId),
    ]);

    res.json({ success: true, read_at: nowIso });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to mark thread as read' });
  }
});

// 6. Block & Report User endpoints
router.post('/api/dm/blocks', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const { targetUserId, reason } = req.body as { targetUserId?: string; reason?: string };
  if (!targetUserId || targetUserId === userId) {
    res.status(400).json({ error: 'Valid target user ID required.' });
    return;
  }

  try {
    const { error } = await supabaseAdmin
      .from('dm_blocks')
      .upsert({
        blocker_id: userId,
        blocked_id: targetUserId,
        reason: reason?.trim() || null,
        created_at: new Date().toISOString(),
      });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ success: true, blockedUserId: targetUserId });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to block user' });
  }
});

router.delete('/api/dm/blocks/:targetUserId', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const targetUserId = req.params.targetUserId;
  try {
    const { error } = await supabaseAdmin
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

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
import { dispatchTransactionalNotificationAndPush } from '../lib/notificationsHelper.ts';
import type { SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

const router = express.Router();

const DM_MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const ALLOWED_DM_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);
const ALLOWED_DM_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'heic',
  'heif',
  'pdf',
  'doc',
  'docx',
  'txt',
]);

async function getCallerProfileInfo(
  userId: string
): Promise<{ isAdmin: boolean; displayName: string; role: string }> {
  try {
    let { data, error } = await supabaseAdmin
      .from('profiles')
      .select('role, is_admin, full_name, username')
      .eq('id', userId)
      .maybeSingle();

    if (error && (error.code === '42703' || error.code === 'PGRST204')) {
      const retry = await supabaseAdmin
        .from('profiles')
        .select('role, full_name, username')
        .eq('id', userId)
        .maybeSingle();
      data = retry.data as typeof data;
      error = retry.error;
    }

    if (error || !data) {
      return { isAdmin: false, displayName: 'A scholar', role: 'student' };
    }
    const row = data as {
      role?: string | null;
      is_admin?: boolean | null;
      full_name?: string | null;
      username?: string | null;
    };
    const role = String(row.role ?? '').trim().toLowerCase();
    const isAdmin = role === 'admin' || row.is_admin === true;
    const displayName =
      String(row.full_name ?? '').trim() || String(row.username ?? '').trim() || 'A scholar';
    return { isAdmin, displayName, role: role || 'student' };
  } catch {
    return { isAdmin: false, displayName: 'A scholar', role: 'student' };
  }
}

function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeFileName(name: string): string {
  const base = name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return (base || 'attachment').slice(0, 120);
}

// Lightweight in-memory throttle for DM push/in-app notifications (1 per thread per 2 min)
const dmNotifThrottle = new Map<string, number>();
const DM_NOTIF_THROTTLE_MS = 2 * 60 * 1000;

function shouldSendDmNotification(threadId: string, recipientId: string): boolean {
  const key = `${threadId}:${recipientId}`;
  const now = Date.now();
  const last = dmNotifThrottle.get(key) ?? 0;
  if (now - last < DM_NOTIF_THROTTLE_MS) {
    return false;
  }
  dmNotifThrottle.set(key, now);
  if (dmNotifThrottle.size > 2000) {
    for (const [k, ts] of dmNotifThrottle.entries()) {
      if (now - ts > DM_NOTIF_THROTTLE_MS * 2) dmNotifThrottle.delete(k);
    }
  }
  return true;
}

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
    const { data, error } = await db.rpc('can_direct_message', {
      p_sender_id: userId,
      p_recipient_id: peerId,
    });
    if (!error && typeof data === 'boolean') return data;
  } catch {
    // Fall back to legacy are_peers / direct table check if RPC not yet migrated
  }
  try {
    const { data, error } = await db.rpc('are_peers', {
      p_user_a: userId,
      p_user_b: peerId,
    });
    if (!error && typeof data === 'boolean') return data;
  } catch {
    // Fall back to direct peer_connections / friendships checks
  }
  const [userA, userB] = userId < peerId ? [userId, peerId] : [peerId, userId];
  const [pcRes, fsRes] = await Promise.all([
    supabaseAdmin
      .from('peer_connections')
      .select('id, status')
      .in('status', ['accepted', 'approved'])
      .or(
        `and(requester_id.eq.${userId},addressee_id.eq.${peerId}),and(requester_id.eq.${peerId},addressee_id.eq.${userId})`
      )
      .limit(1),
    supabaseAdmin
      .from('friendships')
      .select('id')
      .eq('user_a', userA)
      .eq('user_b', userB)
      .limit(1),
  ]);

  if (!pcRes.error && (pcRes.data?.length ?? 0) > 0) return true;
  if (!fsRes.error && (fsRes.data?.length ?? 0) > 0) return true;

  if (pcRes.error && !isMissingRelationOrColumnError(pcRes.error)) {
    throw pcRes.error;
  }
  if (fsRes.error && !isMissingRelationOrColumnError(fsRes.error)) {
    throw fsRes.error;
  }
  return false;
}

function isPeerGateDbError(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === 'P0001') return true;
  return /are_peers|accepted peer|friend request/i.test(String(err.message ?? ''));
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

  const caller = await getCallerProfileInfo(userId);
  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    const { threads: threadList, variant, error: threadsError } = await fetchUserDmThreads(
      db,
      userId
    );

    if (threadsError) {
      logSocialDmError('GET /api/social/dm/threads', 'dm_threads', threadsError, authPresent);
      if (isMissingRelationOrColumnError(threadsError)) {
        res.json({ totalUnread: 0, threads: [], callerIsAdmin: caller.isAdmin });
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
      res.json({ totalUnread: 0, threads: [], callerIsAdmin: caller.isAdmin });
      return;
    }

    const peerIds = Array.from(
      new Set(threadList.map((thread) => otherThreadParticipant(thread, userId)))
    ).filter(Boolean);
    const threadIds = threadList.map((thread) => thread.id).filter(Boolean);

    const [profilesRes, msgStats, blocksRes, peersRes, friendshipsRes] = await Promise.all([
      peerIds.length > 0
        ? supabaseAdmin.from('profiles').select('id, full_name, role').in('id', peerIds)
        : Promise.resolve({ data: [], error: null }),
      fetchThreadMessageStats(db, threadIds, userId, threadList, variant),
      db
        .from('dm_blocks')
        .select('blocker_id, blocked_id')
        .or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`),
      db
        .from('peer_connections')
        .select('requester_id, addressee_id')
        .in('status', ['accepted', 'approved'])
        .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`),
      db
        .from('friendships')
        .select('user_a, user_b')
        .or(`user_a.eq.${userId},user_b.eq.${userId}`),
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
    if (friendshipsRes.error && !isMissingRelationOrColumnError(friendshipsRes.error)) {
      logSocialDmError('GET /api/social/dm/threads', 'friendships', friendshipsRes.error, authPresent);
    }

    const acceptedPeerIds = new Set<string>();
    for (const row of (peersRes.data ?? []) as Array<{ requester_id: string; addressee_id: string }>) {
      acceptedPeerIds.add(row.requester_id === userId ? row.addressee_id : row.requester_id);
    }
    for (const row of (friendshipsRes.data ?? []) as Array<{ user_a: string; user_b: string }>) {
      acceptedPeerIds.add(row.user_a === userId ? row.user_b : row.user_a);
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
        isPeer: caller.isAdmin || acceptedPeerIds.has(peerId),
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
      callerIsAdmin: caller.isAdmin,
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

router.post('/api/social/dm/upload', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const rawName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
  const rawType = typeof req.body?.fileType === 'string' ? req.body.fileType.trim().toLowerCase() : '';
  const rawBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';

  if (!rawName || !rawBase64) {
    res.status(400).json({ error: 'Provide fileName and dataBase64.' });
    return;
  }

  const ext = rawName.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_DM_ATTACHMENT_MIMES.has(rawType) && !ALLOWED_DM_EXTENSIONS.has(ext)) {
    res.status(400).json({
      error: 'Unsupported file type. Allowed: images (PNG, JPEG, WebP, GIF, HEIC), PDF, Word (.doc/.docx), and TXT.',
    });
    return;
  }

  const stripped = rawBase64.includes(',') ? rawBase64.slice(rawBase64.indexOf(',') + 1) : rawBase64;
  const buffer = Buffer.from(stripped, 'base64');
  if (!buffer.length) {
    res.status(400).json({ error: 'Uploaded file is empty.' });
    return;
  }
  if (buffer.length > DM_MAX_ATTACHMENT_BYTES) {
    res.status(400).json({ error: 'Attachment exceeds the 8 MB limit.' });
    return;
  }

  const safeName = sanitizeFileName(rawName);
  const objectPath = `${userId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName}`;
  const contentType = rawType || 'application/octet-stream';

  const db = SUPABASE_SERVICE_ROLE_KEY
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  const bucketsToTry = ['social-hub-files', 'dm-attachments'];
  let lastError: string | null = null;
  for (const bucket of bucketsToTry) {
    const uploadRes = await db.storage.from(bucket).upload(objectPath, buffer, {
      contentType,
      upsert: false,
    });
    if (!uploadRes.error) {
      const { data: pubData } = db.storage.from(bucket).getPublicUrl(objectPath);
      if (pubData?.publicUrl) {
        res.status(201).json({
          attachment: {
            url: pubData.publicUrl,
            name: safeName,
            type: contentType,
            size: buffer.length,
          },
        });
        return;
      }
      const { data: signed } = await db.storage.from(bucket).createSignedUrl(objectPath, 60 * 60 * 24 * 30);
      if (signed?.signedUrl) {
        res.status(201).json({
          attachment: {
            url: signed.signedUrl,
            name: safeName,
            type: contentType,
            size: buffer.length,
          },
        });
        return;
      }
    } else {
      lastError = uploadRes.error.message;
    }
  }

  res.status(500).json({
    error: lastError || 'Unable to upload attachment. Ensure the social-hub-files storage bucket exists.',
  });
});

router.post('/api/social/dm/send', async (req: Request, res: Response): Promise<void> => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  const rawAttachment = req.body?.attachment as Record<string, unknown> | undefined;
  let attachment: { url: string; name: string; type: string | null; size: number | null } | null = null;

  if (rawAttachment && typeof rawAttachment === 'object') {
    if (!isValidHttpUrl(rawAttachment.url)) {
      res.status(400).json({ error: 'Attachment URL must be a valid https:// or http:// URL.' });
      return;
    }
    const rawAttachSize = Number(rawAttachment.size);
    attachment = {
      url: rawAttachment.url.trim(),
      name: sanitizeFileName(String(rawAttachment.name ?? 'attachment')),
      type:
        typeof rawAttachment.type === 'string' && rawAttachment.type.trim()
          ? rawAttachment.type.trim().slice(0, 120)
          : null,
      size: Number.isFinite(rawAttachSize) && rawAttachSize >= 0 ? Math.round(rawAttachSize) : null,
    };
  }

  if ((!body && !attachment) || body.length > 2000) {
    res.status(400).json({
      error: 'Provide a message body (up to 2,000 characters) or an attachment.',
    });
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

  // Strictly verify caller role server-side from public.profiles (never trust client flags)
  const caller = await getCallerProfileInfo(userId);
  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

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
      if (!caller.isAdmin && (await hasEitherUserBlocked(db, userId, recipientId))) {
        res.status(403).json({ error: 'This conversation is blocked. Unblock the user to send messages.' });
        return;
      }
      if (!caller.isAdmin && !(await areUsersPeers(db, userId, recipientId))) {
        res.status(403).json({
          error: 'Direct messages require an accepted peer connection',
          code: 'P0001',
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
    if (!caller.isAdmin && (await hasEitherUserBlocked(db, userId, peerId))) {
      res.status(403).json({ error: 'This conversation is blocked. Unblock the user to send messages.' });
      return;
    }
    if (!caller.isAdmin && !(await areUsersPeers(db, userId, peerId))) {
      res.status(403).json({
        error: 'Direct messages require an accepted peer connection',
        code: 'P0001',
      });
      return;
    }

    const { message, error: messageError } = await sendMessageInThread(
      db,
      thread,
      userId,
      peerId,
      body,
      attachment
    );
    if (messageError || !message) {
      logSocialDmError('POST /api/social/dm/send', 'dm_messages', messageError, true);
      const isPeerGate = isPeerGateDbError(messageError);
      const status = isPeerGate || messageError?.code === '42501' ? 403 : 500;
      res.status(status).json({
        error: isPeerGate
          ? 'Direct messages require an accepted peer connection'
          : messageError?.message || 'Direct message insert was rejected by database policy.',
        code: isPeerGate ? 'P0001' : messageError?.code ?? null,
        detail: isPeerGate ? null : messageError?.details ?? null,
        hint: isPeerGate ? null : messageError?.hint ?? null,
      });
      return;
    }

    // Fire-and-forget throttled message notification
    if (shouldSendDmNotification(thread.id, peerId)) {
      const preview = body
        ? body.slice(0, 120)
        : attachment
          ? `Sent an attachment: ${attachment.name}`
          : 'Sent you a direct message.';
      void dispatchTransactionalNotificationAndPush({
        userId: peerId,
        category: 'message',
        title: caller.isAdmin ? `Message from Admin (${caller.displayName})` : `New message from ${caller.displayName}`,
        body: preview,
        linkSection: 'social',
        actionUrl: `/social?tab=inbox&peer=${encodeURIComponent(userId)}`,
        metadata: {
          thread_id: thread.id,
          sender_id: userId,
          sender_name: caller.displayName,
          from_admin: caller.isAdmin,
        },
      });
    }

    res.status(201).json({ message, threadId: thread.id });
  } catch (error) {
    const e = (error ?? {}) as {
      code?: string;
      message?: string;
      details?: string;
      hint?: string;
    };
    logSocialDmError('POST /api/social/dm/send', 'exception', e, true);
    const isPeerGate = isPeerGateDbError(e);
    const status = isPeerGate || e?.code === '42501' ? 403 : 500;
    const realMsg = isPeerGate
      ? 'Direct messages require an accepted peer connection'
      : e?.message || (error instanceof Error ? error.message : String(error)) || 'Direct message failed.';
    res.status(status).json({
      error: realMsg,
      code: isPeerGate ? 'P0001' : e?.code ?? null,
      detail: isPeerGate ? null : e?.details ?? null,
      hint: isPeerGate ? null : e?.hint ?? null,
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

// Authenticated public directory fallback (avoids leaking private fields and bypasses
// broken client-side EXECUTE grants on public.is_admin in profiles RLS policies).
router.get('/api/social/directory', async (req: Request, res: Response) => {
  const userId = await getAuthUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  try {
    const db = supabaseAdmin;
    let query = db
      .from('profiles')
      .select(
        'id, username, full_name, role, institution_id, institution_name, program_id, program_name, year_of_study, qualifications, lecturer_verified, verification_status, avatar_url, is_admin, is_marketplace_player'
      )
      .neq('id', userId)
      .order('full_name', { ascending: true })
      .limit(500);

    let { data, error } = await query;
    if (
      error &&
      (error.code === '42703' ||
        error.code === 'PGRST204' ||
        /is_admin|is_marketplace_player|avatar_url/i.test(error.message ?? ''))
    ) {
      const retry = await db
        .from('profiles')
        .select(
          'id, username, full_name, role, institution_id, institution_name, program_id, program_name, year_of_study, qualifications, lecturer_verified, verification_status'
        )
        .neq('id', userId)
        .order('full_name', { ascending: true })
        .limit(500);
      data = retry.data as typeof data;
      error = retry.error;
    }

    if (error) {
      res.status(500).json({ error: 'Unable to load directory profiles.' });
      return;
    }

    const marketplaceUserIds = new Set<string>();
    const { data: mpRows, error: mpError } = await db
      .from('marketplace_profiles')
      .select('id, is_marketplace_player')
      .eq('is_marketplace_player', true);
    if (!mpError && Array.isArray(mpRows)) {
      for (const row of mpRows as Array<{ id?: string | null }>) {
        if (row.id) marketplaceUserIds.add(String(row.id));
      }
    }

    const profiles = ((data ?? []) as Array<Record<string, unknown>>)
      .filter((row) => Boolean(row?.id) && String(row.id) !== userId)
      .map((row) => ({
        ...row,
        is_marketplace_player:
          row.is_marketplace_player === true || marketplaceUserIds.has(String(row.id)),
      }));

    res.json({ profiles });
  } catch (error) {
    res.status(500).json({
      error: 'Unable to load directory profiles.',
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

export default router;

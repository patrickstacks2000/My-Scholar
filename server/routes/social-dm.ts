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
import { resolveDmCaller } from '../lib/dmCaller.ts';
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

// Caller profile and Admin Portal HMAC token resolution delegated to ../lib/dmCaller.ts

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
  const pcRes = await supabaseAdmin
    .from('peer_connections')
    .select('id, status')
    .in('status', ['accepted', 'approved'])
    .or(
      `and(requester_id.eq.${userId},addressee_id.eq.${peerId}),and(requester_id.eq.${peerId},addressee_id.eq.${userId})`
    )
    .limit(1);

  if (!pcRes.error && (pcRes.data?.length ?? 0) > 0) return true;

  if (pcRes.error) {
    if (!isMissingRelationOrColumnError(pcRes.error)) {
      throw pcRes.error;
    }
    const fsRes = await supabaseAdmin
      .from('friendships')
      .select('id')
      .or(
        `and(requester_id.eq.${userId},addressee_id.eq.${peerId}),and(requester_id.eq.${peerId},addressee_id.eq.${userId})`
      )
      .limit(1);
    if (!fsRes.error && (fsRes.data?.length ?? 0) > 0) return true;
    if (fsRes.error && !isMissingRelationOrColumnError(fsRes.error)) {
      throw fsRes.error;
    }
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

router.get('/api/social/dm/threads', async (req: Request, res: Response): Promise<void> => {
  const authPresent = Boolean(req.headers.authorization?.startsWith('Bearer '));
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const userId = caller.userId;
  if (!isUuid(userId)) {
    res.json({
      totalUnread: 0,
      threads: [],
      callerIsAdmin: caller.isAdmin,
      callerUserId: userId,
    });
    return;
  }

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
        res.json({
          totalUnread: 0,
          threads: [],
          callerIsAdmin: caller.isAdmin,
          callerUserId: userId,
        });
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
      res.json({
        totalUnread: 0,
        threads: [],
        callerIsAdmin: caller.isAdmin,
        callerUserId: userId,
      });
      return;
    }

    const peerIds = Array.from(
      new Set(threadList.map((thread) => otherThreadParticipant(thread, userId)))
    ).filter(Boolean);
    const threadIds = threadList.map((thread) => thread.id).filter(Boolean);

    const [profilesRes, msgStats, blocksRes, peersRes] = await Promise.all([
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
      const peerIsAdmin = String(peer?.role ?? '').trim().toLowerCase() === 'admin';
      return {
        id: thread.id,
        peer: {
          id: peerId,
          fullName: peer?.full_name || 'My Scholar user',
          role: peer?.role || 'student',
          avatarUrl: null as string | null,
        },
        isPeer: caller.isAdmin || peerIsAdmin || acceptedPeerIds.has(peerId),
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
      callerUserId: userId,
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
    const caller = await resolveDmCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const userId = caller.userId;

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

    // Admin can read non-peer threads they participate in, but strict participant check below blocks spying on others
    const db = caller.isAdmin
      ? supabaseAdmin
      : createScopedSupabaseClient(req.headers.authorization);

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
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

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

  const db =
    SUPABASE_SERVICE_ROLE_KEY || caller.isAdmin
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
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (caller.isFallbackProfile) {
    res.status(503).json({
      error:
        'Admin Portal messaging requires SUPABASE_SERVICE_ROLE_KEY on the server, or sign in with your personal admin account.',
    });
    return;
  }
  const userId = caller.userId;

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

  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

  try {
    if (!(await checkRateLimit(req, res, userId, 'social_dm_send', 30, 60))) return;

    let thread;
    let recipientIsAdmin = false;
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
        .select('id, role')
        .eq('id', recipientId)
        .maybeSingle();
      if (recipientError) throw recipientError;
      if (!recipient) {
        res.status(404).json({ error: 'Recipient not found.' });
        return;
      }
      recipientIsAdmin =
        String((recipient as { role?: string | null }).role ?? '').trim().toLowerCase() === 'admin';
      if (!caller.isAdmin && (await hasEitherUserBlocked(db, userId, recipientId))) {
        res.status(403).json({ error: 'This conversation is blocked. Unblock the user to send messages.' });
        return;
      }
      if (!caller.isAdmin && !recipientIsAdmin && !(await areUsersPeers(db, userId, recipientId))) {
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
    if (!caller.isAdmin && !recipientIsAdmin) {
      const { data: peerProfile } = await supabaseAdmin
        .from('profiles')
        .select('id, role')
        .eq('id', peerId)
        .maybeSingle();
      recipientIsAdmin =
        String((peerProfile as { role?: string | null } | null)?.role ?? '').trim().toLowerCase() ===
        'admin';
    }
    if (!caller.isAdmin && (await hasEitherUserBlocked(db, userId, peerId))) {
      res.status(403).json({ error: 'This conversation is blocked. Unblock the user to send messages.' });
      return;
    }
    if (!caller.isAdmin && !recipientIsAdmin && !(await areUsersPeers(db, userId, peerId))) {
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
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;
  const threadId = req.body?.threadId;
  if (!requireUserId(threadId)) {
    res.status(400).json({ error: 'A valid threadId is required.' });
    return;
  }

  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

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
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;
  const { targetUserId, action } = req.body ?? {};
  if (!requireUserId(targetUserId) || targetUserId === userId || !['block', 'unblock'].includes(action)) {
    res.status(400).json({ error: 'A valid targetUserId and block action are required.' });
    return;
  }

  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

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
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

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

  const db = caller.isAdmin
    ? supabaseAdmin
    : createScopedSupabaseClient(req.headers.authorization);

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
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const userId = caller.userId;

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

// ============================================================================
// Social Hub, Study Groups, Study Rooms & Comments Server Proxies
// Allows Admin Portal (HMAC token) & authenticated users to perform all
// Social Hub actions cleanly without client-side PostgREST RLS failures.
// ============================================================================

const ALLOWED_SOCIAL_UPLOAD_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
]);

function getSocialDb(req: Request, isAdmin: boolean): SupabaseClient {
  if (SUPABASE_SERVICE_ROLE_KEY || isAdmin) {
    return supabaseAdmin;
  }
  return createScopedSupabaseClient(req.headers.authorization);
}

router.get('/api/social/posts', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const limitRaw = Number(req.query.limit ?? 25);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.floor(limitRaw))) : 25;
  const beforeCreatedAt =
    typeof req.query.beforeCreatedAt === 'string' && req.query.beforeCreatedAt.trim()
      ? req.query.beforeCreatedAt.trim()
      : null;

  const db = getSocialDb(req, caller.isAdmin);
  try {
    let query = db
      .from('social_posts')
      .select(
        'id, author_id, course_code, group_id, post_type, body, shared_url, contact_handle_or_note, attachment_url, attachment_name, attachment_type, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(limit);
    if (beforeCreatedAt) {
      query = query.lt('created_at', beforeCreatedAt);
    }

    let { data, error } = await query;
    if (error && isMissingRelationOrColumnError(error)) {
      let fbQuery = db
        .from('social_posts')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (beforeCreatedAt) fbQuery = fbQuery.lt('created_at', beforeCreatedAt);
      const fb = await fbQuery;
      data = fb.data as typeof data;
      error = fb.error;
    }

    if (error) {
      res.status(500).json({ error: `Failed to load social feed: ${error.message}` });
      return;
    }

    const rawPosts = (data ?? []) as Array<Record<string, unknown>>;
    const posts = rawPosts.map((p) => ({
      id: String(p.id),
      user_id: String(p.author_id || p.user_id || ''),
      course_code: p.course_code ? String(p.course_code) : null,
      group_id: p.group_id ? String(p.group_id) : null,
      post_type: String(p.post_type || 'discussion'),
      body: String(p.body || ''),
      shared_url: p.shared_url ? String(p.shared_url) : null,
      contact_handle_or_note: p.contact_handle_or_note ? String(p.contact_handle_or_note) : null,
      attachment_url: p.attachment_url ? String(p.attachment_url) : null,
      attachment_name: p.attachment_name ? String(p.attachment_name) : null,
      attachment_type: p.attachment_type ? String(p.attachment_type) : null,
      created_at: p.created_at ? String(p.created_at) : null,
    }));

    const authorIds = Array.from(new Set(posts.map((p) => p.user_id).filter(isUuid)));
    const postIds = Array.from(new Set(posts.map((p) => p.id).filter(Boolean)));

    const [profilesRes, reactionsRes] = await Promise.all([
      authorIds.length > 0
        ? db
            .from('profiles')
            .select('id, username, full_name, role, institution_name, lecturer_verified, verification_status')
            .in('id', authorIds)
        : Promise.resolve({ data: [], error: null }),
      postIds.length > 0
        ? db
            .from('social_post_reactions')
            .select('id, post_id, user_id, reaction_type')
            .in('post_id', postIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const profileMap = new Map(
      ((profilesRes.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
    );
    const reactionsMap = new Map<
      string,
      Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>
    >();
    for (const r of (reactionsRes.data ?? []) as Array<{
      id: string;
      post_id: string;
      user_id: string;
      reaction_type: string;
    }>) {
      const list = reactionsMap.get(r.post_id) ?? [];
      list.push(r);
      reactionsMap.set(r.post_id, list);
    }

    res.json({
      posts: posts.map((post) => ({
        ...post,
        author: profileMap.get(post.user_id) ?? null,
        reactions: reactionsMap.get(post.id) ?? [],
      })),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to load social posts.',
    });
  }
});

router.post('/api/social/posts', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (caller.isFallbackProfile) {
    res.status(503).json({
      error: 'Social writes for Admin Portal require SUPABASE_SERVICE_ROLE_KEY or a personal admin account.',
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (!text || text.length > 4000) {
    res.status(400).json({ error: 'Post content is required (max 4,000 characters).' });
    return;
  }
  const sharedUrl = typeof body.sharedUrl === 'string' && body.sharedUrl.trim() ? body.sharedUrl.trim() : null;
  if (sharedUrl && !isValidHttpUrl(sharedUrl)) {
    res.status(400).json({ error: 'Shared link must be a valid https:// or http:// URL.' });
    return;
  }

  const db = getSocialDb(req, caller.isAdmin);
  try {
    const insertPayload = {
      author_id: caller.userId,
      body: text,
      post_type: typeof body.postType === 'string' && body.postType.trim() ? body.postType.trim() : 'discussion',
      course_code:
        typeof body.courseCode === 'string' && body.courseCode.trim()
          ? body.courseCode.trim().toUpperCase().slice(0, 40)
          : null,
      group_id: typeof body.groupId === 'string' && body.groupId.trim() ? body.groupId.trim() : null,
      shared_url: sharedUrl,
      contact_handle_or_note:
        typeof body.contactHandleOrNote === 'string' && body.contactHandleOrNote.trim()
          ? body.contactHandleOrNote.trim().slice(0, 500)
          : null,
      attachment_url:
        typeof body.attachmentUrl === 'string' && isValidHttpUrl(body.attachmentUrl)
          ? body.attachmentUrl.trim()
          : null,
      attachment_name:
        typeof body.attachmentName === 'string' && body.attachmentName.trim()
          ? body.attachmentName.trim().slice(0, 200)
          : null,
      attachment_type:
        typeof body.attachmentType === 'string' && body.attachmentType.trim()
          ? body.attachmentType.trim().slice(0, 120)
          : null,
    };

    const { data, error } = await db
      .from('social_posts')
      .insert(insertPayload)
      .select(
        'id, author_id, course_code, group_id, post_type, body, shared_url, contact_handle_or_note, attachment_url, attachment_name, attachment_type, created_at'
      )
      .single();

    if (error || !data) {
      res.status(400).json({ error: error?.message || 'Unable to publish social post.' });
      return;
    }

    const raw = data as Record<string, unknown>;
    const { data: authorProfile } = await db
      .from('profiles')
      .select('id, username, full_name, role, institution_name, lecturer_verified, verification_status')
      .eq('id', caller.userId)
      .maybeSingle();

    res.status(201).json({
      post: {
        id: String(raw.id),
        user_id: String(raw.author_id || caller.userId),
        course_code: raw.course_code ? String(raw.course_code) : null,
        group_id: raw.group_id ? String(raw.group_id) : null,
        post_type: String(raw.post_type || 'discussion'),
        body: String(raw.body || text),
        shared_url: raw.shared_url ? String(raw.shared_url) : null,
        contact_handle_or_note: raw.contact_handle_or_note ? String(raw.contact_handle_or_note) : null,
        attachment_url: raw.attachment_url ? String(raw.attachment_url) : null,
        attachment_name: raw.attachment_name ? String(raw.attachment_name) : null,
        attachment_type: raw.attachment_type ? String(raw.attachment_type) : null,
        created_at: raw.created_at ? String(raw.created_at) : new Date().toISOString(),
        reactions: [],
        author: authorProfile ?? null,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to publish social post.',
    });
  }
});

router.post('/api/social/reactions/toggle', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (caller.isFallbackProfile) {
    res.status(503).json({
      error: 'Reactions require SUPABASE_SERVICE_ROLE_KEY or a personal admin account.',
    });
    return;
  }

  const postId = typeof req.body?.postId === 'string' ? req.body.postId.trim() : '';
  const reactionType =
    typeof req.body?.reactionType === 'string' ? req.body.reactionType.trim().slice(0, 40) : '';
  if (!postId || !reactionType) {
    res.status(400).json({ error: 'postId and reactionType are required.' });
    return;
  }

  const db = getSocialDb(req, caller.isAdmin);
  try {
    const { data: existing, error: findErr } = await db
      .from('social_post_reactions')
      .select('id')
      .eq('post_id', postId)
      .eq('user_id', caller.userId)
      .eq('reaction_type', reactionType)
      .maybeSingle();
    if (findErr) {
      res.status(400).json({ error: findErr.message });
      return;
    }

    if (existing) {
      const { error: delErr } = await db.from('social_post_reactions').delete().eq('id', existing.id);
      if (delErr) {
        res.status(400).json({ error: delErr.message });
        return;
      }
    } else {
      const { error: insErr } = await db.from('social_post_reactions').insert({
        post_id: postId,
        user_id: caller.userId,
        reaction_type: reactionType,
      });
      if (insErr) {
        res.status(400).json({ error: insErr.message });
        return;
      }
    }

    const { data: allReactions, error: fetchErr } = await db
      .from('social_post_reactions')
      .select('id, post_id, user_id, reaction_type')
      .eq('post_id', postId);
    if (fetchErr) {
      res.status(400).json({ error: fetchErr.message });
      return;
    }
    res.json({ reactions: allReactions ?? [] });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to toggle reaction.' });
  }
});

router.get('/api/social/comments', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const postId = typeof req.query.postId === 'string' ? req.query.postId.trim() : '';
  if (!postId) {
    res.json({ comments: [] });
    return;
  }

  const db = getSocialDb(req, caller.isAdmin);
  try {
    const { data, error } = await db
      .from('social_comments')
      .select('id, post_id, author_id, body, created_at')
      .eq('post_id', postId)
      .order('created_at', { ascending: true })
      .limit(100);
    if (error) {
      res.status(500).json({ error: `Failed to load comments: ${error.message}` });
      return;
    }

    const rawComments = (data ?? []) as Array<Record<string, unknown>>;
    const authorIds = Array.from(
      new Set(rawComments.map((c) => String(c.author_id || c.user_id || '')).filter(isUuid))
    );
    const { data: profiles } =
      authorIds.length > 0
        ? await db.from('profiles').select('id, username, full_name, role').in('id', authorIds)
        : { data: [] };
    const profileMap = new Map(
      ((profiles ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
    );

    res.json({
      comments: rawComments.map((c) => {
        const uid = String(c.author_id || c.user_id || '');
        return {
          id: String(c.id),
          post_id: String(c.post_id),
          user_id: uid,
          body: String(c.body || ''),
          created_at: c.created_at ? String(c.created_at) : null,
          author: profileMap.get(uid) ?? null,
        };
      }),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load comments.' });
  }
});

router.post('/api/social/comments', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (caller.isFallbackProfile) {
    res.status(503).json({
      error: 'Comments require SUPABASE_SERVICE_ROLE_KEY or a personal admin account.',
    });
    return;
  }

  const postId = typeof req.body?.postId === 'string' ? req.body.postId.trim() : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!postId || !body || body.length > 2000) {
    res.status(400).json({ error: 'postId and a valid comment body are required.' });
    return;
  }

  const db = getSocialDb(req, caller.isAdmin);
  try {
    const { data, error } = await db
      .from('social_comments')
      .insert({
        post_id: postId,
        author_id: caller.userId,
        body,
      })
      .select('id, post_id, author_id, body, created_at')
      .single();
    if (error || !data) {
      res.status(400).json({ error: error?.message || 'Unable to post comment.' });
      return;
    }

    const { data: authorProfile } = await db
      .from('profiles')
      .select('id, username, full_name, role')
      .eq('id', caller.userId)
      .maybeSingle();

    const raw = data as Record<string, unknown>;
    res.status(201).json({
      comment: {
        id: String(raw.id),
        post_id: String(raw.post_id),
        user_id: String(raw.author_id || caller.userId),
        body: String(raw.body || body),
        created_at: raw.created_at ? String(raw.created_at) : new Date().toISOString(),
        author: authorProfile ?? null,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to post comment.' });
  }
});

router.delete('/api/social/comments/:id', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const commentId = String(req.params.id ?? '').trim();
  if (!commentId) {
    res.status(400).json({ error: 'Invalid comment ID.' });
    return;
  }

  const db = getSocialDb(req, caller.isAdmin);
  try {
    const { data: existing } = await db
      .from('social_comments')
      .select('id, author_id')
      .eq('id', commentId)
      .maybeSingle();
    if (!existing) {
      res.status(404).json({ error: 'Comment not found.' });
      return;
    }
    if (!caller.isAdmin && existing.author_id !== caller.userId) {
      res.status(403).json({ error: 'You can only delete your own comments.' });
      return;
    }

    const { error } = await db.from('social_comments').delete().eq('id', commentId);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete comment.' });
  }
});

router.get('/api/social/groups', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const db = getSocialDb(req, caller.isAdmin);
  try {
    const [groupRes, allMembersRes] = await Promise.all([
      db
        .from('study_groups')
        .select('id, name, course_code, description, meeting_link_or_note, created_by, created_at')
        .order('created_at', { ascending: false }),
      db.from('study_group_members').select('id, group_id, user_id, role_in_group, joined_at'),
    ]);

    if (groupRes.error) {
      res.status(500).json({ error: `Failed to load study groups: ${groupRes.error.message}` });
      return;
    }

    const memberCounts = new Map<string, number>();
    const myMemberships = new Map<string, string>();
    for (const m of (allMembersRes.data ?? []) as Array<{
      group_id: string;
      user_id: string;
      role_in_group?: string | null;
    }>) {
      memberCounts.set(m.group_id, (memberCounts.get(m.group_id) ?? 0) + 1);
      if (m.user_id === caller.userId) {
        myMemberships.set(m.group_id, m.role_in_group || 'member');
      }
    }

    const groups = ((groupRes.data ?? []) as Array<Record<string, unknown>>).map((g) => {
      const id = String(g.id);
      const myRole = myMemberships.get(id) ?? null;
      return {
        ...g,
        id,
        member_count: memberCounts.get(id) ?? 1,
        is_member: Boolean(myRole),
        my_role: myRole,
      };
    });

    res.json({ groups });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load study groups.' });
  }
});

router.post('/api/social/groups', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (caller.isFallbackProfile) {
    res.status(503).json({
      error: 'Creating study groups requires SUPABASE_SERVICE_ROLE_KEY or a personal admin account.',
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (!name || name.length > 140) {
    res.status(400).json({ error: 'Study group name is required.' });
    return;
  }
  const normalizedCourseCode = (
    (typeof body.courseCode === 'string' ? body.courseCode.trim() : '') ||
    (typeof body.subject === 'string' ? body.subject.trim() : '') ||
    'GENERAL'
  )
    .toUpperCase()
    .slice(0, 40);

  const db = getSocialDb(req, true);
  try {
    const { data: groupData, error: groupError } = await db
      .from('study_groups')
      .insert({
        name,
        course_code: normalizedCourseCode,
        description,
        meeting_link_or_note:
          typeof body.meetingLinkOrNote === 'string' && body.meetingLinkOrNote.trim()
            ? body.meetingLinkOrNote.trim().slice(0, 500)
            : null,
        created_by: caller.userId,
      })
      .select('id, name, course_code, description, meeting_link_or_note, created_by, created_at')
      .single();

    if (groupError || !groupData) {
      res.status(400).json({ error: groupError?.message || 'Unable to create study group.' });
      return;
    }

    const groupId = String((groupData as { id: string }).id);
    const { error: memberError } = await db.from('study_group_members').upsert(
      {
        group_id: groupId,
        user_id: caller.userId,
        role_in_group: 'host',
      },
      { onConflict: 'group_id,user_id' }
    );
    if (memberError && memberError.code !== '23505') {
      res.status(400).json({ error: memberError.message || 'Unable to register group host.' });
      return;
    }

    res.status(201).json({
      group: {
        ...groupData,
        member_count: 1,
        is_member: true,
        my_role: 'host',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to create study group.' });
  }
});

router.post('/api/social/groups/:id/join', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (caller.isFallbackProfile) {
    res.status(503).json({
      error: 'Joining study groups requires SUPABASE_SERVICE_ROLE_KEY or a personal admin account.',
    });
    return;
  }

  const groupId = String(req.params.id ?? '').trim();
  if (!groupId) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }

  const db = getSocialDb(req, true);
  try {
    const { error } = await db.from('study_group_members').insert({
      group_id: groupId,
      user_id: caller.userId,
      role_in_group: 'member',
    });
    if (error && error.code !== '23505') {
      res.status(400).json({ error: error.message || 'Unable to join study group.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to join study group.' });
  }
});

router.post('/api/social/groups/:id/leave', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const groupId = String(req.params.id ?? '').trim();
  if (!groupId) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }

  const db = getSocialDb(req, true);
  try {
    const { error } = await db
      .from('study_group_members')
      .delete()
      .eq('group_id', groupId)
      .eq('user_id', caller.userId);
    if (error) {
      res.status(400).json({ error: error.message || 'Unable to leave study group.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to leave study group.' });
  }
});

router.get('/api/social/rooms', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const db = getSocialDb(req, caller.isAdmin);
  try {
    let roomsRes = await db
      .from('study_rooms')
      .select(
        'id, host_id, room_name, topic, participants_count, max_participants, status, scheduled_time, created_at, is_demo'
      )
      .in('status', ['live', 'scheduled'])
      .neq('is_demo', true)
      .order('created_at', { ascending: false });

    if (roomsRes.error && isMissingRelationOrColumnError(roomsRes.error)) {
      roomsRes = (await db
        .from('study_rooms')
        .select(
          'id, host_id, room_name, topic, participants_count, max_participants, status, scheduled_time, created_at'
        )
        .in('status', ['live', 'scheduled'])
        .order('created_at', { ascending: false })) as typeof roomsRes;
    }

    const battlesRes = await db
      .from('study_battles')
      .select(
        'id, host_id, title, topic, participants_count, max_participants, status, scheduled_time, created_at, is_demo'
      )
      .in('status', ['live', 'scheduled'])
      .neq('is_demo', true)
      .order('created_at', { ascending: false });

    const roomsMissing = Boolean(roomsRes.error && isMissingRelationOrColumnError(roomsRes.error));
    const battlesMissing = Boolean(battlesRes.error && isMissingRelationOrColumnError(battlesRes.error));
    if (roomsMissing && battlesMissing) {
      res.json({ rooms: [], tableReady: false });
      return;
    }

    const rawRooms: Array<{
      id: string;
      host_id: string;
      room_name: string;
      topic: string;
      participants_count: number;
      max_participants: number;
      status: string;
      scheduled_time: string | null;
      created_at: string;
    }> = [];

    for (const r of (roomsRes.data ?? []) as Array<Record<string, unknown>>) {
      if (r.is_demo === true) continue;
      rawRooms.push({
        id: String(r.id),
        host_id: String(r.host_id),
        room_name: String(r.room_name),
        topic: String(r.topic || 'General Studies'),
        participants_count: Number(r.participants_count) || 1,
        max_participants: Number(r.max_participants) || 10,
        status: String(r.status || 'live'),
        scheduled_time: r.scheduled_time ? String(r.scheduled_time) : null,
        created_at: String(r.created_at),
      });
    }

    const seenIds = new Set(rawRooms.map((r) => r.id));
    for (const b of (battlesRes.data ?? []) as Array<Record<string, unknown>>) {
      if (b.is_demo === true || seenIds.has(String(b.id))) continue;
      rawRooms.push({
        id: String(b.id),
        host_id: String(b.host_id),
        room_name: String(b.title),
        topic: String(b.topic || 'General Studies'),
        participants_count: Number(b.participants_count) || 1,
        max_participants: Number(b.max_participants) || 10,
        status: String(b.status || 'live'),
        scheduled_time: b.scheduled_time ? String(b.scheduled_time) : null,
        created_at: String(b.created_at),
      });
    }

    const hostIds = Array.from(new Set(rawRooms.map((r) => r.host_id).filter(isUuid)));
    const hostMap = new Map<string, string>();
    if (hostIds.length > 0) {
      const { data: hosts } = await db
        .from('profiles')
        .select('id, full_name, username')
        .in('id', hostIds);
      for (const h of (hosts ?? []) as Array<{
        id: string;
        full_name?: string | null;
        username?: string | null;
      }>) {
        hostMap.set(h.id, h.full_name || h.username || 'My Scholar Member');
      }
    }

    res.json({
      tableReady: true,
      rooms: rawRooms
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .map((r) => ({
          ...r,
          host_name: hostMap.get(r.host_id) || 'My Scholar Member',
        })),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load study rooms.' });
  }
});

router.post('/api/social/rooms', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (caller.isFallbackProfile) {
    res.status(503).json({
      error: 'Creating study rooms requires SUPABASE_SERVICE_ROLE_KEY or a personal admin account.',
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const roomName = typeof body.roomName === 'string' ? body.roomName.trim() : '';
  const topic = typeof body.topic === 'string' ? body.topic.trim() : 'General Studies';
  if (!roomName || roomName.length > 120) {
    res.status(400).json({ error: 'Study room name is required.' });
    return;
  }
  const maxParticipants = Math.min(100, Math.max(2, Number(body.maxParticipants) || 10));
  const status = body.status === 'scheduled' ? 'scheduled' : 'live';
  const scheduledTime =
    typeof body.scheduledTime === 'string' && body.scheduledTime.trim() ? body.scheduledTime.trim() : null;

  const db = getSocialDb(req, true);
  try {
    const { data, error } = await db
      .from('study_rooms')
      .insert({
        host_id: caller.userId,
        room_name: roomName,
        topic: topic || 'General Studies',
        max_participants: maxParticipants,
        participants_count: 1,
        status,
        scheduled_time: scheduledTime,
      })
      .select(
        'id, host_id, room_name, topic, participants_count, max_participants, status, scheduled_time, created_at'
      )
      .single();

    if (error || !data) {
      res.status(400).json({ error: error?.message || 'Unable to create study room.' });
      return;
    }

    res.status(201).json({
      room: {
        ...data,
        host_name: caller.displayName || 'MyScholar Administrator',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to create study room.' });
  }
});

router.delete('/api/social/rooms/:id', async (req: Request, res: Response): Promise<void> => {
  const caller = await resolveDmCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const roomId = String(req.params.id ?? '').trim();
  if (!roomId) {
    res.status(400).json({ error: 'Invalid study room ID.' });
    return;
  }

  const db = getSocialDb(req, caller.isAdmin);
  try {
    const { data: existing } = await db
      .from('study_rooms')
      .select('id, host_id')
      .eq('id', roomId)
      .maybeSingle();

    if (!existing) {
      res.status(404).json({ error: 'Study room not found.' });
      return;
    }
    if (!caller.isAdmin && existing.host_id !== caller.userId) {
      res.status(403).json({ error: 'Only the host or an admin can close this study room.' });
      return;
    }

    const { error } = await db.from('study_rooms').delete().eq('id', roomId);
    if (error) {
      res.status(400).json({ error: error.message || 'Unable to close study room.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to close study room.' });
  }
});

router.post(
  '/api/social/upload',
  express.raw({ type: '*/*', limit: '15mb' }),
  async (req: Request, res: Response): Promise<void> => {
    const caller = await resolveDmCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const rawName = String(req.headers['x-file-name'] ?? 'attachment').trim();
    const contentType =
      String(req.headers['content-type'] ?? 'application/octet-stream').split(';')[0].trim().toLowerCase() ||
      'application/octet-stream';
    if (!ALLOWED_SOCIAL_UPLOAD_MIMES.has(contentType)) {
      res.status(400).json({ error: `Unsupported file type "${contentType}".` });
      return;
    }

    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buffer.length === 0 || buffer.length > 15 * 1024 * 1024) {
      res.status(400).json({ error: 'File must be between 1 byte and 15 MB.' });
      return;
    }

    const safeName = sanitizeFileName(rawName);
    const objectPath = `${caller.userId}/${Date.now()}_${safeName}`;
    const db = getSocialDb(req, true);
    const uploadRes = await db.storage.from('social-hub-files').upload(objectPath, buffer, {
      contentType,
      upsert: false,
    });
    if (uploadRes.error) {
      res.status(400).json({ error: uploadRes.error.message });
      return;
    }
    const { data: pubData } = db.storage.from('social-hub-files').getPublicUrl(objectPath);
    res.status(201).json({
      url: pubData?.publicUrl || '',
      name: rawName,
      type: contentType,
    });
  }
);

export default router;

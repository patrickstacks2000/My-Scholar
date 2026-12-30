import type { SupabaseClient } from '@supabase/supabase-js';

export type DmSchemaVariant = 'modern' | 'legacy';

export interface NormalizedDmThread {
  id: string;
  user_a: string;
  user_b: string;
  last_message_text: string | null;
  last_message_at: string | null;
  updated_at: string;
  created_at: string | null;
  schemaVariant: DmSchemaVariant;
}

export interface DmAttachmentPayload {
  url: string;
  name: string;
  type: string | null;
  size: number | null;
}

export interface NormalizedDmMessage {
  id: string;
  thread_id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  attachment_url: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  attachment_size: number | null;
  read_at: string | null;
  created_at: string;
}

export interface PostgrestErrorLike {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}

const MODERN_THREAD_SELECT = 'id, user_a_id, user_b_id, last_message_at, created_at';
const LEGACY_THREAD_SELECT = 'id, user_a, user_b, last_message_text, last_message_at, updated_at';
const MODERN_MESSAGE_SELECT = 'id, thread_id, sender_id, body, sent_at, delivered_at, seen_at';
const MODERN_MESSAGE_SELECT_WITH_ATTACH =
  'id, thread_id, sender_id, body, sent_at, delivered_at, seen_at, attachment_url, attachment_name, attachment_type, attachment_size';
const LEGACY_MESSAGE_SELECT = 'id, thread_id, sender_id, recipient_id, body, read_at, created_at';
const LEGACY_MESSAGE_SELECT_WITH_ATTACH =
  'id, thread_id, sender_id, recipient_id, body, read_at, created_at, attachment_url, attachment_name, attachment_type, attachment_size';

export function isMissingColumnError(err: PostgrestErrorLike | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = (err.message ?? '').toLowerCase();
  return msg.includes('column') && msg.includes('does not exist');
}

export function isMissingRelationOrColumnError(err: PostgrestErrorLike | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    err.code === 'PGRST205' ||
    isMissingColumnError(err)
  );
}

export function truncateSnippet(body: string, maxLength = 80): string {
  if (body.length <= maxLength) return body;
  return `${body.slice(0, Math.max(0, maxLength - 3))}...`;
}

export function otherThreadParticipant(
  thread: { user_a: string; user_b: string },
  userId: string
): string {
  return thread.user_a === userId ? thread.user_b : thread.user_a;
}

export function normalizeDmThreadRow(raw: Record<string, unknown>): NormalizedDmThread {
  const isModern = typeof raw.user_a_id === 'string' || typeof raw.user_b_id === 'string';
  const userA = String(raw.user_a_id ?? raw.user_a ?? '');
  const userB = String(raw.user_b_id ?? raw.user_b ?? '');
  const lastMessageAt =
    typeof raw.last_message_at === 'string' ? raw.last_message_at : null;
  const createdAt = typeof raw.created_at === 'string' ? raw.created_at : null;
  const updatedAt =
    typeof raw.updated_at === 'string'
      ? raw.updated_at
      : lastMessageAt ?? createdAt ?? new Date(0).toISOString();

  return {
    id: String(raw.id ?? ''),
    user_a: userA,
    user_b: userB,
    last_message_text:
      typeof raw.last_message_text === 'string' ? raw.last_message_text : null,
    last_message_at: lastMessageAt,
    updated_at: updatedAt,
    created_at: createdAt,
    schemaVariant: isModern ? 'modern' : 'legacy',
  };
}

export function normalizeDmMessageRow(
  raw: Record<string, unknown>,
  thread?: Pick<NormalizedDmThread, 'user_a' | 'user_b'> | null
): NormalizedDmMessage {
  const senderId = String(raw.sender_id ?? '');
  const fallbackRecipient = thread
    ? thread.user_a === senderId
      ? thread.user_b
      : thread.user_a
    : '';
  const recipientId =
    typeof raw.recipient_id === 'string' && raw.recipient_id
      ? raw.recipient_id
      : fallbackRecipient;
  const readAt =
    typeof raw.read_at === 'string'
      ? raw.read_at
      : typeof raw.seen_at === 'string'
        ? raw.seen_at
        : null;
  const createdAt =
    typeof raw.created_at === 'string'
      ? raw.created_at
      : typeof raw.sent_at === 'string'
        ? raw.sent_at
        : new Date().toISOString();

  const parsedSize = Number(raw.attachment_size);
  return {
    id: String(raw.id ?? ''),
    thread_id: String(raw.thread_id ?? ''),
    sender_id: senderId,
    recipient_id: recipientId,
    body: String(raw.body ?? ''),
    attachment_url:
      typeof raw.attachment_url === 'string' && raw.attachment_url.trim()
        ? raw.attachment_url.trim()
        : null,
    attachment_name:
      typeof raw.attachment_name === 'string' && raw.attachment_name.trim()
        ? raw.attachment_name.trim()
        : null,
    attachment_type:
      typeof raw.attachment_type === 'string' && raw.attachment_type.trim()
        ? raw.attachment_type.trim()
        : null,
    attachment_size: Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : null,
    read_at: readAt,
    created_at: createdAt,
  };
}

export async function fetchUserDmThreads(
  db: SupabaseClient,
  userId: string
): Promise<{
  threads: NormalizedDmThread[];
  variant: DmSchemaVariant;
  error: PostgrestErrorLike | null;
}> {
  const modern = await db
    .from('dm_threads')
    .select(MODERN_THREAD_SELECT)
    .or(`user_a_id.eq.${userId},user_b_id.eq.${userId}`)
    .order('last_message_at', { ascending: false, nullsFirst: false });

  if (!modern.error) {
    const normalized = ((modern.data ?? []) as Record<string, unknown>[])
      .map(normalizeDmThreadRow)
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
    return { threads: normalized, variant: 'modern', error: null };
  }

  if (!isMissingColumnError(modern.error)) {
    return { threads: [], variant: 'modern', error: modern.error };
  }

  const legacy = await db
    .from('dm_threads')
    .select(LEGACY_THREAD_SELECT)
    .or(`user_a.eq.${userId},user_b.eq.${userId}`)
    .order('updated_at', { ascending: false });

  if (legacy.error) {
    return { threads: [], variant: 'legacy', error: legacy.error };
  }

  return {
    threads: ((legacy.data ?? []) as Record<string, unknown>[]).map(normalizeDmThreadRow),
    variant: 'legacy',
    error: null,
  };
}

export async function fetchThreadById(
  db: SupabaseClient,
  threadId: string
): Promise<{ thread: NormalizedDmThread | null; error: PostgrestErrorLike | null }> {
  const modern = await db
    .from('dm_threads')
    .select(MODERN_THREAD_SELECT)
    .eq('id', threadId)
    .maybeSingle();

  if (!modern.error) {
    return {
      thread: modern.data ? normalizeDmThreadRow(modern.data as Record<string, unknown>) : null,
      error: null,
    };
  }

  if (!isMissingColumnError(modern.error)) {
    return { thread: null, error: modern.error };
  }

  const legacy = await db
    .from('dm_threads')
    .select(LEGACY_THREAD_SELECT)
    .eq('id', threadId)
    .maybeSingle();

  if (legacy.error) {
    return { thread: null, error: legacy.error };
  }

  return {
    thread: legacy.data ? normalizeDmThreadRow(legacy.data as Record<string, unknown>) : null,
    error: null,
  };
}

export async function findThreadBetweenUsers(
  db: SupabaseClient,
  userA: string,
  userB: string
): Promise<{ thread: NormalizedDmThread | null; error: PostgrestErrorLike | null }> {
  const modern = await db
    .from('dm_threads')
    .select(MODERN_THREAD_SELECT)
    .or(
      `and(user_a_id.eq.${userA},user_b_id.eq.${userB}),and(user_a_id.eq.${userB},user_b_id.eq.${userA})`
    )
    .limit(1);

  if (!modern.error) {
    const first = (modern.data?.[0] ?? null) as Record<string, unknown> | null;
    return { thread: first ? normalizeDmThreadRow(first) : null, error: null };
  }

  if (!isMissingColumnError(modern.error)) {
    return { thread: null, error: modern.error };
  }

  const legacy = await db
    .from('dm_threads')
    .select(LEGACY_THREAD_SELECT)
    .or(`and(user_a.eq.${userA},user_b.eq.${userB}),and(user_a.eq.${userB},user_b.eq.${userA})`)
    .limit(1);

  if (legacy.error) {
    return { thread: null, error: legacy.error };
  }

  const first = (legacy.data?.[0] ?? null) as Record<string, unknown> | null;
  return { thread: first ? normalizeDmThreadRow(first) : null, error: null };
}

export async function createOrGetThreadBetweenUsers(
  db: SupabaseClient,
  userId: string,
  peerId: string
): Promise<{ thread: NormalizedDmThread | null; error: PostgrestErrorLike | null }> {
  const existing = await findThreadBetweenUsers(db, userId, peerId);
  if (existing.error) return existing;
  if (existing.thread) return existing;

  const [userA, userB] = userId < peerId ? [userId, peerId] : [peerId, userId];
  const now = new Date().toISOString();

  const modernInsert = await db
    .from('dm_threads')
    .insert({
      user_a_id: userA,
      user_b_id: userB,
      last_message_at: now,
    })
    .select(MODERN_THREAD_SELECT)
    .single();

  if (!modernInsert.error && modernInsert.data) {
    return {
      thread: normalizeDmThreadRow(modernInsert.data as Record<string, unknown>),
      error: null,
    };
  }

  if (modernInsert.error && !isMissingColumnError(modernInsert.error)) {
    const raced = await findThreadBetweenUsers(db, userA, userB);
    if (raced.thread) return raced;
    return { thread: null, error: modernInsert.error };
  }

  const legacyInsert = await db
    .from('dm_threads')
    .insert({
      user_a: userA,
      user_b: userB,
      last_message_text: null,
      last_message_at: now,
      user_a_last_read_at: now,
      user_b_last_read_at: now,
    })
    .select(LEGACY_THREAD_SELECT)
    .single();

  if (!legacyInsert.error && legacyInsert.data) {
    return {
      thread: normalizeDmThreadRow(legacyInsert.data as Record<string, unknown>),
      error: null,
    };
  }

  const raced = await findThreadBetweenUsers(db, userA, userB);
  if (raced.thread) return raced;
  return { thread: null, error: legacyInsert.error ?? modernInsert.error };
}

export interface ThreadMessageStats {
  unreadByThread: Map<string, number>;
  lastMessageByThread: Map<string, { body: string; createdAt: string | null }>;
  error: PostgrestErrorLike | null;
}

export async function fetchThreadMessageStats(
  db: SupabaseClient,
  threadIds: string[],
  userId: string,
  threads: NormalizedDmThread[],
  variant: DmSchemaVariant
): Promise<ThreadMessageStats> {
  const unreadByThread = new Map<string, number>();
  const lastMessageByThread = new Map<string, { body: string; createdAt: string | null }>();

  if (threadIds.length === 0) {
    return { unreadByThread, lastMessageByThread, error: null };
  }

  if (variant === 'legacy') {
    for (const t of threads) {
      if (t.last_message_text) {
        lastMessageByThread.set(t.id, {
          body: t.last_message_text,
          createdAt: t.last_message_at,
        });
      }
    }
    const { data, error } = await db
      .from('dm_messages')
      .select('thread_id')
      .in('thread_id', threadIds)
      .eq('recipient_id', userId)
      .is('read_at', null);

    if (!error) {
      for (const row of (data ?? []) as Array<{ thread_id: string }>) {
        unreadByThread.set(row.thread_id, (unreadByThread.get(row.thread_id) ?? 0) + 1);
      }
      return { unreadByThread, lastMessageByThread, error: null };
    }
    if (!isMissingColumnError(error)) {
      return { unreadByThread, lastMessageByThread, error };
    }
  }

  const [unreadRes, recentRes] = await Promise.all([
    db
      .from('dm_messages')
      .select('thread_id')
      .in('thread_id', threadIds)
      .neq('sender_id', userId)
      .is('seen_at', null),
    db
      .from('dm_messages')
      .select('thread_id, body, sent_at')
      .in('thread_id', threadIds)
      .order('sent_at', { ascending: false })
      .limit(Math.max(100, threadIds.length * 10)),
  ]);

  if (!unreadRes.error) {
    for (const row of (unreadRes.data ?? []) as Array<{ thread_id: string }>) {
      unreadByThread.set(row.thread_id, (unreadByThread.get(row.thread_id) ?? 0) + 1);
    }
  }

  if (!recentRes.error) {
    for (const row of (recentRes.data ?? []) as Array<{
      thread_id: string;
      body: string;
      sent_at: string | null;
    }>) {
      if (!lastMessageByThread.has(row.thread_id)) {
        lastMessageByThread.set(row.thread_id, {
          body: truncateSnippet(row.body ?? ''),
          createdAt: row.sent_at ?? null,
        });
      }
    }
  }

  return {
    unreadByThread,
    lastMessageByThread,
    error: unreadRes.error ?? recentRes.error ?? null,
  };
}

export async function fetchThreadMessages(
  db: SupabaseClient,
  thread: NormalizedDmThread,
  options: { limit?: number; before?: string } = {}
): Promise<{ messages: NormalizedDmMessage[]; error: PostgrestErrorLike | null }> {
  const limit = options.limit ?? 40;

  if (thread.schemaVariant === 'modern') {
    for (const selectCols of [MODERN_MESSAGE_SELECT_WITH_ATTACH, MODERN_MESSAGE_SELECT]) {
      let query = db
        .from('dm_messages')
        .select(selectCols)
        .eq('thread_id', thread.id)
        .order('sent_at', { ascending: false })
        .limit(limit);
      if (options.before) {
        query = query.lt('sent_at', options.before);
      }

      const modern = await query;
      if (!modern.error) {
        const normalized = ((modern.data ?? []) as unknown as Record<string, unknown>[])
          .map((row) => normalizeDmMessageRow(row, thread))
          .reverse();
        return { messages: normalized, error: null };
      }
      if (!isMissingColumnError(modern.error)) {
        return { messages: [], error: modern.error };
      }
    }
  }

  let lastLegacyErr: PostgrestErrorLike | null = null;
  for (const selectCols of [LEGACY_MESSAGE_SELECT_WITH_ATTACH, LEGACY_MESSAGE_SELECT]) {
    let legacyQuery = db
      .from('dm_messages')
      .select(selectCols)
      .eq('thread_id', thread.id)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (options.before) {
      legacyQuery = legacyQuery.lt('created_at', options.before);
    }

    const legacy = await legacyQuery;
    if (!legacy.error) {
      const normalized = ((legacy.data ?? []) as unknown as Record<string, unknown>[])
        .map((row) => normalizeDmMessageRow(row, thread))
        .reverse();
      return { messages: normalized, error: null };
    }
    lastLegacyErr = legacy.error;
    if (!isMissingColumnError(legacy.error)) {
      return { messages: [], error: legacy.error };
    }
  }

  return { messages: [], error: lastLegacyErr };
}

export async function sendMessageInThread(
  db: SupabaseClient,
  thread: NormalizedDmThread,
  senderId: string,
  recipientId: string,
  body: string,
  attachment?: DmAttachmentPayload | null
): Promise<{ message: NormalizedDmMessage | null; error: PostgrestErrorLike | null }> {
  const now = new Date().toISOString();
  const hasAttach = Boolean(attachment?.url);
  const attachFields = hasAttach
    ? {
        attachment_url: attachment!.url,
        attachment_name: attachment!.name,
        attachment_type: attachment!.type,
        attachment_size: attachment!.size,
      }
    : {};
  const previewText = body
    ? truncateSnippet(body)
    : hasAttach
      ? `📎 ${truncateSnippet(attachment!.name || 'Attachment', 60)}`
      : '';

  const modernPayload: Record<string, unknown> = {
    thread_id: thread.id,
    sender_id: senderId,
    body,
    ...attachFields,
  };

  if (thread.schemaVariant === 'modern') {
    let modern = await db
      .from('dm_messages')
      .insert(modernPayload)
      .select(hasAttach ? MODERN_MESSAGE_SELECT_WITH_ATTACH : MODERN_MESSAGE_SELECT)
      .single();

    if (hasAttach && modern.error && isMissingColumnError(modern.error)) {
      // Fallback: encode attachment link into message body if attachment columns are not migrated yet
      const fallbackBody = [body, `[Attachment: ${attachment!.name}] ${attachment!.url}`]
        .filter(Boolean)
        .join('\n');
      modern = await db
        .from('dm_messages')
        .insert({
          thread_id: thread.id,
          sender_id: senderId,
          body: fallbackBody,
        })
        .select(MODERN_MESSAGE_SELECT)
        .single();
    }

    if (!modern.error && modern.data) {
      const normalized = normalizeDmMessageRow(modern.data as unknown as Record<string, unknown>, thread);
      await db
        .from('dm_threads')
        .update({ last_message_at: normalized.created_at || now })
        .eq('id', thread.id);
      return { message: normalized, error: null };
    }

    if (modern.error && !isMissingColumnError(modern.error)) {
      return { message: null, error: modern.error };
    }
  }

  const legacyPayload: Record<string, unknown> = {
    thread_id: thread.id,
    sender_id: senderId,
    recipient_id: recipientId,
    body,
    created_at: now,
    ...attachFields,
  };

  let legacy = await db
    .from('dm_messages')
    .insert(legacyPayload)
    .select(hasAttach ? LEGACY_MESSAGE_SELECT_WITH_ATTACH : LEGACY_MESSAGE_SELECT)
    .single();

  if (hasAttach && legacy.error && isMissingColumnError(legacy.error)) {
    const fallbackBody = [body, `[Attachment: ${attachment!.name}] ${attachment!.url}`]
      .filter(Boolean)
      .join('\n');
    legacy = await db
      .from('dm_messages')
      .insert({
        thread_id: thread.id,
        sender_id: senderId,
        recipient_id: recipientId,
        body: fallbackBody,
        created_at: now,
      })
      .select(LEGACY_MESSAGE_SELECT)
      .single();
  }

  if (legacy.error || !legacy.data) {
    return { message: null, error: legacy.error };
  }

  const isUserA = thread.user_a === senderId;
  await db
    .from('dm_threads')
    .update({
      last_message_text: previewText,
      last_message_at: now,
      updated_at: now,
      ...(isUserA ? { user_a_last_read_at: now } : { user_b_last_read_at: now }),
    })
    .eq('id', thread.id);

  return {
    message: normalizeDmMessageRow(legacy.data as unknown as Record<string, unknown>, thread),
    error: null,
  };
}

export async function markThreadMessagesRead(
  db: SupabaseClient,
  thread: NormalizedDmThread,
  userId: string
): Promise<{ readAt: string; error: PostgrestErrorLike | null }> {
  const now = new Date().toISOString();

  if (thread.schemaVariant === 'modern') {
    const { error } = await db
      .from('dm_messages')
      .update({ seen_at: now })
      .eq('thread_id', thread.id)
      .neq('sender_id', userId)
      .is('seen_at', null);

    if (!error) {
      return { readAt: now, error: null };
    }
    if (!isMissingColumnError(error)) {
      return { readAt: now, error };
    }
  }

  const isUserA = thread.user_a === userId;
  const [{ error: messagesError }, { error: threadError }] = await Promise.all([
    db
      .from('dm_messages')
      .update({ read_at: now })
      .eq('thread_id', thread.id)
      .eq('recipient_id', userId)
      .is('read_at', null),
    db
      .from('dm_threads')
      .update(isUserA ? { user_a_last_read_at: now } : { user_b_last_read_at: now })
      .eq('id', thread.id),
  ]);

  return { readAt: now, error: messagesError ?? threadError ?? null };
}

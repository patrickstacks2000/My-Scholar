import { useEffect, useState, useCallback, useRef } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { isQueryableUserUuid, supabase } from '../lib/supabase';
import { usePeerConnectionsStore } from '../stores/usePeerConnectionsStore';

export interface DmThread {
  id: string;
  user_a_id: string;
  user_b_id: string;
  last_message_at: string | null;
  created_at: string;
}

export interface DmMessage {
  id: string;
  client_msg_id?: string;
  thread_id: string;
  sender_id: string;
  body: string;
  sent_at: string;
  delivered_at: string | null;
  seen_at: string | null;
  pending?: boolean;
}

const DM_THREAD_SELECT = 'id, user_a_id, user_b_id, last_message_at, created_at';
const DM_MESSAGE_SELECT = 'id, thread_id, sender_id, body, sent_at, delivered_at, seen_at';

export function useDirectMessages(currentUserId: string | null, peerId: string | null) {
  const isAcceptedPeer = usePeerConnectionsStore((s) => s.isAcceptedPeer);

  const [thread, setThread] = useState<DmThread | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const channelRef = useRef<RealtimeChannel | null>(null);

  const upsertMessage = useCallback((incoming: DmMessage) => {
    setMessages((prev) => {
      const byIdIdx = prev.findIndex((m) => m.id === incoming.id);
      if (byIdIdx !== -1) {
        const next = [...prev];
        next[byIdIdx] = { ...prev[byIdIdx], ...incoming, pending: false };
        return next;
      }

      if (incoming.client_msg_id) {
        const byClientIdx = prev.findIndex(
          (m) => m.client_msg_id && m.client_msg_id === incoming.client_msg_id
        );
        if (byClientIdx !== -1) {
          const next = [...prev];
          next[byClientIdx] = { ...incoming, pending: false };
          return next;
        }
      }

      return [...prev, incoming].sort(
        (a, b) => new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime()
      );
    });
  }, []);

  const ensureThread = useCallback(async (): Promise<DmThread | null> => {
    if (
      !currentUserId ||
      !peerId ||
      !isQueryableUserUuid(currentUserId) ||
      !isQueryableUserUuid(peerId)
    ) {
      return null;
    }
    if (!isAcceptedPeer(peerId)) {
      setError('Direct messages are only available between accepted peers.');
      return null;
    }

    const { data: existing, error: selErr } = await supabase
      .from('dm_threads')
      .select(DM_THREAD_SELECT)
      .or(
        `and(user_a_id.eq.${currentUserId},user_b_id.eq.${peerId}),and(user_a_id.eq.${peerId},user_b_id.eq.${currentUserId})`
      )
      .maybeSingle();

    if (selErr) throw selErr;
    if (existing) return existing as DmThread;

    const { data: created, error: insErr } = await supabase
      .from('dm_threads')
      .insert({ user_a_id: currentUserId, user_b_id: peerId })
      .select(DM_THREAD_SELECT)
      .single();

    if (insErr) throw insErr;
    return created as DmThread;
  }, [currentUserId, peerId, isAcceptedPeer]);

  const loadMessages = useCallback(async (threadId: string) => {
    const { data, error: msgErr } = await supabase
      .from('dm_messages')
      .select(DM_MESSAGE_SELECT)
      .eq('thread_id', threadId)
      .order('sent_at', { ascending: true });

    if (msgErr) throw msgErr;
    setMessages((data ?? []) as DmMessage[]);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      if (!currentUserId || !peerId) {
        setThread(null);
        setMessages([]);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const activeThread = await ensureThread();
        if (!activeThread || cancelled) return;

        setThread(activeThread);
        await loadMessages(activeThread.id);
        if (cancelled) return;

        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) {
          await supabase.realtime.setAuth(session.access_token);
        }
        if (cancelled) return;

        if (channelRef.current) {
          void supabase.removeChannel(channelRef.current);
          channelRef.current = null;
        }

        const ch = supabase
          .channel(`dm:${activeThread.id}`, { config: { private: true } })
          .on('broadcast', { event: 'message' }, (evt) => {
            const payload = evt.payload as DmMessage | undefined;
            if (payload?.thread_id === activeThread.id) {
              upsertMessage(payload);
            }
          })
          .subscribe();

        channelRef.current = ch;
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to open DM thread');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void init();

    return () => {
      cancelled = true;
      if (channelRef.current) {
        void supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, [currentUserId, peerId, ensureThread, loadMessages, upsertMessage]);

  const sendMessage = useCallback(
    async (body: string) => {
      const clean = body.trim();
      if (!currentUserId || !thread || !clean) return;

      const clientMsgId = crypto.randomUUID();
      const optimistic: DmMessage = {
        id: `temp-${clientMsgId}`,
        client_msg_id: clientMsgId,
        thread_id: thread.id,
        sender_id: currentUserId,
        body: clean,
        sent_at: new Date().toISOString(),
        delivered_at: null,
        seen_at: null,
        pending: true,
      };

      upsertMessage(optimistic);

      try {
        const { data: saved, error: insErr } = await supabase
          .from('dm_messages')
          .insert({
            thread_id: thread.id,
            sender_id: currentUserId,
            body: clean,
          })
          .select(DM_MESSAGE_SELECT)
          .single();

        if (insErr) throw insErr;

        await supabase
          .from('dm_threads')
          .update({ last_message_at: saved.sent_at })
          .eq('id', thread.id);

        const finalized: DmMessage = { ...(saved as DmMessage), client_msg_id: clientMsgId };
        upsertMessage(finalized);

        await channelRef.current?.send({
          type: 'broadcast',
          event: 'message',
          payload: finalized,
        });
      } catch (err) {
        setMessages((prev) => prev.filter((m) => m.client_msg_id !== clientMsgId));
        setError(err instanceof Error ? err.message : 'Failed to send message');
      }
    },
    [currentUserId, thread, upsertMessage]
  );

  return { thread, messages, loading, error, sendMessage };
}

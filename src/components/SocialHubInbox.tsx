import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCheck,
  Flag,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react';
import { InitialsAvatar } from './InitialsAvatar';
import type { PeerRelationshipStatus } from '../utils/fileTypes';

interface SocialHubInboxProps {
  currentUserId: string;
  getAccessToken: () => Promise<string | null>;
  initialRecipientId?: string;
  peerStatusByUserId?: Record<string, PeerRelationshipStatus>;
  onSendPeerRequest?: (targetUserId: string) => Promise<void> | void;
  onUnreadChange?: (count: number) => void;
}

interface DmPeer {
  id: string;
  fullName: string;
  role: string;
  avatarUrl: string | null;
}

interface DmThread {
  id: string;
  peer: DmPeer;
  isPeer?: boolean;
  isBlocked: boolean;
  blockedByMe: boolean;
  blockedYou: boolean;
  lastMessage: { body: string; createdAt: string | null } | null;
  unreadCount: number;
  updatedAt: string;
}

interface DmMessage {
  id: string;
  thread_id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

interface ApiErrorBody {
  error?: string;
  message?: string;
  retryAfterSeconds?: number;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as T & ApiErrorBody;
  if (!response.ok) {
    const error = new Error(payload.error || payload.message || 'The request could not be completed.');
    Object.assign(error, {
      status: response.status,
      retryAfterSeconds:
        Number(response.headers.get('Retry-After')) || payload.retryAfterSeconds || 0,
    });
    throw error;
  }
  return payload;
}

export function SocialHubInbox({
  currentUserId,
  getAccessToken,
  initialRecipientId,
  peerStatusByUserId,
  onSendPeerRequest,
  onUnreadChange,
}: SocialHubInboxProps) {
  const [requestingPeer, setRequestingPeer] = useState(false);
  const [threads, setThreads] = useState<DmThread[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [pendingRecipientId, setPendingRecipientId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [composerBody, setComposerBody] = useState('');
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [reporting, setReporting] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const selectedThreadIdRef = useRef<string | null>(null);
  const unreadByThreadRef = useRef<Map<string, number>>(new Map());
  const totalUnreadRef = useRef(totalUnread);
  selectedThreadIdRef.current = selectedThreadId;
  unreadByThreadRef.current = new Map(threads.map((thread) => [thread.id, thread.unreadCount]));
  totalUnreadRef.current = totalUnread;
  const selectedThread = useMemo(
    () => threads.find((thread) => thread.id === selectedThreadId) ?? null,
    [threads, selectedThreadId]
  );
  const activePeerId = selectedThread?.peer.id ?? pendingRecipientId ?? null;
  const activePeerStatus: PeerRelationshipStatus = activePeerId
    ? peerStatusByUserId?.[activePeerId] ?? (selectedThread?.isPeer ? 'accepted' : 'none')
    : 'none';
  const canSendDm = Boolean(activePeerId && activePeerStatus === 'accepted' && !selectedThread?.isBlocked);

  const apiRequest = useCallback(
    async <T,>(url: string, init: RequestInit = {}): Promise<T> => {
      const token = await getAccessToken();
      if (!token) throw new Error('Your session has expired. Sign in again to use Direct Inbox.');
      const response = await fetch(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
      });
      return parseResponse<T>(response);
    },
    [getAccessToken]
  );

  const loadThreads = useCallback(
    async (selectId?: string) => {
      setLoadingThreads(true);
      try {
        const data = await apiRequest<{ totalUnread: number; threads: DmThread[] }>(
          '/api/social/dm/threads'
        );
        const rows = Array.isArray(data.threads) ? data.threads : [];
        const unread = Number(data.totalUnread) || 0;
        setThreads(rows);
        setTotalUnread(unread);
        totalUnreadRef.current = unread;
        onUnreadChange?.(unread);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('myscholar:dm-unread-updated', { detail: { totalUnread: unread } })
          );
        }

        if (selectId && rows.some((thread) => thread.id === selectId)) {
          setSelectedThreadId(selectId);
        } else if (initialRecipientId) {
          const existing = rows.find((thread) => thread.peer.id === initialRecipientId);
          if (existing) setSelectedThreadId(existing.id);
          else setPendingRecipientId(initialRecipientId);
        } else if (!selectedThreadIdRef.current && rows.length) {
          setSelectedThreadId(rows[0].id);
        }
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Unable to load Direct Inbox.');
      } finally {
        setLoadingThreads(false);
      }
    },
    [apiRequest, initialRecipientId, onUnreadChange]
  );

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (!initialRecipientId) return;
    const existing = threads.find((thread) => thread.peer.id === initialRecipientId);
    if (existing) {
      setSelectedThreadId(existing.id);
      setPendingRecipientId(null);
    } else {
      setSelectedThreadId(null);
      setPendingRecipientId(initialRecipientId);
    }
  }, [initialRecipientId, threads]);

  const loadMessages = useCallback(
    async (threadId: string, markRead: boolean) => {
      setLoadingMessages(true);
      try {
        const data = await apiRequest<{ messages: DmMessage[] }>(
          `/api/social/dm/messages/${encodeURIComponent(threadId)}?limit=40`
        );
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        if (markRead) {
          await apiRequest('/api/social/dm/read', {
            method: 'POST',
            body: JSON.stringify({ threadId }),
          });
          setThreads((current) =>
            current.map((thread) =>
              thread.id === threadId ? { ...thread, unreadCount: 0 } : thread
            )
          );
          const threadUnread = unreadByThreadRef.current.get(threadId) ?? 0;
          const nextUnread = Math.max(0, totalUnreadRef.current - threadUnread);
          totalUnreadRef.current = nextUnread;
          setTotalUnread(nextUnread);
          onUnreadChange?.(nextUnread);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('myscholar:dm-unread-updated', { detail: { totalUnread: nextUnread } })
            );
          }
        }
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Unable to load this conversation.');
      } finally {
        setLoadingMessages(false);
      }
    },
    [apiRequest, onUnreadChange]
  );

  useEffect(() => {
    if (!selectedThreadId) {
      setMessages([]);
      return;
    }
    void loadMessages(selectedThreadId, true);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadMessages(selectedThreadId, false);
    }, 10000);
    return () => window.clearInterval(intervalId);
  }, [loadMessages, selectedThreadId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (retrySeconds <= 0) return;
    const timerId = window.setInterval(() => {
      setRetrySeconds((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [retrySeconds > 0]);

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    const body = composerBody.trim();
    if (!body || body.length > 2000 || sending || retrySeconds > 0) return;
    setSending(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const data = await apiRequest<{ message: DmMessage; threadId: string }>(
        '/api/social/dm/send',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedThreadId ? { threadId: selectedThreadId } : { recipientId: pendingRecipientId }),
            body,
          }),
        }
      );
      setComposerBody('');
      setPendingRecipientId(null);
      setSelectedThreadId(data.threadId);
      await loadThreads(data.threadId);
    } catch (error) {
      const requestError = error as Error & { status?: number; retryAfterSeconds?: number };
      if (requestError.status === 429) {
        setRetrySeconds(Math.max(1, requestError.retryAfterSeconds || 1));
      } else if (requestError.status === 403) {
        setErrorMessage(
          requestError.message ||
            'You must be accepted peers to send direct messages.'
        );
        await loadThreads();
      } else {
        setErrorMessage(requestError.message || 'Unable to send your message.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleBlockToggle = async () => {
    if (!selectedThread || actionBusy) return;
    const action = selectedThread.blockedByMe ? 'unblock' : 'block';
    setActionBusy(true);
    setErrorMessage(null);
    try {
      await apiRequest('/api/social/dm/block', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: selectedThread.peer.id, action }),
      });
      setThreads((current) =>
        current.map((thread) =>
          thread.id === selectedThread.id
            ? {
                ...thread,
                blockedByMe: action === 'block',
                isBlocked: action === 'block' || thread.blockedYou,
              }
            : thread
        )
      );
      setNoticeMessage(action === 'block' ? 'This user is blocked.' : 'This user is unblocked.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to update block settings.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedThread || reporting) return;
    const reason = reportReason.trim();
    if (reason.length < 3 || reason.length > 500) return;

    setReporting(true);
    setErrorMessage(null);
    try {
      await apiRequest('/api/social/dm/report', {
        method: 'POST',
        body: JSON.stringify({ threadId: selectedThread.id, reason }),
      });
      setReportOpen(false);
      setReportReason('');
      setNoticeMessage('Report submitted. Thank you for helping keep My Scholar safe.');

      if (alsoBlock && !selectedThread.blockedByMe) {
        try {
          await apiRequest('/api/social/dm/block', {
            method: 'POST',
            body: JSON.stringify({ targetUserId: selectedThread.peer.id, action: 'block' }),
          });
          setThreads((current) =>
            current.map((thread) =>
              thread.id === selectedThread.id
                ? { ...thread, isBlocked: true, blockedByMe: true }
                : thread
            )
          );
        } catch {
          setErrorMessage('Your report was submitted, but we could not block this user. Please try blocking them separately.');
        }
      }
      setAlsoBlock(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to submit your report.');
    } finally {
      setReporting(false);
    }
  };

  const chooseThread = (thread: DmThread) => {
    setSelectedThreadId(thread.id);
    setPendingRecipientId(null);
    setErrorMessage(null);
  };

  const selectedPeerName = selectedThread?.peer.fullName || 'New conversation';

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <MessageSquare className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
            Direct Inbox
            {totalUnread > 0 && (
              <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
                {totalUnread}
              </span>
            )}
          </h2>
          <p className="mt-1 text-xs text-slate-500">Private text messages with My Scholar peers.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadThreads(selectedThreadId ?? undefined)}
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          aria-label="Refresh conversations"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      {(errorMessage || noticeMessage) && (
        <div
          className={`flex items-center justify-between gap-3 border-b px-4 py-2.5 text-xs ${
            errorMessage
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
          role={errorMessage ? 'alert' : 'status'}
        >
          <span className="flex items-center gap-2">
            {errorMessage ? <AlertCircle className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
            {errorMessage || noticeMessage}
          </span>
          <button
            type="button"
            onClick={() => {
              setErrorMessage(null);
              setNoticeMessage(null);
            }}
            aria-label="Dismiss message"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="grid min-h-[520px] md:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="border-b border-slate-200 md:border-b-0 md:border-r">
          <div className="border-b border-slate-100 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Conversations
          </div>
          {loadingThreads && !threads.length ? (
            <div className="flex items-center justify-center gap-2 p-8 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading inbox
            </div>
          ) : threads.length ? (
            <div className="max-h-[520px] overflow-y-auto">
              {threads.map((thread) => (
                <button
                  type="button"
                  key={thread.id}
                  onClick={() => chooseThread(thread)}
                  className={`flex w-full items-start gap-3 border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50 ${
                    thread.id === selectedThreadId ? 'bg-blue-50/70' : ''
                  }`}
                >
                  <InitialsAvatar
                    name={thread.peer.fullName}
                    id={thread.peer.id}
                    avatarUrl={thread.peer.avatarUrl}
                    size="md"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-slate-900">{thread.peer.fullName}</span>
                      {thread.unreadCount > 0 && (
                        <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {thread.unreadCount}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] capitalize text-slate-500">
                      {thread.peer.role.replace(/_/g, ' ')}
                    </span>
                    <span className="mt-1 block truncate text-xs text-slate-500">
                      {thread.isBlocked ? 'Blocked conversation' : thread.lastMessage?.body || 'No messages yet'}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              {pendingRecipientId ? 'Start your conversation below.' : 'No conversations yet. Message a peer from the directory.'}
            </div>
          )}
        </aside>

        <div className="flex min-h-[520px] min-w-0 flex-col">
          {selectedThread || pendingRecipientId ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  {selectedThread ? (
                    <InitialsAvatar
                      name={selectedThread.peer.fullName}
                      id={selectedThread.peer.id}
                      avatarUrl={selectedThread.peer.avatarUrl}
                      size="md"
                    />
                  ) : <UserRound className="h-9 w-9 rounded-full bg-slate-100 p-2 text-slate-500" />}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-900">{selectedPeerName}</div>
                    <div className="text-[11px] capitalize text-slate-500">
                      {selectedThread?.peer.role.replace(/_/g, ' ') || 'My Scholar peer'}
                    </div>
                  </div>
                </div>
                {selectedThread && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setReportOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                    >
                      <Flag className="h-3.5 w-3.5" /> Report
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBlockToggle()}
                      disabled={actionBusy || (selectedThread.blockedYou && !selectedThread.blockedByMe)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                      {selectedThread.blockedByMe ? 'Unblock user' : 'Block user'}
                    </button>
                  </div>
                )}
              </div>

              {selectedThread?.blockedYou && !selectedThread.blockedByMe && (
                <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                  This user has blocked messages in this conversation.
                </div>
              )}
              {selectedThread?.blockedByMe && (
                <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                  You blocked this user. Unblock them to send messages.
                </div>
              )}

              <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-4">
                {loadingMessages && !messages.length && (
                  <div className="flex justify-center py-10 text-xs text-slate-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading messages
                  </div>
                )}
                {!messages.length && !loadingMessages && (
                  <div className="py-12 text-center text-xs text-slate-500">Send a message to start the conversation.</div>
                )}
                {messages.map((message) => {
                  const ownMessage = message.sender_id === currentUserId;
                  return (
                    <div key={message.id} className={`flex ${ownMessage ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${
                          ownMessage
                            ? 'rounded-br-md bg-[#1E3A5F] text-white'
                            : 'rounded-bl-md border border-slate-200 bg-white text-slate-800'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{message.body}</p>
                        <div className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${ownMessage ? 'text-blue-100' : 'text-slate-400'}`}>
                          <time dateTime={message.created_at}>
                            {new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </time>
                          {ownMessage && (message.read_at ? <CheckCheck className="h-3 w-3" /> : <Check className="h-3 w-3" />)}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {activePeerId && activePeerStatus !== 'accepted' ? (
                <div className="border-t border-amber-200 bg-amber-50 px-4 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-amber-950">
                    {activePeerStatus === 'pending_sent'
                      ? 'Peer request pending. You can send direct messages once accepted.'
                      : activePeerStatus === 'pending_received'
                        ? 'Accept this peer request in Peer & Lecturer Directory to unlock messaging.'
                        : 'Direct messages are limited to accepted peers. Send a peer request to message.'}
                  </div>
                  {activePeerStatus === 'none' && onSendPeerRequest && (
                    <button
                      type="button"
                      disabled={requestingPeer}
                      onClick={async () => {
                        setRequestingPeer(true);
                        setErrorMessage(null);
                        try {
                          await onSendPeerRequest(activePeerId);
                          setNoticeMessage('Peer request sent. Messaging unlocks once accepted.');
                        } catch (err) {
                          setErrorMessage(
                            err instanceof Error ? err.message : 'Unable to send peer request.'
                          );
                        } finally {
                          setRequestingPeer(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#162C49] disabled:opacity-60"
                    >
                      {requestingPeer ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Send Peer Request to message</span>
                    </button>
                  )}
                </div>
              ) : (
                <form onSubmit={handleSend} className="border-t border-slate-200 bg-white p-3">
                  {retrySeconds > 0 && (
                    <p className="mb-2 text-xs text-amber-700">Please wait {retrySeconds}s before sending another message.</p>
                  )}
                  <div className="flex items-end gap-2">
                    <textarea
                      value={composerBody}
                      onChange={(event) => setComposerBody(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                      rows={2}
                      maxLength={2000}
                      disabled={!canSendDm || sending || retrySeconds > 0}
                      placeholder={selectedThread?.isBlocked ? 'Messaging is blocked' : 'Write a message…'}
                      className="min-h-11 flex-1 resize-y rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#1E3A5F] disabled:bg-slate-100"
                      aria-label="Message"
                    />
                    <button
                      type="submit"
                      disabled={!composerBody.trim() || composerBody.trim().length > 2000 || sending || retrySeconds > 0 || !canSendDm}
                      className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white hover:bg-[#162C49] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Send
                  </button>
                </div>
                <p className="mt-1.5 text-right text-[10px] text-slate-400">{composerBody.trim().length}/2000</p>
              </form>
              )}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <MessageSquare className="h-10 w-10 text-slate-300" />
              <p className="mt-3 text-sm font-medium text-slate-700">Select a conversation</p>
              <p className="mt-1 max-w-xs text-xs text-slate-500">Your messages are private and only visible to the participants.</p>
            </div>
          )}
        </div>
      </div>

      {reportOpen && selectedThread && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="dm-report-title"
            onSubmit={handleReport}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="dm-report-title" className="text-base font-semibold text-slate-900">Report this conversation</h3>
                <p className="mt-1 text-xs text-slate-500">Tell us why this message thread should be reviewed.</p>
              </div>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="Close report dialog">
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>
            <label className="block text-xs font-medium text-slate-700" htmlFor="dm-report-reason">Reason (3–500 characters)</label>
            <textarea
              id="dm-report-reason"
              value={reportReason}
              onChange={(event) => setReportReason(event.target.value)}
              rows={4}
              maxLength={500}
              required
              minLength={3}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#1E3A5F]"
            />
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={alsoBlock} onChange={(event) => setAlsoBlock(event.target.checked)} />
              Also block this user
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReportOpen(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700">
                Cancel
              </button>
              <button
                type="submit"
                disabled={reporting || reportReason.trim().length < 3}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {reporting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Submit report
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

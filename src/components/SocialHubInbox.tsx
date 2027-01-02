import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  Flag,
  Loader2,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react';
import { InitialsAvatar } from './InitialsAvatar';
import { ADMIN_SESSION_PROFILE_ID, getSupabaseUserAccessToken, supabase } from '../lib/supabase';
import { APP_RESUME_EVENT } from '../lib/nativeLifecycle';
import { useIosKeyboardOffset } from '../hooks/useIosKeyboardOffset';
import type { PeerRelationshipStatus } from '../utils/fileTypes';
import {
  FRIEND_REQUEST_DM_REQUIRED_MESSAGE,
  formatDmSendError,
  formatFileSize,
  isDmPeerAllowed,
  isPeerGateError,
  validateSocialAttachment,
} from '../utils/social';
import { extractAttachment, stripLegacyAttachmentText } from '../utils/chatAttachments';
import { ChatAttachmentView } from './social/ChatAttachmentView';

interface SocialHubInboxProps {
  currentUserId: string;
  isAdmin?: boolean;
  getAccessToken: () => Promise<string | null>;
  initialRecipientId?: string;
  peerStatusByUserId?: Record<string, PeerRelationshipStatus>;
  recipientProfilesById?: Record<string, { fullName: string; role: string; avatarUrl: string | null }>;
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

interface DmAttachment {
  url: string;
  name: string;
  type: string | null;
  size: number | null;
}

interface DmMessage {
  id: string;
  thread_id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  attachment_url?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
  attachment_size?: number | null;
  read_at: string | null;
  created_at: string;
}

interface ApiErrorBody {
  error?: string;
  message?: string;
  code?: string | null;
  detail?: string | null;
  hint?: string | null;
  retryAfterSeconds?: number;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as T & ApiErrorBody;
  if (!response.ok) {
    const parts = [
      payload.error || payload.message || `Request failed (HTTP ${response.status})`,
      payload.code ? `[${payload.code}]` : null,
      payload.detail && payload.detail !== payload.error ? payload.detail : null,
    ].filter(Boolean);
    const error = new Error(parts.join(' '));
    Object.assign(error, {
      status: response.status,
      code: payload.code ?? null,
      detail: payload.detail ?? null,
      retryAfterSeconds:
        Number(response.headers.get('Retry-After')) || payload.retryAfterSeconds || 0,
    });
    throw error;
  }
  return payload;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export function SocialHubInbox({
  currentUserId,
  isAdmin = false,
  getAccessToken,
  initialRecipientId,
  peerStatusByUserId,
  recipientProfilesById,
  onSendPeerRequest,
  onUnreadChange,
}: SocialHubInboxProps) {
  const keyboardOffset = useIosKeyboardOffset();
  const [threads, setThreads] = useState<DmThread[]>([]);
  const [serverCallerIsAdmin, setServerCallerIsAdmin] = useState(false);
  const [serverCallerUserId, setServerCallerUserId] = useState<string | null>(null);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [totalUnread, setTotalUnread] = useState(0);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [pendingRecipientId, setPendingRecipientId] = useState<string | null>(null);
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [composerBody, setComposerBody] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [requestSending, setRequestSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [reporting, setReporting] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedThreadIdRef = useRef<string | null>(null);
  const unreadByThreadRef = useRef<Map<string, number>>(new Map());
  const totalUnreadRef = useRef(totalUnread);
  selectedThreadIdRef.current = selectedThreadId;
  unreadByThreadRef.current = new Map(threads.map((thread) => [thread.id, thread.unreadCount]));
  totalUnreadRef.current = totalUnread;

  // Admin UX flag (actual bypass is strictly verified server-side; threads remain strictly participant-scoped)
  const effectiveIsAdmin = isAdmin || serverCallerIsAdmin;
  const effectiveUserId = serverCallerUserId || currentUserId;

  const selectedThread = useMemo(
    () => threads.find((thread) => thread.id === selectedThreadId) ?? null,
    [threads, selectedThreadId]
  );
  const activePeerId = selectedThread?.peer.id ?? pendingRecipientId ?? null;
  const activePeerStatus: PeerRelationshipStatus | undefined = activePeerId
    ? peerStatusByUserId?.[activePeerId]
    : undefined;
  const activePeerRole =
    selectedThread?.peer.role ??
    (activePeerId ? recipientProfilesById?.[activePeerId]?.role : undefined);
  const isPeerAllowedForDm = Boolean(
    activePeerId &&
      isDmPeerAllowed({
        peerStatus: activePeerStatus,
        threadIsPeer: selectedThread?.isPeer,
        isBlocked: selectedThread?.isBlocked,
        isAdmin: effectiveIsAdmin,
        peerRole: activePeerRole,
      })
  );
  const canSendDm = Boolean(
    activePeerId && (effectiveIsAdmin || (!selectedThread?.isBlocked && isPeerAllowedForDm))
  );

  const apiRequest = useCallback(
    async <T,>(url: string, init: RequestInit = {}): Promise<T> => {
      const token =
        currentUserId === ADMIN_SESSION_PROFILE_ID
          ? (await getAccessToken()) ?? (await getSupabaseUserAccessToken())
          : (await getSupabaseUserAccessToken()) ?? (await getAccessToken());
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
    [currentUserId, getAccessToken]
  );

  const loadThreads = useCallback(
    async (selectId?: string) => {
      setLoadingThreads(true);
      try {
        const data = await apiRequest<{
          totalUnread: number;
          threads: DmThread[];
          callerIsAdmin?: boolean;
          callerUserId?: string;
        }>('/api/social/dm/threads');
        const rows = Array.isArray(data.threads) ? data.threads : [];
        const unread = Number(data.totalUnread) || 0;
        if (typeof data.callerIsAdmin === 'boolean') {
          setServerCallerIsAdmin(data.callerIsAdmin);
        }
        if (typeof data.callerUserId === 'string' && data.callerUserId.trim()) {
          setServerCallerUserId(data.callerUserId.trim());
        }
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
          setMobileShowChat(true);
        } else if (!selectedThreadIdRef.current && rows.length && typeof window !== 'undefined' && window.innerWidth >= 768) {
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
    setMobileShowChat(true);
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
    const handleResume = () => {
      void loadThreads(selectedThreadId);
      void loadMessages(selectedThreadId, false);
    };
    window.addEventListener(APP_RESUME_EVENT, handleResume);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener(APP_RESUME_EVENT, handleResume);
    };
  }, [loadMessages, loadThreads, selectedThreadId]);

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

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setErrorMessage('Attachment exceeds the 8 MB DM upload limit.');
      return;
    }
    const validation = validateSocialAttachment(file);
    if (!validation.ok) {
      setErrorMessage(validation.error || 'Unsupported file type.');
      return;
    }
    setErrorMessage(null);
    setPendingFile(file);
  };

  const uploadPendingFile = async (file: File): Promise<DmAttachment> => {
    setUploadingFile(true);
    try {
      const dataBase64 = await fileToBase64(file);
      try {
        const res = await apiRequest<{ attachment: DmAttachment }>('/api/social/dm/upload', {
          method: 'POST',
          body: JSON.stringify({
            fileName: file.name,
            fileType: file.type || 'application/octet-stream',
            dataBase64,
          }),
        });
        return res.attachment;
      } catch (serverErr) {
        // Fallback: direct authenticated upload to Supabase Storage bucket if server lacks service role
        const cleanName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
        const path = `${effectiveUserId}/${Date.now()}-${cleanName}`;
        for (const bucket of ['social-hub-files', 'dm-attachments']) {
          const { error: upErr } = await supabase.storage.from(bucket).upload(path, file, {
            contentType: file.type || 'application/octet-stream',
            upsert: false,
          });
          if (!upErr) {
            const { data: pub } = supabase.storage.from(bucket).getPublicUrl(path);
            if (pub?.publicUrl) {
              return {
                url: pub.publicUrl,
                name: cleanName,
                type: file.type || null,
                size: file.size,
              };
            }
          }
        }
        throw serverErr;
      }
    } finally {
      setUploadingFile(false);
    }
  };

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    const body = composerBody.trim();
    if (!canSendDm) {
      setErrorMessage(FRIEND_REQUEST_DM_REQUIRED_MESSAGE);
      return;
    }
    if ((!body && !pendingFile) || body.length > 2000 || sending || uploadingFile || retrySeconds > 0) return;

    setSending(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      let uploadedAttachment: DmAttachment | null = null;
      if (pendingFile) {
        uploadedAttachment = await uploadPendingFile(pendingFile);
      }

      const data = await apiRequest<{ message: DmMessage; threadId: string }>(
        '/api/social/dm/send',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedThreadId ? { threadId: selectedThreadId } : { recipientId: pendingRecipientId }),
            body,
            ...(uploadedAttachment ? { attachment: uploadedAttachment } : {}),
          }),
        }
      );
      setComposerBody('');
      setPendingFile(null);
      setPendingRecipientId(null);
      setSelectedThreadId(data.threadId);
      setMobileShowChat(true);
      await loadThreads(data.threadId);
      await loadMessages(data.threadId, false);
    } catch (error) {
      const requestError = error as Error & { status?: number; retryAfterSeconds?: number; code?: string };
      console.error('[SocialHubInbox] /api/social/dm/send error:', requestError);
      if (requestError.status === 429) {
        setRetrySeconds(Math.max(1, requestError.retryAfterSeconds || 1));
      } else if (
        isPeerGateError(requestError) ||
        requestError.status === 403 ||
        requestError.status === 400 ||
        requestError.status === 404
      ) {
        setErrorMessage(formatDmSendError(requestError));
      } else {
        setErrorMessage(formatDmSendError(requestError));
      }
    } finally {
      setSending(false);
    }
  };

  const handleRequestPeerFromInbox = async () => {
    if (!activePeerId || !onSendPeerRequest || requestSending) return;
    setRequestSending(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await onSendPeerRequest(activePeerId);
      setNoticeMessage('Friend request sent. Messaging unlocks once accepted.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to send friend request.');
    } finally {
      setRequestSending(false);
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
    setMobileShowChat(true);
    setErrorMessage(null);
  };

  const pendingRecipientProfile = pendingRecipientId
    ? recipientProfilesById?.[pendingRecipientId]
    : undefined;
  const selectedPeerName =
    selectedThread?.peer.fullName || pendingRecipientProfile?.fullName || 'New conversation';

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 sm:px-5 py-3.5 sm:py-4">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-slate-900">
            <MessageSquare className="h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
            <span>Direct Inbox</span>
            {totalUnread > 0 && (
              <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white tabular-nums">
                {totalUnread}
              </span>
            )}
            {effectiveIsAdmin && (
              <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800 whitespace-nowrap">
                <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                Admin Unrestricted
              </span>
            )}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {effectiveIsAdmin
              ? 'Message any registered student or lecturer directly. Private chats between other users remain hidden.'
              : 'Private messages and files with accepted My Scholar peers.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadThreads(selectedThreadId ?? undefined)}
          className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          aria-label="Refresh conversations"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      {(errorMessage || noticeMessage) && (
        <div
          className={`flex items-start justify-between gap-3 border-b px-4 py-2.5 text-xs ${
            errorMessage
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
          role={errorMessage ? 'alert' : 'status'}
        >
          <span className="flex items-start gap-2 min-w-0">
            {errorMessage ? (
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <span className="min-w-0 break-words">{errorMessage || noticeMessage}</span>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {errorMessage && (
              <button
                type="button"
                onClick={() => void loadThreads(selectedThreadId ?? undefined)}
                className="font-semibold underline hover:no-underline"
              >
                Retry
              </button>
            )}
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
        </div>
      )}

      <div className="grid min-h-[460px] md:min-h-[540px] md:grid-cols-[280px_minmax(0,1fr)]">
        {/* Thread list: full width on phone when no chat is active */}
        <aside
          className={`border-b border-slate-200 md:border-b-0 md:border-r ${
            mobileShowChat && (selectedThread || pendingRecipientId) ? 'hidden md:block' : 'block'
          }`}
        >
          <div className="border-b border-slate-100 px-4 py-3 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Conversations ({threads.length})
            </div>
            {effectiveIsAdmin && recipientProfilesById && Object.keys(recipientProfilesById).length > 0 && (
              <div className="space-y-1.5">
                <select
                  aria-label="Start conversation with a member"
                  value=""
                  onChange={(event) => {
                    const targetId = event.target.value;
                    if (!targetId) return;
                    const existing = threads.find((t) => t.peer.id === targetId);
                    if (existing) {
                      chooseThread(existing);
                    } else {
                      setSelectedThreadId(null);
                      setPendingRecipientId(targetId);
                      setMobileShowChat(true);
                      setErrorMessage(null);
                    }
                    setNewChatSearch('');
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#1E3A5F] focus:outline-none"
                >
                  <option value="">Message any registered user…</option>
                  {Object.entries(recipientProfilesById)
                    .filter(([id]) => id !== effectiveUserId && id !== currentUserId)
                    .filter(([, p]) =>
                      !newChatSearch.trim()
                        ? true
                        : p.fullName.toLowerCase().includes(newChatSearch.trim().toLowerCase()) ||
                          p.role.toLowerCase().includes(newChatSearch.trim().toLowerCase())
                    )
                    .sort(([, a], [, b]) => a.fullName.localeCompare(b.fullName))
                    .map(([id, p]) => (
                      <option key={id} value={id}>
                        {p.fullName} ({p.role.replace(/_/g, ' ')})
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>
          {loadingThreads && !threads.length ? (
            <div className="flex items-center justify-center gap-2 p-8 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading inbox
            </div>
          ) : threads.length ? (
            <div className="max-h-[460px] md:max-h-[540px] overflow-y-auto">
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
                        <span className="shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                          {thread.unreadCount}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] capitalize text-slate-500">
                      {thread.peer.role.replace(/_/g, ' ')}
                    </span>
                    <span className="mt-1 block truncate text-xs text-slate-500">
                      {thread.isBlocked && !effectiveIsAdmin
                        ? 'Blocked conversation'
                        : stripLegacyAttachmentText(thread.lastMessage?.body) ||
                          (thread.lastMessage ? 'Attachment' : 'No messages yet')}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              {pendingRecipientId
                ? 'Start your conversation on the right.'
                : effectiveIsAdmin
                  ? 'No conversations yet. Open Directory to message any registered user.'
                  : 'No conversations yet. Connect with a peer from the directory.'}
            </div>
          )}
        </aside>

        {/* Chat pane */}
        <div
          className={`flex min-h-[460px] md:min-h-[540px] min-w-0 flex-col ${
            mobileShowChat && (selectedThread || pendingRecipientId) ? 'flex' : 'hidden md:flex'
          }`}
        >
          {selectedThread || pendingRecipientId ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 sm:px-4 py-3">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMobileShowChat(false)}
                    aria-label="Back to conversations"
                    className="md:hidden inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  {selectedThread ? (
                    <InitialsAvatar
                      name={selectedThread.peer.fullName}
                      id={selectedThread.peer.id}
                      avatarUrl={selectedThread.peer.avatarUrl}
                      size="md"
                    />
                  ) : (
                    <UserRound className="h-9 w-9 shrink-0 rounded-full bg-slate-100 p-2 text-slate-500" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-slate-900">{selectedPeerName}</div>
                    <div className="truncate text-[11px] capitalize text-slate-500">
                      {(selectedThread?.peer.role || pendingRecipientProfile?.role || 'member').replace(/_/g, ' ')}
                    </div>
                  </div>
                </div>
                {selectedThread && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setReportOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                    >
                      <Flag className="h-3.5 w-3.5 shrink-0" />
                      <span className="hidden sm:inline">Report</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBlockToggle()}
                      disabled={actionBusy || (selectedThread.blockedYou && !selectedThread.blockedByMe)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : <Ban className="h-3.5 w-3.5 shrink-0" />}
                      <span className="hidden sm:inline">
                        {selectedThread.blockedByMe ? 'Unblock user' : 'Block user'}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {selectedThread?.blockedYou && !selectedThread.blockedByMe && !effectiveIsAdmin && (
                <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                  This user has blocked messages in this conversation.
                </div>
              )}
              {selectedThread?.blockedByMe && !effectiveIsAdmin && (
                <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                  You blocked this user. Unblock them to send messages.
                </div>
              )}

              <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-3 sm:p-4 max-h-[55dvh] md:max-h-[420px]">
                {loadingMessages && !messages.length && (
                  <div className="flex justify-center py-10 text-xs text-slate-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading messages
                  </div>
                )}
                {!messages.length && !loadingMessages && (
                  <div className="py-12 text-center text-xs text-slate-500 px-4">
                    {canSendDm
                      ? 'Send a message or attach a file to start the conversation.'
                      : FRIEND_REQUEST_DM_REQUIRED_MESSAGE}
                  </div>
                )}
                {messages.map((message) => {
                  const ownMessage = message.sender_id === effectiveUserId;
                  const attachment = extractAttachment(message);
                  const displayText = attachment ? attachment.text : message.body.trim();

                  return (
                    <div key={message.id} className={`flex ${ownMessage ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[88%] sm:max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${
                          ownMessage
                            ? 'rounded-br-md bg-[#1E3A5F] text-white'
                            : 'rounded-bl-md border border-slate-200 bg-white text-slate-800'
                        }`}
                      >
                        {attachment && (
                          <div className={displayText ? 'mb-2' : ''}>
                            <ChatAttachmentView attachment={attachment} ownMessage={ownMessage} />
                          </div>
                        )}
                        {displayText && (
                          <p className="whitespace-pre-wrap break-words">{displayText}</p>
                        )}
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

              {!effectiveIsAdmin && !selectedThread?.isBlocked && !isPeerAllowedForDm ? (
                <div
                  data-testid="dm-peer-gate-notice"
                  className="border-t border-amber-200 bg-amber-50/90 px-4 py-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-amber-950">
                        {FRIEND_REQUEST_DM_REQUIRED_MESSAGE}
                      </p>
                      <p className="mt-0.5 text-xs text-amber-800">
                        {activePeerStatus === 'pending_sent'
                          ? 'Your friend request is pending. Direct messages unlock as soon as they accept.'
                          : activePeerStatus === 'pending_received'
                            ? 'Accept their friend request in Directory or the notification bell to start messaging.'
                            : 'Only accepted peers can send direct messages on My Scholar.'}
                      </p>
                    </div>
                    {(!activePeerStatus || activePeerStatus === 'none') && onSendPeerRequest && (
                      <button
                        type="button"
                        disabled={requestSending}
                        onClick={() => void handleRequestPeerFromInbox()}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-2 text-xs font-semibold text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                      >
                        {requestSending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Add Friend</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleSend}
                  className="border-t border-slate-200 bg-white px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2"
                  style={
                    keyboardOffset > 0
                      ? { paddingBottom: `${keyboardOffset + 12}px` }
                      : undefined
                  }
                >
                  {retrySeconds > 0 && (
                    <p className="text-xs text-amber-700">Please wait {retrySeconds}s before sending another message.</p>
                  )}

                  {pendingFile && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-slate-800">
                      <div className="flex items-center gap-2 min-w-0">
                        <Paperclip className="h-3.5 w-3.5 text-[#1E3A5F] shrink-0" />
                        <span className="truncate font-medium">{pendingFile.name}</span>
                        <span className="shrink-0 text-[11px] text-slate-500">
                          {formatFileSize(pendingFile.size)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingFile(null)}
                        aria-label="Remove attachment"
                        className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded text-slate-500 hover:bg-blue-100 hover:text-slate-900 shrink-0"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/heic,image/heif,.heic,.heif,image/png,image/jpeg,image/webp,image/gif,application/pdf,.doc,.docx,text/plain"
                    onChange={handleFileSelect}
                    className="hidden"
                    aria-label="Upload attachment"
                  />

                  <div className="flex items-end gap-2">
                    <button
                      type="button"
                      disabled={!canSendDm || sending || uploadingFile}
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach file or image (max 8 MB)"
                      aria-label="Attach file or image"
                      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-[#1E3A5F] disabled:opacity-50"
                    >
                      {uploadingFile ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Paperclip className="h-4 w-4" />
                      )}
                    </button>
                    <textarea
                      value={composerBody}
                      onChange={(event) => setComposerBody(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                      rows={1}
                      maxLength={2000}
                      disabled={!canSendDm || sending || uploadingFile || retrySeconds > 0}
                      placeholder={
                        selectedThread?.isBlocked && !effectiveIsAdmin
                          ? 'Messaging is blocked'
                          : 'Write a message…'
                      }
                      className="min-h-[44px] max-h-28 flex-1 min-w-0 resize-y rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#1E3A5F] disabled:bg-slate-100"
                      aria-label="Message"
                    />
                    <button
                      type="submit"
                      disabled={
                        (!composerBody.trim() && !pendingFile) ||
                        composerBody.trim().length > 2000 ||
                        sending ||
                        uploadingFile ||
                        retrySeconds > 0 ||
                        !canSendDm
                      }
                      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-3 sm:px-4 text-xs font-semibold text-white hover:bg-[#162C49] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                    >
                      {sending || uploadingFile ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      <span className="hidden sm:inline">Send</span>
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Images (incl. HEIC), PDF, Word, TXT · max 8 MB</span>
                    <span className="tabular-nums">{composerBody.trim().length}/2000</span>
                  </div>
                </form>
              )}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
              <MessageSquare className="h-10 w-10 text-slate-300" />
              <p className="mt-3 text-sm font-medium text-slate-700">Select a conversation</p>
              <p className="mt-1 max-w-xs text-xs text-slate-500">
                Your messages and shared files are private to the conversation participants.
              </p>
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

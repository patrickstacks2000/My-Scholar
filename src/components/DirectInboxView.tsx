import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  Flag,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { Profile } from '../utils/academic';
import {
  blockDmUser,
  createOrOpenDmThread,
  fetchDmMessages,
  fetchDmThreads,
  markDmThreadRead,
  sendDmMessage,
  unblockDmUser,
  type DmMessage,
  type DmThread,
} from '../lib/supabase';
import { sanitizePeerDisplayName, validateDmMessageBody } from '../utils/social';

interface DirectInboxViewProps {
  currentUser: Profile;
  onNavigateToDirectory: () => void;
  targetPeerId?: string | null;
  onClearTargetPeer?: () => void;
  onUnreadCountChange?: (count: number) => void;
}

export function DirectInboxView({
  currentUser,
  onNavigateToDirectory,
  targetPeerId,
  onClearTargetPeer,
  onUnreadCountChange,
}: DirectInboxViewProps) {
  const [threads, setThreads] = useState<DmThread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [composerText, setComposerText] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [rateLimitNotice, setRateLimitNotice] = useState<string | null>(null);

  // Block / Report state
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [actionInProgress, setActionInProgress] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const selectedThread = useMemo(() => {
    return threads.find((t) => t.id === selectedThreadId) || null;
  }, [threads, selectedThreadId]);

  const loadThreads = async (selectTargetId?: string) => {
    try {
      const data = await fetchDmThreads();
      setThreads(data);

      const totalUnread = data.reduce((sum, t) => sum + (t.unread_count || 0), 0);
      onUnreadCountChange?.(totalUnread);

      if (selectTargetId) {
        setSelectedThreadId(selectTargetId);
      } else if (!selectedThreadId && data.length > 0) {
        // Default to first on large screens
        if (window.innerWidth >= 768) {
          setSelectedThreadId(data[0].id);
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load inbox threads.');
    } finally {
      setLoadingThreads(false);
    }
  };

  useEffect(() => {
    loadThreads();
  }, [currentUser.id]);

  // Handle incoming targetPeerId (e.g. from clicking "Message" on peer directory)
  useEffect(() => {
    if (!targetPeerId) return;

    let isMounted = true;
    (async () => {
      try {
        setLoadingMessages(true);
        const thread = await createOrOpenDmThread(targetPeerId);
        if (isMounted) {
          await loadThreads(thread.id);
          onClearTargetPeer?.();
        }
      } catch (err) {
        if (isMounted) {
          setErrorMessage(err instanceof Error ? err.message : 'Unable to start conversation with this user.');
          onClearTargetPeer?.();
        }
      } finally {
        if (isMounted) {
          setLoadingMessages(false);
        }
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [targetPeerId]);

  // Load messages when selected thread changes
  useEffect(() => {
    if (!selectedThreadId) {
      setMessages([]);
      return;
    }

    let isMounted = true;
    const fetchMsgs = async () => {
      setLoadingMessages(true);
      setRateLimitNotice(null);
      try {
        const msgs = await fetchDmMessages(selectedThreadId);
        if (isMounted) {
          setMessages(msgs);
          // Mark thread as read in local state
          setThreads((prev) =>
            prev.map((t) => (t.id === selectedThreadId ? { ...t, unread_count: 0 } : t))
          );
          markDmThreadRead(selectedThreadId);
        }
      } catch (err) {
        if (isMounted) {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to load conversation messages.');
        }
      } finally {
        if (isMounted) {
          setLoadingMessages(false);
        }
      }
    };

    fetchMsgs();

    // Polling interval every 8 seconds for new messages
    const pollId = setInterval(async () => {
      if (document.visibilityState === 'visible') {
        try {
          const latest = await fetchDmMessages(selectedThreadId);
          if (isMounted) {
            setMessages(latest);
          }
        } catch {
          // background poll silent
        }
      }
    }, 8000);

    return () => {
      isMounted = false;
      clearInterval(pollId);
    };
  }, [selectedThreadId]);

  // Scroll to bottom on new message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedThreadId || sendingMessage) return;

    const validation = validateDmMessageBody(composerText);
    if (!validation.valid) {
      setRateLimitNotice(validation.error || 'Please enter a valid message.');
      return;
    }

    setSendingMessage(true);
    setRateLimitNotice(null);
    try {
      const newMsg = await sendDmMessage(selectedThreadId, composerText.trim());
      setMessages((prev) => [...prev, newMsg]);
      setComposerText('');

      // Update thread last message in list
      setThreads((prev) =>
        prev.map((t) =>
          t.id === selectedThreadId
            ? {
                ...t,
                last_message_text: newMsg.body.slice(0, 80),
                last_message_at: newMsg.created_at,
                updated_at: newMsg.created_at,
              }
            : t
        )
      );

      // Refocus composer
      textareaRef.current?.focus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message.';
      setRateLimitNotice(msg);
    } finally {
      setSendingMessage(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const handleBlockToggle = async () => {
    if (!selectedThread) return;
    const peerId = selectedThread.peer.id;
    setActionInProgress(true);
    try {
      if (selectedThread.is_blocked) {
        await unblockDmUser(peerId);
        setThreads((prev) =>
          prev.map((t) => (t.id === selectedThread.id ? { ...t, is_blocked: false } : t))
        );
        setActionNotice(`Unblocked @${selectedThread.peer.username}.`);
      } else {
        await blockDmUser(peerId, 'Blocked via DM Inbox');
        setThreads((prev) =>
          prev.map((t) => (t.id === selectedThread.id ? { ...t, is_blocked: true } : t))
        );
        setActionNotice(`Blocked @${selectedThread.peer.username}. You will not receive messages from this user.`);
      }
      setBlockModalOpen(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update block status.');
    } finally {
      setActionInProgress(false);
    }
  };

  const handleReportUser = async () => {
    if (!selectedThread) return;
    setActionInProgress(true);
    try {
      // Also block user when reported
      await blockDmUser(selectedThread.peer.id, `Reported: ${reportReason.trim() || 'Inappropriate content'}`);
      setThreads((prev) =>
        prev.map((t) => (t.id === selectedThread.id ? { ...t, is_blocked: true } : t))
      );
      setReportModalOpen(false);
      setReportReason('');
      setActionNotice(`Report received. User @${selectedThread.peer.username} has been blocked and flagged for moderation review.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setActionInProgress(false);
    }
  };

  const filteredThreads = useMemo(() => {
    if (!searchQuery.trim()) return threads;
    const q = searchQuery.toLowerCase().trim();
    return threads.filter((t) => {
      const name = (t.peer.full_name || '').toLowerCase();
      const username = (t.peer.username || '').toLowerCase();
      const lastMsg = (t.last_message_text || '').toLowerCase();
      return name.includes(q) || username.includes(q) || lastMsg.includes(q);
    });
  }, [threads, searchQuery]);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden flex flex-col h-[700px]">
      {/* Notifications / Alerts Banner */}
      {actionNotice && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2.5 text-xs font-medium text-emerald-800 flex items-center justify-between">
          <span>{actionNotice}</span>
          <button type="button" onClick={() => setActionNotice(null)} className="text-emerald-600 hover:text-emerald-900">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {errorMessage && (
        <div role="alert" className="bg-rose-50 border-b border-rose-200 px-4 py-2.5 text-xs font-medium text-rose-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void loadThreads()}
              className="font-semibold underline hover:no-underline"
            >
              Retry
            </button>
            <button type="button" onClick={() => setErrorMessage(null)} aria-label="Dismiss error" className="text-rose-600 hover:text-rose-900">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Side: Thread List */}
        <div
          className={`w-full md:w-80 lg:w-96 border-r border-slate-200 flex flex-col bg-slate-50/50 ${
            selectedThreadId ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Inbox Header & Search */}
          <div className="p-3.5 border-b border-slate-200 bg-white">
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5 text-[#1E3A5F]" />
                <h2 className="font-display text-base font-bold text-slate-900">Direct Inbox</h2>
              </div>
              <button
                type="button"
                onClick={() => loadThreads()}
                title="Refresh messages"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="h-4 w-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search conversations..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-100 rounded-lg border border-transparent focus:border-slate-300 focus:bg-white focus:outline-none transition-colors"
              />
            </div>
          </div>

          {/* Threads List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loadingThreads ? (
              <div className="p-8 text-center text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2 text-[#1E3A5F]" />
                <p className="text-xs">Loading conversations...</p>
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-8 text-center">
                <Users className="h-8 w-8 text-slate-300 mx-auto mb-2" />
                <p className="text-xs font-semibold text-slate-700">No conversations yet</p>
                <p className="text-[11px] text-slate-500 mt-1 max-w-xs mx-auto">
                  Find classmates, project partners, or verified lecturers in the directory to start a chat.
                </p>
                <button
                  type="button"
                  onClick={onNavigateToDirectory}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#152a45] transition-colors"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Browse Peer Directory</span>
                </button>
              </div>
            ) : (
              filteredThreads.map((thread) => {
                const isSelected = thread.id === selectedThreadId;
                const peerName = sanitizePeerDisplayName(thread.peer);
                const isLect = thread.peer.role === 'lecturer';

                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => setSelectedThreadId(thread.id)}
                    className={`w-full text-left p-3.5 flex items-start gap-3 transition-colors ${
                      isSelected ? 'bg-blue-50/70 border-l-4 border-l-[#1E3A5F]' : 'hover:bg-slate-100/70'
                    }`}
                  >
                    {/* Peer Avatar Initial */}
                    <div
                      className={`h-10 w-10 rounded-full flex items-center justify-center font-bold text-sm shrink-0 ${
                        isLect ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                      }`}
                    >
                      {peerName.charAt(0).toUpperCase()}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1 mb-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-xs text-slate-900 truncate">{peerName}</span>
                          {isLect && (
                            <span title="Verified Lecturer" className="text-emerald-600 shrink-0">
                              <ShieldCheck className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                        {thread.last_message_at && (
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {new Date(thread.last_message_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1">
                        <p className="text-[11px] text-slate-500 truncate">
                          {thread.is_blocked ? (
                            <span className="text-rose-600 flex items-center gap-1">
                              <Ban className="h-3 w-3 inline" /> Blocked
                            </span>
                          ) : thread.last_message_text ? (
                            thread.last_message_text
                          ) : (
                            <span className="italic text-slate-400">Conversation started</span>
                          )}
                        </p>
                        {thread.unread_count > 0 && (
                          <span className="rounded-full bg-blue-600 text-white text-[10px] font-bold px-1.5 py-0.5 min-w-[18px] text-center shrink-0">
                            {thread.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Side: Active Conversation */}
        <div className={`flex-1 flex flex-col bg-white ${!selectedThreadId ? 'hidden md:flex' : 'flex'}`}>
          {selectedThread ? (
            <>
              {/* Conversation Header */}
              <div className="p-3 sm:px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-white">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedThreadId(null)}
                    className="md:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100"
                    title="Back to conversations"
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                  <div
                    className={`h-9 w-9 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                      selectedThread.peer.role === 'lecturer' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                    }`}
                  >
                    {sanitizePeerDisplayName(selectedThread.peer).charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="font-semibold text-sm text-slate-900 truncate">
                        {sanitizePeerDisplayName(selectedThread.peer)}
                      </h3>
                      {selectedThread.peer.role === 'lecturer' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700">
                          <ShieldCheck className="h-3 w-3" />
                          <span>Lecturer</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.2 text-[10px] font-medium text-slate-600">
                          Student
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      @{selectedThread.peer.username}
                      {selectedThread.peer.institution_name ? ` · ${selectedThread.peer.institution_name}` : ''}
                    </p>
                  </div>
                </div>

                {/* Thread Actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setBlockModalOpen(true)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1 ${
                      selectedThread.is_blocked
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {selectedThread.is_blocked ? (
                      <>
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>Unblock</span>
                      </>
                    ) : (
                      <>
                        <Ban className="h-3.5 w-3.5" />
                        <span>Block</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportModalOpen(true)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-600 hover:bg-rose-50 hover:border-rose-200 transition-colors"
                    title="Report user"
                  >
                    <Flag className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Messages Body */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/30">
                {/* Privacy Notice Banner */}
                <div className="rounded-lg bg-blue-50/70 border border-blue-200/60 p-2.5 text-[11px] text-blue-900 flex items-start gap-2 max-w-lg mx-auto">
                  <ShieldAlert className="h-4 w-4 text-blue-700 shrink-0 mt-0.5" />
                  <p>
                    Peer Direct Messages are end-to-end moderated on My Scholar. Personal phone numbers, mobile money PINs, and passwords are never displayed.
                  </p>
                </div>

                {loadingMessages ? (
                  <div className="py-12 text-center text-slate-400">
                    <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2 text-[#1E3A5F]" />
                    <p className="text-xs">Loading message history...</p>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-16 text-center text-slate-400">
                    <MessageSquare className="h-8 w-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs font-medium text-slate-700">No messages yet</p>
                    <p className="text-[11px] text-slate-500 mt-1">Send a greeting to start your conversation.</p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMe = msg.sender_id === currentUser.id;
                    const timeFormatted = new Date(msg.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <div key={msg.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                        <div
                          className={`max-w-[82%] sm:max-w-md px-3.5 py-2.5 text-xs whitespace-pre-wrap break-words leading-relaxed ${
                            isMe
                              ? 'bg-[#1E3A5F] text-white rounded-2xl rounded-br-xs shadow-xs'
                              : 'bg-white text-slate-800 border border-slate-200 rounded-2xl rounded-bl-xs shadow-xs'
                          }`}
                        >
                          {msg.body}
                        </div>
                        <div className="flex items-center gap-1 mt-1 text-[10px] text-slate-400 px-1">
                          <span>{timeFormatted}</span>
                          {isMe && (
                            msg.read_at ? (
                              <span title="Read"><CheckCheck className="h-3 w-3 text-blue-600" /></span>
                            ) : (
                              <span title="Sent"><Check className="h-3 w-3 text-slate-400" /></span>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <div className="p-3 border-t border-slate-200 bg-white">
                {selectedThread.is_blocked ? (
                  <div className="rounded-xl bg-slate-100 p-3 text-center text-xs text-slate-600">
                    <p className="font-medium">This conversation is blocked.</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Unblock this peer to resume sending messages.</p>
                    <button
                      type="button"
                      onClick={handleBlockToggle}
                      className="mt-2 text-xs font-semibold text-blue-600 hover:underline"
                    >
                      Unblock @{selectedThread.peer.username}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSendMessage} className="space-y-2">
                    {rateLimitNotice && (
                      <p className="text-[11px] text-rose-600 flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{rateLimitNotice}</span>
                      </p>
                    )}
                    <div className="flex items-end gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2 focus-within:border-blue-500 focus-within:bg-white transition-all">
                      <textarea
                        ref={textareaRef}
                        rows={2}
                        maxLength={2000}
                        placeholder={`Message @${selectedThread.peer.username}... (Press Enter to send, Shift+Enter for new line)`}
                        value={composerText}
                        onChange={(e) => setComposerText(e.target.value)}
                        onKeyDown={handleKeyDown}
                        className="flex-1 bg-transparent text-xs text-slate-900 resize-none border-none focus:outline-none placeholder:text-slate-400 min-h-[38px] max-h-32"
                      />
                      <div className="flex items-center gap-2 shrink-0 pb-1">
                        <span className="text-[10px] text-slate-400 font-mono">
                          {composerText.length}/2,000
                        </span>
                        <button
                          type="submit"
                          disabled={!composerText.trim() || sendingMessage}
                          className="h-8 w-8 rounded-lg bg-[#1E3A5F] text-white flex items-center justify-center hover:bg-[#152a45] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          title="Send message"
                        >
                          {sendingMessage ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Send className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-slate-50/40">
              <div className="h-14 w-14 rounded-2xl bg-blue-100/60 text-[#1E3A5F] flex items-center justify-center mb-3">
                <MessageSquare className="h-7 w-7" />
              </div>
              <h3 className="font-display text-base font-bold text-slate-900">Your Peer Direct Messages</h3>
              <p className="text-xs text-slate-500 max-w-sm mt-1">
                Select a conversation from the list or browse the Peer & Lecturer Directory to collaborate on courses, share study notes, or discuss coursework.
              </p>
              <button
                type="button"
                onClick={onNavigateToDirectory}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#152a45] transition-colors"
              >
                <Users className="h-4 w-4" />
                <span>Browse Peer Directory</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Block Confirmation Modal */}
      {blockModalOpen && selectedThread && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full shadow-xl">
            <h4 className="font-display text-base font-bold text-slate-900">
              {selectedThread.is_blocked ? 'Unblock User' : 'Block User'}
            </h4>
            <p className="text-xs text-slate-600 mt-2">
              {selectedThread.is_blocked
                ? `Unblocking @${selectedThread.peer.username} will allow them to send you direct messages again.`
                : `Blocking @${selectedThread.peer.username} will prevent them from sending you direct messages. Existing messages will be hidden.`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBlockModalOpen(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBlockToggle}
                disabled={actionInProgress}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white transition-colors ${
                  selectedThread.is_blocked ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {actionInProgress ? (
                  <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                ) : selectedThread.is_blocked ? (
                  'Confirm Unblock'
                ) : (
                  'Confirm Block'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Report User Modal */}
      {reportModalOpen && selectedThread && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full shadow-xl">
            <div className="flex items-center gap-2 text-rose-600 mb-2">
              <Flag className="h-5 w-5" />
              <h4 className="font-display text-base font-bold text-slate-900">Report Inappropriate Behavior</h4>
            </div>
            <p className="text-xs text-slate-600">
              Report @{selectedThread.peer.username} to My Scholar administration for academic dishonesty, harassment, or spam.
            </p>
            <textarea
              rows={3}
              placeholder="Describe the issue (optional)..."
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className="mt-3 w-full rounded-xl border border-slate-200 p-2.5 text-xs focus:border-rose-500 focus:outline-none"
            />
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleReportUser}
                disabled={actionInProgress}
                className="rounded-lg px-3.5 py-1.5 text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors"
              >
                {actionInProgress ? <Loader2 className="h-4 w-4 animate-spin mx-auto" /> : 'Submit Report & Block'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

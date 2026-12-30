import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react';
import type { Profile } from '../utils/academic';
import { useIosKeyboardOffset } from '../hooks/useIosKeyboardOffset';

interface ScheduledEmailRow {
  id: string;
  dedupe_key?: string | null;
  recipient_email: string;
  user_id?: string | null;
  subject?: string | null;
  status: string;
  provider?: string | null;
  provider_message_id?: string | null;
  scheduled_for?: string | null;
  sent_at?: string | null;
  error_message?: string | null;
  payload?: {
    subject?: string;
    text?: string;
    in_app_notify?: boolean;
  } | null;
  created_at?: string | null;
}

interface AdminEmailSchedulerTabProps {
  adminToken: string | null;
  members: Profile[];
}

function formatCatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return String(iso);
  return `${parsed.toLocaleString('en-ZM', {
    timeZone: 'Africa/Lusaka',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} CAT`;
}

function defaultCatDateAndTime(): { date: string; time: string } {
  const target = new Date(Date.now() + 60 * 60 * 1000);
  // Format in CAT (UTC+2)
  const catMs = target.getTime() + 2 * 60 * 60 * 1000;
  const cat = new Date(catMs);
  const date = cat.toISOString().slice(0, 10);
  const time = cat.toISOString().slice(11, 16);
  return { date, time };
}

const STATUS_BADGE: Record<string, string> = {
  scheduled: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  pending: 'border-amber-200 bg-amber-50 text-amber-800',
  processing: 'border-blue-200 bg-blue-50 text-blue-800',
  sent: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  failed: 'border-red-200 bg-red-50 text-red-800',
  cancelled: 'border-slate-200 bg-slate-100 text-slate-600',
};

export function AdminEmailSchedulerTab({ adminToken, members }: AdminEmailSchedulerTabProps) {
  const keyboardOffset = useIosKeyboardOffset();
  const defaults = useMemo(() => defaultCatDateAndTime(), []);
  const [recipientMode, setRecipientMode] = useState<'user' | 'role' | 'manual'>('user');
  const [recipientUserId, setRecipientUserId] = useState('');
  const [recipientRole, setRecipientRole] = useState<'student' | 'lecturer' | 'admin' | 'all'>('student');
  const [manualEmail, setManualEmail] = useState('');
  const [userFilterQuery, setUserFilterQuery] = useState('');

  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sendMode, setSendMode] = useState<'now' | 'schedule'>('schedule');
  const [scheduleDate, setScheduleDate] = useState(defaults.date);
  const [scheduleTime, setScheduleTime] = useState(defaults.time);
  const [inAppNotify, setInAppNotify] = useState(true);

  const [emails, setEmails] = useState<ScheduledEmailRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const filteredMembers = useMemo(() => {
    const q = userFilterQuery.trim().toLowerCase();
    return members.filter((m) => {
      const email = (m.correspondence_email || m.email || '').trim();
      if (!email) return false;
      if (!q) return true;
      return (
        (m.full_name || '').toLowerCase().includes(q) ||
        m.username.toLowerCase().includes(q) ||
        email.toLowerCase().includes(q)
      );
    });
  }, [members, userFilterQuery]);

  const loadEmails = useCallback(async () => {
    if (!adminToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/admin/scheduled-emails', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        emails?: ScheduledEmailRow[];
        error?: string;
        warning?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Failed to load scheduled emails (HTTP ${res.status}).`);
      }
      setEmails(Array.isArray(data.emails) ? data.emails : []);
      setWarningMsg(data.warning || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load scheduled emails.');
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    void loadEmails();
  }, [loadEmails]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adminToken || submitting) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/scheduled-emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          recipientMode,
          recipientUserId: recipientMode === 'user' ? recipientUserId : undefined,
          recipientRole: recipientMode === 'role' ? recipientRole : undefined,
          manualEmail: recipientMode === 'manual' ? manualEmail.trim() : undefined,
          subject: subject.trim(),
          message: message.trim(),
          sendMode,
          scheduleDate: sendMode === 'schedule' ? scheduleDate : undefined,
          scheduleTime: sendMode === 'schedule' ? scheduleTime : undefined,
          inAppNotify,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        queuedCount?: number;
        scheduledFor?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Unable to save email (HTTP ${res.status}).`);
      }
      setSubject('');
      setMessage('');
      setManualEmail('');
      setSuccessMsg(
        sendMode === 'now'
          ? `Queued ${data.queuedCount ?? 1} email(s) for immediate dispatch.`
          : `Scheduled ${data.queuedCount ?? 1} email(s) for ${formatCatDateTime(data.scheduledFor)}.`
      );
      await loadEmails();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to schedule email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (id: string) => {
    if (!adminToken || cancellingId) return;
    setCancellingId(id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/admin/scheduled-emails/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to cancel scheduled email.');
      }
      setEmails((prev) =>
        prev.map((row) => (row.id === id ? { ...row, status: 'cancelled' } : row))
      );
      setSuccessMsg('Scheduled email cancelled.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to cancel email.');
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <section
      className="space-y-5"
      data-testid="admin-email-scheduler-tab"
      style={
        keyboardOffset > 0
          ? { paddingBottom: `${keyboardOffset + 24}px` }
          : undefined
      }
    >
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 flex items-center gap-2">
              <CalendarClock className="h-5 w-5 text-[#1E3A5F] shrink-0" aria-hidden="true" />
              <span>Email Scheduler</span>
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-600">
              Send immediate notices or schedule Brevo emails in <strong>CAT (UTC+2)</strong>. All
              message content is HTML-escaped automatically before sending.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadEmails()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Queue</span>
          </button>
        </div>

        {warningMsg && (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
            <span>{warningMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
            <span className="min-w-0 break-words">{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Recipient Mode */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">Recipient</label>
            <div className="grid grid-cols-3 gap-2 max-w-md">
              {(
                [
                  { id: 'user', label: 'Single User' },
                  { id: 'role', label: 'By Role' },
                  { id: 'manual', label: 'Manual Email' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRecipientMode(opt.id)}
                  className={`min-h-[44px] rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                    recipientMode === opt.id
                      ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {recipientMode === 'user' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="email-sched-user-filter" className="block text-xs font-medium text-slate-600 mb-1">
                  Search member
                </label>
                <input
                  id="email-sched-user-filter"
                  type="text"
                  value={userFilterQuery}
                  onChange={(e) => setUserFilterQuery(e.target.value)}
                  placeholder="Name, @username, or email"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="email-sched-user-select" className="block text-xs font-medium text-slate-600 mb-1">
                  Select user
                </label>
                <select
                  id="email-sched-user-select"
                  required
                  value={recipientUserId}
                  onChange={(e) => setRecipientUserId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                >
                  <option value="">Choose a user…</option>
                  {filteredMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {(m.full_name || m.username)} ({m.correspondence_email || m.email})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {recipientMode === 'role' && (
            <div className="max-w-xs">
              <label htmlFor="email-sched-role" className="block text-xs font-medium text-slate-600 mb-1">
                Target role group
              </label>
              <select
                id="email-sched-role"
                value={recipientRole}
                onChange={(e) =>
                  setRecipientRole(e.target.value as 'student' | 'lecturer' | 'admin' | 'all')
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
              >
                <option value="student">All Students</option>
                <option value="lecturer">All Lecturers</option>
                <option value="admin">All Admins</option>
                <option value="all">All Registered Users</option>
              </select>
            </div>
          )}

          {recipientMode === 'manual' && (
            <div className="max-w-md">
              <label htmlFor="email-sched-manual" className="block text-xs font-medium text-slate-600 mb-1">
                Email address
              </label>
              <input
                id="email-sched-manual"
                type="email"
                required
                value={manualEmail}
                onChange={(e) => setManualEmail(e.target.value)}
                placeholder="recipient@example.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="email-sched-subject" className="block text-xs font-semibold text-slate-700 mb-1">
              Subject
            </label>
            <input
              id="email-sched-subject"
              type="text"
              required
              minLength={2}
              maxLength={160}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Exam Prep Workshop Starts Friday"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="email-sched-body" className="block text-xs font-semibold text-slate-700 mb-1">
              Message body
            </label>
            <textarea
              id="email-sched-body"
              required
              minLength={2}
              maxLength={8000}
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write your announcement or reminder here..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSendMode('now')}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                  sendMode === 'now'
                    ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send now</span>
              </button>
              <button
                type="button"
                onClick={() => setSendMode('schedule')}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                  sendMode === 'schedule'
                    ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                <span>Schedule for later (CAT / UTC+2)</span>
              </button>
            </div>

            {sendMode === 'schedule' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md">
                <div>
                  <label htmlFor="email-sched-date" className="block text-xs font-medium text-slate-600 mb-1">
                    Date (CAT)
                  </label>
                  <input
                    id="email-sched-date"
                    type="date"
                    required
                    value={scheduleDate}
                    onChange={(e) => setScheduleDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="email-sched-time" className="block text-xs font-medium text-slate-600 mb-1">
                    Time (CAT / UTC+2)
                  </label>
                  <input
                    id="email-sched-time"
                    type="time"
                    required
                    value={scheduleTime}
                    onChange={(e) => setScheduleTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={inAppNotify}
                onChange={(e) => setInAppNotify(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#1E3A5F]"
              />
              <span>Also send an in-app Admin notification to registered recipients</span>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !adminToken}
              className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#162C49] disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : sendMode === 'now' ? (
                <Send className="h-4 w-4" />
              ) : (
                <CalendarClock className="h-4 w-4" />
              )}
              <span>{sendMode === 'now' ? 'Queue & Send Now' : 'Schedule Email'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Delivery Queue Table / Cards */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 flex items-center gap-2">
            <Mail className="h-4 w-4 text-[#1E3A5F]" />
            <span>Scheduled &amp; Sent Admin Emails ({emails.length})</span>
          </h3>
        </div>

        {loading && emails.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading queue…
          </div>
        ) : emails.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No admin scheduled emails yet. Use the composer above to queue or schedule your first notice.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {emails.map((row) => {
              const statusKey = (row.status || '').toLowerCase();
              const badgeCls = STATUS_BADGE[statusKey] || STATUS_BADGE.pending;
              const displaySubject = row.subject || row.payload?.subject || '(No subject)';
              return (
                <div
                  key={row.id}
                  className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize ${badgeCls}`}
                      >
                        {statusKey || 'pending'}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 break-words">
                        {displaySubject}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 truncate">To: {row.recipient_email}</p>
                    <p className="text-[11px] text-slate-500">
                      Scheduled: {formatCatDateTime(row.scheduled_for || row.created_at)}
                      {row.sent_at ? ` · Sent: ${formatCatDateTime(row.sent_at)}` : ''}
                    </p>
                    {row.error_message && (
                      <p className="text-[11px] text-red-700 break-words">Error: {row.error_message}</p>
                    )}
                  </div>
                  {statusKey === 'scheduled' && (
                    <button
                      type="button"
                      disabled={cancellingId === row.id}
                      onClick={() => void handleCancel(row.id)}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 self-start sm:self-center"
                    >
                      {cancellingId === row.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      <span>Cancel</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  GraduationCap,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { fetchSignedCredentialUrl } from '../lib/supabase';
import type { Profile } from '../utils/academic';
import {
  buildWhatsAppHref,
  formatAiScreeningLabel,
  formatLecturerStatusLabel,
  formatTeachingModeLabel,
  isSafeHttpOrRelativeImageUrl,
  isSafeProofUrl,
  normalizeAvailabilityText,
  type LecturerVerificationRecord,
} from '../utils/lecturerOnboarding';
import {
  fetchAdminLecturersDirectory,
  reviewLecturerApplication,
  type AdminLecturersDirectorySummary,
} from '../utils/lecturerOnboardingApi';
import { formatZmw } from '../utils/tuition';
import { InitialsAvatar } from './InitialsAvatar';

export type LecturerDirectoryFilterStatus = 'approved' | 'pending' | 'rejected' | 'all';

interface AdminLecturersTabProps {
  getToken: () => Promise<string | null>;
  initialPendingCount?: number;
  onChanged?: (updatedProfile?: Profile) => void | Promise<void>;
  onError?: (message: string) => void;
  onNotice?: (message: string) => void;
}

const FILTER_PILLS: Array<{ id: LecturerDirectoryFilterStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'approved', label: 'Approved' },
  { id: 'pending', label: 'Pending' },
  { id: 'rejected', label: 'Rejected / Suspended' },
];

export function AdminLecturersTab({
  getToken,
  initialPendingCount = 0,
  onChanged,
  onError,
  onNotice,
}: AdminLecturersTabProps) {
  const [statusFilter, setStatusFilter] = useState<LecturerDirectoryFilterStatus>('approved');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [lecturers, setLecturers] = useState<LecturerVerificationRecord[]>([]);
  const [summary, setSummary] = useState<AdminLecturersDirectorySummary>({
    totalApproved: 0,
    totalPending: initialPendingCount,
    totalRejectedOrSuspended: 0,
    avgHourlyRateZmw: 0,
  });
  const [loading, setLoading] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);

  const [selectedLecturer, setSelectedLecturer] = useState<LecturerVerificationRecord | null>(
    null
  );
  const [actionModal, setActionModal] = useState<{
    lecturer: LecturerVerificationRecord;
    action: 'request_info' | 'suspend' | 'reject';
  } | null>(null);
  const [actionNote, setActionNote] = useState('');

  const [docPreviewUrl, setDocPreviewUrl] = useState<string | null>(null);
  const [docPreviewTitle, setDocPreviewTitle] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setLocalError(null);
    try {
      const tok = await getToken();
      if (!tok) {
        setLoading(false);
        return;
      }
      const res = await fetchAdminLecturersDirectory({
        adminToken: tok,
        status: statusFilter,
        search: debouncedSearch,
      });
      setLecturers(res.lecturers);
      setSummary(res.summary);
      setSelectedLecturer((curr) => {
        if (!curr) return null;
        return res.lecturers.find((l) => l.id === curr.id) ?? curr;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load lecturers directory.';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setLoading(false);
    }
  }, [getToken, statusFilter, debouncedSearch, onError]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  const handleOpenCredentialDoc = async (
    lecturer: LecturerVerificationRecord,
    overrideDoc?: { url: string; name: string }
  ) => {
    const rawUrl = overrideDoc?.url ?? lecturer.qualification_doc_url;
    if (!rawUrl || !isSafeProofUrl(rawUrl)) return;
    setLocalError(null);
    const title = `${lecturer.full_name || lecturer.username || 'Lecturer'} — ${
      overrideDoc?.name || lecturer.qualification_doc_name || 'Verification Proof'
    }`;
    const isSupabaseStorageUrl = /\/storage\/v1\/object\//i.test(rawUrl);
    if (/^https?:\/\//i.test(rawUrl) && !isSupabaseStorageUrl) {
      setDocPreviewTitle(title);
      setDocPreviewUrl(rawUrl);
      return;
    }
    const tok = await getToken();
    if (!tok) return;
    try {
      const signed = await fetchSignedCredentialUrl(tok, rawUrl, 'lecturer-credentials');
      setDocPreviewTitle(title);
      setDocPreviewUrl(signed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to open verification proof.';
      setLocalError(msg);
      onError?.(msg);
    }
  };

  const handleReviewAction = async (
    lecturer: LecturerVerificationRecord,
    action: 'approve' | 'request_info' | 'suspend' | 'reject',
    text?: string
  ) => {
    const tok = await getToken();
    if (!tok) return;
    const trimmed = (text ?? '').trim();
    if (action === 'reject' && !trimmed) {
      setLocalError('Enter a clear rejection reason before rejecting this lecturer.');
      return;
    }
    setActingId(lecturer.id);
    setLocalError(null);
    try {
      const res = await reviewLecturerApplication({
        adminToken: tok,
        lecturerId: lecturer.id,
        action,
        note: action === 'request_info' || action === 'suspend' ? trimmed || undefined : undefined,
        reason: action === 'reject' || action === 'suspend' ? trimmed || undefined : undefined,
      });
      setActionModal(null);
      setActionNote('');
      setSelectedLecturer(res.lecturerProfile);

      const label = lecturer.full_name || lecturer.username || 'lecturer';
      const successMsg =
        action === 'approve'
          ? `Approved ${label} as a Verified Lecturer.`
          : action === 'request_info'
            ? `Requested additional information from ${label}.`
            : action === 'suspend'
              ? `Revoked verification and suspended ${label}.`
              : `Rejected lecturer application for ${label}.`;

      onNotice?.(successMsg);
      await loadDirectory();
      await onChanged?.(res.profile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to process lecturer action.';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setActingId(null);
    }
  };

  const getStatusBadgeClasses = (lecturer: LecturerVerificationRecord) => {
    if (lecturer.is_verified_lecturer && lecturer.lecturer_status === 'approved') {
      return 'bg-emerald-50 border-emerald-200 text-emerald-800';
    }
    if (lecturer.lecturer_status === 'pending_review') {
      return 'bg-amber-50 border-amber-300 text-amber-900';
    }
    if (lecturer.lecturer_status === 'changes_requested') {
      return 'bg-sky-50 border-sky-200 text-sky-900';
    }
    if (lecturer.lecturer_status === 'rejected' || lecturer.lecturer_status === 'suspended') {
      return 'bg-red-50 border-red-200 text-red-700';
    }
    return 'bg-slate-100 border-slate-200 text-slate-700';
  };

  return (
    <section className="space-y-4" data-testid="admin-lecturers-tab">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium uppercase tracking-wider">Total Approved</span>
            <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          </div>
          <p
            data-testid="lecturers-kpi-approved"
            className="mt-1.5 font-display text-2xl font-semibold text-emerald-700 tabular-nums"
          >
            {summary.totalApproved}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Live in student Lecturer Hub</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium uppercase tracking-wider">Pending Review</span>
            <Clock className="h-4 w-4 text-amber-600" aria-hidden="true" />
          </div>
          <p
            data-testid="lecturers-kpi-pending"
            className="mt-1.5 font-display text-2xl font-semibold text-amber-700 tabular-nums"
          >
            {summary.totalPending}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">100% complete awaiting decision</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium uppercase tracking-wider">
              Average Hourly Rate
            </span>
            <GraduationCap className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
          </div>
          <p
            data-testid="lecturers-kpi-avg-rate"
            className="mt-1.5 font-display text-2xl font-semibold text-slate-900 tabular-nums"
          >
            {summary.avgHourlyRateZmw > 0 ? formatZmw(summary.avgHourlyRateZmw) : '—'}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Across approved lecturers</p>
        </div>
      </div>

      {/* Primary Sub-Tabs + Filter Pills + Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* Primary two sub-tabs */}
          <div
            role="tablist"
            aria-label="Lecturers directory views"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit"
          >
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'approved'}
              onClick={() => setStatusFilter('approved')}
              className={`px-3.5 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === 'approved'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Approved Lecturers ({summary.totalApproved})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'pending'}
              onClick={() => setStatusFilter('pending')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === 'pending'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Pending Review</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                  summary.totalPending > 0
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {summary.totalPending}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Lecturer status filters">
              {FILTER_PILLS.map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    statusFilter === pill.id
                      ? 'bg-[#1E3A5F] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {pill.label}
                  {pill.id === 'rejected' && summary.totalRejectedOrSuspended > 0
                    ? ` (${summary.totalRejectedOrSuspended})`
                    : ''}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={loadDirectory}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="relative">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by name, email, phone, institution, program, or course code/name…"
            aria-label="Search lecturers directory"
            className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
        </div>
      </div>

      {localError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs sm:text-sm text-red-800"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{localError}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void loadDirectory()}
              className="font-semibold underline hover:no-underline"
            >
              Retry
            </button>
            <button type="button" onClick={() => setLocalError(null)} aria-label="Dismiss error" className="text-red-700">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Directory Table / Cards */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-[#1E3A5F] mx-auto" aria-hidden="true" />
            <p className="mt-2 text-sm text-slate-600">Loading lecturers directory…</p>
          </div>
        ) : lecturers.length === 0 ? (
          <div className="p-10 text-center">
            <UserCheck className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900">
              {statusFilter === 'approved'
                ? 'No approved lecturers match your search'
                : statusFilter === 'pending'
                  ? 'No complete lecturer applications pending review'
                  : statusFilter === 'rejected'
                    ? 'No rejected or suspended lecturers found'
                    : 'No lecturers found'}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {statusFilter === 'pending'
                ? 'Submitted 100% complete profiles with AI pre-screening notes appear here for one-click approval.'
                : 'Try adjusting your search query or switching filter tabs.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">Lecturer</th>
                  <th className="px-4 py-3 whitespace-nowrap">Institution &amp; Program</th>
                  <th className="px-4 py-3 whitespace-nowrap">Courses Taught</th>
                  <th className="px-4 py-3 whitespace-nowrap">Rate &amp; Mode</th>
                  <th className="px-4 py-3 whitespace-nowrap">Contact</th>
                  <th className="px-4 py-3 whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 whitespace-nowrap">Reviewed</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lecturers.map((lecturer) => {
                  const displayName = lecturer.full_name || lecturer.username || 'Lecturer';
                  const instLabel = lecturer.is_self_employed
                    ? 'Self-Employed'
                    : lecturer.institution_name || '—';
                  const emailVal = (lecturer.email || lecturer.correspondence_email || '').trim();
                  const phoneVal = (lecturer.phone_number || '').trim();
                  const waHref = buildWhatsAppHref(
                    phoneVal,
                    `Hello ${displayName}, reaching out from My Scholar Admin.`
                  );
                  const hasSafeAvatar = isSafeHttpOrRelativeImageUrl(lecturer.avatar_url);
                  const busy = actingId === lecturer.id;

                  return (
                    <tr
                      key={lecturer.id}
                      data-testid={`admin-lecturer-row-${lecturer.id}`}
                      className="hover:bg-slate-50/70 align-top"
                    >
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <InitialsAvatar
                            name={displayName}
                            id={lecturer.id}
                            avatarUrl={hasSafeAvatar ? lecturer.avatar_url : null}
                            size="md"
                          />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setSelectedLecturer(lecturer)}
                              className="font-semibold text-slate-900 hover:text-[#1E3A5F] hover:underline text-left block truncate max-w-[180px]"
                            >
                              {displayName}
                            </button>
                            {lecturer.username && (
                              <span className="font-mono text-[11px] text-slate-500">
                                @{lecturer.username}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-xs text-slate-700 min-w-[160px]">
                        <p className="font-medium text-slate-900">{instLabel}</p>
                        <p className="text-slate-600 mt-0.5">
                          {lecturer.program_name || lecturer.department || '—'}
                        </p>
                      </td>

                      <td className="px-4 py-3.5 max-w-[220px]">
                        {lecturer.courses_taught.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {lecturer.courses_taught.slice(0, 3).map((tag) => (
                              <span
                                key={`${lecturer.id}-${tag}`}
                                className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-800"
                              >
                                {tag}
                              </span>
                            ))}
                            {lecturer.courses_taught.length > 3 && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                                +{lecturer.courses_taught.length - 3}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">None listed</span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        <p className="font-mono font-semibold text-slate-900 tabular-nums">
                          {lecturer.session_rate_zmw && lecturer.session_rate_zmw > 0
                            ? `${formatZmw(lecturer.session_rate_zmw)}/hr`
                            : 'Rate TBD'}
                        </p>
                        <p className="text-slate-600 mt-0.5">
                          {formatTeachingModeLabel(lecturer.teaching_mode)}
                        </p>
                      </td>

                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        <div className="space-y-1">
                          {emailVal ? (
                            <a
                              href={`mailto:${emailVal}`}
                              className="inline-flex items-center gap-1 text-[#1E3A5F] hover:underline max-w-[180px] truncate block"
                              title={emailVal}
                            >
                              <Mail className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span className="truncate">{emailVal}</span>
                            </a>
                          ) : (
                            <span className="text-slate-400 block">No email</span>
                          )}
                          {phoneVal ? (
                            <div className="flex items-center gap-2">
                              <a
                                href={`tel:${phoneVal.replace(/\s+/g, '')}`}
                                className="inline-flex items-center gap-1 text-slate-700 hover:text-[#1E3A5F] hover:underline font-mono text-[11px]"
                              >
                                <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>{phoneVal}</span>
                              </a>
                              {waHref && (
                                <a
                                  href={waHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Open WhatsApp chat"
                                  className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline text-[11px] font-medium"
                                >
                                  <MessageCircle className="h-3 w-3" aria-hidden="true" />
                                  <span>WA</span>
                                </a>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 block">No phone</span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="space-y-1">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getStatusBadgeClasses(
                              lecturer
                            )}`}
                          >
                            {lecturer.is_verified_lecturer ? (
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            ) : lecturer.lecturer_status === 'pending_review' ? (
                              <Clock className="h-3 w-3" aria-hidden="true" />
                            ) : null}
                            <span>{formatLecturerStatusLabel(lecturer.lecturer_status)}</span>
                          </span>
                          {lecturer.ai_screening_status && (
                            <div className="text-[11px] text-slate-500 flex items-center gap-1">
                              <Sparkles className="h-3 w-3 text-[#1E3A5F]" aria-hidden="true" />
                              <span>
                                {formatAiScreeningLabel(lecturer.ai_screening_status)}
                                {lecturer.ai_screening_score !== null &&
                                lecturer.ai_screening_score !== undefined
                                  ? ` · ${lecturer.ai_screening_score}`
                                  : ''}
                              </span>
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {lecturer.reviewed_at
                          ? new Date(lecturer.reviewed_at).toLocaleDateString()
                          : lecturer.submitted_at
                            ? `Sub. ${new Date(lecturer.submitted_at).toLocaleDateString()}`
                            : '—'}
                      </td>

                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {(() => {
                            const extraDocs = Array.isArray(lecturer.additional_proof_docs)
                              ? lecturer.additional_proof_docs.filter((d) => isSafeProofUrl(d.url))
                              : [];
                            const hasPrimary = isSafeProofUrl(lecturer.qualification_doc_url);
                            const totalDocs = (hasPrimary ? 1 : 0) + extraDocs.length;
                            if (totalDocs === 0) return null;
                            return (
                              <button
                                type="button"
                                onClick={() => {
                                  if (totalDocs === 1) {
                                    if (hasPrimary) {
                                      void handleOpenCredentialDoc(lecturer);
                                    } else if (extraDocs[0]) {
                                      void handleOpenCredentialDoc(lecturer, extraDocs[0]);
                                    }
                                  } else {
                                    setSelectedLecturer(lecturer);
                                  }
                                }}
                                title="Inspect uploaded verification documents"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-slate-50"
                              >
                                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Docs ({totalDocs})</span>
                              </button>
                            );
                          })()}

                          <button
                            type="button"
                            onClick={() => setSelectedLecturer(lecturer)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Details</span>
                          </button>

                          {!lecturer.is_verified_lecturer && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReviewAction(lecturer, 'approve')}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>Approve</span>
                            </button>
                          )}

                          {lecturer.is_verified_lecturer && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setActionNote('');
                                setActionModal({ lecturer, action: 'suspend' });
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                            >
                              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Suspend</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Full Lecturer Details Drawer / Modal */}
      {selectedLecturer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Lecturer Full Profile Details"
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/60"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedLecturer(null);
          }}
        >
          <div className="w-full max-w-2xl bg-white h-full overflow-y-auto shadow-2xl border-l border-slate-200 flex flex-col">
            {/* Drawer Header */}
            <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <InitialsAvatar
                  name={selectedLecturer.full_name || selectedLecturer.username || 'Lecturer'}
                  id={selectedLecturer.id}
                  avatarUrl={
                    isSafeHttpOrRelativeImageUrl(selectedLecturer.avatar_url)
                      ? selectedLecturer.avatar_url
                      : null
                  }
                  size="lg"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg font-semibold text-slate-900">
                      {selectedLecturer.full_name || selectedLecturer.username}
                    </h3>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getStatusBadgeClasses(
                        selectedLecturer
                      )}`}
                    >
                      {selectedLecturer.is_verified_lecturer && (
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{formatLecturerStatusLabel(selectedLecturer.lecturer_status)}</span>
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {selectedLecturer.is_self_employed
                      ? 'Self-Employed Lecturer'
                      : selectedLecturer.institution_name || 'Institution on file'}
                    {selectedLecturer.department ? ` · ${selectedLecturer.department}` : ''}
                    {selectedLecturer.program_name ? ` · ${selectedLecturer.program_name}` : ''}
                  </p>
                  {selectedLecturer.username && (
                    <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                      @{selectedLecturer.username}
                      {selectedLecturer.profile_completion_pct !== undefined
                        ? ` · ${selectedLecturer.profile_completion_pct}% complete`
                        : ''}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close lecturer details drawer"
                onClick={() => setSelectedLecturer(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Drawer Content */}
            <div className="p-6 space-y-6 flex-1">
              {/* Contact Strip */}
              <div className="rounded-xl border border-slate-200 bg-[#F8F9FB] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-slate-500 font-medium">Email</p>
                  {(selectedLecturer.email || selectedLecturer.correspondence_email) ? (
                    <a
                      href={`mailto:${selectedLecturer.email || selectedLecturer.correspondence_email}`}
                      className="mt-1 inline-flex items-center gap-1.5 text-[#1E3A5F] font-medium hover:underline break-all"
                    >
                      <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{selectedLecturer.email || selectedLecturer.correspondence_email}</span>
                    </a>
                  ) : (
                    <p className="mt-1 text-slate-400">Not provided</p>
                  )}
                </div>
                <div>
                  <p className="text-slate-500 font-medium">Phone &amp; WhatsApp</p>
                  {selectedLecturer.phone_number ? (
                    <div className="mt-1 flex flex-wrap items-center gap-3">
                      <a
                        href={`tel:${selectedLecturer.phone_number.replace(/\s+/g, '')}`}
                        className="inline-flex items-center gap-1 text-slate-900 font-mono font-medium hover:text-[#1E3A5F] hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{selectedLecturer.phone_number}</span>
                      </a>
                      {buildWhatsAppHref(
                        selectedLecturer.phone_number,
                        `Hello ${selectedLecturer.full_name || 'Lecturer'}, reaching out from My Scholar Admin.`
                      ) && (
                        <a
                          href={
                            buildWhatsAppHref(
                              selectedLecturer.phone_number,
                              `Hello ${selectedLecturer.full_name || 'Lecturer'}, reaching out from My Scholar Admin.`
                            )!
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-800"
                        >
                          <MessageCircle className="h-3 w-3" aria-hidden="true" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                    </div>
                  ) : (
                    <p className="mt-1 text-slate-400">Not provided</p>
                  )}
                </div>
                <div>
                  <p className="text-slate-500 font-medium">Rate &amp; Default Duration</p>
                  <p className="mt-1 font-mono font-semibold text-slate-900 tabular-nums">
                    {selectedLecturer.session_rate_zmw && selectedLecturer.session_rate_zmw > 0
                      ? `${formatZmw(selectedLecturer.session_rate_zmw)} / ${
                          selectedLecturer.session_duration_mins || 60
                        } mins`
                      : 'Not set'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 font-medium">Teaching Mode</p>
                  <p className="mt-1 font-medium text-slate-900">
                    {formatTeachingModeLabel(selectedLecturer.teaching_mode)}
                  </p>
                </div>
              </div>

              {/* Bio */}
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Full Bio
                </h4>
                <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                  {selectedLecturer.bio || 'No bio provided.'}
                </p>
              </div>

              {/* Academic Profile */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 p-4">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    Qualifications
                  </h4>
                  <p className="text-sm text-slate-800 leading-relaxed">
                    {selectedLecturer.qualifications || '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 p-4">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    Specialization
                  </h4>
                  <p className="text-sm text-slate-800 leading-relaxed">
                    {selectedLecturer.specialization || '—'}
                  </p>
                </div>
              </div>

              {/* Teaching Experience */}
              <div className="rounded-xl border border-slate-200 p-4">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Teaching Experience
                </h4>
                <p className="text-sm text-slate-800 leading-relaxed">
                  {selectedLecturer.teaching_experience_summary || '—'}
                </p>
                {selectedLecturer.years_of_experience !== null &&
                  selectedLecturer.years_of_experience !== undefined && (
                    <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
                      Years of experience: {selectedLecturer.years_of_experience}
                    </p>
                  )}
              </div>

              {/* Weekly Availability */}
              <div className="rounded-xl border border-slate-200 p-4 flex items-start gap-2.5">
                <CalendarClock className="h-4 w-4 text-[#1E3A5F] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Weekly Availability
                  </h4>
                  <p className="mt-1 text-sm text-slate-800">
                    {normalizeAvailabilityText(selectedLecturer.availability) || 'Not specified'}
                  </p>
                </div>
              </div>

              {/* Courses Taught */}
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Courses Taught ({selectedLecturer.courses_taught.length})
                </h4>
                {selectedLecturer.courses_taught.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedLecturer.courses_taught.map((tag) => (
                      <span
                        key={`drawer-${selectedLecturer.id}-${tag}`}
                        className="rounded-md bg-slate-100 border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-800"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">No course tags added.</p>
                )}
              </div>

              {/* Verification Proof */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Verification Proof Document
                      </h4>
                      <p className="text-xs text-slate-700 truncate mt-0.5">
                        {selectedLecturer.qualification_doc_name ||
                          (selectedLecturer.qualification_doc_url
                            ? selectedLecturer.qualification_doc_url
                            : 'No document uploaded')}
                      </p>
                    </div>
                  </div>
                  {isSafeProofUrl(selectedLecturer.qualification_doc_url) && (
                    <button
                      type="button"
                      onClick={() => handleOpenCredentialDoc(selectedLecturer)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Inspect Proof</span>
                    </button>
                  )}
                </div>
                {Array.isArray(selectedLecturer.additional_proof_docs) &&
                  selectedLecturer.additional_proof_docs.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      {selectedLecturer.additional_proof_docs.map((doc, idx) => (
                        <div
                          key={`${doc.url}-${idx}`}
                          className="flex items-center justify-between gap-3 text-xs"
                        >
                          <span className="truncate text-slate-700">{doc.name}</span>
                          {isSafeProofUrl(doc.url) && (
                            <button
                              type="button"
                              onClick={() => handleOpenCredentialDoc(selectedLecturer, doc)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-[#1E3A5F] hover:bg-slate-100 shrink-0"
                            >
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              <span>Inspect</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
              </div>

              {/* AI Screening Summary */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                      AI Pre-Screening
                    </h4>
                  </div>
                  <span className="text-xs font-semibold text-slate-900 tabular-nums">
                    {formatAiScreeningLabel(selectedLecturer.ai_screening_status)}
                    {selectedLecturer.ai_screening_score !== null &&
                    selectedLecturer.ai_screening_score !== undefined
                      ? ` · ${selectedLecturer.ai_screening_score}/100`
                      : ''}
                  </span>
                </div>
                {selectedLecturer.ai_screening_summary.length > 0 ? (
                  <ul className="space-y-1 list-disc pl-4 text-xs text-slate-700">
                    {selectedLecturer.ai_screening_summary.map((line, i) => (
                      <li key={`drawer-ai-${i}`}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No AI pre-screening notes recorded.</p>
                )}
              </div>

              {/* Admin Notes / Rejection Reason / Audit Timestamps */}
              {(selectedLecturer.admin_note ||
                selectedLecturer.rejection_reason ||
                selectedLecturer.reviewed_at ||
                selectedLecturer.created_at) && (
                <div className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
                  <h4 className="font-semibold uppercase tracking-wider text-slate-500">
                    Review History &amp; Notes
                  </h4>
                  {selectedLecturer.admin_note && (
                    <p className="text-slate-800">
                      <span className="font-medium">Admin Note:</span>{' '}
                      {selectedLecturer.admin_note}
                    </p>
                  )}
                  {selectedLecturer.rejection_reason && (
                    <p className="text-red-700">
                      <span className="font-medium">Rejection / Suspension Reason:</span>{' '}
                      {selectedLecturer.rejection_reason}
                    </p>
                  )}
                  <p className="text-slate-500 tabular-nums">
                    {selectedLecturer.created_at
                      ? `Joined ${new Date(selectedLecturer.created_at).toLocaleDateString()}`
                      : ''}
                    {selectedLecturer.submitted_at
                      ? ` · Submitted ${new Date(selectedLecturer.submitted_at).toLocaleDateString()}`
                      : ''}
                    {selectedLecturer.reviewed_at
                      ? ` · Last reviewed ${new Date(selectedLecturer.reviewed_at).toLocaleString()}`
                      : ''}
                  </p>
                </div>
              )}
            </div>

            {/* Sticky Drawer Action Footer */}
            <div className="sticky bottom-0 bg-white border-t border-slate-200 px-6 py-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={actingId === selectedLecturer.id}
                onClick={() => {
                  setActionNote('');
                  setActionModal({ lecturer: selectedLecturer, action: 'request_info' });
                }}
                className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950 hover:bg-amber-100 disabled:opacity-60"
              >
                Request Info
              </button>

              {selectedLecturer.is_verified_lecturer ? (
                <button
                  type="button"
                  disabled={actingId === selectedLecturer.id}
                  onClick={() => {
                    setActionNote('');
                    setActionModal({ lecturer: selectedLecturer, action: 'suspend' });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                >
                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Revoke / Suspend</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={actingId === selectedLecturer.id}
                    onClick={() => {
                      setActionNote('');
                      setActionModal({ lecturer: selectedLecturer, action: 'reject' });
                    }}
                    className="rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={actingId === selectedLecturer.id}
                    onClick={() => handleReviewAction(selectedLecturer, 'approve')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
                  >
                    {actingId === selectedLecturer.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Approve Lecturer</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Action Confirmation Modal (Request Info / Suspend / Reject) */}
      {actionModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Lecturer Review Action"
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/75"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {actionModal.action === 'reject'
                  ? 'Reject Lecturer Application'
                  : actionModal.action === 'suspend'
                    ? 'Revoke Verification & Suspend'
                    : 'Request Additional Information'}
              </h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => {
                  setActionModal(null);
                  setActionNote('');
                }}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleReviewAction(actionModal.lecturer, actionModal.action, actionNote);
              }}
              className="p-5 space-y-4"
            >
              <p className="text-xs text-slate-600">
                Lecturer:{' '}
                <span className="font-semibold text-slate-900">
                  {actionModal.lecturer.full_name || actionModal.lecturer.username}
                </span>
              </p>
              {actionModal.action === 'suspend' && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                  Suspending immediately removes this lecturer from the public student Marketplace and blocks new tuition bookings.
                </p>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {actionModal.action === 'reject'
                    ? 'Rejection reason (required)'
                    : actionModal.action === 'suspend'
                      ? 'Suspension / revocation note (optional)'
                      : 'Note shown to lecturer (optional)'}
                </label>
                <textarea
                  rows={4}
                  required={actionModal.action === 'reject'}
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder={
                    actionModal.action === 'reject'
                      ? 'Explain why this application could not be approved…'
                      : actionModal.action === 'suspend'
                        ? 'Reason for revoking verification or suspending…'
                        : 'Ask for clearer ID proof, updated qualifications, or course details…'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActionModal(null);
                    setActionNote('');
                  }}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actingId === actionModal.lecturer.id}
                  className={`rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-60 ${
                    actionModal.action === 'request_info'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-red-600 hover:bg-red-700'
                  }`}
                >
                  {actingId === actionModal.lecturer.id
                    ? 'Saving…'
                    : actionModal.action === 'reject'
                      ? 'Confirm Reject'
                      : actionModal.action === 'suspend'
                        ? 'Confirm Suspend'
                        : 'Send Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Proof Document Preview Modal */}
      {docPreviewUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Lecturer Qualification Document"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75"
        >
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
              <h3 className="font-display text-sm font-semibold text-slate-900 truncate">
                {docPreviewTitle}
              </h3>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={docPreviewUrl}
                  download
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download</span>
                </a>
                <a
                  href={docPreviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49]"
                >
                  <span>Open Tab</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => setDocPreviewUrl(null)}
                  aria-label="Close credential preview"
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 min-h-[420px] overflow-auto flex items-center justify-center">
              {/\.(png|jpe?g|webp|gif)(\?|$)/i.test(docPreviewUrl) ? (
                <img
                  src={docPreviewUrl}
                  alt={docPreviewTitle}
                  className="max-w-full max-h-[74vh] object-contain p-4"
                />
              ) : (
                <iframe
                  title={docPreviewTitle}
                  src={docPreviewUrl}
                  className="w-full h-full min-h-[460px] border-0"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

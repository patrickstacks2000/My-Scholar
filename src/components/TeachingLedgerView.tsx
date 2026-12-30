import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Trash2,
  Video,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  addLecturerCourse,
  cancelTuitionBooking,
  completeTuitionBookingAndRecordCommission,
  confirmTuitionBooking,
  deleteLecturerCourse,
  fetchInstitutionsAndPrograms,
  fetchLecturerWorkspaceData,
  fetchLecturerCourseCredits,
  updateLecturerProfileSettings,
  updateTuitionBookingMeetingDetails,
} from '../lib/supabase';
import {
  filterProgramsByInstitution,
  isApprovedLecturer,
  type Institution,
  type Profile,
  type Program,
} from '../utils/academic';
import { buildWhatsAppHref } from '../utils/lecturerOnboarding';
import {
  ALLOWED_SESSION_DURATIONS,
  formatBookingStatusLabel,
  formatPayoutStatusLabel,
  formatSessionModeLabel,
  formatZmw,
  getSafeExternalHttpUrl,
  normalizeSessionMode,
  readSessionAttendanceMap,
  recordSessionAttendance,
  summarizeCommissionLedger,
  validateLecturerCourseForm,
  validateLecturerRateForm,
  validateMeetingLocationInput,
  type BookingAttendanceRecord,
  type CommissionLedgerEntry,
  type LecturerCourse,
  type SessionMode,
} from '../utils/tuition';
import {
  fetchMyLecturerTuitionBookings,
  respondToTuitionBooking,
  type TuitionBookingExtended,
} from '../utils/tuitionApi';

interface TeachingLedgerViewProps {
  profile: Profile;
  onProfileUpdated: (updated: Profile) => void;
}

export function TeachingLedgerView({
  profile,
  onProfileUpdated,
}: TeachingLedgerViewProps) {
  const [courses, setCourses] = useState<LecturerCourse[]>([]);
  const [bookings, setBookings] = useState<TuitionBookingExtended[]>([]);
  const [ledger, setLedger] = useState<CommissionLedgerEntry[]>([]);
  const [shortCourseCredits, setShortCourseCredits] = useState(0);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  // Profile & rate form
  const [qualifications, setQualifications] = useState(profile.qualifications ?? '');
  const [sessionDurationMins, setSessionDurationMins] = useState<number>(
    profile.session_duration_mins && profile.session_duration_mins > 0
      ? profile.session_duration_mins
      : 60
  );
  const [sessionRateZmw, setSessionRateZmw] = useState<string>(
    profile.session_rate_zmw !== null && profile.session_rate_zmw !== undefined
      ? String(profile.session_rate_zmw)
      : '150'
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // Add eligible course form
  const [newCourseCode, setNewCourseCode] = useState('');
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseInstId, setNewCourseInstId] = useState(profile.institution_id ?? '');
  const [newCourseProgId, setNewCourseProgId] = useState(profile.program_id ?? '');
  const [addingCourse, setAddingCourse] = useState(false);
  const [deletingCourseId, setDeletingCourseId] = useState<string | null>(null);

  // Booking actions & inline link editor
  const [actingBookingId, setActingBookingId] = useState<string | null>(null);
  const [editingBookingId, setEditingBookingId] = useState<string | null>(null);
  const [editingAction, setEditingAction] = useState<'confirm' | 'edit'>('confirm');
  const [editingMode, setEditingMode] = useState<SessionMode>('online');
  const [editingLocation, setEditingLocation] = useState('');
  const [copiedBookingId, setCopiedBookingId] = useState<string | null>(null);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, BookingAttendanceRecord>>(
    () => readSessionAttendanceMap()
  );

  const loadWorkspace = async (forceRefresh: boolean = false) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const approved = isApprovedLecturer(profile);
      const [workspaceRes, apiBookingsRes, catalogRes, courseCreditsRes] = await Promise.allSettled([
        fetchLecturerWorkspaceData(profile.id, { includeBookings: !approved }),
        approved
          ? fetchMyLecturerTuitionBookings({ forceRefresh })
          : Promise.resolve(null),
        fetchInstitutionsAndPrograms({ forceRefresh }),
        approved ? fetchLecturerCourseCredits() : Promise.resolve(0),
      ]);

      const loadFailures: string[] = [];

      if (workspaceRes.status === 'fulfilled') {
        setCourses(workspaceRes.value.courses);
        setLedger(workspaceRes.value.ledger);
      } else {
        throw workspaceRes.reason;
      }

      if (apiBookingsRes.status === 'fulfilled' && apiBookingsRes.value !== null) {
        setBookings(apiBookingsRes.value);
      } else {
        if (apiBookingsRes.status === 'rejected') {
          loadFailures.push('tuition bookings');
        }
        setBookings(workspaceRes.value.bookings);
      }

      if (catalogRes.status === 'fulfilled') {
        setInstitutions(catalogRes.value.institutions);
        setPrograms(catalogRes.value.programs);
      } else {
        setInstitutions([]);
        setPrograms([]);
        loadFailures.push('institutions');
      }

      if (courseCreditsRes.status === 'fulfilled') {
        setShortCourseCredits(courseCreditsRes.value);
      } else {
        setShortCourseCredits(0);
        loadFailures.push('course credits');
      }

      if (loadFailures.length > 0) {
        setErrorMessage(`Some workspace data could not be loaded (${loadFailures.join(', ')}).`);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load Teaching & Ledger workspace.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspace(false);
  }, [profile.id]);

  useEffect(() => {
    setQualifications(profile.qualifications ?? '');
    if (profile.session_duration_mins && profile.session_duration_mins > 0) {
      setSessionDurationMins(profile.session_duration_mins);
    }
    if (profile.session_rate_zmw !== null && profile.session_rate_zmw !== undefined) {
      setSessionRateZmw(String(profile.session_rate_zmw));
    }
  }, [profile.qualifications, profile.session_duration_mins, profile.session_rate_zmw]);

  const ledgerSummary = useMemo(() => summarizeCommissionLedger(ledger), [ledger]);
  const coursePrograms = useMemo(
    () => filterProgramsByInstitution(programs, newCourseInstId),
    [programs, newCourseInstId]
  );

  const handleSaveRates = async (event: React.FormEvent) => {
    event.preventDefault();
    setNoticeMessage(null);
    const err = validateLecturerRateForm({
      qualifications,
      sessionDurationMins,
      sessionRateZmw,
    });
    if (err) {
      setErrorMessage(err);
      return;
    }

    setSavingSettings(true);
    setErrorMessage(null);
    try {
      const updated = await updateLecturerProfileSettings({
        lecturerId: profile.id,
        qualifications,
        sessionDurationMins,
        sessionRateZmw: Number(sessionRateZmw),
      });
      onProfileUpdated(updated);
      setNoticeMessage('Teaching qualifications, session duration, and ZMW rate saved.');
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddCourse = async (event: React.FormEvent) => {
    event.preventDefault();
    setNoticeMessage(null);
    const err = validateLecturerCourseForm({
      courseCode: newCourseCode,
      courseTitle: newCourseTitle,
    });
    if (err) {
      setErrorMessage(err);
      return;
    }

    setAddingCourse(true);
    setErrorMessage(null);
    try {
      const created = await addLecturerCourse({
        lecturerId: profile.id,
        courseCode: newCourseCode,
        courseTitle: newCourseTitle,
        institutionId: newCourseInstId || profile.institution_id || null,
        programId: newCourseProgId || profile.program_id || null,
      });
      setCourses((prev) => [created, ...prev]);
      setNewCourseCode('');
      setNewCourseTitle('');
      setNoticeMessage(`Added ${created.course_code} (${created.course_title}) to eligible courses.`);
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to add eligible course.');
    } finally {
      setAddingCourse(false);
    }
  };

  const handleDeleteCourse = async (course: LecturerCourse) => {
    setDeletingCourseId(course.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await deleteLecturerCourse(course.id);
      setCourses((prev) => prev.filter((c) => c.id !== course.id));
      setNoticeMessage(`Removed ${course.course_code} from eligible courses.`);
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to remove course.');
    } finally {
      setDeletingCourseId(null);
    }
  };

  const openBookingEditor = (booking: TuitionBookingExtended, action: 'confirm' | 'edit') => {
    setEditingBookingId(booking.id);
    setEditingAction(action);
    setEditingMode(normalizeSessionMode(booking.session_mode));
    const rawLoc = booking.meeting_link_or_location ?? '';
    setEditingLocation(rawLoc.startsWith('Topic:') ? '' : rawLoc);
    setErrorMessage(null);
  };

  const handleSaveBookingLinkOrConfirm = async (booking: TuitionBookingExtended) => {
    const trimmed = editingLocation.trim();
    if (trimmed) {
      const linkErr = validateMeetingLocationInput(editingMode, trimmed);
      if (linkErr) {
        setErrorMessage(linkErr);
        return;
      }
    }

    setActingBookingId(booking.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      let updated: TuitionBookingExtended;
      try {
        updated = await respondToTuitionBooking({
          bookingId: booking.id,
          action: editingAction === 'confirm' ? 'accept' : 'update_link',
          meetingLinkOrLocation: trimmed || undefined,
        });
      } catch (apiErr) {
        if (
          apiErr instanceof Error &&
          /wait for admin payment verification/i.test(apiErr.message)
        ) {
          throw apiErr;
        }
        updated =
          editingAction === 'confirm'
            ? await confirmTuitionBooking({
                bookingId: booking.id,
                sessionMode: editingMode,
                meetingLinkOrLocation: trimmed || null,
              })
            : await updateTuitionBookingMeetingDetails({
                bookingId: booking.id,
                sessionMode: editingMode,
                meetingLinkOrLocation: trimmed || null,
              });
      }

      setBookings((prev) =>
        prev.map((b) =>
          b.id === booking.id
            ? {
                ...b,
                status: updated.status,
                session_mode: updated.session_mode ?? editingMode,
                meeting_link_or_location: updated.meeting_link_or_location,
              }
            : b
        )
      );
      setEditingBookingId(null);
      setNoticeMessage(
        editingAction === 'confirm'
          ? 'Tuition session accepted & confirmed! Contact details and link are now visible to the student.'
          : 'Session link / venue updated.'
      );
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to save session details.');
    } finally {
      setActingBookingId(null);
    }
  };

  const handleCompleteBooking = async (bookingId: string) => {
    setActingBookingId(bookingId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updatedAttendance = recordSessionAttendance({
        bookingId,
        actor: 'lecturer',
      });
      setAttendanceMap(updatedAttendance);
      await respondToTuitionBooking({ bookingId, action: 'complete' }).catch(() => null);
      await completeTuitionBookingAndRecordCommission(bookingId).catch(() => null);
      await loadWorkspace();
      setNoticeMessage(
        'Session marked completed and recorded in your Commission Ledger.'
      );
    } catch (e) {
      setErrorMessage(
        e instanceof Error ? e.message : 'Unable to complete session and record commission.'
      );
    } finally {
      setActingBookingId(null);
    }
  };

  const handleCancelNoShow = async (bookingId: string, actionLabel: 'decline' | 'cancel' = 'decline') => {
    setActingBookingId(bookingId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updatedAttendance = recordSessionAttendance({
        bookingId,
        actor: 'lecturer',
        disputeNote:
          actionLabel === 'decline'
            ? 'Declined by lecturer'
            : 'Cancelled / no-show logged by lecturer',
      });
      setAttendanceMap(updatedAttendance);
      const updated = await respondToTuitionBooking({
        bookingId,
        action: 'decline',
      }).catch(() => cancelTuitionBooking(bookingId));
      setBookings((prev) =>
        prev.map((b) => (b.id === bookingId ? { ...b, status: updated.status } : b))
      );
      setNoticeMessage(
        actionLabel === 'decline'
          ? 'Booking request declined.'
          : 'Session cancelled and no-show note recorded.'
      );
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to update booking.');
    } finally {
      setActingBookingId(null);
    }
  };

  const handleCopyDetails = async (bookingId: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedBookingId(bookingId);
      window.setTimeout(() => {
        setCopiedBookingId((curr) => (curr === bookingId ? null : curr));
      }, 2000);
    } catch {
      setErrorMessage('Copy failed — please highlight and copy the details manually.');
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Teaching &amp; Ledger
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage eligible tuition courses, session pricing, student bookings, and net payouts.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadWorkspace(true)}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 self-start sm:self-auto whitespace-nowrap"
        >
          <RefreshCw
            className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </section>

      {!isApprovedLecturer(profile) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <Lock className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
          <span>
            Verification Pending — publishing paid tuition listings and receiving booking payouts are locked until an administrator approves your complete Lecturer Profile.
          </span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadWorkspace(true)}
            className="text-xs font-semibold underline hover:no-underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {noticeMessage && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
        >
          <CheckCircle2
            className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600"
            aria-hidden="true"
          />
          <span>{noticeMessage}</span>
        </div>
      )}

      {/* Commission Summary Cards */}
      <section aria-label="Commission summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-sm font-medium">Total Earned (Net)</span>
            <Wallet className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p
            data-testid="ledger-total-net"
            className="mt-3 font-display text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums"
          >
            {loading ? '—' : formatZmw(ledgerSummary.totalEarnedNetZmw)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            70% lecturer share after tax across {ledgerSummary.sessionCount}{' '}
            {ledgerSummary.sessionCount === 1 ? 'session' : 'sessions'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-sm font-medium">Pending / Ready Payout</span>
            <CalendarCheck2 className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p
            data-testid="ledger-pending-payout"
            className="mt-3 font-display text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums"
          >
            {loading ? '—' : formatZmw(ledgerSummary.pendingOrReadyPayoutZmw)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            Held in escrow or ready for disbursement ({formatZmw(ledgerSummary.paidOutZmw)} paid out)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-sm font-medium">Platform Share (30%)</span>
            <BookOpen className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p
            data-testid="ledger-platform-share"
            className="mt-3 font-display text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums"
          >
            {loading ? '—' : formatZmw(ledgerSummary.totalPlatformCommissionZmw)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            Gross fees {formatZmw(ledgerSummary.totalGrossZmw)} · Tax deducted{' '}
            {formatZmw(ledgerSummary.totalTaxDeductedZmw)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-sm font-medium">Short-Course Credits</span>
            <Wallet className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p data-testid="ledger-short-course-credit" className="mt-3 font-display text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : formatZmw(shortCourseCredits)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Lecturer share from verified paid course enrollments; reflected in course payout totals.
          </p>
        </div>
      </section>

      {/* Incoming Bookings */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Incoming Tuition Bookings
          </h2>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {bookings.length} {bookings.length === 1 ? 'booking' : 'bookings'}
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : bookings.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900">No student bookings yet</p>
            <p className="mt-1 text-sm text-slate-600">
              Add your eligible courses and session rate below so students can match with you in Lecturer Hub.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {bookings.map((booking) => {
              const busy = actingBookingId === booking.id;
              const isEditing = editingBookingId === booking.id;
              const statusLower = String(booking.status || '').toLowerCase();
              const isAwaitingPayment = statusLower === 'awaiting_payment_verification';
              const isPaidAwaiting = statusLower === 'paid_awaiting_lecturer' || statusLower === 'pending';
              const isConfirmed = statusLower === 'confirmed';
              const isCompleted = statusLower === 'completed';
              const isCancelledOrDeclined =
                statusLower === 'cancelled' || statusLower === 'declined';
              const mode = normalizeSessionMode(booking.session_mode);
              const safeUrl = getSafeExternalHttpUrl(booking.meeting_link_or_location);
              const rawLocation = (booking.meeting_link_or_location ?? '').trim();
              const cleanLocation = rawLocation.startsWith('Topic:') ? '' : rawLocation;
              const attendance = attendanceMap[booking.id];
              const studentLabel =
                booking.student?.full_name ||
                booking.student?.username ||
                `Student ${booking.student_id.slice(0, 8)}`;
              const studentPhone = booking.student?.phone_number ?? null;
              const studentWaHref = buildWhatsAppHref(
                studentPhone,
                `Hello ${studentLabel}, regarding your My Scholar tuition booking for ${booking.course_code}.`
              );

              return (
                <div
                  key={booking.id}
                  data-testid={`lecturer-booking-${booking.id}`}
                  className="p-5 sm:px-6 space-y-3 hover:bg-slate-50/40"
                >
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-slate-900">
                          {booking.course_code}
                        </span>
                        <span className="text-sm font-medium text-slate-800">
                          · {studentLabel}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium border ${
                            mode === 'in_person'
                              ? 'bg-slate-100 text-slate-800 border-slate-200'
                              : 'bg-blue-50 text-[#1E3A5F] border-blue-200'
                          }`}
                        >
                          {mode === 'in_person' ? (
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Video className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{formatSessionModeLabel(mode)}</span>
                        </span>
                        <span
                          className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium border ${
                            isCompleted
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : isConfirmed
                                ? 'bg-blue-50 text-[#1E3A5F] border-blue-200'
                                : isCancelledOrDeclined
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : isPaidAwaiting
                                    ? 'bg-sky-50 text-sky-900 border-sky-200'
                                    : 'bg-amber-50 text-amber-900 border-amber-200'
                          }`}
                        >
                          {formatBookingStatusLabel(booking.status)}
                        </span>
                        {isAwaitingPayment ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            <span>Awaiting Admin Payment Verification</span>
                          </span>
                        ) : !isCancelledOrDeclined ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            <span>Payment Verified</span>
                          </span>
                        ) : null}
                      </div>

                      <p className="text-xs text-slate-600 tabular-nums">
                        {new Date(booking.session_date).toLocaleString()} · {booking.duration_mins}{' '}
                        mins ·{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {formatZmw(booking.gross_amount_zmw)}
                        </span>
                        {booking.payment_reference && (
                          <>
                            {' · '}
                            <span className="font-mono text-[#1E3A5F]">
                              Ref: {booking.payment_reference}
                            </span>
                          </>
                        )}
                      </p>

                      {booking.topic_note && (
                        <p className="text-xs text-slate-700">
                          <span className="font-medium text-slate-900">Topic / Questions:</span>{' '}
                          {booking.topic_note}
                        </p>
                      )}

                      {!isAwaitingPayment && !isCancelledOrDeclined && studentPhone && (
                        <div className="flex flex-wrap items-center gap-2.5 text-xs pt-0.5">
                          <a
                            href={`tel:${studentPhone.replace(/\s+/g, '')}`}
                            className="inline-flex items-center gap-1 font-mono text-slate-700 hover:text-[#1E3A5F] hover:underline"
                          >
                            <Phone className="h-3 w-3" aria-hidden="true" />
                            <span>{studentPhone}</span>
                          </a>
                          {studentWaHref && (
                            <a
                              href={studentWaHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-800"
                            >
                              <MessageCircle className="h-3 w-3" aria-hidden="true" />
                              <span>WhatsApp Student</span>
                            </a>
                          )}
                        </div>
                      )}

                      {isConfirmed && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                          {safeUrl ? (
                            <>
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Join Session</span>
                              </a>
                              <span className="text-slate-600 truncate max-w-xs" title={safeUrl}>
                                {safeUrl}
                              </span>
                            </>
                          ) : cleanLocation ? (
                            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
                              <MapPin className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                              <span className="text-slate-800">{cleanLocation}</span>
                              <button
                                type="button"
                                onClick={() => handleCopyDetails(booking.id, cleanLocation)}
                                className="inline-flex items-center gap-1 text-[#1E3A5F] font-medium hover:underline whitespace-nowrap"
                              >
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                <span>
                                  {copiedBookingId === booking.id ? 'Copied' : 'Copy Details'}
                                </span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-amber-800">
                              No meeting link or venue added yet — click Update Link to share it with the student.
                            </span>
                          )}
                        </div>
                      )}

                      {(attendance?.studentAttendedAt || attendance?.lecturerAttendedAt || attendance?.disputeNote) && (
                        <p className="text-xs text-slate-500">
                          {attendance.studentAttendedAt ? 'Student marked attended · ' : ''}
                          {attendance.lecturerAttendedAt ? 'Lecturer confirmed attendance · ' : ''}
                          {attendance.disputeNote ? attendance.disputeNote : ''}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {(isPaidAwaiting || isAwaitingPayment) && !isEditing && (
                        <button
                          type="button"
                          disabled={busy || isAwaitingPayment}
                          title={
                            isAwaitingPayment
                              ? 'Wait for Admin payment verification before accepting'
                              : undefined
                          }
                          onClick={() => openBookingEditor(booking, 'confirm')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Accept &amp; Add Link</span>
                        </button>
                      )}

                      {isConfirmed && !isEditing && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openBookingEditor(booking, 'edit')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Update Link</span>
                        </button>
                      )}

                      {isConfirmed && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCompleteBooking(booking.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{busy ? 'Processing…' : 'Mark Completed'}</span>
                        </button>
                      )}

                      {(isAwaitingPayment || isPaidAwaiting || isConfirmed) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleCancelNoShow(booking.id, isConfirmed ? 'cancel' : 'decline')
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 whitespace-nowrap"
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{isConfirmed ? 'No-Show / Cancel' : 'Decline'}</span>
                        </button>
                      )}

                      {isCompleted && (
                        <span className="text-xs text-emerald-700 font-medium whitespace-nowrap">
                          Settled to Ledger
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Inline Confirm & Link / Edit Link Panel */}
                  {isEditing && (
                    <div className="mt-3 rounded-xl border border-slate-200 bg-[#F8F9FB] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900">
                          {editingAction === 'confirm'
                            ? 'Confirm Session & Share Meeting Link or Venue'
                            : 'Update Session Format & Meeting Link / Venue'}
                        </p>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingMode('online')}
                            className={`rounded-md px-2.5 py-1 text-xs font-medium border whitespace-nowrap ${
                              editingMode === 'online'
                                ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            Online Session
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingMode('in_person')}
                            className={`rounded-md px-2.5 py-1 text-xs font-medium border whitespace-nowrap ${
                              editingMode === 'in_person'
                                ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            In-Person Session
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor={`meeting-link-${booking.id}`}
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          {editingMode === 'online'
                            ? 'Session Meeting Link (Google Meet, Zoom, Jitsi)'
                            : 'Campus Room, Library Desk, or Meeting Instructions'}
                        </label>
                        <input
                          id={`meeting-link-${booking.id}`}
                          type="text"
                          value={editingLocation}
                          onChange={(e) => setEditingLocation(e.target.value)}
                          placeholder={
                            editingMode === 'online'
                              ? 'Paste Google Meet, Zoom, Jitsi, or session link...'
                              : 'e.g. UNZA Main Library Study Room 4, 14:00'
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setEditingBookingId(null)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSaveBookingLinkOrConfirm(booking)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                        >
                          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                          <span>
                            {editingAction === 'confirm'
                              ? 'Save & Confirm Session'
                              : 'Save Session Link'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Commission Ledger Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Commission Ledger
          </h2>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {ledger.length} {ledger.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : ledger.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900">
              No commission entries recorded yet
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Completed tuition sessions automatically record gross fee, 30% platform commission, tax deducted, and net payout here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <tr>
                  <th className="px-6 py-3">Recorded</th>
                  <th className="px-6 py-3 text-right">Gross Fee</th>
                  <th className="px-6 py-3 text-right">Platform Commission (30%)</th>
                  <th className="px-6 py-3 text-right">Tax Deducted</th>
                  <th className="px-6 py-3 text-right">Net Payout (70% After Tax)</th>
                  <th className="px-6 py-3">Payout Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3.5 text-slate-600 tabular-nums">
                      {row.created_at
                        ? new Date(row.created_at).toLocaleDateString()
                        : '—'}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono text-slate-800 tabular-nums">
                      {formatZmw(row.gross_amount_zmw)}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono text-slate-700 tabular-nums">
                      {formatZmw(row.platform_commission_zmw)}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono text-slate-700 tabular-nums">
                      {formatZmw(row.tax_deducted_zmw)}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {formatZmw(row.lecturer_net_zmw)}
                    </td>
                    <td className="px-6 py-3.5">
                      <span
                        className={`text-xs font-medium ${
                          row.payout_status === 'paid_out'
                            ? 'text-emerald-700'
                            : row.payout_status === 'ready_for_payout'
                            ? 'text-[#1E3A5F]'
                            : 'text-amber-800'
                        }`}
                      >
                        {formatPayoutStatusLabel(row.payout_status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Teaching Profile & Eligible Courses Management */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Profile & Rate Settings */}
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Session Rate &amp; Teaching Profile
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Students see these details in the Lecturer Hub when booking sessions.
          </p>

          <form onSubmit={handleSaveRates} noValidate className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="lecturer-qualifications"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Qualifications &amp; Expertise
              </label>
              <textarea
                id="lecturer-qualifications"
                rows={3}
                value={qualifications}
                onChange={(e) => setQualifications(e.target.value)}
                placeholder="e.g. MSc Economics (UNZA), 6 years teaching Microeconomics & Econometrics"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="lecturer-default-duration"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Default Session Duration
                </label>
                <select
                  id="lecturer-default-duration"
                  value={String(sessionDurationMins)}
                  onChange={(e) => setSessionDurationMins(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                >
                  {ALLOWED_SESSION_DURATIONS.map((mins) => (
                    <option key={mins} value={String(mins)}>
                      {mins} mins
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="lecturer-session-rate"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Session Fee (ZMW)
                </label>
                <input
                  id="lecturer-session-rate"
                  type="number"
                  min="1"
                  step="5"
                  value={sessionRateZmw}
                  onChange={(e) => setSessionRateZmw(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
              >
                {savingSettings ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Saving…</span>
                  </>
                ) : (
                  <span>Save Rate &amp; Profile</span>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Manage Eligible Courses */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Eligible Courses ({courses.length})
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Add the courses you teach so smart matching recommends you to enrolled students.
            </p>
          </div>

          <form onSubmit={handleAddCourse} noValidate className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="new-course-code"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Course Code
                </label>
                <input
                  id="new-course-code"
                  type="text"
                  value={newCourseCode}
                  onChange={(e) => setNewCourseCode(e.target.value.toUpperCase())}
                  placeholder="EC201"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="new-course-title"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Course Title
                </label>
                <input
                  id="new-course-title"
                  type="text"
                  value={newCourseTitle}
                  onChange={(e) => setNewCourseTitle(e.target.value)}
                  placeholder="Intermediate Macroeconomics"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="new-course-institution"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  University
                </label>
                <select
                  id="new-course-institution"
                  value={newCourseInstId}
                  onChange={(e) => {
                    setNewCourseInstId(e.target.value);
                    setNewCourseProgId('');
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                >
                  <option value="">All / General</option>
                  {institutions.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="new-course-program"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Program
                </label>
                <select
                  id="new-course-program"
                  disabled={!newCourseInstId}
                  value={newCourseProgId}
                  onChange={(e) => setNewCourseProgId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                >
                  <option value="">Any program</option>
                  {coursePrograms.map((prog) => (
                    <option key={prog.id} value={prog.id}>
                      {prog.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={addingCourse}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                {addingCourse ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Add Course</span>
              </button>
            </div>
          </form>

          <div className="border-t border-slate-100 pt-4 divide-y divide-slate-100">
            {courses.length === 0 ? (
              <p className="text-sm text-slate-500">No eligible courses added yet.</p>
            ) : (
              courses.map((course) => (
                <div
                  key={course.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      <span className="font-mono">{course.course_code}</span> ·{' '}
                      {course.course_title}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${course.course_code}`}
                    disabled={deletingCourseId === course.id}
                    onClick={() => handleDeleteCourse(course)}
                    className="p-1.5 rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 shrink-0"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

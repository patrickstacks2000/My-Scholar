import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import {
  completeTuitionBookingAndRecordCommission,
  fetchAllAccessibleResources,
  fetchInstitutionsAndPrograms,
  fetchLecturerDirectoryData,
  fetchStudentBookings,
} from '../lib/supabase';
import type { Institution, Profile, Program } from '../utils/academic';
import {
  buildWhatsAppHref,
  formatTeachingModeLabel,
  isSafeHttpOrRelativeImageUrl,
  normalizeAvailabilityText,
  normalizeCoursesTaughtTags,
} from '../utils/lecturerOnboarding';
import {
  filterLecturerDirectory,
  formatBookingStatusLabel,
  formatSessionModeLabel,
  formatZmw,
  getSafeExternalHttpUrl,
  normalizeSessionMode,
  rankLecturersForStudent,
  readSessionAttendanceMap,
  recordSessionAttendance,
  type BookingAttendanceRecord,
  type LecturerCourse,
  type RankedLecturer,
  type TuitionBooking,
} from '../utils/tuition';
import {
  fetchMarketplaceApprovedLecturers,
  fetchMyStudentTuitionBookings,
  type TuitionBookingExtended,
} from '../utils/tuitionApi';
import { BookTuitionModal } from './BookTuitionModal';
import { InitialsAvatar } from './InitialsAvatar';

interface LecturerHubViewProps {
  profile: Profile;
}

const TRACKER_STEPS = [
  { key: 'awaiting_payment_verification', label: 'Awaiting Verification' },
  { key: 'paid_awaiting_lecturer', label: 'Payment Verified' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'completed', label: 'Completed' },
] as const;

function getTrackerStepIndex(status: string): number {
  switch ((status || '').toLowerCase()) {
    case 'completed':
      return 3;
    case 'confirmed':
      return 2;
    case 'paid_awaiting_lecturer':
      return 1;
    default:
      return 0;
  }
}

export function LecturerHubView({ profile }: LecturerHubViewProps) {
  const [activeTab, setActiveTab] = useState<'directory' | 'bookings'>('directory');
  const [lecturers, setLecturers] = useState<Profile[]>([]);
  const [courses, setCourses] = useState<LecturerCourse[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [preferredCourseCodes, setPreferredCourseCodes] = useState<string[]>([]);
  const [myBookings, setMyBookings] = useState<TuitionBookingExtended[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bookingBanner, setBookingBanner] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [institutionFilter, setInstitutionFilter] = useState('all');
  const [courseFilter, setCourseFilter] = useState('');
  const [maxRateFilter, setMaxRateFilter] = useState('');

  const [selectedLecturer, setSelectedLecturer] = useState<RankedLecturer | null>(null);
  const [profileDrawerEntry, setProfileDrawerEntry] = useState<RankedLecturer | null>(null);
  const [copiedBookingId, setCopiedBookingId] = useState<string | null>(null);
  const [actingBookingId, setActingBookingId] = useState<string | null>(null);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, BookingAttendanceRecord>>(
    () => readSessionAttendanceMap()
  );

  const loadHub = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [
        apiLecturersRes,
        directoryRes,
        catalogRes,
        apiBookingsRes,
        accessibleRes,
      ] = await Promise.allSettled([
        fetchMarketplaceApprovedLecturers(),
        fetchLecturerDirectoryData(),
        fetchInstitutionsAndPrograms(),
        fetchMyStudentTuitionBookings(),
        fetchAllAccessibleResources(),
      ]);

      const loadFailures: string[] = [];

      const directory =
        directoryRes.status === 'fulfilled'
          ? directoryRes.value
          : { lecturers: [], courses: [] };
      if (directoryRes.status === 'rejected') {
        loadFailures.push('lecturer courses');
      }

      if (apiLecturersRes.status === 'fulfilled') {
        setLecturers(
          apiLecturersRes.value.length > 0 ? apiLecturersRes.value : directory.lecturers
        );
      } else {
        setLecturers(directory.lecturers);
        loadFailures.push(
          apiLecturersRes.reason instanceof Error
            ? apiLecturersRes.reason.message
            : 'approved lecturers'
        );
      }

      if (apiLecturersRes.status === 'rejected' && directoryRes.status === 'rejected') {
        throw apiLecturersRes.reason;
      }

      setCourses(directory.courses);

      if (catalogRes.status === 'fulfilled') {
        setInstitutions(catalogRes.value.institutions);
        setPrograms(catalogRes.value.programs);
      } else {
        throw catalogRes.reason;
      }

      if (apiBookingsRes.status === 'fulfilled') {
        setMyBookings(apiBookingsRes.value);
      } else {
        try {
          const studentBookings = await fetchStudentBookings(profile.id);
          setMyBookings(studentBookings);
        } catch (bookingErr) {
          setMyBookings([]);
          loadFailures.push(
            bookingErr instanceof Error ? bookingErr.message : 'your tuition bookings'
          );
        }
      }

      if (accessibleRes.status === 'fulfilled') {
        setPreferredCourseCodes(
          Array.from(
            new Set(
              accessibleRes.value
                .map((r) => (r.course_code ?? '').trim().toUpperCase())
                .filter(Boolean)
            )
          )
        );
      } else {
        setPreferredCourseCodes([]);
      }

      if (loadFailures.length > 0) {
        setErrorMessage(`Some Lecturer Hub data failed to load (${loadFailures.join(', ')}).`);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load Lecturer Hub.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHub();
  }, [profile.id, profile.institution_id, profile.program_id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleUnlocked = (event: Event) => {
      const detail = (event as CustomEvent<{ entitlement_type?: string }>).detail;
      if (String(detail?.entitlement_type ?? '').toLowerCase() === 'tuition') {
        void loadHub();
        setBookingBanner('Tuition payment verified! Your booking is now unlocked.');
      }
    };
    window.addEventListener('myscholar:entitlement-unlocked', handleUnlocked);
    return () => window.removeEventListener('myscholar:entitlement-unlocked', handleUnlocked);
  }, [profile.id]);

  const rankedLecturers = useMemo(
    () =>
      rankLecturersForStudent({
        lecturers,
        courses,
        institutions,
        programs,
        studentProfile: profile,
        preferredCourseCodes,
      }),
    [lecturers, courses, institutions, programs, profile, preferredCourseCodes]
  );

  const filteredLecturers = useMemo(
    () =>
      filterLecturerDirectory(rankedLecturers, {
        search,
        institutionId: institutionFilter,
        courseCode: courseFilter,
        maxRateZmw: maxRateFilter,
      }),
    [rankedLecturers, search, institutionFilter, courseFilter, maxRateFilter]
  );

  const recommendedLecturers = useMemo(
    () => filteredLecturers.filter((entry) => entry.isTopMatch),
    [filteredLecturers]
  );

  const otherLecturers = useMemo(
    () => filteredLecturers.filter((entry) => !entry.isTopMatch),
    [filteredLecturers]
  );

  const handleCopyLocation = async (bookingId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBookingId(bookingId);
      window.setTimeout(() => {
        setCopiedBookingId((curr) => (curr === bookingId ? null : curr));
      }, 2000);
    } catch {
      setErrorMessage('Copy failed — please highlight and copy the venue details manually.');
    }
  };

  const handleStudentMarkAttended = async (booking: TuitionBooking) => {
    setActingBookingId(booking.id);
    setErrorMessage(null);
    const updatedMap = recordSessionAttendance({
      bookingId: booking.id,
      actor: 'student',
    });
    setAttendanceMap(updatedMap);
    try {
      await completeTuitionBookingAndRecordCommission(booking.id);
      const refreshed = await fetchMyStudentTuitionBookings().catch(() =>
        fetchStudentBookings(profile.id)
      );
      setMyBookings(refreshed);
      setBookingBanner(
        `Attendance confirmed for ${booking.course_code} and session marked completed.`
      );
    } catch {
      setBookingBanner(
        `Your attendance for ${booking.course_code} has been recorded. Your lecturer can now finalize payout release.`
      );
    } finally {
      setActingBookingId(null);
    }
  };

  const handleStudentReportDispute = (booking: TuitionBooking) => {
    const updatedMap = recordSessionAttendance({
      bookingId: booking.id,
      actor: 'student',
      disputeNote: 'No-show / session issue flagged by student',
    });
    setAttendanceMap(updatedMap);
    setBookingBanner(
      `Dispute / no-show note logged for ${booking.course_code}.`
    );
  };

  const renderLecturerCard = (entry: RankedLecturer) => {
    const { lecturer } = entry;
    const displayName = lecturer.full_name || lecturer.username;
    const expYears =
      lecturer.years_of_experience !== null &&
      lecturer.years_of_experience !== undefined
        ? `${lecturer.years_of_experience} yrs experience`
        : null;
    const baseDurHours = Math.max(0.5, (entry.defaultDurationMins || 60) / 60);
    const hourlyRate =
      entry.sessionRateZmw > 0
        ? Math.round((entry.sessionRateZmw / baseDurHours) * 100) / 100
        : 0;
    const courseTags = normalizeCoursesTaughtTags(
      lecturer.courses_taught ?? lecturer.teachable_courses
    );

    return (
      <article
        key={lecturer.id}
        data-testid={`lecturer-card-${lecturer.id}`}
        className={`bg-white rounded-xl p-6 flex flex-col justify-between gap-5 border ${
          entry.isTopMatch
            ? 'border-[#1E3A5F]/40 ring-1 ring-[#1E3A5F]/10'
            : 'border-slate-200'
        }`}
      >
        <div className="space-y-3">
          {entry.isTopMatch && (
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E3A5F]">
              <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Recommended for You · {entry.matchReasons.join(' · ')}</span>
            </p>
          )}

          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <InitialsAvatar
                name={displayName}
                id={lecturer.id}
                avatarUrl={
                  isSafeHttpOrRelativeImageUrl(lecturer.avatar_url)
                    ? lecturer.avatar_url
                    : null
                }
                size="lg"
              />
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => setProfileDrawerEntry(entry)}
                  className="font-display text-lg font-semibold text-slate-900 hover:text-[#1E3A5F] hover:underline text-left"
                >
                  {displayName}
                </button>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                  <span className="font-medium text-slate-800">
                    {entry.institutionDisplay}
                  </span>
                  {(lecturer.program_name || entry.program?.name) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{lecturer.program_name || entry.program?.name}</span>
                    </>
                  )}
                  {lecturer.teaching_mode && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{formatTeachingModeLabel(lecturer.teaching_mode)}</span>
                    </>
                  )}
                  {expYears && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{expYears}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="shrink-0 text-xs font-medium">
              {lecturer.lecturer_verified === true || lecturer.verification_status === 'approved' ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800 whitespace-nowrap">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Verified Lecturer</span>
                </span>
              ) : (
                <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800 whitespace-nowrap">
                  Pending Verification
                </span>
              )}
            </div>
          </div>

          <p className="text-sm text-slate-700 leading-relaxed">
            {lecturer.qualifications || 'Verified academic lecturer credentials on file.'}
            {lecturer.specialization ? ` · ${lecturer.specialization}` : ''}
          </p>

          {normalizeAvailabilityText(lecturer.availability) && (
            <p className="flex items-start gap-1.5 text-xs text-slate-600">
              <CalendarClock className="h-3.5 w-3.5 text-[#1E3A5F] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{normalizeAvailabilityText(lecturer.availability)}</span>
            </p>
          )}

          {/* Courses Taught */}
          <div className="pt-1">
            <p className="text-xs font-medium text-slate-500 mb-1.5">Courses Taught</p>
            {entry.courses.length > 0 || courseTags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 text-xs">
                {entry.courses.map((course) => (
                  <span
                    key={course.id}
                    className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-800"
                  >
                    <span className="font-mono font-medium text-slate-900">
                      {course.course_code}
                    </span>{' '}
                    <span className="text-slate-600">({course.course_title})</span>
                  </span>
                ))}
                {courseTags
                  .filter(
                    (tag) =>
                      !entry.courses.some(
                        (c) => c.course_code.toLowerCase() === tag.toLowerCase()
                      )
                  )
                  .map((tag) => (
                    <span
                      key={`${lecturer.id}-tag-${tag}`}
                      className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-800"
                    >
                      {tag}
                    </span>
                  ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                General tutoring within{' '}
                {lecturer.program_name || entry.program?.name || entry.institutionDisplay}
              </p>
            )}
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-display text-lg font-semibold text-slate-900 tabular-nums">
              {hourlyRate > 0 ? `${formatZmw(hourlyRate)} / hr` : 'Rate TBD'}
            </p>
            <p className="text-xs text-slate-500">
              {formatTeachingModeLabel(lecturer.teaching_mode)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setProfileDrawerEntry(entry)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>View Profile</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedLecturer(entry)}
              className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              Book Session
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Sub-tabs */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Lecturer Hub
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Verified, admin-approved lecturers matched to your program and courses. Tuition bookings are billed separately from your ZMW 30 monthly subscription and paid short courses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div
            role="tablist"
            aria-label="Lecturer Hub views"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'directory'}
              onClick={() => setActiveTab('directory')}
              className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'directory'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Find Lecturers ({filteredLecturers.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'bookings'}
              onClick={() => setActiveTab('bookings')}
              className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'bookings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              My Bookings ({myBookings.length})
            </button>
          </div>

          <button
            type="button"
            onClick={loadHub}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {bookingBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>{bookingBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('bookings')}
            className="text-xs font-semibold text-emerald-900 underline hover:no-underline whitespace-nowrap shrink-0"
          >
            View My Bookings
          </button>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={loadHub}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {activeTab === 'directory' ? (
        <>
          {/* Filter Bar */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search
                className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="lecturer-search" className="sr-only">
                Search lecturers by name, qualification, or course
              </label>
              <input
                id="lecturer-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search lecturer, program, or topic…"
                className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div>
              <label htmlFor="lecturer-course-filter" className="sr-only">
                Filter by course code
              </label>
              <input
                id="lecturer-course-filter"
                type="text"
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                placeholder="Course code (e.g. EC201)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div>
              <label htmlFor="lecturer-institution-filter" className="sr-only">
                Filter by university or Self-Employed
              </label>
              <select
                id="lecturer-institution-filter"
                value={institutionFilter}
                onChange={(e) => setInstitutionFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              >
                <option value="all">All Universities &amp; Independent</option>
                <option value="self-employed">Self-Employed Lecturers</option>
                {institutions.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                    {inst.short_code ? ` (${inst.short_code})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="lecturer-max-rate" className="sr-only">
                Maximum fee per hour (ZMW)
              </label>
              <input
                id="lecturer-max-rate"
                type="number"
                min="0"
                step="10"
                value={maxRateFilter}
                onChange={(e) => setMaxRateFilter(e.target.value)}
                placeholder="Max fee / hr (ZMW)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </section>

          {/* Lecturer Grid */}
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
                >
                  <div className="h-5 w-44 bg-slate-100 rounded animate-pulse" />
                  <div className="h-4 w-64 bg-slate-100 rounded animate-pulse" />
                  <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
                </div>
              ))}
            </div>
          ) : filteredLecturers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl px-6 py-14 text-center">
              <BookOpen className="h-8 w-8 text-slate-400 mx-auto" aria-hidden="true" />
              <h2 className="mt-3 font-display text-base font-semibold text-slate-900">
                No matching verified lecturers found
              </h2>
              <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
                Only admin-approved lecturers appear here. Try adjusting your course code, university, or rate filter.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {recommendedLecturers.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Recommended for You ({recommendedLecturers.length})
                    </h2>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {recommendedLecturers.map(renderLecturerCard)}
                  </div>
                </div>
              )}

              {otherLecturers.length > 0 && (
                <div className="space-y-3">
                  {recommendedLecturers.length > 0 && (
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      All Verified Lecturers ({otherLecturers.length})
                    </h2>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {otherLecturers.map(renderLecturerCard)}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        /* My Bookings Tab */
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Your Tuition Bookings
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {myBookings.length} total
            </span>
          </div>

          {myBookings.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <CalendarClock className="h-8 w-8 text-slate-400 mx-auto" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-slate-900">
                No tuition bookings yet
              </p>
              <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
                Browse verified lecturers in Find Lecturers and submit your first booking request.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('directory')}
                className="mt-4 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
              >
                Browse Lecturers
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {myBookings.map((booking) => {
                const mode = normalizeSessionMode(booking.session_mode);
                const statusLower = String(booking.status || '').toLowerCase();
                const isCancelledOrDeclined =
                  statusLower === 'cancelled' || statusLower === 'declined';
                const isUnlocked = statusLower === 'confirmed' || statusLower === 'completed';
                const stepIdx = getTrackerStepIndex(statusLower);
                const safeUrl = getSafeExternalHttpUrl(booking.meeting_link_or_location);
                const rawLocation = (booking.meeting_link_or_location ?? '').trim();
                const attendance = attendanceMap[booking.id];
                const busy = actingBookingId === booking.id;
                const lecturerLabel =
                  booking.lecturer?.full_name || booking.lecturer?.username || 'Lecturer';
                const lectEmail = booking.lecturer?.email ?? null;
                const lectPhone = booking.lecturer?.phone_number ?? null;
                const lectWaHref = buildWhatsAppHref(
                  lectPhone,
                  `Hello ${lecturerLabel}, following up on my confirmed My Scholar tuition session for ${booking.course_code}.`
                );

                return (
                  <article
                    key={booking.id}
                    data-testid={`student-booking-${booking.id}`}
                    className="p-5 sm:px-6 space-y-4"
                  >
                    <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-slate-900">
                            {booking.course_code}
                          </span>
                          <span className="text-sm font-medium text-slate-800">
                            · {lecturerLabel}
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
                              statusLower === 'completed'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : statusLower === 'confirmed'
                                  ? 'bg-blue-50 text-[#1E3A5F] border-blue-200'
                                  : isCancelledOrDeclined
                                    ? 'bg-red-50 text-red-700 border-red-200'
                                    : statusLower === 'paid_awaiting_lecturer'
                                      ? 'bg-sky-50 text-sky-900 border-sky-200'
                                      : 'bg-amber-50 text-amber-900 border-amber-200'
                            }`}
                          >
                            {formatBookingStatusLabel(booking.status)}
                          </span>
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
                            <span className="font-medium text-slate-900">Topic:</span>{' '}
                            {booking.topic_note}
                          </p>
                        )}
                      </div>

                      {statusLower === 'confirmed' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStudentMarkAttended(booking)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {busy ? 'Confirming…' : 'Mark Attended'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStudentReportDispute(booking)}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Report Issue</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Visual Booking Status Tracker */}
                    {!isCancelledOrDeclined && (
                      <ol
                        aria-label="Booking progress"
                        className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1"
                      >
                        {TRACKER_STEPS.map((step, i) => {
                          const done = i < stepIdx;
                          const active = i === stepIdx;
                          return (
                            <li
                              key={step.key}
                              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                                done
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                  : active
                                    ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 text-[#1E3A5F]'
                                    : 'border-slate-200 bg-slate-50 text-slate-400'
                              }`}
                            >
                              <CheckCircle2
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  done
                                    ? 'text-emerald-600'
                                    : active
                                      ? 'text-[#1E3A5F]'
                                      : 'text-slate-300'
                                }`}
                                aria-hidden="true"
                              />
                              <span className="truncate">{step.label}</span>
                            </li>
                          );
                        })}
                      </ol>
                    )}

                    {/* Contact unlock gate vs unlocked contact & meeting link */}
                    {isUnlocked ? (
                      <div className="rounded-xl border border-slate-200 bg-[#F8F9FB] p-4 space-y-3">
                        {/* Meeting link / venue */}
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                          {safeUrl ? (
                            <>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-900">
                                  Session Link Ready
                                </p>
                                <p className="text-xs text-slate-600 truncate">{safeUrl}</p>
                              </div>
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap shrink-0"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Join Session</span>
                              </a>
                            </>
                          ) : rawLocation && !rawLocation.startsWith('Topic:') ? (
                            <>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-900">
                                  Session Venue &amp; Instructions
                                </p>
                                <p className="text-xs text-slate-700 mt-0.5">{rawLocation}</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleCopyLocation(booking.id, rawLocation)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>
                                  {copiedBookingId === booking.id ? 'Copied!' : 'Copy Details'}
                                </span>
                              </button>
                            </>
                          ) : (
                            <p className="text-xs text-amber-900">
                              Lecturer hasn&apos;t added the session link or venue yet — you can reach out directly below.
                            </p>
                          )}
                        </div>

                        {/* Unlocked Direct Contact */}
                        {(lectEmail || lectPhone) && (
                          <div className="border-t border-slate-200 pt-2.5 flex flex-wrap items-center gap-3 text-xs">
                            <span className="font-semibold text-slate-700">Lecturer Contact:</span>
                            {lectEmail && (
                              <a
                                href={`mailto:${lectEmail}`}
                                className="inline-flex items-center gap-1 text-[#1E3A5F] font-medium hover:underline"
                              >
                                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{lectEmail}</span>
                              </a>
                            )}
                            {lectPhone && (
                              <a
                                href={`tel:${lectPhone.replace(/\s+/g, '')}`}
                                className="inline-flex items-center gap-1 font-mono text-slate-800 hover:text-[#1E3A5F] hover:underline"
                              >
                                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{lectPhone}</span>
                              </a>
                            )}
                            {lectWaHref && (
                              <a
                                href={lectWaHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                              >
                                <MessageCircle className="h-3 w-3" aria-hidden="true" />
                                <span>WhatsApp</span>
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    ) : !isCancelledOrDeclined ? (
                      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                        <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                        <span>
                          {statusLower === 'paid_awaiting_lecturer'
                            ? 'Payment verified! Lecturer direct contact & meeting link unlock as soon as they accept your booking.'
                            : 'Pending admin payment verification. Direct contact & session link unlock after verification and lecturer acceptance.'}
                        </span>
                      </div>
                    ) : null}

                    {booking.lecturer_note && (
                      <p className="text-xs text-slate-700">
                        <span className="font-medium text-slate-900">Lecturer Note:</span>{' '}
                        {booking.lecturer_note}
                      </p>
                    )}

                    {(attendance?.studentAttendedAt || attendance?.disputeNote) && (
                      <p className="text-xs text-slate-500">
                        {attendance.studentAttendedAt
                          ? `Attendance confirmed on ${new Date(
                              attendance.studentAttendedAt
                            ).toLocaleString()}`
                          : ''}
                        {attendance.studentAttendedAt && attendance.disputeNote ? ' · ' : ''}
                        {attendance.disputeNote ?? ''}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Lecturer Profile Drawer */}
      {profileDrawerEntry && (() => {
        const { lecturer } = profileDrawerEntry;
        const displayName = lecturer.full_name || lecturer.username;
        const courseTags = normalizeCoursesTaughtTags(
          lecturer.courses_taught ?? lecturer.teachable_courses
        );
        const baseDurHours = Math.max(0.5, (profileDrawerEntry.defaultDurationMins || 60) / 60);
        const hourlyRate =
          profileDrawerEntry.sessionRateZmw > 0
            ? Math.round((profileDrawerEntry.sessionRateZmw / baseDurHours) * 100) / 100
            : 0;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${displayName} Profile`}
            className="fixed inset-0 z-50 flex justify-end bg-slate-950/60"
            onClick={(e) => {
              if (e.target === e.currentTarget) setProfileDrawerEntry(null);
            }}
          >
            <div className="w-full max-w-xl bg-white h-full overflow-y-auto shadow-2xl border-l border-slate-200 flex flex-col">
              <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <InitialsAvatar
                    name={displayName}
                    id={lecturer.id}
                    avatarUrl={
                      isSafeHttpOrRelativeImageUrl(lecturer.avatar_url)
                        ? lecturer.avatar_url
                        : null
                    }
                    size="lg"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-lg font-semibold text-slate-900">
                        {displayName}
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        <span>Verified Lecturer</span>
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {profileDrawerEntry.institutionDisplay}
                      {lecturer.program_name || profileDrawerEntry.program?.name
                        ? ` · ${lecturer.program_name || profileDrawerEntry.program?.name}`
                        : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close lecturer profile drawer"
                  onClick={() => setProfileDrawerEntry(null)}
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="p-6 space-y-5 flex-1">
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-[#F8F9FB] p-4 text-xs">
                  <div>
                    <p className="text-slate-500 font-medium">Hourly Rate</p>
                    <p className="mt-1 font-display text-lg font-semibold text-slate-900 tabular-nums">
                      {hourlyRate > 0 ? `${formatZmw(hourlyRate)} / hr` : 'Rate TBD'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 font-medium">Teaching Mode</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">
                      {formatTeachingModeLabel(lecturer.teaching_mode)}
                    </p>
                  </div>
                </div>

                {lecturer.bio && (
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                      About
                    </h4>
                    <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                      {lecturer.bio}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Qualifications
                    </h4>
                    <p className="text-sm text-slate-800">
                      {lecturer.qualifications || 'Verified credentials on file.'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Specialization
                    </h4>
                    <p className="text-sm text-slate-800">
                      {lecturer.specialization || 'General academic tuition'}
                    </p>
                  </div>
                </div>

                {lecturer.teaching_experience_summary && (
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Teaching Experience
                    </h4>
                    <p className="text-sm text-slate-800 leading-relaxed">
                      {lecturer.teaching_experience_summary}
                    </p>
                  </div>
                )}

                {normalizeAvailabilityText(lecturer.availability) && (
                  <div className="rounded-xl border border-slate-200 p-4 flex items-start gap-2.5">
                    <CalendarClock className="h-4 w-4 text-[#1E3A5F] mt-0.5 shrink-0" aria-hidden="true" />
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Weekly Availability
                      </h4>
                      <p className="mt-1 text-sm text-slate-800">
                        {normalizeAvailabilityText(lecturer.availability)}
                      </p>
                    </div>
                  </div>
                )}

                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                    Courses Taught
                  </h4>
                  {profileDrawerEntry.courses.length > 0 || courseTags.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {profileDrawerEntry.courses.map((c) => (
                        <span
                          key={c.id}
                          className="rounded-md bg-slate-100 px-2.5 py-1 text-slate-800"
                        >
                          <span className="font-mono font-semibold">{c.course_code}</span>{' '}
                          <span>({c.course_title})</span>
                        </span>
                      ))}
                      {courseTags
                        .filter(
                          (tag) =>
                            !profileDrawerEntry.courses.some(
                              (c) => c.course_code.toLowerCase() === tag.toLowerCase()
                            )
                        )
                        .map((tag) => (
                          <span
                            key={`drawer-tag-${tag}`}
                            className="rounded-md bg-slate-100 px-2.5 py-1 font-medium text-slate-800"
                          >
                            {tag}
                          </span>
                        ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">No specific courses tagged yet.</p>
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-600">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span>
                    Direct phone, email, and meeting link unlock after payment verification and lecturer confirmation.
                  </span>
                </div>
              </div>

              <div className="sticky bottom-0 bg-white border-t border-slate-200 px-6 py-4 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setProfileDrawerEntry(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = profileDrawerEntry;
                    setProfileDrawerEntry(null);
                    setSelectedLecturer(target);
                  }}
                  className="rounded-lg bg-[#1E3A5F] px-5 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
                >
                  Book Session
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <BookTuitionModal
        open={Boolean(selectedLecturer)}
        entry={selectedLecturer}
        studentProfile={profile}
        onClose={() => setSelectedLecturer(null)}
        onBooked={(created, topicNote) => {
          setMyBookings((prev) => [created, ...prev]);
          setSelectedLecturer(null);
          setActiveTab('bookings');
          setBookingBanner(
            `Booking submitted for ${created.course_code} (${formatZmw(
              created.gross_amount_zmw
            )}) — Ref: ${created.payment_reference ?? 'pending'}${
              topicNote ? ` · Topic saved.` : '.'
            } Access unlocks once admin verifies your Mobile Money payment.`
          );
        }}
      />
    </div>
  );
}

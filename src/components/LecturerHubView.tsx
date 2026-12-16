import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Copy,
  ExternalLink,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Video,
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
import { BookTuitionModal } from './BookTuitionModal';

interface LecturerHubViewProps {
  profile: Profile;
}

export function LecturerHubView({ profile }: LecturerHubViewProps) {
  const [activeTab, setActiveTab] = useState<'directory' | 'bookings'>('directory');
  const [lecturers, setLecturers] = useState<Profile[]>([]);
  const [courses, setCourses] = useState<LecturerCourse[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [preferredCourseCodes, setPreferredCourseCodes] = useState<string[]>([]);
  const [myBookings, setMyBookings] = useState<TuitionBooking[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bookingBanner, setBookingBanner] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [institutionFilter, setInstitutionFilter] = useState('all');
  const [courseFilter, setCourseFilter] = useState('');
  const [maxRateFilter, setMaxRateFilter] = useState('');

  const [selectedLecturer, setSelectedLecturer] = useState<RankedLecturer | null>(null);
  const [copiedBookingId, setCopiedBookingId] = useState<string | null>(null);
  const [actingBookingId, setActingBookingId] = useState<string | null>(null);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, BookingAttendanceRecord>>(
    () => readSessionAttendanceMap()
  );

  const loadHub = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [directory, catalog, bookings, accessibleResources] = await Promise.all([
        fetchLecturerDirectoryData(),
        fetchInstitutionsAndPrograms(),
        fetchStudentBookings(profile.id),
        fetchAllAccessibleResources().catch(() => []),
      ]);

      setLecturers(directory.lecturers);
      setCourses(directory.courses);
      setInstitutions(catalog.institutions);
      setPrograms(catalog.programs);
      setMyBookings(bookings);
      setPreferredCourseCodes(
        Array.from(
          new Set(
            accessibleResources
              .map((r) => (r.course_code ?? '').trim().toUpperCase())
              .filter(Boolean)
          )
        )
      );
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
      const refreshed = await fetchStudentBookings(profile.id);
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

  return (
    <div className="space-y-6">
      {/* Header & Sub-tabs */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Lecturer Hub
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Verified, admin-approved academic lecturers prioritized by your university, program, and courses.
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
                placeholder="Search lecturer or topic…"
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
                Maximum fee per session (ZMW)
              </label>
              <input
                id="lecturer-max-rate"
                type="number"
                min="0"
                step="10"
                value={maxRateFilter}
                onChange={(e) => setMaxRateFilter(e.target.value)}
                placeholder="Max fee (ZMW)"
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
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {filteredLecturers.map((entry) => {
                const { lecturer } = entry;
                const displayName = lecturer.full_name || lecturer.username;
                const expYears =
                  lecturer.years_of_experience !== null &&
                  lecturer.years_of_experience !== undefined
                    ? `${lecturer.years_of_experience} yrs experience`
                    : null;

                return (
                  <article
                    key={lecturer.id}
                    data-testid={`lecturer-card-${lecturer.id}`}
                    className={`bg-white rounded-xl p-6 flex flex-col justify-between gap-5 border ${
                      entry.isTopMatch
                        ? 'border-[#1E3A5F]/45'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-3">
                      {entry.isTopMatch && (
                        <p className="text-xs font-medium text-[#1E3A5F]">
                          Recommended Match · {entry.matchReasons.join(' · ')}
                        </p>
                      )}

                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="font-display text-lg font-semibold text-slate-900">
                            {displayName}
                          </h2>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                            <span className="font-medium text-slate-800">
                              {entry.institutionDisplay}
                            </span>
                            {expYears && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">{expYears}</span>
                              </>
                            )}
                            {entry.program && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{entry.program.name}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 text-xs font-medium">
                          <span className="inline-flex items-center gap-1 text-emerald-700 whitespace-nowrap">
                            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                            <span>Verified Lecturer</span>
                          </span>
                        </div>
                      </div>

                      <p className="text-sm text-slate-700 leading-relaxed">
                        {lecturer.qualifications || 'Verified academic lecturer credentials on file.'}
                      </p>

                      {/* Eligible Courses */}
                      <div className="pt-1">
                        <p className="text-xs font-medium text-slate-500 mb-1">
                          Eligible Courses
                        </p>
                        {entry.courses.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-800">
                            {entry.courses.map((course, idx) => (
                              <React.Fragment key={course.id}>
                                {idx > 0 && (
                                  <span className="text-slate-300" aria-hidden="true">
                                    ·
                                  </span>
                                )}
                                <span>
                                  <span className="font-mono font-medium text-slate-900">
                                    {course.course_code}
                                  </span>{' '}
                                  <span className="text-slate-600">
                                    ({course.course_title})
                                  </span>
                                </span>
                              </React.Fragment>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500">
                            General tutoring within {entry.program?.name || entry.institutionDisplay}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-4">
                      <div>
                        <p className="font-display text-lg font-semibold text-slate-900 tabular-nums">
                          {entry.sessionRateZmw > 0
                            ? formatZmw(entry.sessionRateZmw)
                            : 'Rate TBD'}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {entry.defaultDurationMins} mins default session
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedLecturer(entry)}
                        className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                      >
                        Book Session
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* My Bookings Tab */
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Your Tuition Session Requests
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
                Browse matched lecturers in Find Lecturers and schedule your first 1-on-1 session.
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
                const safeUrl = getSafeExternalHttpUrl(booking.meeting_link_or_location);
                const rawLocation = (booking.meeting_link_or_location ?? '').trim();
                const attendance = attendanceMap[booking.id];
                const busy = actingBookingId === booking.id;
                const lecturerLabel =
                  booking.lecturer?.full_name || booking.lecturer?.username || 'Lecturer';

                return (
                  <article
                    key={booking.id}
                    data-testid={`student-booking-${booking.id}`}
                    className="p-5 sm:px-6 space-y-3"
                  >
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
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
                            className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium ${
                              booking.status === 'completed'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : booking.status === 'confirmed'
                                ? 'bg-blue-50 text-[#1E3A5F] border border-blue-200'
                                : booking.status === 'cancelled'
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : 'bg-amber-50 text-amber-900 border border-amber-200'
                            }`}
                          >
                            {formatBookingStatusLabel(booking.status)}
                          </span>
                        </div>

                        <p className="text-xs text-slate-600 tabular-nums">
                          {new Date(booking.session_date).toLocaleString()} · {booking.duration_mins}{' '}
                          mins ·{' '}
                          <span className="font-mono font-medium text-slate-900">
                            {formatZmw(booking.gross_amount_zmw)}
                          </span>
                        </p>
                      </div>

                      {booking.status === 'confirmed' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStudentMarkAttended(booking)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {busy ? 'Confirming…' : 'Mark Attended / Confirm Completion'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStudentReportDispute(booking)}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Report No-Show</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Confirmed Session Link / Location / Pending Placeholder */}
                    {booking.status === 'confirmed' && (
                      <div className="rounded-lg border border-slate-200 bg-[#F8F9FB] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                        {safeUrl ? (
                          <>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-slate-800">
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
                        ) : rawLocation ? (
                          <>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-slate-800">
                                Session Location &amp; Instructions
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
                            Lecturer hasn&apos;t added the session link yet
                          </p>
                        )}
                      </div>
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

      <BookTuitionModal
        open={Boolean(selectedLecturer)}
        entry={selectedLecturer}
        studentProfile={profile}
        onClose={() => setSelectedLecturer(null)}
        onBooked={(created, topicNote) => {
          setMyBookings((prev) => [created, ...prev]);
          setSelectedLecturer(null);
          setBookingBanner(
            `Booking request submitted for ${created.course_code} (${formatZmw(
              created.gross_amount_zmw
            )})${topicNote ? ` — Note: "${topicNote}"` : ''}.`
          );
        }}
      />
    </div>
  );
}

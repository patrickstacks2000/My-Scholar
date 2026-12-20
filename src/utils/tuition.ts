import {
  isApprovedLecturer,
  normalizeCourseEntries,
  type Institution,
  type Profile,
  type Program,
} from './academic.ts';
import { normalizeCoursesTaughtTags } from './lecturerOnboarding.ts';

export const ALLOWED_SESSION_DURATIONS = [30, 45, 60, 90, 120] as const;
export type SessionDurationOption = (typeof ALLOWED_SESSION_DURATIONS)[number];

export type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';
export type PayoutStatus = 'held_in_escrow' | 'ready_for_payout' | 'paid_out';
export type SessionMode = 'online' | 'in_person';

export interface LecturerCourse {
  id: string;
  lecturer_id: string;
  course_code: string;
  course_title: string;
  program_id: string | null;
  institution_id: string | null;
  created_at: string | null;
}

export interface TuitionBooking {
  id: string;
  student_id: string;
  lecturer_id: string;
  course_code: string;
  session_date: string;
  duration_mins: number;
  gross_amount_zmw: number;
  status: BookingStatus | string;
  session_mode?: SessionMode | string | null;
  meeting_link_or_location?: string | null;
  created_at: string | null;
  student?: {
    id: string;
    full_name: string | null;
    username: string;
    correspondence_email?: string | null;
  } | null;
  lecturer?: {
    id: string;
    full_name: string | null;
    username: string;
  } | null;
}

export interface CommissionLedgerEntry {
  id: string;
  booking_id: string | null;
  lecturer_id: string;
  gross_amount_zmw: number;
  platform_commission_zmw: number;
  tax_deducted_zmw: number;
  lecturer_net_zmw: number;
  payout_status: PayoutStatus | string;
  created_at: string | null;
}

export interface RankedLecturer {
  lecturer: Profile;
  courses: LecturerCourse[];
  institution: Institution | null;
  institutionDisplay: string;
  program: Program | null;
  matchScore: number;
  matchReasons: string[];
  isTopMatch: boolean;
  defaultDurationMins: number;
  sessionRateZmw: number;
}

export interface LecturerDirectoryFilter {
  search: string;
  institutionId: string;
  courseCode: string;
  maxRateZmw: string;
}

export interface CommissionLedgerSummary {
  totalGrossZmw: number;
  totalPlatformCommissionZmw: number;
  totalTaxDeductedZmw: number;
  totalEarnedNetZmw: number;
  pendingOrReadyPayoutZmw: number;
  paidOutZmw: number;
  sessionCount: number;
}

export function formatZmw(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return 'ZMW 0.00';
  return `ZMW ${num.toLocaleString('en-ZM', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function calculateSessionFeeZmw(
  baseRateZmw: number | null | undefined,
  baseDurationMins: number | null | undefined,
  selectedDurationMins: number
): number {
  const rate = Number(baseRateZmw ?? 0);
  const baseDur = Number(baseDurationMins ?? 60);
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  const safeBaseDur = Number.isFinite(baseDur) && baseDur > 0 ? baseDur : 60;
  const safeSelected =
    Number.isFinite(selectedDurationMins) && selectedDurationMins > 0
      ? selectedDurationMins
      : safeBaseDur;
  const raw = rate * (safeSelected / safeBaseDur);
  return Math.round(raw * 100) / 100;
}

export function getLecturerInstitutionDisplay(
  lecturer: Profile,
  institution: Institution | null
): string {
  if (lecturer.is_self_employed) return 'Self-Employed';
  const custom = (lecturer.institution_name ?? '').trim();
  if (custom) return custom;
  if (institution?.name) return institution.name;
  return 'Independent Lecturer';
}

export function rankLecturersForStudent(params: {
  lecturers: Profile[];
  courses: LecturerCourse[];
  institutions: Institution[];
  programs: Program[];
  studentProfile: Profile;
  preferredCourseCodes?: string[];
}): RankedLecturer[] {
  const instMap = new Map(params.institutions.map((i) => [i.id, i]));
  const progMap = new Map(params.programs.map((p) => [p.id, p]));
  const coursesByLecturer = new Map<string, LecturerCourse[]>();

  for (const c of params.courses) {
    const existing = coursesByLecturer.get(c.lecturer_id) ?? [];
    existing.push(c);
    coursesByLecturer.set(c.lecturer_id, existing);
  }

  const normalizedPreferred = new Set(
    (params.preferredCourseCodes ?? [])
      .map((code) => code.trim().toUpperCase())
      .filter(Boolean)
  );
  const studentEnrolled = normalizeCourseEntries(params.studentProfile.enrolled_courses);
  for (const entry of studentEnrolled) {
    if (entry.code.trim()) normalizedPreferred.add(entry.code.trim().toUpperCase());
  }
  const studentCourseTokens = Array.from(
    new Set([
      ...Array.from(normalizedPreferred).map((c) => c.toLowerCase()),
      ...studentEnrolled
        .map((c) => c.title.trim().toLowerCase())
        .filter((t) => t.length >= 4),
    ])
  );

  const studentInstName = (params.studentProfile.institution_name ?? '').trim().toLowerCase();
  const studentProgramName = (params.studentProfile.program_name ?? '').trim().toLowerCase();

  // Only list verified, approved, non-suspended lecturers
  const eligibleLecturers = params.lecturers.filter((lecturer) =>
    isApprovedLecturer(lecturer)
  );

  const ranked: RankedLecturer[] = eligibleLecturers.map((lecturer) => {
    const lecturerCourses = coursesByLecturer.get(lecturer.id) ?? [];
    const lecturerTags = normalizeCoursesTaughtTags(
      lecturer.courses_taught ?? lecturer.teachable_courses
    );
    const institution = lecturer.institution_id
      ? instMap.get(lecturer.institution_id) ?? null
      : null;
    const program = lecturer.program_id
      ? progMap.get(lecturer.program_id) ?? null
      : null;
    const institutionDisplay = getLecturerInstitutionDisplay(lecturer, institution);

    let matchScore = 20;
    const matchReasons: string[] = [];

    const lectProgramName = (lecturer.program_name || program?.name || '').trim().toLowerCase();
    const sameProgramById =
      Boolean(params.studentProfile.program_id) &&
      lecturer.program_id === params.studentProfile.program_id;
    const sameProgramByName =
      Boolean(studentProgramName) &&
      Boolean(lectProgramName) &&
      (lectProgramName === studentProgramName ||
        lectProgramName.includes(studentProgramName) ||
        studentProgramName.includes(lectProgramName));

    if (sameProgramById || sameProgramByName) {
      matchScore += 40;
      matchReasons.push('Same Degree Program');
    }

    const lectInstName = (lecturer.institution_name ?? '').trim().toLowerCase();
    const sameInstitution =
      (params.studentProfile.institution_id &&
        lecturer.institution_id === params.studentProfile.institution_id) ||
      (studentInstName &&
        lectInstName &&
        studentInstName !== 'self-employed' &&
        studentInstName === lectInstName);

    if (sameInstitution) {
      matchScore += 30;
      matchReasons.push('Same University');
    }

    const courseProgramMatch =
      Boolean(params.studentProfile.program_id) &&
      lecturerCourses.some((c) => c.program_id === params.studentProfile.program_id);
    if (courseProgramMatch && !matchReasons.includes('Same Degree Program')) {
      matchScore += 25;
      matchReasons.push('Teaches Your Program');
    }

    const matchedCourseLabels = new Set<string>();
    for (const c of lecturerCourses) {
      const codeUpper = c.course_code.trim().toUpperCase();
      if (normalizedPreferred.has(codeUpper)) {
        matchedCourseLabels.add(codeUpper);
      }
    }
    for (const tag of lecturerTags) {
      const tagLower = tag.toLowerCase();
      const matched = studentCourseTokens.some(
        (tok) => tok.length >= 3 && (tagLower.includes(tok) || tok.includes(tagLower))
      );
      if (matched) {
        matchedCourseLabels.add(tag);
      }
    }
    if (matchedCourseLabels.size > 0) {
      matchScore += 35;
      matchReasons.push(
        `Course Match: ${Array.from(matchedCourseLabels).slice(0, 2).join(', ')}`
      );
    }

    const defaultDurationMins =
      lecturer.session_duration_mins && lecturer.session_duration_mins > 0
        ? lecturer.session_duration_mins
        : 60;
    const sessionRateZmw =
      lecturer.session_rate_zmw !== null &&
      lecturer.session_rate_zmw !== undefined &&
      Number.isFinite(Number(lecturer.session_rate_zmw))
        ? Number(lecturer.session_rate_zmw)
        : 0;

    return {
      lecturer,
      courses: lecturerCourses,
      institution,
      institutionDisplay,
      program,
      matchScore,
      matchReasons,
      isTopMatch: matchReasons.length > 0,
      defaultDurationMins,
      sessionRateZmw,
    };
  });

  ranked.sort((a, b) => {
    if (b.matchScore !== a.matchScore) {
      return b.matchScore - a.matchScore;
    }
    const aName = (a.lecturer.full_name || a.lecturer.username).toLowerCase();
    const bName = (b.lecturer.full_name || b.lecturer.username).toLowerCase();
    return aName.localeCompare(bName);
  });

  return ranked;
}

export function filterLecturerDirectory(
  ranked: RankedLecturer[],
  filter: LecturerDirectoryFilter
): RankedLecturer[] {
  const query = filter.search.trim().toLowerCase();
  const courseQuery = filter.courseCode.trim().toLowerCase();
  const maxRate = filter.maxRateZmw.trim() ? Number(filter.maxRateZmw) : null;

  return ranked.filter((entry) => {
    if (filter.institutionId && filter.institutionId !== 'all') {
      if (filter.institutionId === 'self-employed') {
        if (!entry.lecturer.is_self_employed) return false;
      } else {
        const matchesInst =
          entry.lecturer.institution_id === filter.institutionId ||
          entry.courses.some((c) => c.institution_id === filter.institutionId);
        if (!matchesInst) return false;
      }
    }

    const lecturerTags = normalizeCoursesTaughtTags(
      entry.lecturer.courses_taught ?? entry.lecturer.teachable_courses
    );

    if (courseQuery && courseQuery !== 'all') {
      const hasCourse =
        entry.courses.some(
          (c) =>
            c.course_code.toLowerCase().includes(courseQuery) ||
            c.course_title.toLowerCase().includes(courseQuery)
        ) || lecturerTags.some((tag) => tag.toLowerCase().includes(courseQuery));
      if (!hasCourse) return false;
    }

    if (maxRate !== null && Number.isFinite(maxRate) && maxRate > 0) {
      if (entry.sessionRateZmw > maxRate) return false;
    }

    if (query) {
      const name = (entry.lecturer.full_name || entry.lecturer.username).toLowerCase();
      const quals = (entry.lecturer.qualifications || '').toLowerCase();
      const spec = (entry.lecturer.specialization || '').toLowerCase();
      const bio = (entry.lecturer.bio || '').toLowerCase();
      const instName = entry.institutionDisplay.toLowerCase();
      const progName = (entry.lecturer.program_name || entry.program?.name || '').toLowerCase();
      const mode = (entry.lecturer.teaching_mode || '').toLowerCase();
      const courseMatch =
        entry.courses.some(
          (c) =>
            c.course_code.toLowerCase().includes(query) ||
            c.course_title.toLowerCase().includes(query)
        ) || lecturerTags.some((tag) => tag.toLowerCase().includes(query));
      return (
        name.includes(query) ||
        quals.includes(query) ||
        spec.includes(query) ||
        bio.includes(query) ||
        instName.includes(query) ||
        progName.includes(query) ||
        mode.includes(query) ||
        courseMatch
      );
    }

    return true;
  });
}

export function summarizeCommissionLedger(
  entries: CommissionLedgerEntry[]
): CommissionLedgerSummary {
  let totalGrossZmw = 0;
  let totalPlatformCommissionZmw = 0;
  let totalTaxDeductedZmw = 0;
  let totalEarnedNetZmw = 0;
  let pendingOrReadyPayoutZmw = 0;
  let paidOutZmw = 0;

  for (const row of entries) {
    const gross = Number(row.gross_amount_zmw ?? 0);
    const commission = Number(row.platform_commission_zmw ?? 0);
    const tax = Number(row.tax_deducted_zmw ?? 0);
    const net = Number(row.lecturer_net_zmw ?? 0);

    totalGrossZmw += Number.isFinite(gross) ? gross : 0;
    totalPlatformCommissionZmw += Number.isFinite(commission) ? commission : 0;
    totalTaxDeductedZmw += Number.isFinite(tax) ? tax : 0;
    totalEarnedNetZmw += Number.isFinite(net) ? net : 0;

    if (row.payout_status === 'paid_out') {
      paidOutZmw += Number.isFinite(net) ? net : 0;
    } else {
      pendingOrReadyPayoutZmw += Number.isFinite(net) ? net : 0;
    }
  }

  return {
    totalGrossZmw: Math.round(totalGrossZmw * 100) / 100,
    totalPlatformCommissionZmw: Math.round(totalPlatformCommissionZmw * 100) / 100,
    totalTaxDeductedZmw: Math.round(totalTaxDeductedZmw * 100) / 100,
    totalEarnedNetZmw: Math.round(totalEarnedNetZmw * 100) / 100,
    pendingOrReadyPayoutZmw: Math.round(pendingOrReadyPayoutZmw * 100) / 100,
    paidOutZmw: Math.round(paidOutZmw * 100) / 100,
    sessionCount: entries.length,
  };
}

export function formatBookingStatusLabel(status: string | null | undefined): string {
  switch ((status ?? '').toLowerCase()) {
    case 'awaiting_payment_verification':
      return 'Awaiting Verification';
    case 'paid_awaiting_lecturer':
      return 'Payment Verified · Awaiting Lecturer';
    case 'pending':
      return 'Pending Confirmation';
    case 'confirmed':
      return 'Confirmed';
    case 'completed':
      return 'Completed';
    case 'declined':
      return 'Declined';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status ? status.replace(/_/g, ' ') : 'Pending';
  }
}

export function formatPayoutStatusLabel(status: string | null | undefined): string {
  switch ((status ?? '').toLowerCase()) {
    case 'held_in_escrow':
      return 'Held in Escrow';
    case 'ready_for_payout':
      return 'Ready for Payout';
    case 'paid_out':
      return 'Paid Out';
    default:
      return status ? status.replace(/_/g, ' ') : 'Held in Escrow';
  }
}

export function normalizeSessionMode(mode: string | null | undefined): SessionMode {
  return (mode ?? '').toLowerCase() === 'in_person' ? 'in_person' : 'online';
}

export function formatSessionModeLabel(mode: string | null | undefined): string {
  return normalizeSessionMode(mode) === 'in_person' ? 'In-Person Session' : 'Online Session';
}

export function getSafeExternalHttpUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function validateMeetingLocationInput(
  sessionMode: SessionMode,
  rawValue: string
): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return sessionMode === 'online'
      ? 'Enter a Google Meet, Zoom, Jitsi, or session link (or leave blank to add later).'
      : 'Enter a campus, room, or meeting location.';
  }
  if (sessionMode === 'online' && /^javascript:/i.test(trimmed)) {
    return 'Enter a valid http:// or https:// meeting link.';
  }
  if (sessionMode === 'online' && trimmed.includes('://') && !getSafeExternalHttpUrl(trimmed)) {
    return 'Online meeting links must start with https:// or http://.';
  }
  return null;
}

export interface BookingAttendanceRecord {
  bookingId: string;
  studentAttendedAt: string | null;
  lecturerAttendedAt: string | null;
  disputeNote: string | null;
}

const ATTENDANCE_STORAGE_KEY = 'myscholar_session_attendance';

export function readSessionAttendanceMap(): Record<string, BookingAttendanceRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ATTENDANCE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, BookingAttendanceRecord>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function recordSessionAttendance(params: {
  bookingId: string;
  actor: 'student' | 'lecturer';
  disputeNote?: string | null;
}): Record<string, BookingAttendanceRecord> {
  const map = readSessionAttendanceMap();
  const prev = map[params.bookingId] ?? {
    bookingId: params.bookingId,
    studentAttendedAt: null,
    lecturerAttendedAt: null,
    disputeNote: null,
  };
  const nowIso = new Date().toISOString();
  const next: BookingAttendanceRecord = {
    bookingId: params.bookingId,
    studentAttendedAt: params.actor === 'student' ? nowIso : prev.studentAttendedAt,
    lecturerAttendedAt: params.actor === 'lecturer' ? nowIso : prev.lecturerAttendedAt,
    disputeNote:
      params.disputeNote !== undefined ? params.disputeNote : prev.disputeNote,
  };
  const updated = { ...map, [params.bookingId]: next };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // ignore storage quota errors
    }
  }
  return updated;
}

export function validateTuitionBookingForm(input: {
  courseCode: string;
  sessionDateTime: string;
  durationMins: number;
  sessionMode?: SessionMode;
}): string | null {
  if (!input.courseCode.trim()) {
    return 'Enter or select a course code for the session.';
  }
  if (!input.sessionDateTime.trim()) {
    return 'Choose a preferred date and time for your session.';
  }
  const parsed = Date.parse(input.sessionDateTime);
  if (!Number.isFinite(parsed)) {
    return 'Enter a valid date and time.';
  }
  if (!ALLOWED_SESSION_DURATIONS.includes(input.durationMins as SessionDurationOption)) {
    return 'Select a valid session duration.';
  }
  if (input.sessionMode && input.sessionMode !== 'online' && input.sessionMode !== 'in_person') {
    return 'Select Online Session or In-Person Session.';
  }
  return null;
}

export function validateLecturerCourseForm(input: {
  courseCode: string;
  courseTitle: string;
}): string | null {
  const code = input.courseCode.trim();
  const title = input.courseTitle.trim();
  if (!code || code.length < 2) {
    return 'Enter a valid course code (e.g. EC201).';
  }
  if (!title || title.length < 3) {
    return 'Enter the full course title (e.g. Intermediate Macroeconomics).';
  }
  return null;
}

export function validateLecturerRateForm(input: {
  qualifications: string;
  sessionDurationMins: number;
  sessionRateZmw: string;
}): string | null {
  if (input.qualifications.trim().length < 3) {
    return 'Enter your academic qualifications or teaching credentials.';
  }
  if (!ALLOWED_SESSION_DURATIONS.includes(input.sessionDurationMins as SessionDurationOption)) {
    return 'Select a standard default session duration (30–120 mins).';
  }
  const rate = Number(input.sessionRateZmw);
  if (!input.sessionRateZmw.trim() || !Number.isFinite(rate) || rate <= 0) {
    return 'Enter a positive session fee in ZMW.';
  }
  return null;
}

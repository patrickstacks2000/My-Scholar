import type { Profile } from './academic.ts';
import { isApprovedLecturer } from './academic.ts';

export type ShortCourseInstructorType = 'kuzipa' | 'lecturer';
export type ShortCourseDifficulty = 'foundation' | 'intermediate' | 'advanced';
export type ShortCourseDurationFilter = 'all' | '2_4_weeks' | '6_weeks';
export type ShortCourseDifficultyFilter = 'all' | ShortCourseDifficulty;
export type ShortCourseAssessmentKind = 'module_quiz' | 'checkpoint' | 'midterm' | 'capstone' | 'final_exam';

export interface CatalogAssessmentQuestion {
  id: string;
  question_type: 'mcq' | 'true_false';
  prompt: string;
  options: string[];
  correct_answer: number | boolean;
  points: number;
  explanation: string;
}

export interface CatalogAssessment {
  id: string;
  course_id: string;
  title: string;
  assessment_type: ShortCourseAssessmentKind;
  module_id?: string | null;
  time_limit_seconds: number;
  pass_mark_percent: number;
  max_attempts: number | null; // null = retakable for practice
  is_graded: boolean;
  questions: CatalogAssessmentQuestion[];
}

export type ShortCourseSlideSectionType =
  | 'objectives'
  | 'concepts'
  | 'worked_example'
  | 'edge_cases'
  | 'checklist'
  | 'exercise'
  | 'summary';

export interface ShortCourseSlide {
  id: string;
  title: string;
  sectionType: ShortCourseSlideSectionType;
  body: string;
  keyPoints: string[];
  speakerNotes: string;
}

export interface ShortCourseModule {
  id: string;
  title: string;
  content: string;
  keyTakeaways: string;
  quizPrompt: string;
  quizRubric: string;
  learningObjectives?: string[];
  prerequisites?: string[];
  slides?: ShortCourseSlide[];
  worksheetOutline?: string;
  moduleType?: 'lesson' | 'checkpoint' | 'midterm' | 'capstone' | 'final_exam';
  week?: number;
}

export interface ShortCourse {
  id: string;
  course_number?: string;
  track_code?: string;
  difficulty?: ShortCourseDifficulty;
  duration_weeks?: number;
  assessment_plan?: string;
  final_exam_pass_percent?: number;
  final_exam_max_attempts?: number;
  assessments_config?: CatalogAssessment[];
  title: string;
  slug?: string;
  institution_code?: string;
  summary: string | null;
  category: string | null;
  instructor_type: ShortCourseInstructorType | string;
  instructor_display_name: string | null;
  lecturer_id: string | null;
  price_zmw: number;
  modules_json: unknown;
  created_at?: string | null;
}

export interface ShortCourseEnrollment {
  id: string;
  user_id: string;
  course_id: string;
  payment_id?: string | null;
  amount_paid_zmw: number;
  completed_modules: unknown;
  completed_at: string | null;
  enrolled_at: string | null;
  lecturer_credit_zmw?: number | null;
  final_exam_attempts_used?: number;
  final_exam_score_pct?: number | null;
  final_exam_passed?: boolean;
  certificate_eligible?: boolean;
  certificate_issued_at?: string | null;
}

export const MIN_SHORT_COURSE_ZMW = 30;
export const MAX_SHORT_COURSE_ZMW = 150;
export const FINAL_EXAM_PASS_MARK_PERCENT = 75;
export const FINAL_EXAM_MAX_ATTEMPTS = 1;
export const FINAL_EXAM_POLICY_BADGE = 'Final Exam: 75% pass mark • 1 attempt only';

export const SHORT_COURSE_CATEGORIES = [
  'Exam Bootcamp',
  'Economics & Finance',
  'Data & Analytics',
  'Computer Science',
  'Accounting & ERP',
  'Business & Operations',
  'Policy & M&E',
  'Healthcare Operations',
  'Agribusiness',
  'AI & Systems',
  'Law & Governance',
  'Engineering & Maths',
  'Research & Writing',
] as const;

export function formatDifficultyLabel(difficulty: ShortCourseDifficulty | string | undefined): string {
  switch ((difficulty ?? '').toLowerCase()) {
    case 'foundation':
      return 'Foundation';
    case 'intermediate':
      return 'Intermediate';
    case 'advanced':
      return 'Advanced';
    default:
      return '';
  }
}

export function formatDurationLabel(weeks: number | undefined): string {
  if (!weeks || !Number.isFinite(weeks)) return '';
  return `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
}

export function canCreateShortCourses(profile: Profile | null | undefined): boolean {
  if (!profile) return false;
  if (profile.is_suspended === true) return false;
  if (profile.role === 'admin') return true;
  return isApprovedLecturer(profile);
}

export function getInstructorBadgeLabel(course: Pick<ShortCourse, 'instructor_type' | 'instructor_display_name'>): string {
  if ((course.instructor_type ?? '').toLowerCase() === 'kuzipa') {
    return 'Taught by Kuzipa AI';
  }
  const name = (course.instructor_display_name ?? '').trim() || 'Faculty Lecturer';
  return `Lecturer-Led: ${name}`;
}

const VALID_SLIDE_SECTIONS = new Set<ShortCourseSlideSectionType>([
  'objectives',
  'concepts',
  'worked_example',
  'edge_cases',
  'checklist',
  'exercise',
  'summary',
]);

function normalizeModuleSlides(rawSlides: unknown, moduleId: string): ShortCourseSlide[] | undefined {
  if (!Array.isArray(rawSlides) || rawSlides.length === 0) return undefined;
  const normalized = rawSlides
    .map((entry, idx): ShortCourseSlide | null => {
      if (!entry || typeof entry !== 'object') return null;
      const s = entry as Record<string, unknown>;
      const title = String(s.title ?? '').trim();
      const body = String(s.body ?? s.content ?? '').trim();
      if (!title && !body) return null;
      const rawSection = String(s.sectionType ?? s.section_type ?? 'concepts').trim() as ShortCourseSlideSectionType;
      const sectionType: ShortCourseSlideSectionType = VALID_SLIDE_SECTIONS.has(rawSection)
        ? rawSection
        : 'concepts';
      const keyPoints = Array.isArray(s.keyPoints ?? s.key_points)
        ? ((s.keyPoints ?? s.key_points) as unknown[])
            .map((k) => String(k ?? '').trim())
            .filter(Boolean)
        : [];
      const speakerNotes = String(s.speakerNotes ?? s.speaker_notes ?? '').trim();
      return {
        id: String(s.id ?? `${moduleId}-s${idx + 1}`),
        title: title || `Slide ${idx + 1}`,
        sectionType,
        body,
        keyPoints,
        speakerNotes,
      };
    })
    .filter((slide): slide is ShortCourseSlide => slide !== null);

  return normalized.length > 0 ? normalized : undefined;
}

export function normalizeShortCourseModules(raw: unknown): ShortCourseModule[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }

  return list
    .map((item, idx): ShortCourseModule | null => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const title = String(obj.title ?? '').trim();
      if (!title) return null;

      const id = String(obj.id ?? `mod-${idx + 1}`);
      const slides = normalizeModuleSlides(obj.slides, id);
      const learningObjectives = Array.isArray(obj.learningObjectives)
        ? obj.learningObjectives.map((x) => String(x ?? '').trim()).filter(Boolean)
        : undefined;
      const prerequisites = Array.isArray(obj.prerequisites)
        ? obj.prerequisites.map((x) => String(x ?? '').trim()).filter(Boolean)
        : undefined;
      const worksheetOutline =
        typeof obj.worksheetOutline === 'string' && obj.worksheetOutline.trim()
          ? obj.worksheetOutline.trim()
          : undefined;

      return {
        id,
        title,
        content: String(obj.content ?? obj.lesson ?? obj.body ?? '').trim(),
        keyTakeaways: String(obj.keyTakeaways ?? obj.key_takeaways ?? obj.summary ?? '').trim(),
        quizPrompt: String(obj.quizPrompt ?? obj.quiz_prompt ?? obj.question ?? '').trim(),
        quizRubric: String(obj.quizRubric ?? obj.quiz_rubric ?? obj.answer ?? '').trim(),
        ...(learningObjectives && learningObjectives.length > 0 ? { learningObjectives } : {}),
        ...(prerequisites && prerequisites.length > 0 ? { prerequisites } : {}),
        ...(slides ? { slides } : {}),
        ...(worksheetOutline ? { worksheetOutline } : {}),
        ...(obj.moduleType ? { moduleType: obj.moduleType as ShortCourseModule['moduleType'] } : {}),
        ...(typeof obj.week === 'number' ? { week: obj.week } : {}),
      };
    })
    .filter((m): m is ShortCourseModule => m !== null);
}

export function normalizeCompletedModuleIds(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((v) => String(v)).filter(Boolean)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((v) => String(v)).filter(Boolean)));
      }
    } catch {
      return [];
    }
  }
  return [];
}

export function computeEnrollmentProgress(
  course: ShortCourse,
  enrollment: ShortCourseEnrollment | undefined
): {
  isEnrolled: boolean;
  completedIds: string[];
  completedCount: number;
  totalModules: number;
  percentComplete: number;
  isCompleted: boolean;
  finalExamPassed: boolean;
  certificateEligible: boolean;
} {
  const modules = normalizeShortCourseModules(course.modules_json);
  const totalModules = modules.length;
  if (!enrollment) {
    return {
      isEnrolled: false,
      completedIds: [],
      completedCount: 0,
      totalModules,
      percentComplete: 0,
      isCompleted: false,
      finalExamPassed: false,
      certificateEligible: false,
    };
  }

  const moduleIdSet = new Set(modules.map((m) => m.id));
  const completedIds = normalizeCompletedModuleIds(enrollment.completed_modules).filter(
    (id) => moduleIdSet.size === 0 || moduleIdSet.has(id)
  );
  const completedCount = completedIds.length;
  const percentComplete =
    totalModules > 0 ? Math.min(100, Math.round((completedCount / totalModules) * 100)) : 0;

  const hasFinalExamPolicy = Boolean(
    course.track_code || (course.assessments_config && course.assessments_config.some((a) => a.assessment_type === 'final_exam'))
  );
  const finalExamPassed = enrollment.final_exam_passed === true;
  const certificateEligible = hasFinalExamPolicy
    ? finalExamPassed
    : Boolean(enrollment.certificate_eligible || enrollment.completed_at);
  const isCompleted = hasFinalExamPolicy
    ? finalExamPassed
    : Boolean(enrollment.completed_at) || (totalModules > 0 && completedCount >= totalModules);

  return {
    isEnrolled: true,
    completedIds,
    completedCount,
    totalModules,
    percentComplete,
    isCompleted,
    finalExamPassed,
    certificateEligible,
  };
}

export function filterShortCourses(
  courses: ShortCourse[],
  query: string,
  categoryFilter: string,
  durationFilter: ShortCourseDurationFilter = 'all',
  difficultyFilter: ShortCourseDifficultyFilter = 'all'
): ShortCourse[] {
  const q = query.trim().toLowerCase();
  const cat = categoryFilter.trim().toLowerCase();
  const diff = difficultyFilter.trim().toLowerCase();
  return courses.filter((course) => {
    if (cat && cat !== 'all' && (course.category ?? '').trim().toLowerCase() !== cat) {
      return false;
    }
    if (durationFilter === '2_4_weeks') {
      const weeks = Number(course.duration_weeks ?? 0);
      if (!weeks || weeks < 2 || weeks > 4) return false;
    } else if (durationFilter === '6_weeks') {
      if (Number(course.duration_weeks ?? 0) !== 6) return false;
    }
    if (diff && diff !== 'all' && (course.difficulty ?? '').trim().toLowerCase() !== diff) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      course.title,
      course.track_code ?? '',
      course.course_number ?? '',
      course.difficulty ?? '',
      course.summary ?? '',
      course.category ?? '',
      course.assessment_plan ?? '',
      course.instructor_display_name ?? '',
      getInstructorBadgeLabel(course),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function validateShortCourseForm(input: {
  title: string;
  summary: string;
  category: string;
  priceZmw: string;
  modules: Array<{ title: string; content: string }>;
}): string | null {
  if (!input.title.trim() || input.title.trim().length < 4) {
    return 'Enter a short course title (at least 4 characters).';
  }
  if (!input.summary.trim() || input.summary.trim().length < 10) {
    return 'Enter a brief course summary (at least 10 characters).';
  }
  if (!input.category.trim()) {
    return 'Select a course category.';
  }
  const price = Number(input.priceZmw);
  if (
    !input.priceZmw.trim() ||
    !Number.isFinite(price) ||
    price <= MIN_SHORT_COURSE_ZMW ||
    price >= MAX_SHORT_COURSE_ZMW
  ) {
    return `Short course price must be strictly between ZMW ${MIN_SHORT_COURSE_ZMW} and ZMW ${MAX_SHORT_COURSE_ZMW}.`;
  }
  const validModules = input.modules.filter((m) => m.title.trim() && m.content.trim());
  if (validModules.length === 0) {
    return 'Add at least one complete module with a title and lesson notes.';
  }
  return null;
}

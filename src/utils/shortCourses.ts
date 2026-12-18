import type { Profile } from './academic';
import { isApprovedLecturer } from './academic';

export type ShortCourseInstructorType = 'kuzipa' | 'lecturer';

export interface ShortCourseModule {
  id: string;
  title: string;
  content: string;
  keyTakeaways: string;
  quizPrompt: string;
  quizRubric: string;
}

export interface ShortCourse {
  id: string;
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
}

export const MIN_SHORT_COURSE_ZMW = 30;
export const MAX_SHORT_COURSE_ZMW = 150;

export const SHORT_COURSE_CATEGORIES = [
  'Exam Bootcamp',
  'Economics & Finance',
  'Computer Science',
  'Law & Governance',
  'Engineering & Maths',
  'Research & Writing',
] as const;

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

      return {
        id: String(obj.id ?? `mod-${idx + 1}`),
        title,
        content: String(obj.content ?? obj.lesson ?? obj.body ?? '').trim(),
        keyTakeaways: String(obj.keyTakeaways ?? obj.key_takeaways ?? obj.summary ?? '').trim(),
        quizPrompt: String(obj.quizPrompt ?? obj.quiz_prompt ?? obj.question ?? '').trim(),
        quizRubric: String(obj.quizRubric ?? obj.quiz_rubric ?? obj.answer ?? '').trim(),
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
    };
  }

  const moduleIdSet = new Set(modules.map((m) => m.id));
  const completedIds = normalizeCompletedModuleIds(enrollment.completed_modules).filter(
    (id) => moduleIdSet.size === 0 || moduleIdSet.has(id)
  );
  const completedCount = completedIds.length;
  const percentComplete =
    totalModules > 0 ? Math.min(100, Math.round((completedCount / totalModules) * 100)) : 0;
  const isCompleted =
    Boolean(enrollment.completed_at) || (totalModules > 0 && completedCount >= totalModules);

  return {
    isEnrolled: true,
    completedIds,
    completedCount,
    totalModules,
    percentComplete,
    isCompleted,
  };
}

export function filterShortCourses(
  courses: ShortCourse[],
  query: string,
  categoryFilter: string
): ShortCourse[] {
  const q = query.trim().toLowerCase();
  const cat = categoryFilter.trim().toLowerCase();
  return courses.filter((course) => {
    if (cat && cat !== 'all' && (course.category ?? '').trim().toLowerCase() !== cat) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      course.title,
      course.summary ?? '',
      course.category ?? '',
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

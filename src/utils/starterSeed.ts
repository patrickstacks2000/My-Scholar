import {
  sanitizeAndValidatePracticeExam,
  sanitizeAndValidateQuizlet,
  type PracticeExam,
  type Quizlet,
} from './examFolder.ts';
import type { ShortCourse } from './shortCourses.ts';

export const STARTER_QUIZLET_IDS = {} as const;
export const STARTER_PRACTICE_EXAM_IDS = {} as const;
export const STARTER_SHORT_COURSE_IDS = {} as const;

export const STARTER_QUIZLETS: Quizlet[] = [];
export const STARTER_PRACTICE_EXAMS: PracticeExam[] = [];
export const STARTER_SHORT_COURSES: ShortCourse[] = [];

export function mergeWithStarterSeed<T extends { id: string }>(
  dbRows: T[],
  starterRows: T[] = []
): T[] {
  const byId = new Map<string, T>();
  for (const row of dbRows) {
    if (row && row.id) {
      byId.set(row.id, row);
    }
  }
  for (const starter of starterRows) {
    if (starter && starter.id && !byId.has(starter.id)) {
      byId.set(starter.id, starter);
    }
  }
  return Array.from(byId.values());
}

export function buildStarterSeedPayload(): {
  quizlets: Quizlet[];
  practiceExams: PracticeExam[];
  shortCourses: ShortCourse[];
} {
  return {
    quizlets: STARTER_QUIZLETS.map((q) => sanitizeAndValidateQuizlet(q)),
    practiceExams: STARTER_PRACTICE_EXAMS.map((e) => sanitizeAndValidatePracticeExam(e)),
    shortCourses: STARTER_SHORT_COURSES,
  };
}

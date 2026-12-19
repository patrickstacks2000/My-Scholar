/**
 * Automatic offline caching utilities for enrolled courses and past quizlets.
 */

const OFFLINE_COURSES_KEY = 'my_scholar_offline_enrolled_courses_v1';
const OFFLINE_QUIZLETS_KEY = 'my_scholar_offline_quizlets_v1';

export function cacheEnrolledCoursesOffline(courses: unknown[]): void {
  try {
    localStorage.setItem(OFFLINE_COURSES_KEY, JSON.stringify({ cachedAt: Date.now(), courses }));
  } catch {
    // Ignore quota errors
  }
}

export function getCachedEnrolledCourses(): unknown[] {
  try {
    const raw = localStorage.getItem(OFFLINE_COURSES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.courses) ? parsed.courses : [];
  } catch {
    return [];
  }
}

export function cacheQuizletOffline(quizletId: string, quizlet: unknown): void {
  try {
    const existing = getCachedQuizletsMap();
    existing[quizletId] = { cachedAt: Date.now(), quizlet };
    localStorage.setItem(OFFLINE_QUIZLETS_KEY, JSON.stringify(existing));
  } catch {
    // Ignore
  }
}

export function getCachedQuizletsMap(): Record<string, { cachedAt: number; quizlet: unknown }> {
  try {
    const raw = localStorage.getItem(OFFLINE_QUIZLETS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

export function isOnline(): boolean {
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
}

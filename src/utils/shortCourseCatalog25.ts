import { CATALOG_PART_1 } from './catalogPart1.ts';
import { CATALOG_PART_2 } from './catalogPart2.ts';
import { CATALOG_PART_3 } from './catalogPart3.ts';
import { CATALOG_PART_4 } from './catalogPart4.ts';
import { CATALOG_PART_5 } from './catalogPart5.ts';
import type {
  CatalogAssessment,
  CatalogAssessmentQuestion,
  ShortCourse,
} from './shortCourses.ts';
import {
  FINAL_EXAM_MAX_ATTEMPTS,
  FINAL_EXAM_PASS_MARK_PERCENT,
  normalizeShortCourseModules,
} from './shortCourses.ts';

export const CATALOG_25_SHORT_COURSES: ShortCourse[] = [
  ...CATALOG_PART_1,
  ...CATALOG_PART_2,
  ...CATALOG_PART_3,
  ...CATALOG_PART_4,
  ...CATALOG_PART_5,
];

const CATALOG_BY_ID = new Map<string, ShortCourse>();
const CATALOG_BY_SLUG = new Map<string, ShortCourse>();
const CATALOG_BY_TRACK = new Map<string, ShortCourse>();

for (const course of CATALOG_25_SHORT_COURSES) {
  CATALOG_BY_ID.set(course.id, course);
  if (course.slug) CATALOG_BY_SLUG.set(course.slug.toLowerCase(), course);
  if (course.track_code) CATALOG_BY_TRACK.set(course.track_code.toUpperCase(), course);
}

export function getCatalogCourseById(courseIdOrSlug: string | null | undefined): ShortCourse | undefined {
  if (!courseIdOrSlug) return undefined;
  const raw = courseIdOrSlug.trim();
  return (
    CATALOG_BY_ID.get(raw) ??
    CATALOG_BY_SLUG.get(raw.toLowerCase()) ??
    CATALOG_BY_TRACK.get(raw.toUpperCase())
  );
}

export function getCatalogAssessmentById(
  courseIdOrSlug: string,
  assessmentId: string
): CatalogAssessment | undefined {
  const course = getCatalogCourseById(courseIdOrSlug);
  if (!course || !course.assessments_config) return undefined;
  return course.assessments_config.find((a) => a.id === assessmentId);
}

export function enrichWithCatalogMetadata(course: ShortCourse): ShortCourse {
  const match =
    getCatalogCourseById(course.id) ??
    getCatalogCourseById(course.slug) ??
    getCatalogCourseById(course.track_code);

  if (!match) {
    return {
      ...course,
      final_exam_pass_percent: course.final_exam_pass_percent ?? FINAL_EXAM_PASS_MARK_PERCENT,
      final_exam_max_attempts: course.final_exam_max_attempts ?? FINAL_EXAM_MAX_ATTEMPTS,
    };
  }

  const dbModules = normalizeShortCourseModules(course.modules_json);
  return {
    ...course,
    modules_json: dbModules.length > 0 ? course.modules_json : match.modules_json,
    course_number: course.course_number ?? match.course_number,
    track_code: course.track_code ?? match.track_code,
    difficulty: course.difficulty ?? match.difficulty,
    duration_weeks: course.duration_weeks ?? match.duration_weeks,
    assessment_plan: course.assessment_plan ?? match.assessment_plan,
    final_exam_pass_percent: course.final_exam_pass_percent ?? match.final_exam_pass_percent ?? FINAL_EXAM_PASS_MARK_PERCENT,
    final_exam_max_attempts: course.final_exam_max_attempts ?? match.final_exam_max_attempts ?? FINAL_EXAM_MAX_ATTEMPTS,
    assessments_config:
      course.assessments_config && course.assessments_config.length > 0
        ? course.assessments_config
        : match.assessments_config,
    slug: course.slug ?? match.slug,
  };
}

export function mergeCatalogShortCourses(dbCourses: ShortCourse[]): ShortCourse[] {
  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  const seenTracks = new Set<string>();
  const merged: ShortCourse[] = [];

  for (const row of dbCourses) {
    const enriched = enrichWithCatalogMetadata(row);
    merged.push(enriched);
    seenIds.add(enriched.id);
    if (enriched.slug) seenSlugs.add(enriched.slug.toLowerCase());
    if (enriched.track_code) seenTracks.add(enriched.track_code.toUpperCase());
  }

  for (const catalogCourse of CATALOG_25_SHORT_COURSES) {
    const hasId = seenIds.has(catalogCourse.id);
    const hasSlug = catalogCourse.slug ? seenSlugs.has(catalogCourse.slug.toLowerCase()) : false;
    const hasTrack = catalogCourse.track_code
      ? seenTracks.has(catalogCourse.track_code.toUpperCase())
      : false;
    if (!hasId && !hasSlug && !hasTrack) {
      merged.push(catalogCourse);
    }
  }

  return merged;
}

export interface SanitizedCatalogQuestion {
  id: string;
  question_type: 'mcq' | 'true_false';
  prompt: string;
  options: string[];
  points: number;
}

export interface SanitizedCatalogAssessment {
  id: string;
  course_id: string;
  title: string;
  assessment_type: CatalogAssessment['assessment_type'];
  module_id?: string | null;
  time_limit_seconds: number;
  pass_mark_percent: number;
  max_attempts: number | null;
  is_graded: boolean;
  total_points: number;
  question_count: number;
  questions: SanitizedCatalogQuestion[];
}

export function stripAssessmentAnswerKeys(assessment: CatalogAssessment): SanitizedCatalogAssessment {
  const questions: SanitizedCatalogQuestion[] = assessment.questions.map((q) => ({
    id: q.id,
    question_type: q.question_type,
    prompt: q.prompt,
    options: [...q.options],
    points: q.points,
  }));
  const totalPoints = questions.reduce((sum, q) => sum + (Number.isFinite(q.points) ? q.points : 1), 0);
  return {
    id: assessment.id,
    course_id: assessment.course_id,
    title: assessment.title,
    assessment_type: assessment.assessment_type,
    module_id: assessment.module_id ?? null,
    time_limit_seconds: assessment.time_limit_seconds,
    pass_mark_percent:
      assessment.assessment_type === 'final_exam'
        ? FINAL_EXAM_PASS_MARK_PERCENT
        : assessment.pass_mark_percent,
    max_attempts:
      assessment.assessment_type === 'final_exam'
        ? FINAL_EXAM_MAX_ATTEMPTS
        : assessment.max_attempts,
    is_graded: assessment.is_graded,
    total_points: totalPoints,
    question_count: questions.length,
    questions,
  };
}

export interface GradedQuestionFeedback {
  question_id: string;
  correct: boolean;
  points_earned: number;
  points_possible: number;
  selected_answer: number | boolean | null;
  correct_answer: number | boolean;
  explanation: string;
}

export interface GradedAssessmentResult {
  assessment_id: string;
  assessment_type: CatalogAssessment['assessment_type'];
  score_points: number;
  max_points: number;
  score_pct: number;
  pass_mark_percent: number;
  passed: boolean;
  certificate_eligible: boolean;
  feedback: GradedQuestionFeedback[];
}

function normalizeAnswerMatch(
  question: CatalogAssessmentQuestion,
  rawAnswer: unknown
): { selected: number | boolean | null; isCorrect: boolean } {
  if (rawAnswer === undefined || rawAnswer === null || rawAnswer === '') {
    return { selected: null, isCorrect: false };
  }

  if (question.question_type === 'true_false') {
    let boolAnswer: boolean | null = null;
    if (typeof rawAnswer === 'boolean') {
      boolAnswer = rawAnswer;
    } else if (typeof rawAnswer === 'number') {
      // Options are ['True', 'False']
      if (rawAnswer === 0) boolAnswer = true;
      else if (rawAnswer === 1) boolAnswer = false;
    } else if (typeof rawAnswer === 'string') {
      const lowered = rawAnswer.trim().toLowerCase();
      if (lowered === 'true' || lowered === '0') boolAnswer = true;
      else if (lowered === 'false' || lowered === '1') boolAnswer = false;
    }
    if (boolAnswer === null) return { selected: null, isCorrect: false };
    return {
      selected: boolAnswer,
      isCorrect: boolAnswer === Boolean(question.correct_answer),
    };
  }

  // MCQ: compare integer index
  const numeric = typeof rawAnswer === 'number' ? rawAnswer : Number(rawAnswer);
  if (!Number.isInteger(numeric) || numeric < 0 || numeric >= question.options.length) {
    return { selected: null, isCorrect: false };
  }
  return {
    selected: numeric,
    isCorrect: numeric === Number(question.correct_answer),
  };
}

export function gradeCatalogAssessment(
  assessment: CatalogAssessment,
  submittedAnswers: Record<string, unknown>
): GradedAssessmentResult {
  const passMark =
    assessment.assessment_type === 'final_exam'
      ? FINAL_EXAM_PASS_MARK_PERCENT
      : assessment.pass_mark_percent;

  let scorePoints = 0;
  let maxPoints = 0;
  const feedback: GradedQuestionFeedback[] = [];

  for (const question of assessment.questions) {
    const pts = Number.isFinite(question.points) && question.points > 0 ? question.points : 1;
    maxPoints += pts;

    const raw = submittedAnswers[question.id];
    const { selected, isCorrect } = normalizeAnswerMatch(question, raw);
    const earned = isCorrect ? pts : 0;
    scorePoints += earned;

    feedback.push({
      question_id: question.id,
      correct: isCorrect,
      points_earned: earned,
      points_possible: pts,
      selected_answer: selected,
      correct_answer: question.correct_answer,
      explanation: question.explanation,
    });
  }

  const scorePct = maxPoints > 0 ? Math.round((scorePoints / maxPoints) * 10000) / 100 : 0;
  const passed = scorePct >= passMark;

  return {
    assessment_id: assessment.id,
    assessment_type: assessment.assessment_type,
    score_points: scorePoints,
    max_points: maxPoints,
    score_pct: scorePct,
    pass_mark_percent: passMark,
    passed,
    certificate_eligible: assessment.assessment_type === 'final_exam' ? passed : false,
    feedback,
  };
}

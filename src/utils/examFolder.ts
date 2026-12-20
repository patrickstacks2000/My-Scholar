export type QuestionType = 'mcq' | 'short_answer';

export interface QuizletQuestion {
  id: string;
  prompt: string;
  options: string[];
  correct_index: number;
  explanation: string;
}

export interface Quizlet {
  id: string;
  title: string;
  course_code: string;
  topic: string | null;
  program_id: string | null;
  institution_id: string | null;
  questions_json: unknown;
  created_at?: string;
  question_count?: number;
  total_marks?: number;
  duration_mins?: number;
  pass_percentage?: number;
}

export interface PracticeExamQuestion {
  id: string;
  type: QuestionType;
  prompt: string;
  options: string[];
  correct_index: number | null;
  explanation: string;
  max_marks: number;
  rubric_or_answer: string;
}

export const EXAM_DURATION_PRESETS = [30, 45, 60, 90, 120, 180] as const;
export type ExamDurationPreset = (typeof EXAM_DURATION_PRESETS)[number];

export const EXAM_DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type ExamDifficulty = (typeof EXAM_DIFFICULTIES)[number];

export interface PracticeExam {
  id: string;
  title: string;
  course_code: string;
  academic_year: number | null;
  duration_mins: number | null;
  difficulty?: ExamDifficulty | null;
  program_id: string | null;
  institution_id: string | null;
  questions_json: unknown;
  created_at?: string;
  question_count?: number;
  mcq_count?: number;
  short_answer_count?: number;
  total_marks?: number;
  pass_percentage?: number;
}

export interface QuizletMetrics {
  questionCount: number;
  totalMarks: number;
  minOptionCount: number;
  durationMins: number;
  passPercentage: number;
}

export interface PracticeExamMetrics {
  questionCount: number;
  mcqCount: number;
  shortAnswerCount: number;
  mcqMaxMarks: number;
  shortAnswerMaxMarks: number;
  totalMarks: number;
  durationMins: number;
  difficulty: ExamDifficulty;
  passPercentage: number;
}

export interface ExamBlueprint {
  durationMins: number;
  difficulty: ExamDifficulty;
  mcqCount: number;
  shortAnswerCount: number;
  mcqMarksEach: number;
  shortAnswerMarksEach: number;
  shortAnswerMarksDistribution: number[];
  mcqTotalMarks: number;
  shortAnswerTotalMarks: number;
  totalMarks: number;
  recommendedQuestionCount: number;
  difficultyLabel: string;
  rigorDirective: string;
}

export interface ShortAnswerAiFeedback {
  questionId: string;
  awardedMarks: number;
  maxMarks: number;
  whatWasRight: string;
  missedMarksExplanation: string;
  modelKeyPointSummary: string;
}

export interface QuestionMarkingResult {
  questionId: string;
  type: QuestionType;
  prompt: string;
  studentAnswerText: string;
  awardedMarks: number;
  maxMarks: number;
  isCorrectMcq?: boolean;
  correctOptionLabel?: string;
  whatWasRight: string;
  missedMarksExplanation: string;
  modelKeyPointSummary: string;
}

export interface ExamMarkingReport {
  totalScore: number;
  maxScore: number;
  percentage: number;
  mcqScore: number;
  mcqMaxScore: number;
  shortAnswerScore: number;
  shortAnswerMaxScore: number;
  questionResults: QuestionMarkingResult[];
  gradedAtIso: string;
}

export interface PracticeAttempt {
  id: string;
  user_id: string;
  attempt_type: 'quizlet' | 'practice_exam';
  reference_id: string | null;
  course_code: string | null;
  score_awarded: number;
  max_score: number;
  answers_json: unknown;
  ai_feedback_json: unknown;
  completed_at: string;
}

export const DEFAULT_PASS_PERCENTAGE = 50;

export function normalizeExamDifficulty(raw: unknown): ExamDifficulty {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'easy' || val === 'medium' || val === 'hard') {
    return val;
  }
  return 'medium';
}

export function normalizeDurationPreset(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 30;
  return Math.max(15, Math.min(240, Math.round(num)));
}

function distributeMarksClamped(totalMarks: number, count: number): number[] {
  const safeCount = Math.max(1, count);
  const minTotal = safeCount * 10;
  const maxTotal = safeCount * 15;
  const clampedTotal = Math.max(minTotal, Math.min(maxTotal, Math.round(totalMarks)));
  const base = Math.floor(clampedTotal / safeCount);
  const remainder = clampedTotal - base * safeCount;
  return Array.from({ length: safeCount }, (_, idx) =>
    Math.max(10, Math.min(15, base + (idx < remainder ? 1 : 0)))
  );
}

/**
 * Universal Duration-Scaling Engine for heavy university-style Practice Exams.
 * Computes Section A (MCQ, 1 mark each) and Section B (bulky multi-part essay / case-study,
 * strictly 10–15 marks each) for ANY positive duration (preset or custom).
 */
export function getExamBlueprint(
  rawDurationMins?: unknown,
  rawDifficulty?: unknown
): ExamBlueprint {
  const durationMins = normalizeDurationPreset(rawDurationMins);
  const difficulty = normalizeExamDifficulty(rawDifficulty);

  let mcqCount: number;
  let shortAnswerMarksDistribution: number[];

  if (durationMins === 30) {
    mcqCount = 10;
    shortAnswerMarksDistribution = [14, 13, 13]; // 40 essay + 10 MCQ = 50 marks
  } else if (durationMins === 45) {
    mcqCount = 15;
    shortAnswerMarksDistribution = [15, 15, 15, 15]; // 60 essay + 15 MCQ = 75 marks
  } else if (durationMins === 60) {
    mcqCount = 18;
    shortAnswerMarksDistribution = [15, 15, 14, 14, 14]; // 72 essay + 18 MCQ = 90 marks
  } else if (durationMins === 90) {
    mcqCount = 22;
    shortAnswerMarksDistribution = [15, 15, 15, 15, 14, 14]; // 88 essay + 22 MCQ = 110 marks
  } else if (durationMins === 120) {
    mcqCount = 28;
    shortAnswerMarksDistribution = [15, 15, 15, 15, 15, 15, 14, 14]; // 118 essay + 28 MCQ = 146 marks
  } else if (durationMins === 180) {
    mcqCount = 40;
    shortAnswerMarksDistribution = [15, 15, 15, 15, 15, 15, 15, 15, 15, 15]; // 150 essay + 40 MCQ = 190 marks
  } else {
    // Proportional universal scaling for any custom duration (roughly 25–30% MCQ, 70–75% bulky Section B)
    const targetTotal = Math.max(32, Math.round(durationMins * 1.25));
    mcqCount = Math.max(6, Math.round(targetTotal * 0.25));
    const targetEssayTotal = Math.max(20, targetTotal - mcqCount);
    const essayCount = Math.max(2, Math.round(targetEssayTotal / 13.5));
    shortAnswerMarksDistribution = distributeMarksClamped(targetEssayTotal, essayCount);
  }

  const shortAnswerCount = shortAnswerMarksDistribution.length;
  const mcqMarksEach = 1;
  const mcqTotalMarks = mcqCount * mcqMarksEach;
  const shortAnswerTotalMarks = shortAnswerMarksDistribution.reduce((sum, m) => sum + m, 0);
  const shortAnswerMarksEach = Math.max(
    10,
    Math.min(15, Math.round(shortAnswerTotalMarks / Math.max(1, shortAnswerCount)))
  );
  const totalMarks = mcqTotalMarks + shortAnswerTotalMarks;

  const difficultyLabel =
    difficulty === 'easy' ? 'Easy' : difficulty === 'hard' ? 'Hard' : 'Medium';

  const rigorDirective =
    difficulty === 'easy'
      ? 'Use structured multi-part university scenarios testing clear definitions, core mechanisms, direct applications, and basic calculations summing to 10–15 marks per Section B question.'
      : difficulty === 'hard'
        ? 'Require multi-step synthesis, quantitative/policy trade-offs, close MCQ distractors, edge-case evaluation, datasets, and critical analysis across 10–15 mark multi-part Section B case studies.'
        : 'Balance conceptual precision with applied scenarios, datasets or policy briefs, and explicit (a), (b), (c) sub-parts summing to 10–15 marks per Section B question.';

  return {
    durationMins,
    difficulty,
    mcqCount,
    shortAnswerCount,
    mcqMarksEach,
    shortAnswerMarksEach,
    shortAnswerMarksDistribution,
    mcqTotalMarks,
    shortAnswerTotalMarks,
    totalMarks,
    recommendedQuestionCount: mcqCount + shortAnswerCount,
    difficultyLabel,
    rigorDirective,
  };
}

export function getEssayWordTarget(maxMarks: number): {
  min: number;
  max: number;
  label: string;
} {
  const safeMarks = Math.max(1, Math.round(Number(maxMarks) || 10));
  if (safeMarks >= 15) return { min: 250, max: 400, label: '~250–400+ words' };
  if (safeMarks >= 12) return { min: 200, max: 320, label: '~200–320 words' };
  if (safeMarks >= 10) return { min: 150, max: 250, label: '~150–250 words' };
  const min = Math.max(40, safeMarks * 15);
  const max = Math.max(80, safeMarks * 25);
  return { min, max, label: `~${min}–${max} words` };
}

export function countEssayWords(text: string | null | undefined): number {
  if (!text) return 0;
  const trimmed = String(text).trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function hasMultiPartSubQuestions(prompt: string | null | undefined): boolean {
  if (!prompt) return false;
  return /\(a\)/i.test(prompt) && /\(b\)/i.test(prompt);
}

export function validateExamMatchesBlueprint(
  questions: PracticeExamQuestion[],
  blueprint: ExamBlueprint
): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  const mcqs = questions.filter((q) => q.type === 'mcq');
  const essays = questions.filter((q) => q.type === 'short_answer');

  if (mcqs.length < blueprint.mcqCount) {
    issues.push(`Expected ${blueprint.mcqCount} MCQs, got ${mcqs.length}.`);
  }
  if (essays.length < blueprint.shortAnswerCount) {
    issues.push(`Expected ${blueprint.shortAnswerCount} Section B questions, got ${essays.length}.`);
  }
  essays.forEach((q, idx) => {
    if (q.max_marks < 10 || q.max_marks > 15) {
      issues.push(`Section B Q${idx + 1} has ${q.max_marks} marks (must be 10–15 marks).`);
    }
    if (!hasMultiPartSubQuestions(q.prompt)) {
      issues.push(`Section B Q${idx + 1} is missing explicit (a)/(b) sub-parts.`);
    }
  });
  return { valid: issues.length === 0, issues };
}

const UNVERIFIED_INSTITUTION_PATTERN =
  /\b(university of lagos|unilagos|unilag|university of zambia|unza|copperbelt university|cbu|university of lusaka|unilus|zcas university|zcasu|zcas|mulungushi university|mulungushi|evelyn hone college|evelyn hone|national institute of public administration|nipa|cavendish university|eden university|copperstone university|chreso university|texila american university|texila|apex medical university|kwame nkrumah university|mukuba university|chalimbana university|kapasa makasa university|palabana university|rockview university|northrise university|rusangu university|gideon robert university|levy mwanawasa medical university|lmmu|makerere university|makerere|university of nairobi|university of cape town|witwatersrand|harvard|oxford|stanford|cambridge|yale)\b/gi;

const PURE_SCHOOL_CODE_PATTERN =
  /^(unilagos|unilag|unza|cbu|unilus|zcasu|zcas|mulungushi|mu|nipa|lmmu)$/i;

export function containsUnverifiedInstitutionName(text: string | null | undefined): boolean {
  if (!text) return false;
  UNVERIFIED_INSTITUTION_PATTERN.lastIndex = 0;
  return UNVERIFIED_INSTITUTION_PATTERN.test(text);
}

export function stripUnverifiedInstitutionMentions(text: string | null | undefined): string {
  if (!text) return '';
  const stripped = text
    .replace(UNVERIFIED_INSTITUTION_PATTERN, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s:\-–—,|·]+/, '')
    .replace(/[\s:\-–—,|·]+$/, '')
    .trim();
  return stripped;
}

export function normalizeCourseCodeForGenericSet(
  rawCode: string | null | undefined,
  hasVerifiedInstitution: boolean
): string {
  const cleaned = String(rawCode ?? '').trim().toUpperCase();
  if (!cleaned) return 'GENERAL';
  if (!hasVerifiedInstitution && PURE_SCHOOL_CODE_PATTERN.test(cleaned)) {
    return 'GENERAL';
  }
  return cleaned;
}

function parseJsonArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function normalizeQuizletQuestions(
  raw: unknown,
  options?: { stripUnverifiedInstitutions?: boolean }
): QuizletQuestion[] {
  const shouldStrip = Boolean(options?.stripUnverifiedInstitutions);
  const cleanText = (val: string) =>
    shouldStrip ? stripUnverifiedInstitutionMentions(val) : val.trim();

  const arr = parseJsonArray(raw);
  return arr
    .map((item, idx): QuizletQuestion | null => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const prompt = cleanText(String(obj.prompt ?? obj.question ?? ''));
      if (!prompt) return null;

      const parsedOptions = Array.isArray(obj.options)
        ? obj.options.map((opt) => cleanText(String(opt ?? ''))).filter(Boolean)
        : [];
      if (parsedOptions.length < 2) return null;

      const rawCorrect = Number(obj.correct_index ?? obj.correctIndex ?? 0);
      const correctIndex =
        Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect < parsedOptions.length
          ? rawCorrect
          : 0;

      return {
        id: String(obj.id ?? `q-${idx + 1}`),
        prompt,
        options: parsedOptions,
        correct_index: correctIndex,
        explanation: cleanText(String(obj.explanation ?? obj.rationale ?? '')),
      };
    })
    .filter((q): q is QuizletQuestion => q !== null);
}

export function normalizePracticeExamQuestions(
  raw: unknown,
  options?: { stripUnverifiedInstitutions?: boolean }
): PracticeExamQuestion[] {
  const shouldStrip = Boolean(options?.stripUnverifiedInstitutions);
  const cleanText = (val: string) =>
    shouldStrip ? stripUnverifiedInstitutionMentions(val) : val.trim();

  const arr = parseJsonArray(raw);
  return arr
    .map((item, idx): PracticeExamQuestion | null => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const prompt = cleanText(String(obj.prompt ?? obj.question ?? ''));
      if (!prompt) return null;

      const parsedOptions = Array.isArray(obj.options)
        ? obj.options.map((opt) => cleanText(String(opt ?? ''))).filter(Boolean)
        : [];

      const rawType = String(obj.type ?? '').toLowerCase();
      const isMcq =
        rawType === 'mcq' || (rawType !== 'short_answer' && parsedOptions.length >= 2);

      const rawMarks = Number(obj.max_marks ?? obj.marks ?? (isMcq ? 1 : 5));
      const maxMarks =
        Number.isFinite(rawMarks) && rawMarks > 0
          ? Math.max(1, Math.round(rawMarks))
          : isMcq
            ? 1
            : 5;

      if (isMcq && parsedOptions.length >= 2) {
        const rawCorrect = Number(obj.correct_index ?? obj.correctIndex ?? 0);
        const correctIndex =
          Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect < parsedOptions.length
            ? rawCorrect
            : 0;
        return {
          id: String(obj.id ?? `ex-${idx + 1}`),
          type: 'mcq',
          prompt,
          options: parsedOptions,
          correct_index: correctIndex,
          explanation: cleanText(String(obj.explanation ?? '')),
          max_marks: maxMarks,
          rubric_or_answer: parsedOptions[correctIndex] ?? '',
        };
      }

      return {
        id: String(obj.id ?? `ex-${idx + 1}`),
        type: 'short_answer',
        prompt,
        options: [],
        correct_index: null,
        explanation: cleanText(String(obj.explanation ?? '')),
        max_marks: maxMarks,
        rubric_or_answer: cleanText(
          String(obj.rubric_or_answer ?? obj.rubric ?? obj.model_answer ?? obj.answer ?? '')
        ),
      };
    })
    .filter((q): q is PracticeExamQuestion => q !== null);
}

export function computeExamMaxScore(questions: PracticeExamQuestion[]): number {
  return questions.reduce((sum, q) => sum + Math.max(1, Math.round(q.max_marks || 1)), 0);
}

export function computeRecommendedExamDurationMins(questions: PracticeExamQuestion[]): number {
  if (questions.length === 0) return 15;
  const mcqCount = questions.filter((q) => q.type === 'mcq').length;
  const shortCount = questions.length - mcqCount;
  const rawEstimate = mcqCount * 2 + shortCount * 8;
  const rounded = Math.ceil(rawEstimate / 5) * 5;
  return Math.min(240, Math.max(10, rounded));
}

export function normalizeExamDurationMins(
  questions: PracticeExamQuestion[],
  rawDurationMins: number | null | undefined
): number {
  const recommended = computeRecommendedExamDurationMins(questions);
  if (typeof rawDurationMins !== 'number' || !Number.isFinite(rawDurationMins) || rawDurationMins <= 0) {
    return recommended;
  }
  const rounded = Math.round(rawDurationMins);
  // Allow full heavy university-style exams (where Section B essays carry 10–15 marks each)
  // to preserve their target duration cleanly (e.g. 30m for 10 MCQ + 3 bulky essays, 180m for 40 + 10)
  const hasBulkyEssays = questions.some((q) => q.type === 'short_answer' && (q.max_marks ?? 0) >= 10);
  if (hasBulkyEssays && rounded >= 15 && rounded <= 240) {
    return rounded;
  }
  const minBound = Math.max(5, Math.floor(recommended * 0.5));
  const maxBound = Math.min(240, Math.ceil(recommended * 2));
  if (rounded < minBound || rounded > maxBound) {
    return recommended;
  }
  return rounded;
}

export function computeQuizletMetrics(
  questions: QuizletQuestion[],
  rawDurationMins?: number | null
): QuizletMetrics {
  const questionCount = questions.length;
  const minOptionCount =
    questionCount > 0 ? Math.min(...questions.map((q) => q.options.length)) : 0;
  const recommendedDuration = Math.max(5, Math.ceil(questionCount * 1.5));
  const durationMins =
    typeof rawDurationMins === 'number' &&
    Number.isFinite(rawDurationMins) &&
    rawDurationMins >= 5 &&
    rawDurationMins <= 120
      ? Math.round(rawDurationMins)
      : recommendedDuration;

  return {
    questionCount,
    totalMarks: questionCount,
    minOptionCount,
    durationMins,
    passPercentage: DEFAULT_PASS_PERCENTAGE,
  };
}

export function computePracticeExamMetrics(
  questions: PracticeExamQuestion[],
  rawDurationMins?: number | null,
  rawDifficulty?: ExamDifficulty | string | null
): PracticeExamMetrics {
  let mcqCount = 0;
  let shortAnswerCount = 0;
  let mcqMaxMarks = 0;
  let shortAnswerMaxMarks = 0;

  for (const q of questions) {
    const marks = Math.max(1, Math.round(q.max_marks || 1));
    if (q.type === 'mcq') {
      mcqCount += 1;
      mcqMaxMarks += marks;
    } else {
      shortAnswerCount += 1;
      shortAnswerMaxMarks += marks;
    }
  }

  return {
    questionCount: questions.length,
    mcqCount,
    shortAnswerCount,
    mcqMaxMarks,
    shortAnswerMaxMarks,
    totalMarks: mcqMaxMarks + shortAnswerMaxMarks,
    durationMins: normalizeExamDurationMins(questions, rawDurationMins),
    difficulty: normalizeExamDifficulty(rawDifficulty),
    passPercentage: DEFAULT_PASS_PERCENTAGE,
  };
}

export function sanitizeAndValidateQuizlet(quizlet: Quizlet): Quizlet {
  const hasVerifiedInstitution = Boolean(quizlet.institution_id && quizlet.institution_id.trim());
  const courseCode = normalizeCourseCodeForGenericSet(quizlet.course_code, hasVerifiedInstitution);
  const questions = normalizeQuizletQuestions(quizlet.questions_json, {
    stripUnverifiedInstitutions: !hasVerifiedInstitution,
  });
  const metrics = computeQuizletMetrics(questions, quizlet.duration_mins);
  const cleanTitle = hasVerifiedInstitution
    ? quizlet.title.trim()
    : stripUnverifiedInstitutionMentions(quizlet.title) || `${courseCode}: Core Revision Quizlet`;
  const cleanTopic = quizlet.topic
    ? (hasVerifiedInstitution
        ? quizlet.topic.trim()
        : stripUnverifiedInstitutionMentions(quizlet.topic)) || null
    : null;

  return {
    ...quizlet,
    course_code: courseCode,
    title: cleanTitle,
    topic: cleanTopic,
    questions_json: questions,
    question_count: metrics.questionCount,
    total_marks: metrics.totalMarks,
    duration_mins: metrics.durationMins,
    pass_percentage: metrics.passPercentage,
  };
}

export function sanitizeAndValidatePracticeExam(exam: PracticeExam): PracticeExam {
  const hasVerifiedInstitution = Boolean(exam.institution_id && exam.institution_id.trim());
  const courseCode = normalizeCourseCodeForGenericSet(exam.course_code, hasVerifiedInstitution);
  const questions = normalizePracticeExamQuestions(exam.questions_json, {
    stripUnverifiedInstitutions: !hasVerifiedInstitution,
  });
  const metrics = computePracticeExamMetrics(questions, exam.duration_mins, exam.difficulty);
  const cleanTitle = hasVerifiedInstitution
    ? exam.title.trim()
    : stripUnverifiedInstitutionMentions(exam.title) || `${courseCode}: Practice Exam`;

  return {
    ...exam,
    course_code: courseCode,
    title: cleanTitle,
    academic_year:
      typeof exam.academic_year === 'number' &&
      Number.isInteger(exam.academic_year) &&
      exam.academic_year >= 1990 &&
      exam.academic_year <= 2100
        ? exam.academic_year
        : null,
    duration_mins: metrics.durationMins,
    difficulty: metrics.difficulty,
    questions_json: questions,
    question_count: metrics.questionCount,
    mcq_count: metrics.mcqCount,
    short_answer_count: metrics.shortAnswerCount,
    total_marks: metrics.totalMarks,
    pass_percentage: metrics.passPercentage,
  };
}

export function filterQuizlets(quizlets: Quizlet[], query: string, courseFilter: string): Quizlet[] {
  const q = query.trim().toLowerCase();
  const c = courseFilter.trim().toUpperCase();
  return quizlets.filter((item) => {
    if (c && item.course_code.toUpperCase() !== c) return false;
    if (!q) return true;
    const haystack = [item.title, item.course_code, item.topic ?? ''].join(' ').toLowerCase();
    return haystack.includes(q);
  });
}

export function filterPracticeExams(
  exams: PracticeExam[],
  query: string,
  courseFilter: string
): PracticeExam[] {
  const q = query.trim().toLowerCase();
  const c = courseFilter.trim().toUpperCase();
  return exams.filter((item) => {
    if (c && item.course_code.toUpperCase() !== c) return false;
    if (!q) return true;
    const haystack = [item.title, item.course_code, String(item.academic_year ?? '')]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function formatTimerSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function buildExamMarkingReport(params: {
  questions: PracticeExamQuestion[];
  mcqSelections: Record<string, number | undefined>;
  shortAnswers: Record<string, string | undefined>;
  shortAnswerFeedbacks: ShortAnswerAiFeedback[];
  gradedAtIso?: string;
}): ExamMarkingReport {
  const aiMap = new Map(params.shortAnswerFeedbacks.map((item) => [item.questionId, item]));
  let mcqScore = 0;
  let mcqMaxScore = 0;
  let shortAnswerScore = 0;
  let shortAnswerMaxScore = 0;

  const questionResults: QuestionMarkingResult[] = params.questions.map((question) => {
    const safeMaxMarks = Math.max(1, Math.round(question.max_marks || 1));

    if (question.type === 'mcq') {
      const selectedIdx = params.mcqSelections[question.id];
      const isValidSelection =
        typeof selectedIdx === 'number' &&
        selectedIdx >= 0 &&
        selectedIdx < question.options.length;
      const isCorrect =
        isValidSelection && question.correct_index !== null && selectedIdx === question.correct_index;
      const awarded = isCorrect ? safeMaxMarks : 0;
      mcqScore += awarded;
      mcqMaxScore += safeMaxMarks;

      const selectedLabel = isValidSelection ? question.options[selectedIdx] : 'No answer selected';
      const correctLabel =
        question.correct_index !== null && question.options[question.correct_index]
          ? question.options[question.correct_index]
          : 'N/A';

      return {
        questionId: question.id,
        type: 'mcq',
        prompt: question.prompt,
        studentAnswerText: selectedLabel,
        awardedMarks: awarded,
        maxMarks: safeMaxMarks,
        isCorrectMcq: isCorrect,
        correctOptionLabel: correctLabel,
        whatWasRight: isCorrect
          ? `Correct option selected: ${correctLabel}.`
          : 'Selected option did not match the correct answer.',
        missedMarksExplanation: isCorrect
          ? 'Full marks awarded.'
          : question.explanation || `Correct option is "${correctLabel}".`,
        modelKeyPointSummary: question.explanation || `Key answer: ${correctLabel}`,
      };
    }

    const rawResponse = (params.shortAnswers[question.id] ?? '').trim();
    const aiItem = aiMap.get(question.id);
    const clampedMarks = aiItem
      ? Math.min(safeMaxMarks, Math.max(0, Math.round(aiItem.awardedMarks * 10) / 10))
      : 0;

    shortAnswerScore += clampedMarks;
    shortAnswerMaxScore += safeMaxMarks;

    return {
      questionId: question.id,
      type: 'short_answer',
      prompt: question.prompt,
      studentAnswerText: rawResponse || 'No response submitted.',
      awardedMarks: clampedMarks,
      maxMarks: safeMaxMarks,
      whatWasRight:
        aiItem?.whatWasRight?.trim() ||
        (rawResponse ? 'Attempt reviewed.' : 'No response was provided for this question.'),
      missedMarksExplanation:
        aiItem?.missedMarksExplanation?.trim() ||
        (rawResponse
          ? 'Review key points below for full marks.'
          : `Missed all ${safeMaxMarks} marks due to blank answer.`),
      modelKeyPointSummary:
        aiItem?.modelKeyPointSummary?.trim() ||
        question.rubric_or_answer ||
        'Compare your points against lecture notes for this topic.',
    };
  });

  const totalScore = Math.round((mcqScore + shortAnswerScore) * 10) / 10;
  const maxScore = mcqMaxScore + shortAnswerMaxScore;
  const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

  return {
    totalScore,
    maxScore,
    percentage,
    mcqScore: Math.round(mcqScore * 10) / 10,
    mcqMaxScore,
    shortAnswerScore: Math.round(shortAnswerScore * 10) / 10,
    shortAnswerMaxScore,
    questionResults,
    gradedAtIso: params.gradedAtIso ?? new Date().toISOString(),
  };
}

export function extractExamReportFromAttempt(attempt: PracticeAttempt): ExamMarkingReport | null {
  if (!attempt.ai_feedback_json || typeof attempt.ai_feedback_json !== 'object') {
    return null;
  }
  const obj = attempt.ai_feedback_json as Partial<ExamMarkingReport>;
  if (!Array.isArray(obj.questionResults)) return null;

  // Recompute totals directly from questionResults to guarantee internal consistency
  let mcqScore = 0;
  let mcqMaxScore = 0;
  let shortAnswerScore = 0;
  let shortAnswerMaxScore = 0;

  const normalizedResults: QuestionMarkingResult[] = obj.questionResults.map((res) => {
    const safeMax = Math.max(1, Math.round(Number(res.maxMarks) || 1));
    const safeAwarded = Math.min(
      safeMax,
      Math.max(0, Math.round((Number(res.awardedMarks) || 0) * 10) / 10)
    );
    if (res.type === 'mcq') {
      mcqScore += safeAwarded;
      mcqMaxScore += safeMax;
    } else {
      shortAnswerScore += safeAwarded;
      shortAnswerMaxScore += safeMax;
    }
    return {
      ...res,
      maxMarks: safeMax,
      awardedMarks: safeAwarded,
    };
  });

  const totalScore = Math.round((mcqScore + shortAnswerScore) * 10) / 10;
  const maxScore = mcqMaxScore + shortAnswerMaxScore;
  const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

  return {
    totalScore,
    maxScore,
    percentage,
    mcqScore: Math.round(mcqScore * 10) / 10,
    mcqMaxScore,
    shortAnswerScore: Math.round(shortAnswerScore * 10) / 10,
    shortAnswerMaxScore,
    questionResults: normalizedResults,
    gradedAtIso: String(obj.gradedAtIso ?? attempt.completed_at),
  };
}

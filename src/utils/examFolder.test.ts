import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExamMarkingReport,
  computeExamMaxScore,
  computePracticeExamMetrics,
  countEssayWords,
  DEFAULT_PASS_PERCENTAGE,
  EXAM_DIFFICULTIES,
  EXAM_DURATION_PRESETS,
  extractExamReportFromAttempt,
  filterPracticeExams,
  filterQuizlets,
  formatTimerSeconds,
  getEssayWordTarget,
  getExamBlueprint,
  hasMultiPartSubQuestions,
  normalizePracticeExamQuestions,
  normalizeQuizletQuestions,
  sanitizeAndValidatePracticeExam,
  sanitizeAndValidateQuizlet,
  stripUnverifiedInstitutionMentions,
  validateExamMatchesBlueprint,
  type PracticeAttempt,
  type PracticeExam,
  type Quizlet,
} from './examFolder';

test('normalizeQuizletQuestions parses array or JSON string safely', () => {
  const rawString = JSON.stringify([
    {
      id: 'q1',
      prompt: 'What is opportunity cost?',
      options: ['Next best alternative forgone', 'Total fixed cost', 'Sunk expenditure'],
      correct_index: 0,
      explanation: 'Opportunity cost measures the value of the next best alternative.',
    },
  ]);

  const questions = normalizeQuizletQuestions(rawString);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].correct_index, 0);
  assert.equal(questions[0].options.length, 3);
});

test('normalizePracticeExamQuestions handles mixed MCQ and short_answer items', () => {
  const questions = normalizePracticeExamQuestions([
    {
      id: 'm1',
      type: 'mcq',
      prompt: 'GDP stands for?',
      options: ['Gross Domestic Product', 'General Debt Ratio'],
      correct_index: 0,
      max_marks: 2,
    },
    {
      id: 's1',
      type: 'short_answer',
      prompt: 'Explain inflation targeting in Zambia.',
      max_marks: 8,
      rubric_or_answer: 'Bank of Zambia uses monetary policy rate to anchor inflation.',
    },
  ]);

  assert.equal(questions.length, 2);
  assert.equal(questions[0].type, 'mcq');
  assert.equal(questions[1].type, 'short_answer');
  assert.equal(computeExamMaxScore(questions), 10);
});

test('buildExamMarkingReport auto-grades MCQs, clamps AI marks, and calculates totals', () => {
  const questions = normalizePracticeExamQuestions([
    {
      id: 'm1',
      type: 'mcq',
      prompt: 'Which is a fiscal policy tool?',
      options: ['Government spending', 'Open market operations'],
      correct_index: 0,
      max_marks: 2,
    },
    {
      id: 's1',
      type: 'short_answer',
      prompt: 'Define marginal utility.',
      max_marks: 5,
      rubric_or_answer: 'Additional satisfaction from consuming one more unit.',
    },
  ]);

  const report = buildExamMarkingReport({
    questions,
    mcqSelections: { m1: 0 },
    shortAnswers: { s1: 'Extra satisfaction from one additional unit consumed.' },
    shortAnswerFeedbacks: [
      {
        questionId: 's1',
        awardedMarks: 8, // Over max_marks=5, must clamp to 5
        maxMarks: 5,
        whatWasRight: 'Correctly identified extra satisfaction per unit.',
        missedMarksExplanation: 'Full marks awarded.',
        modelKeyPointSummary: 'Additional utility gained per unit.',
      },
    ],
    gradedAtIso: '2026-11-24T10:00:00.000Z',
  });

  assert.equal(report.mcqScore, 2);
  assert.equal(report.shortAnswerScore, 5);
  assert.equal(report.totalScore, 7);
  assert.equal(report.maxScore, 7);
  assert.equal(report.percentage, 100);
});

test('filterQuizlets and filterPracticeExams filter by course code and search query', () => {
  const quizlets: Quizlet[] = [
    {
      id: '1',
      title: 'Monetary Policy Basics',
      course_code: 'EC201',
      topic: 'Central Banking',
      program_id: null,
      institution_id: null,
      questions_json: [],
    },
    {
      id: '2',
      title: 'Binary Trees Drill',
      course_code: 'CS110',
      topic: 'Data Structures',
      program_id: null,
      institution_id: null,
      questions_json: [],
    },
  ];
  const exams: PracticeExam[] = [
    {
      id: 'e1',
      title: 'EC201 Mock Mid-Term',
      course_code: 'EC201',
      academic_year: 2025,
      duration_mins: 45,
      program_id: null,
      institution_id: null,
      questions_json: [],
    },
  ];

  assert.equal(filterQuizlets(quizlets, 'monetary', '').length, 1);
  assert.equal(filterQuizlets(quizlets, '', 'CS110')[0].id, '2');
  assert.equal(filterPracticeExams(exams, '2025', 'EC201').length, 1);
});

test('formatTimerSeconds renders MM:SS and HH:MM:SS cleanly', () => {
  assert.equal(formatTimerSeconds(95), '01:35');
  assert.equal(formatTimerSeconds(3665), '01:01:05');
  assert.equal(formatTimerSeconds(-4), '00:00');
});

test('sanitizeAndValidateQuizlet strips unverified school names but preserves verified institution items', () => {
  const unverified = sanitizeAndValidateQuizlet({
    id: 'q-unv',
    title: 'UNILAGOS EC101: Demand Drill',
    course_code: 'UNZA',
    topic: 'Mulungushi Microeconomics',
    program_id: null,
    institution_id: null,
    duration_mins: 999,
    questions_json: [
      {
        id: '1',
        prompt: 'At UniLagos, what shifts the demand curve?',
        options: ['', 'Consumer income', 'Price of the good itself'],
        correct_index: 1,
        explanation: 'UNZA notes emphasize income shifts demand.',
      },
    ],
  });

  assert.equal(unverified.course_code, 'GENERAL');
  assert.equal(/unilagos|unza|mulungushi/i.test(unverified.title), false);
  assert.equal(/unilagos|unza|mulungushi/i.test(unverified.topic ?? ''), false);
  assert.equal(unverified.question_count, 1);
  assert.equal(unverified.total_marks, 1);
  assert.equal(unverified.pass_percentage, DEFAULT_PASS_PERCENTAGE);
  assert.equal(unverified.duration_mins, 5);
  const qs = normalizeQuizletQuestions(unverified.questions_json);
  assert.equal(qs[0].options.length, 2);
  assert.equal(qs[0].correct_index, 1);
  assert.equal(/unilagos|unza/i.test(qs[0].prompt), false);

  const verified = sanitizeAndValidateQuizlet({
    id: 'q-ver',
    title: 'UNZA EC101 Verified Drill',
    course_code: 'EC101',
    topic: 'Macro Basics',
    program_id: 'prog-1',
    institution_id: 'inst-unza-verified',
    questions_json: [
      {
        id: '1',
        prompt: 'Verified UNZA prompt?',
        options: ['A', 'B'],
        correct_index: 0,
        explanation: 'Verified explanation.',
      },
    ],
  });
  assert.equal(verified.title, 'UNZA EC101 Verified Drill');
  assert.equal(verified.course_code, 'EC101');
});

test('sanitizeAndValidatePracticeExam recomputes marks, counts, and normalizes duration', () => {
  const exam = sanitizeAndValidatePracticeExam({
    id: 'e-norm',
    title: 'UniLagos CS202 Mock Exam',
    course_code: 'CS202',
    academic_year: 2026,
    duration_mins: 90, // Way too long for 1 MCQ + 1 short answer
    program_id: null,
    institution_id: null,
    questions_json: [
      {
        id: 'm1',
        type: 'mcq',
        prompt: 'What is Big-O of hash lookup?',
        options: ['O(1)', 'O(n^2)'],
        correct_index: 0,
        max_marks: 2,
      },
      {
        id: 's1',
        type: 'short_answer',
        prompt: 'Explain collision resolution.',
        max_marks: 6,
        rubric_or_answer: 'Chaining or open addressing.',
      },
    ],
  });

  assert.equal(/unilagos/i.test(exam.title), false);
  assert.equal(exam.question_count, 2);
  assert.equal(exam.mcq_count, 1);
  assert.equal(exam.short_answer_count, 1);
  assert.equal(exam.total_marks, 8);
  assert.equal(exam.duration_mins, 10);
  assert.equal(exam.pass_percentage, DEFAULT_PASS_PERCENTAGE);

  const metrics = computePracticeExamMetrics(
    normalizePracticeExamQuestions(exam.questions_json),
    exam.duration_mins
  );
  assert.equal(metrics.totalMarks, 8);
  assert.equal(metrics.durationMins, 10);
});

test('extractExamReportFromAttempt recomputes stale totals from questionResults', () => {
  const attempt: PracticeAttempt = {
    id: 'att-1',
    user_id: 'user-1',
    attempt_type: 'practice_exam',
    reference_id: 'e1',
    course_code: 'EC101',
    score_awarded: 99, // stale/bad
    max_score: 50, // stale/bad
    answers_json: {},
    completed_at: '2026-12-19T00:00:00.000Z',
    ai_feedback_json: {
      totalScore: 99,
      maxScore: 50,
      percentage: 198,
      questionResults: [
        {
          questionId: 'm1',
          type: 'mcq',
          prompt: 'Q1',
          studentAnswerText: 'A',
          awardedMarks: 2,
          maxMarks: 2,
          whatWasRight: 'Correct',
          missedMarksExplanation: '',
          modelKeyPointSummary: 'A',
        },
        {
          questionId: 's1',
          type: 'short_answer',
          prompt: 'Q2',
          studentAnswerText: 'Partial',
          awardedMarks: 9, // over max 4 -> clamped to 4
          maxMarks: 4,
          whatWasRight: 'Good',
          missedMarksExplanation: 'Minor gap',
          modelKeyPointSummary: 'Key point',
        },
      ],
    },
  };

  const report = extractExamReportFromAttempt(attempt);
  assert.ok(report);
  assert.equal(report.mcqScore, 2);
  assert.equal(report.shortAnswerScore, 4);
  assert.equal(report.totalScore, 6);
  assert.equal(report.maxScore, 6);
  assert.equal(report.percentage, 100);
});

test('getExamBlueprint covers 30/45/60/90/120/180 presets and custom durations with 10-15m Section B essays', () => {
  assert.deepEqual([...EXAM_DURATION_PRESETS], [30, 45, 60, 90, 120, 180]);
  assert.deepEqual([...EXAM_DIFFICULTIES], ['easy', 'medium', 'hard']);

  const b30 = getExamBlueprint(30, 'easy');
  assert.equal(b30.mcqCount, 10);
  assert.equal(b30.shortAnswerCount, 3);
  assert.equal(b30.totalMarks, 50);

  const b45 = getExamBlueprint(45, 'easy');
  assert.equal(b45.mcqCount, 15);
  assert.equal(b45.shortAnswerCount, 4);
  assert.equal(b45.totalMarks, 75);

  const b60 = getExamBlueprint(60, 'medium');
  assert.equal(b60.mcqCount, 18);
  assert.equal(b60.shortAnswerCount, 5);
  assert.equal(b60.totalMarks, 90);

  const b90 = getExamBlueprint(90, 'hard');
  assert.equal(b90.mcqCount, 22);
  assert.equal(b90.shortAnswerCount, 6);
  assert.equal(b90.totalMarks, 110);

  const b120 = getExamBlueprint(120, 'hard');
  assert.equal(b120.mcqCount, 28);
  assert.equal(b120.shortAnswerCount, 8);
  assert.equal(b120.totalMarks, 146);

  const b180 = getExamBlueprint(180, 'hard');
  assert.equal(b180.mcqCount, 40);
  assert.equal(b180.shortAnswerCount, 10);
  assert.equal(b180.totalMarks, 190);

  const custom75 = getExamBlueprint(75, 'medium');
  assert.equal(custom75.durationMins, 75);
  assert.ok(custom75.shortAnswerMarksDistribution.every((m) => m >= 10 && m <= 15));

  const custom150 = getExamBlueprint(150, 'hard');
  assert.equal(custom150.durationMins, 150);
  assert.ok(custom150.shortAnswerMarksDistribution.every((m) => m >= 10 && m <= 15));

  assert.equal(getEssayWordTarget(10).label, '~150–250 words');
  assert.equal(getEssayWordTarget(12).label, '~200–320 words');
  assert.equal(getEssayWordTarget(15).label, '~250–400+ words');
  assert.equal(countEssayWords('one two   three\nfour'), 4);
  assert.equal(hasMultiPartSubQuestions('Case\n(a) Define [4 marks]\n(b) Apply [6 marks]'), true);
  assert.equal(hasMultiPartSubQuestions('Explain inflation briefly.'), false);

  const invalid = validateExamMatchesBlueprint(
    [
      {
        id: 'x',
        type: 'short_answer',
        prompt: 'Too short',
        options: [],
        correct_index: null,
        explanation: '',
        max_marks: 5,
        rubric_or_answer: '',
      },
    ],
    b30
  );
  assert.equal(invalid.valid, false);
  assert.ok(invalid.issues.length >= 3);
});

test('stripUnverifiedInstitutionMentions removes Zambian and regional campus names from unofficial docs', () => {
  const sample = 'Evelyn Hone & Cavendish University NIPA LMMU Cost Accounting Notes';
  const cleaned = stripUnverifiedInstitutionMentions(sample);
  assert.equal(/evelyn hone|cavendish|nipa|lmmu/i.test(cleaned), false);
  assert.ok(cleaned.includes('Cost Accounting Notes'));
});


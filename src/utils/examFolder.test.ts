import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExamMarkingReport,
  computeExamMaxScore,
  filterPracticeExams,
  filterQuizlets,
  formatTimerSeconds,
  normalizePracticeExamQuestions,
  normalizeQuizletQuestions,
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

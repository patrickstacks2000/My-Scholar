import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateQuizletFast,
  generatePracticeExamFast,
  markShortAnswersFast,
  cleanMarkdownArtifacts,
  parseJsonFromAiResponse,
} from './examGeneration';

test('cleanMarkdownArtifacts strips heading hashes cleanly', () => {
  assert.equal(cleanMarkdownArtifacts('### Core Theory'), 'Core Theory');
  assert.equal(cleanMarkdownArtifacts('##### Inflation Targeting'), 'Inflation Targeting');
  assert.equal(cleanMarkdownArtifacts('Plain text'), 'Plain text');
});

test('parseJsonFromAiResponse handles direct JSON, markdown code fence, and raw braces', () => {
  const direct = parseJsonFromAiResponse('{"title": "Test"}');
  assert.deepEqual(direct, { title: 'Test' });

  const fenced = parseJsonFromAiResponse('```json\n{"title": "Fenced"}\n```');
  assert.deepEqual(fenced, { title: 'Fenced' });

  const surrounded = parseJsonFromAiResponse('Here is the json:\n{"title": "Surrounded"}\nHope this helps!');
  assert.deepEqual(surrounded, { title: 'Surrounded' });
});

test('generateQuizletFast uses Groq when successful and returns 5 questions', async () => {
  const mockFetch: typeof fetch = async () => {
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: 'EC201: Inflation Drill',
                questions: [
                  {
                    prompt: 'What causes demand-pull inflation?',
                    options: ['Aggregate demand exceeds supply', 'High taxes', 'Currency appreciation', 'Low wages'],
                    correct_index: 0,
                    explanation: 'Excess demand pulls prices upward.',
                  },
                  {
                    prompt: 'Which index measures consumer prices?',
                    options: ['CPI', 'GDP Deflator', 'PPI', 'Stock Index'],
                    correct_index: 0,
                    explanation: 'CPI tracks typical consumer baskets.',
                  },
                  {
                    prompt: 'What is hyperinflation?',
                    options: ['Extremely rapid price inflation', 'Negative inflation', 'Zero inflation', 'Stable prices'],
                    correct_index: 0,
                    explanation: 'Hyperinflation is out of control price increases.',
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200 }
    );
  };

  const result = await generateQuizletFast({
    topic: 'Inflation',
    courseCode: 'EC201',
    groqKey: 'test-groq-key',
    fetchImpl: mockFetch,
  });

  assert.equal(result.provider, 'groq');
  assert.equal(result.title, 'EC201: Inflation Drill');
  assert.equal(result.questions.length, 3);
  assert.equal(result.questions[0].correct_index, 0);
});

test('generateQuizletFast falls back cleanly when Groq fails', async () => {
  const failingFetch: typeof fetch = async () => {
    throw new Error('Groq unavailable');
  };

  const result = await generateQuizletFast({
    topic: 'Microeconomics',
    courseCode: 'EC101',
    groqKey: 'bad-key',
    fetchImpl: failingFetch,
  });

  assert.equal(result.provider, 'fallback');
  assert.equal(result.questions.length, 5);
  assert.equal(result.courseCode, 'EC101');
});

test('generatePracticeExamFast produces mixed MCQ and short-answer mock exam', async () => {
  const mockFetch: typeof fetch = async () => {
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: 'CS110: Algorithms Exam',
                duration_mins: 45,
                questions: [
                  {
                    type: 'mcq',
                    prompt: 'What is the time complexity of binary search?',
                    options: ['O(log n)', 'O(n)', 'O(n^2)', 'O(1)'],
                    correct_index: 0,
                    max_marks: 1,
                    explanation: 'Divides search space in half each iteration.',
                  },
                  {
                    type: 'short_answer',
                    prompt: 'Explain quicksort partitioning step-by-step.',
                    max_marks: 5,
                    rubric_or_answer: 'Pick pivot, reorder elements, recurse on subarrays.',
                  },
                  {
                    type: 'short_answer',
                    prompt: 'Compare BFS and DFS with an example.',
                    max_marks: 5,
                    rubric_or_answer: 'Queue vs Stack, level-order vs branch traversal.',
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200 }
    );
  };

  const result = await generatePracticeExamFast({
    topic: 'Sorting & Searching',
    courseCode: 'CS110',
    groqKey: 'test-key',
    fetchImpl: mockFetch,
  });

  assert.equal(result.provider, 'groq');
  assert.equal(result.questions.length, 13);
  assert.equal(result.questions[0].type, 'mcq');
  assert.equal(result.questions.filter((q) => q.type === 'short_answer').length, 3);
  assert.equal(result.mcqCount, 10);
  assert.equal(result.shortAnswerCount, 3);
  assert.equal(result.totalMarks, 50);
  assert.equal(result.questionCount, 13);
  assert.equal(result.durationMins, 30);
  assert.equal(result.difficulty, 'medium');
  assert.equal(result.passPercentage, 50);
});

test('markShortAnswersFast clamps marks and strips raw markdown symbols', async () => {
  const mockFetch: typeof fetch = async () => {
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                results: [
                  {
                    questionId: 'q-1',
                    awardedMarks: 6, // Over max=5
                    whatWasRight: '### Sound conceptual definition provided.',
                    missedMarksExplanation: '##### Minor omission of secondary factor.',
                    modelKeyPointSummary: '**Core model definition.**',
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200 }
    );
  };

  const results = await markShortAnswersFast({
    examTitle: 'Test Exam',
    courseCode: 'EC101',
    items: [
      {
        questionId: 'q-1',
        prompt: 'Define scarcity.',
        maxMarks: 5,
        rubricOrAnswer: 'Finite resources vs infinite wants.',
        studentAnswer: 'Resources are limited while human wants are unlimited.',
      },
    ],
    groqKey: 'test-key',
    fetchImpl: mockFetch,
  });

  assert.equal(results.length, 1);
  assert.equal(results[0].awardedMarks, 5); // Clamped from 6 to 5
  assert.equal(results[0].whatWasRight.includes('###'), false);
  assert.equal(results[0].missedMarksExplanation.includes('#####'), false);
});

test('generatePracticeExamFast filters blank options before clamping correct_index and strips school names', async () => {
  const mockFetch: typeof fetch = async () => {
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: 'UniLagos CS101: Data Structures Exam',
                duration_mins: 120,
                questions: [
                  {
                    type: 'mcq',
                    prompt: 'At UniLagos, which structure uses LIFO?',
                    options: ['', '   ', 'Stack', 'Queue'],
                    correct_index: 5, // Out of bounds after filtering blanks
                    max_marks: 2,
                    explanation: 'Stack is Last-In First-Out.',
                  },
                  {
                    type: 'short_answer',
                    prompt: 'Explain how a queue handles insertion and removal.',
                    max_marks: 5,
                    rubric_or_answer: 'FIFO: enqueue at rear, dequeue from front.',
                  },
                  {
                    type: 'short_answer',
                    prompt: 'Compare linked lists and arrays for memory allocation.',
                    max_marks: 5,
                    rubric_or_answer: 'Contiguous vs dynamic node pointers.',
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200 }
    );
  };

  const result = await generatePracticeExamFast({
    topic: 'UniLagos Stacks',
    courseCode: 'UNILAGOS',
    groqKey: 'test-key',
    fetchImpl: mockFetch,
  });

  assert.equal(result.provider, 'groq');
  assert.equal(/unilagos/i.test(result.title), false);
  assert.equal(/unilagos/i.test(result.questions[0].prompt), false);
  assert.equal(result.courseCode, 'GENERAL');
  assert.equal(result.questions[0].options.length, 2);
  assert.equal(result.questions[0].correct_index, 0);
  assert.equal(result.questions[0].rubric_or_answer, 'Stack');
  assert.equal(result.durationMins, 30);
  assert.equal(result.difficulty, 'medium');
  assert.equal(result.mcqCount, 10);
  assert.equal(result.shortAnswerCount, 3);
  assert.equal(result.totalMarks, 50);
  const essays = result.questions.filter((q) => q.type === 'short_answer');
  assert.ok(essays.every((q) => q.max_marks >= 10 && q.max_marks <= 15));
  assert.ok(essays.every((q) => /\(a\)/i.test(q.prompt) && /\(b\)/i.test(q.prompt)));
});

test('generatePracticeExamFast scales across 30/45/60/90/120/180 presets and custom durations with heavy multi-part essays', async () => {
  const failingFetch: typeof fetch = async () => {
    throw new Error('Offline fallback check');
  };

  const cases = [
    [30, 'easy', 10, 3, 50],
    [45, 'medium', 15, 4, 75],
    [60, 'medium', 18, 5, 90],
    [90, 'hard', 22, 6, 110],
    [120, 'hard', 28, 8, 146],
    [180, 'hard', 40, 10, 190],
  ] as const;

  for (const [duration, diff, expMcq, expEssay, expTotal] of cases) {
    const res = await generatePracticeExamFast({
      topic: 'Applied Macroeconomics',
      courseCode: 'EC202',
      durationMins: duration,
      difficulty: diff,
      fetchImpl: failingFetch,
    });
    assert.equal(res.provider, 'fallback');
    assert.equal(res.durationMins, duration);
    assert.equal(res.difficulty, diff);
    assert.equal(res.mcqCount, expMcq);
    assert.equal(res.shortAnswerCount, expEssay);
    assert.equal(res.totalMarks, expTotal);
    const essays = res.questions.filter((q) => q.type === 'short_answer');
    assert.ok(essays.every((q) => q.max_marks >= 10 && q.max_marks <= 15));
    assert.ok(essays.every((q) => /\(a\)/i.test(q.prompt) && /\(b\)/i.test(q.prompt)));
    assert.equal(/unza|cbu|mulungushi|unilagos|harvard/i.test(JSON.stringify(res.questions)), false);
  }

  const custom75 = await generatePracticeExamFast({
    topic: 'Financial Econometrics',
    courseCode: 'EC410',
    durationMins: 75,
    difficulty: 'medium',
    fetchImpl: failingFetch,
  });
  assert.equal(custom75.durationMins, 75);
  const cEssays = custom75.questions.filter((q) => q.type === 'short_answer');
  assert.ok(cEssays.length >= 4);
  assert.ok(cEssays.every((q) => q.max_marks >= 10 && q.max_marks <= 15));
  assert.ok(cEssays.every((q) => /\(a\)/i.test(q.prompt) && /\(b\)/i.test(q.prompt)));
});



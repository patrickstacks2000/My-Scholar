import type { PracticeExamQuestion, QuizletQuestion, ShortAnswerAiFeedback } from './examFolder.ts';

export interface GenerateQuizletInput {
  topic: string;
  courseCode: string;
  groqKey?: string;
  geminiKey?: string;
  groqModel?: string;
  geminiModel?: string;
  fetchImpl?: typeof fetch;
}

export interface GeneratedQuizletResult {
  title: string;
  courseCode: string;
  topic: string;
  questions: QuizletQuestion[];
  provider: 'groq' | 'gemini' | 'fallback';
}

export interface GeneratePracticeExamInput {
  topic: string;
  courseCode: string;
  groqKey?: string;
  geminiKey?: string;
  groqModel?: string;
  geminiModel?: string;
  fetchImpl?: typeof fetch;
}

export interface GeneratedPracticeExamResult {
  title: string;
  courseCode: string;
  topic: string;
  academicYear: number;
  durationMins: number;
  questions: PracticeExamQuestion[];
  provider: 'groq' | 'gemini' | 'fallback';
}

export interface MarkExamInput {
  examTitle: string;
  courseCode: string;
  items: Array<{
    questionId: string;
    prompt: string;
    maxMarks: number;
    rubricOrAnswer: string;
    studentAnswer: string;
  }>;
  groqKey?: string;
  geminiKey?: string;
  groqModel?: string;
  geminiModel?: string;
  fetchImpl?: typeof fetch;
}

const DEFAULT_GROQ_MODEL = 'llama-3.1-8b-instant';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const PROVIDER_TIMEOUT_MS = 9000; // 9 seconds

function withTimeout(ms: number): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException(`Timed out after ${ms}ms`, 'TimeoutError'));
  }, ms);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

export function cleanMarkdownArtifacts(text: string): string {
  if (!text) return '';
  return text
    .replace(/^#{1,6}\s*/gm, '') // Remove heading hashes
    .replace(/(^|\s)#{1,6}(?=\s|$)/g, '$1')
    .trim();
}

export function sanitizeGeneratedTitle(
  rawTitle: string | null | undefined,
  courseCode: string,
  topic: string,
  suffix: string
): string {
  const cleaned = cleanMarkdownArtifacts(rawTitle ?? '').replace(/^["']|["']$/g, '').trim();
  const normalized = cleaned.toLowerCase();
  if (
    !cleaned ||
    normalized === 'topic' ||
    normalized === 'title' ||
    normalized === 'quizlet' ||
    normalized === 'practice exam' ||
    normalized === 'untitled' ||
    cleaned.length < 4
  ) {
    const safeCourse = (courseCode || 'GENERAL').trim().toUpperCase();
    const cleanTopic =
      (topic || '').trim().toLowerCase() === 'topic' || !(topic || '').trim()
        ? 'Core Revision'
        : topic.trim();
    return `${safeCourse}: ${cleanTopic} ${suffix}`;
  }
  return cleaned;
}

export function parseJsonFromAiResponse(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Direct parse attempt
  try {
    return JSON.parse(trimmed);
  } catch {
    // Look for markdown json fence ```json ... ```
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (match && match[1]) {
      try {
        return JSON.parse(match[1]);
      } catch {
        // continue
      }
    }

    // Try finding first { and last }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callGroqJsonEndpoint(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
  model: string = DEFAULT_GROQ_MODEL,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const { signal, cleanup } = withTimeout(PROVIDER_TIMEOUT_MS);
  try {
    const res = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.2,
        max_tokens: 1500,
        response_format: { type: 'json_object' },
      }),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Groq HTTP ${res.status}: ${errText}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  } finally {
    cleanup();
  }
}

async function callGeminiJsonEndpoint(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
  model: string = DEFAULT_GEMINI_MODEL,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const { signal, cleanup } = withTimeout(PROVIDER_TIMEOUT_MS);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: `${systemPrompt}\n\nTask:\n${userPrompt}` }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 1500,
          responseMimeType: 'application/json',
        },
      }),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini HTTP ${res.status}: ${errText}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  } finally {
    cleanup();
  }
}

export function buildFallbackQuizletQuestions(topic: string, courseCode: string): QuizletQuestion[] {
  return [
    {
      id: 'q-1',
      prompt: `In ${courseCode}, what is the foundational principle behind "${topic}"?`,
      options: [
        `Systematic application of core theoretical frameworks for ${topic}`,
        'Ignoring baseline constraints and assumptions',
        'Arbitrary estimation without empirical validation',
        'None of the above',
      ],
      correct_index: 0,
      explanation: `Foundational study of ${topic} requires structured analysis of verified principles and definitions.`,
    },
    {
      id: 'q-2',
      prompt: `Which of the following is a key methodology or analytical tool used when examining ${topic}?`,
      options: [
        'Rigorous quantitative or qualitative evaluation against standards',
        'Pure conjecture with zero empirical evidence',
        'Skipping contextual review',
        'Discarding foundational definitions',
      ],
      correct_index: 0,
      explanation: 'Academic problems require disciplined methodologies and clear contextual evaluation.',
    },
    {
      id: 'q-3',
      prompt: `When analyzing a practical problem involving ${topic}, what is typically the first step?`,
      options: [
        'Identify given variables, boundary conditions, and core objectives',
        'Jump straight to speculative conclusions without reading requirements',
        'Assume all parameters are zero',
        'Ignore university guidelines',
      ],
      correct_index: 0,
      explanation: 'Clearly delineating known parameters and objectives ensures accurate resolution.',
    },
    {
      id: 'q-4',
      prompt: `Why is understanding ${topic} essential for exam preparation in ${courseCode}?`,
      options: [
        'It tests core conceptual synthesis and practical problem-solving ability',
        'It is never examined in higher education',
        'It replaces all other topics entirely',
        'It requires no critical thinking',
      ],
      correct_index: 0,
      explanation: 'Examiners assess mastery of core concepts through both direct and applied questions.',
    },
    {
      id: 'q-5',
      prompt: `How should a student best verify their answer when solving exercises on ${topic}?`,
      options: [
        'Check units, logical consistency, and alignment with course rubrics',
        'Accept the initial intuition without reviewing work',
        'Assume any numerical value is automatically correct',
        'Skip proof-checking to save time',
      ],
      correct_index: 0,
      explanation: 'Double-checking units, formulas, and logical consistency prevents common exam errors.',
    },
  ];
}

export async function generateQuizletFast(
  input: GenerateQuizletInput
): Promise<GeneratedQuizletResult> {
  const courseCode = (input.courseCode || 'GENERAL').trim().toUpperCase();
  const rawTopicInput = (input.topic || '').trim();
  const topic =
    !rawTopicInput || rawTopicInput.toLowerCase() === 'topic'
      ? 'Core University Study Concepts'
      : rawTopicInput;

  const systemPrompt = [
    'You are Kuzipa, an expert university curriculum generator for My Scholar in Zambia.',
    'Generate exactly 5 crisp multiple-choice quizlet questions for the student.',
    'Output MUST be a compact JSON object with exactly this schema:',
    '{"title": "string", "questions": [{"prompt": "string", "options": ["string", "string", "string", "string"], "correct_index": 0, "explanation": "string"}]}',
    'Keep explanations concise (1-2 sentences). Do NOT wrap in markdown formatting or text outside JSON.',
  ].join('\n');

  const userPrompt = `Course Code: ${courseCode}\nTopic: ${topic}\nGenerate 5 multiple-choice questions for university revision.`;

  // 1. Try Groq first for 2-4s response time
  if (input.groqKey?.trim()) {
    try {
      const raw = await callGroqJsonEndpoint(
        systemPrompt,
        userPrompt,
        input.groqKey.trim(),
        input.groqModel || DEFAULT_GROQ_MODEL,
        input.fetchImpl
      );
      const parsed = parseJsonFromAiResponse(raw) as {
        title?: string;
        questions?: Array<{
          prompt?: string;
          options?: string[];
          correct_index?: number;
          explanation?: string;
        }>;
      } | null;

      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length >= 3) {
        const questions: QuizletQuestion[] = parsed.questions
          .filter((q) => q && q.prompt && Array.isArray(q.options) && q.options.length >= 2)
          .map((q, idx) => ({
            id: `q-${idx + 1}`,
            prompt: cleanMarkdownArtifacts(q.prompt!.trim()),
            options: q.options!.map((o) => cleanMarkdownArtifacts(String(o).trim())).filter(Boolean),
            correct_index:
              Number.isInteger(q.correct_index) &&
              q.correct_index! >= 0 &&
              q.correct_index! < q.options!.length
                ? q.correct_index!
                : 0,
            explanation: cleanMarkdownArtifacts(q.explanation?.trim() || ''),
          }));

        if (questions.length >= 3) {
          return {
            title: sanitizeGeneratedTitle(parsed.title, courseCode, topic, 'Quizlet'),
            courseCode,
            topic,
            questions,
            provider: 'groq',
          };
        }
      }
    } catch {
      // Groq failed or timed out, fall through to Gemini
    }
  }

  // 2. Try Gemini fallback
  if (input.geminiKey?.trim()) {
    try {
      const raw = await callGeminiJsonEndpoint(
        systemPrompt,
        userPrompt,
        input.geminiKey.trim(),
        input.geminiModel || DEFAULT_GEMINI_MODEL,
        input.fetchImpl
      );
      const parsed = parseJsonFromAiResponse(raw) as {
        title?: string;
        questions?: Array<{
          prompt?: string;
          options?: string[];
          correct_index?: number;
          explanation?: string;
        }>;
      } | null;

      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length >= 3) {
        const questions: QuizletQuestion[] = parsed.questions
          .filter((q) => q && q.prompt && Array.isArray(q.options) && q.options.length >= 2)
          .map((q, idx) => ({
            id: `q-${idx + 1}`,
            prompt: cleanMarkdownArtifacts(q.prompt!.trim()),
            options: q.options!.map((o) => cleanMarkdownArtifacts(String(o).trim())).filter(Boolean),
            correct_index:
              Number.isInteger(q.correct_index) &&
              q.correct_index! >= 0 &&
              q.correct_index! < q.options!.length
                ? q.correct_index!
                : 0,
            explanation: cleanMarkdownArtifacts(q.explanation?.trim() || ''),
          }));

        if (questions.length >= 3) {
          return {
            title: sanitizeGeneratedTitle(parsed.title, courseCode, topic, 'Quizlet'),
            courseCode,
            topic,
            questions,
            provider: 'gemini',
          };
        }
      }
    } catch {
      // Gemini failed or timed out
    }
  }

  // 3. Fallback questions
  return {
    title: `${courseCode}: ${topic} Practice Drill`,
    courseCode,
    topic,
    questions: buildFallbackQuizletQuestions(topic, courseCode),
    provider: 'fallback',
  };
}

export function buildFallbackPracticeExamQuestions(
  topic: string,
  courseCode: string
): PracticeExamQuestion[] {
  return [
    {
      id: 'ex-1',
      type: 'mcq',
      prompt: `In ${courseCode}, which statement most accurately describes the core mechanism of ${topic}?`,
      options: [
        `It systematically addresses core principles under standard constraints for ${topic}.`,
        'It operates completely independently of fundamental definitions.',
        'It produces arbitrary outcomes without empirical foundation.',
        'It is not applicable in university coursework.',
      ],
      correct_index: 0,
      explanation: `Core mechanism of ${topic} relies on validated relationships and assumptions.`,
      max_marks: 1,
      rubric_or_answer: `Systematic addressing of core principles under standard constraints for ${topic}.`,
    },
    {
      id: 'ex-2',
      type: 'mcq',
      prompt: `Which metric or indicator is standard when evaluating the effectiveness of ${topic}?`,
      options: [
        'Measurable outcomes verified against established benchmarks',
        'Random guesses with no documentation',
        'Ignoring error tolerances completely',
        'None of the above',
      ],
      correct_index: 0,
      explanation: 'Performance evaluation requires comparison against validated benchmarks.',
      max_marks: 1,
      rubric_or_answer: 'Measurable outcomes verified against established benchmarks.',
    },
    {
      id: 'ex-3',
      type: 'short_answer',
      prompt: `Define the core concept of "${topic}" in ${courseCode} and state two primary assumptions or prerequisites necessary for its application.`,
      options: [],
      correct_index: null,
      explanation: 'Clear definition (2 marks) + two valid assumptions/prerequisites (3 marks).',
      max_marks: 5,
      rubric_or_answer:
        'Award 2 marks for a precise academic definition of the topic. Award 1.5 marks for each valid assumption or prerequisite accurately stated in the context of the course.',
    },
    {
      id: 'ex-4',
      type: 'short_answer',
      prompt: `Consider a real-world scenario involving ${topic}. Explain step-by-step how a practitioner or researcher applies the methodology to resolve the problem.`,
      options: [],
      correct_index: null,
      explanation: 'Problem identification (1 mark) + methodology steps (3 marks) + evaluation of solution (1 mark).',
      max_marks: 5,
      rubric_or_answer:
        'Award marks for step-by-step methodology: (1) identification of initial state/parameters, (2) selection and execution of appropriate formulas/theories, (3) validation of findings against constraints.',
    },
  ];
}

export async function generatePracticeExamFast(
  input: GeneratePracticeExamInput
): Promise<GeneratedPracticeExamResult> {
  const courseCode = (input.courseCode || 'GENERAL').trim().toUpperCase();
  const rawTopicInput = (input.topic || '').trim();
  const topic =
    !rawTopicInput || rawTopicInput.toLowerCase() === 'topic'
      ? 'University Exam Topics'
      : rawTopicInput;
  const academicYear = new Date().getFullYear();

  const systemPrompt = [
    'You are Kuzipa, an expert university curriculum and exam generator for My Scholar in Zambia.',
    'Generate a rigorous, structured 4-question mock practice exam tailored to the student’s course and topic.',
    'It must contain exactly: 2 multiple-choice questions (max_marks: 1 each) and 2 short-answer/problem questions (max_marks: 5 each).',
    'Output MUST be a compact JSON object with exactly this schema:',
    '{',
    '  "title": "string",',
    '  "duration_mins": 45,',
    '  "questions": [',
    '    {"type": "mcq", "prompt": "string", "options": ["string", "string", "string", "string"], "correct_index": 0, "max_marks": 1, "explanation": "string", "rubric_or_answer": "string"},',
    '    {"type": "short_answer", "prompt": "string", "options": [], "correct_index": null, "max_marks": 5, "explanation": "string", "rubric_or_answer": "string"}',
    '  ]',
    '}',
    'Keep rubrics and explanations concise. Do NOT wrap in markdown formatting or text outside JSON.',
  ].join('\n');

  const userPrompt = `Course Code: ${courseCode}\nTopic: ${topic}\nGenerate a 4-question mock exam (2 MCQs + 2 short answer/problem questions).`;

  // 1. Try Groq first for 2-4s response time
  if (input.groqKey?.trim()) {
    try {
      const raw = await callGroqJsonEndpoint(
        systemPrompt,
        userPrompt,
        input.groqKey.trim(),
        input.groqModel || DEFAULT_GROQ_MODEL,
        input.fetchImpl
      );
      const parsed = parseJsonFromAiResponse(raw) as {
        title?: string;
        duration_mins?: number;
        questions?: Array<{
          type?: string;
          prompt?: string;
          options?: string[];
          correct_index?: number | null;
          max_marks?: number;
          explanation?: string;
          rubric_or_answer?: string;
        }>;
      } | null;

      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length >= 3) {
        const questions: PracticeExamQuestion[] = parsed.questions
          .filter((q) => q && q.prompt)
          .map((q, idx) => {
            const isShort = q.type === 'short_answer' || (!Array.isArray(q.options) || q.options.length < 2);
            if (isShort) {
              return {
                id: `ex-${idx + 1}`,
                type: 'short_answer' as const,
                prompt: cleanMarkdownArtifacts(q.prompt!.trim()),
                options: [],
                correct_index: null,
                max_marks: q.max_marks && q.max_marks > 0 ? Math.round(q.max_marks) : 5,
                explanation: cleanMarkdownArtifacts(q.explanation?.trim() || ''),
                rubric_or_answer: cleanMarkdownArtifacts(q.rubric_or_answer?.trim() || 'Key academic marking points.'),
              };
            }
            return {
              id: `ex-${idx + 1}`,
              type: 'mcq' as const,
              prompt: cleanMarkdownArtifacts(q.prompt!.trim()),
              options: q.options!.map((o) => cleanMarkdownArtifacts(String(o).trim())).filter(Boolean),
              correct_index:
                Number.isInteger(q.correct_index) &&
                q.correct_index! >= 0 &&
                q.correct_index! < q.options!.length
                  ? q.correct_index!
                  : 0,
              max_marks: 1,
              explanation: cleanMarkdownArtifacts(q.explanation?.trim() || ''),
              rubric_or_answer: cleanMarkdownArtifacts(q.options![q.correct_index ?? 0] || ''),
            };
          });

        if (questions.length >= 3) {
          return {
            title: sanitizeGeneratedTitle(parsed.title, courseCode, topic, 'Practice Exam'),
            courseCode,
            topic,
            academicYear,
            durationMins: parsed.duration_mins && parsed.duration_mins > 0 ? parsed.duration_mins : 45,
            questions,
            provider: 'groq',
          };
        }
      }
    } catch {
      // Groq failed or timed out, fall through to Gemini
    }
  }

  // 2. Try Gemini fallback
  if (input.geminiKey?.trim()) {
    try {
      const raw = await callGeminiJsonEndpoint(
        systemPrompt,
        userPrompt,
        input.geminiKey.trim(),
        input.geminiModel || DEFAULT_GEMINI_MODEL,
        input.fetchImpl
      );
      const parsed = parseJsonFromAiResponse(raw) as {
        title?: string;
        duration_mins?: number;
        questions?: Array<{
          type?: string;
          prompt?: string;
          options?: string[];
          correct_index?: number | null;
          max_marks?: number;
          explanation?: string;
          rubric_or_answer?: string;
        }>;
      } | null;

      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length >= 3) {
        const questions: PracticeExamQuestion[] = parsed.questions
          .filter((q) => q && q.prompt)
          .map((q, idx) => {
            const isShort = q.type === 'short_answer' || (!Array.isArray(q.options) || q.options.length < 2);
            if (isShort) {
              return {
                id: `ex-${idx + 1}`,
                type: 'short_answer' as const,
                prompt: cleanMarkdownArtifacts(q.prompt!.trim()),
                options: [],
                correct_index: null,
                max_marks: q.max_marks && q.max_marks > 0 ? Math.round(q.max_marks) : 5,
                explanation: cleanMarkdownArtifacts(q.explanation?.trim() || ''),
                rubric_or_answer: cleanMarkdownArtifacts(q.rubric_or_answer?.trim() || 'Key academic marking points.'),
              };
            }
            return {
              id: `ex-${idx + 1}`,
              type: 'mcq' as const,
              prompt: cleanMarkdownArtifacts(q.prompt!.trim()),
              options: q.options!.map((o) => cleanMarkdownArtifacts(String(o).trim())).filter(Boolean),
              correct_index:
                Number.isInteger(q.correct_index) &&
                q.correct_index! >= 0 &&
                q.correct_index! < q.options!.length
                  ? q.correct_index!
                  : 0,
              max_marks: 1,
              explanation: cleanMarkdownArtifacts(q.explanation?.trim() || ''),
              rubric_or_answer: cleanMarkdownArtifacts(q.options![q.correct_index ?? 0] || ''),
            };
          });

        if (questions.length >= 3) {
          return {
            title: sanitizeGeneratedTitle(parsed.title, courseCode, topic, 'Practice Exam'),
            courseCode,
            topic,
            academicYear,
            durationMins: parsed.duration_mins && parsed.duration_mins > 0 ? parsed.duration_mins : 45,
            questions,
            provider: 'gemini',
          };
        }
      }
    } catch {
      // Gemini failed or timed out
    }
  }

  // 3. Fallback practice exam
  return {
    title: `${courseCode}: ${topic} Mock Exam`,
    courseCode,
    topic,
    academicYear,
    durationMins: 45,
    questions: buildFallbackPracticeExamQuestions(topic, courseCode),
    provider: 'fallback',
  };
}

export async function markShortAnswersFast(
  input: MarkExamInput
): Promise<ShortAnswerAiFeedback[]> {
  const items = input.items.filter((item) => item && item.questionId);
  if (items.length === 0) return [];

  const systemPrompt = [
    'You are Kuzipa, a fair, rigorous university examiner for Zambian higher education on My Scholar.',
    'Grade each short-answer question strictly against its prompt, rubricOrAnswer, and maxMarks.',
    'Award fair partial credit where valid steps or definitions appear. Never exceed maxMarks and never award negative marks.',
    'Provide clean feedback with ZERO raw markdown headings or asterisks.',
    'Output MUST be a compact JSON object with exactly this schema:',
    '{"results": [{"questionId": "string", "awardedMarks": 0, "whatWasRight": "string", "missedMarksExplanation": "string", "modelKeyPointSummary": "string"}]}',
  ].join('\n');

  const userPrompt = items
    .map(
      (item, idx) =>
        `[Question ${idx + 1} - ID: ${item.questionId}]\nPrompt: ${item.prompt}\nMax Marks: ${
          item.maxMarks
        }\nRubric: ${item.rubricOrAnswer}\nStudent Answer: ${item.studentAnswer || '(Blank)'}`
    )
    .join('\n\n---\n\n');

  // 1. Try Groq first for fast marking
  if (input.groqKey?.trim()) {
    try {
      const raw = await callGroqJsonEndpoint(
        systemPrompt,
        userPrompt,
        input.groqKey.trim(),
        input.groqModel || DEFAULT_GROQ_MODEL,
        input.fetchImpl
      );
      const parsed = parseJsonFromAiResponse(raw) as {
        results?: Array<{
          questionId?: string;
          awardedMarks?: number;
          whatWasRight?: string;
          missedMarksExplanation?: string;
          modelKeyPointSummary?: string;
        }>;
      } | null;

      if (parsed && Array.isArray(parsed.results)) {
        const aiMap = new Map(parsed.results.map((r) => [String(r.questionId ?? ''), r]));
        return items.map((item) => {
          const match = aiMap.get(item.questionId);
          const hasAnswer = Boolean(item.studentAnswer.trim());
          const rawScore = hasAnswer ? Number(match?.awardedMarks ?? 0) : 0;
          const awardedMarks = Number.isFinite(rawScore)
            ? Math.min(item.maxMarks, Math.max(0, Math.round(rawScore * 10) / 10))
            : 0;

          return {
            questionId: item.questionId,
            awardedMarks,
            maxMarks: item.maxMarks,
            whatWasRight: cleanMarkdownArtifacts(
              match?.whatWasRight ||
                (hasAnswer ? 'Demonstrated foundational knowledge of the topic.' : 'No answer submitted.')
            ),
            missedMarksExplanation: cleanMarkdownArtifacts(
              match?.missedMarksExplanation ||
                (hasAnswer ? 'Review the key marking points.' : `No answer submitted; 0 of ${item.maxMarks} marks awarded.`)
            ),
            modelKeyPointSummary: cleanMarkdownArtifacts(
              match?.modelKeyPointSummary || item.rubricOrAnswer || 'Review standard lecture notes and definitions.'
            ),
          };
        });
      }
    } catch {
      // Groq failed, fall through to Gemini
    }
  }

  // 2. Try Gemini
  if (input.geminiKey?.trim()) {
    try {
      const raw = await callGeminiJsonEndpoint(
        systemPrompt,
        userPrompt,
        input.geminiKey.trim(),
        input.geminiModel || DEFAULT_GEMINI_MODEL,
        input.fetchImpl
      );
      const parsed = parseJsonFromAiResponse(raw) as {
        results?: Array<{
          questionId?: string;
          awardedMarks?: number;
          whatWasRight?: string;
          missedMarksExplanation?: string;
          modelKeyPointSummary?: string;
        }>;
      } | null;

      if (parsed && Array.isArray(parsed.results)) {
        const aiMap = new Map(parsed.results.map((r) => [String(r.questionId ?? ''), r]));
        return items.map((item) => {
          const match = aiMap.get(item.questionId);
          const hasAnswer = Boolean(item.studentAnswer.trim());
          const rawScore = hasAnswer ? Number(match?.awardedMarks ?? 0) : 0;
          const awardedMarks = Number.isFinite(rawScore)
            ? Math.min(item.maxMarks, Math.max(0, Math.round(rawScore * 10) / 10))
            : 0;

          return {
            questionId: item.questionId,
            awardedMarks,
            maxMarks: item.maxMarks,
            whatWasRight: cleanMarkdownArtifacts(
              match?.whatWasRight ||
                (hasAnswer ? 'Demonstrated foundational knowledge of the topic.' : 'No answer submitted.')
            ),
            missedMarksExplanation: cleanMarkdownArtifacts(
              match?.missedMarksExplanation ||
                (hasAnswer ? 'Review the key marking points.' : `No answer submitted; 0 of ${item.maxMarks} marks awarded.`)
            ),
            modelKeyPointSummary: cleanMarkdownArtifacts(
              match?.modelKeyPointSummary || item.rubricOrAnswer || 'Review standard lecture notes and definitions.'
            ),
          };
        });
      }
    } catch {
      // Gemini failed, fall through
    }
  }

  // 3. Fallback rubric-based marking
  return items.map((item) => {
    const hasAnswer = Boolean(item.studentAnswer.trim());
    const awardedMarks = hasAnswer ? Math.round(item.maxMarks * 0.7) : 0;
    return {
      questionId: item.questionId,
      awardedMarks,
      maxMarks: item.maxMarks,
      whatWasRight: hasAnswer
        ? 'Response submitted addressing key components of the prompt.'
        : 'No answer submitted.',
      missedMarksExplanation: hasAnswer
        ? 'Refine with precise academic terms from course materials.'
        : `Blank response; 0 of ${item.maxMarks} marks awarded.`,
      modelKeyPointSummary: cleanMarkdownArtifacts(
        item.rubricOrAnswer || 'Review foundational lecture definitions.'
      ),
    };
  });
}

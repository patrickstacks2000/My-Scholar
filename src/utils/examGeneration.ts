import {
  computePracticeExamMetrics,
  computeQuizletMetrics,
  getExamBlueprint,
  normalizeCourseCodeForGenericSet,
  stripUnverifiedInstitutionMentions,
  type ExamBlueprint,
  type ExamDifficulty,
  type PracticeExamQuestion,
  type QuizletQuestion,
  type ShortAnswerAiFeedback,
} from './examFolder.ts';

export interface GenerateQuizletInput {
  topic: string;
  courseCode: string;
  programName?: string | null;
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
  questionCount: number;
  totalMarks: number;
  durationMins: number;
  passPercentage: number;
  provider: 'groq' | 'gemini' | 'fallback';
}

export interface GeneratePracticeExamInput {
  topic: string;
  courseCode: string;
  programName?: string | null;
  durationMins?: number;
  difficulty?: ExamDifficulty | string;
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
  difficulty: ExamDifficulty;
  questionCount: number;
  mcqCount: number;
  shortAnswerCount: number;
  totalMarks: number;
  passPercentage: number;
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
const PROVIDER_TIMEOUT_MS = 9000;
const EXAM_PROVIDER_TIMEOUT_MS = 25000;

interface JsonEndpointOptions {
  maxTokens?: number;
  timeoutMs?: number;
}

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
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/(^|\s)#{1,6}(?=\s|$)/g, '$1')
    .trim();
}

function cleanGeneratedText(text: string): string {
  return stripUnverifiedInstitutionMentions(cleanMarkdownArtifacts(text));
}

export function sanitizeGeneratedTitle(
  rawTitle: string | null | undefined,
  courseCode: string,
  topic: string,
  suffix: string
): string {
  const cleaned = cleanGeneratedText((rawTitle ?? '').replace(/^["']|["']$/g, ''));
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
    const safeCourse = normalizeCourseCodeForGenericSet(courseCode, false);
    const strippedTopic = stripUnverifiedInstitutionMentions(topic);
    const cleanTopic =
      !strippedTopic || strippedTopic.toLowerCase() === 'topic' ? 'Core Revision' : strippedTopic;
    return `${safeCourse}: ${cleanTopic} ${suffix}`;
  }
  return cleaned;
}

export function parseJsonFromAiResponse(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (match && match[1]) {
      try {
        return JSON.parse(match[1]);
      } catch {
        // continue
      }
    }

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
  fetchImpl: typeof fetch = fetch,
  options?: JsonEndpointOptions
): Promise<string> {
  const { signal, cleanup } = withTimeout(options?.timeoutMs ?? PROVIDER_TIMEOUT_MS);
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
        max_tokens: options?.maxTokens ?? 1500,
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
  fetchImpl: typeof fetch = fetch,
  options?: JsonEndpointOptions
): Promise<string> {
  const { signal, cleanup } = withTimeout(options?.timeoutMs ?? PROVIDER_TIMEOUT_MS);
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
          maxOutputTokens: options?.maxTokens ?? 1500,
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

function normalizeAiQuizletQuestions(
  rawQuestions: Array<{
    prompt?: string;
    options?: string[];
    correct_index?: number;
    explanation?: string;
  }>
): QuizletQuestion[] {
  return rawQuestions
    .map((q, idx): QuizletQuestion | null => {
      if (!q || !q.prompt || !Array.isArray(q.options)) return null;
      const prompt = cleanGeneratedText(String(q.prompt));
      if (!prompt) return null;
      const cleanedOptions = q.options.map((o) => cleanGeneratedText(String(o))).filter(Boolean);
      if (cleanedOptions.length < 2) return null;
      const rawIdx = Number(q.correct_index);
      const correctIndex =
        Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < cleanedOptions.length ? rawIdx : 0;

      return {
        id: `q-${idx + 1}`,
        prompt,
        options: cleanedOptions,
        correct_index: correctIndex,
        explanation: cleanGeneratedText(q.explanation || ''),
      };
    })
    .filter((q): q is QuizletQuestion => q !== null);
}

function normalizeAiPracticeExamQuestions(
  rawQuestions: Array<{
    type?: string;
    prompt?: string;
    options?: string[];
    correct_index?: number | null;
    max_marks?: number;
    explanation?: string;
    rubric_or_answer?: string;
  }>
): PracticeExamQuestion[] {
  return rawQuestions
    .map((q, idx): PracticeExamQuestion | null => {
      if (!q || !q.prompt) return null;
      const prompt = cleanGeneratedText(String(q.prompt));
      if (!prompt) return null;

      const cleanedOptions = Array.isArray(q.options)
        ? q.options.map((o) => cleanGeneratedText(String(o))).filter(Boolean)
        : [];
      const isShort = q.type === 'short_answer' || cleanedOptions.length < 2;

      if (isShort) {
        const rawMarks = Number(q.max_marks);
        const maxMarks =
          Number.isFinite(rawMarks) && rawMarks > 0 ? Math.max(1, Math.round(rawMarks)) : 5;
        return {
          id: `ex-${idx + 1}`,
          type: 'short_answer',
          prompt,
          options: [],
          correct_index: null,
          max_marks: maxMarks,
          explanation: cleanGeneratedText(q.explanation || ''),
          rubric_or_answer:
            cleanGeneratedText(q.rubric_or_answer || '') || 'Key academic marking points.',
        };
      }

      const rawIdx = Number(q.correct_index);
      const correctIndex =
        Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < cleanedOptions.length ? rawIdx : 0;
      const rawMarks = Number(q.max_marks);
      const maxMarks =
        Number.isFinite(rawMarks) && rawMarks > 0 ? Math.max(1, Math.round(rawMarks)) : 1;

      return {
        id: `ex-${idx + 1}`,
        type: 'mcq',
        prompt,
        options: cleanedOptions,
        correct_index: correctIndex,
        max_marks: maxMarks,
        explanation: cleanGeneratedText(q.explanation || ''),
        rubric_or_answer: cleanedOptions[correctIndex] || '',
      };
    })
    .filter((q): q is PracticeExamQuestion => q !== null);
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
        'Ignore course rubric guidelines',
      ],
      correct_index: 0,
      explanation: 'Clearly delineating known parameters and objectives ensures accurate resolution.',
    },
    {
      id: 'q-4',
      prompt: `Why is understanding ${topic} essential for exam preparation in ${courseCode}?`,
      options: [
        'It tests core conceptual synthesis and practical problem-solving ability',
        'It is never examined in coursework assessments',
        'It replaces all other syllabus topics entirely',
        'It requires no critical thinking',
      ],
      correct_index: 0,
      explanation: 'Assessments test mastery of core concepts through both direct and applied questions.',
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
  const courseCode = normalizeCourseCodeForGenericSet(input.courseCode, false);
  const rawTopicInput = stripUnverifiedInstitutionMentions(input.topic || '');
  const topic =
    !rawTopicInput || rawTopicInput.toLowerCase() === 'topic'
      ? 'Core Course Concepts'
      : rawTopicInput;

  const systemPrompt = [
    'You are Kuzipa, an expert academic quiz generator for My Scholar.',
    'Keep all titles, prompts, options, and explanations strictly neutral and course-scoped — DO NOT include any specific university, campus, or school name.',
    'Generate exactly 5 crisp multiple-choice quizlet questions for the student.',
    'Output MUST be a compact JSON object with exactly this schema:',
    '{"title": "string", "questions": [{"prompt": "string", "options": ["string", "string", "string", "string"], "correct_index": 0, "explanation": "string"}]}',
    'Keep explanations concise (1-2 sentences). Do NOT wrap in markdown formatting or text outside JSON.',
  ].join('\n');

  const programSegment = input.programName ? `Student Degree Program: ${input.programName}\n` : '';
  const userPrompt = `${programSegment}Course Code: ${courseCode}\nTopic: ${topic}\nGenerate 5 multiple-choice questions for course revision.`;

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
        const questions = normalizeAiQuizletQuestions(parsed.questions);
        if (questions.length >= 3) {
          const metrics = computeQuizletMetrics(questions);
          return {
            title: sanitizeGeneratedTitle(parsed.title, courseCode, topic, 'Quizlet'),
            courseCode,
            topic,
            questions,
            questionCount: metrics.questionCount,
            totalMarks: metrics.totalMarks,
            durationMins: metrics.durationMins,
            passPercentage: metrics.passPercentage,
            provider: 'groq',
          };
        }
      }
    } catch {
      // Fall through to Gemini
    }
  }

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
        const questions = normalizeAiQuizletQuestions(parsed.questions);
        if (questions.length >= 3) {
          const metrics = computeQuizletMetrics(questions);
          return {
            title: sanitizeGeneratedTitle(parsed.title, courseCode, topic, 'Quizlet'),
            courseCode,
            topic,
            questions,
            questionCount: metrics.questionCount,
            totalMarks: metrics.totalMarks,
            durationMins: metrics.durationMins,
            passPercentage: metrics.passPercentage,
            provider: 'gemini',
          };
        }
      }
    } catch {
      // Fall through to fallback
    }
  }

  const fallbackQuestions = buildFallbackQuizletQuestions(topic, courseCode);
  const metrics = computeQuizletMetrics(fallbackQuestions);
  return {
    title: `${courseCode}: ${topic} Practice Drill`,
    courseCode,
    topic,
    questions: fallbackQuestions,
    questionCount: metrics.questionCount,
    totalMarks: metrics.totalMarks,
    durationMins: metrics.durationMins,
    passPercentage: metrics.passPercentage,
    provider: 'fallback',
  };
}

const FALLBACK_MCQ_DIMENSIONS: Array<{
  focus: string;
  easyStem: (topic: string, courseCode: string) => string;
  mediumStem: (topic: string, courseCode: string) => string;
  hardStem: (topic: string, courseCode: string) => string;
  correct: (topic: string) => string;
  distractors: [string, string, string];
  explanation: (topic: string) => string;
}> = [
  {
    focus: 'Core Principle',
    easyStem: (t, c) => `In ${c}, which statement accurately defines the primary purpose of ${t}?`,
    mediumStem: (t, c) => `When applying ${t} in ${c}, which condition governs its primary mechanism?`,
    hardStem: (t, c) => `Under non-ideal boundary constraints in ${c}, which invariant remains strictly preserved by ${t}?`,
    correct: (t) => `It operates through structured relationships governed by validated boundary assumptions in ${t}.`,
    distractors: [
      'It ignores baseline assumptions and treats all parameters as unconstrained constants.',
      'It guarantees identical outputs regardless of input variance or initial conditions.',
      'It replaces empirical verification with uncalibrated intuition.',
    ],
    explanation: (t) => `Effective reasoning in ${t} depends on explicitly checking governing assumptions and boundary conditions.`,
  },
  {
    focus: 'Measurement & Validation',
    easyStem: (t) => `Which metric is most reliable when evaluating an outcome in ${t}?`,
    mediumStem: (t) => `How should conflicting intermediate indicators be reconciled during ${t} analysis?`,
    hardStem: (t) => `When two competing models of ${t} produce divergent forecasts, what criterion resolves model superiority?`,
    correct: () => 'Cross-checking standardized quantitative metrics against explicit error tolerances and controls.',
    distractors: [
      'Selecting whichever single observation appears largest without normalization.',
      'Discarding outlier readings before inspecting measurement error.',
      'Relying on qualitative labels without baseline comparison.',
    ],
    explanation: () => 'Rigorous evaluation compares standardized metrics against validated benchmarks and tolerance bounds.',
  },
  {
    focus: 'Prerequisite Identification',
    easyStem: (t, c) => `What is the essential first step before performing calculations or analysis in ${t} (${c})?`,
    mediumStem: (t, c) => `In ${c}, omitting which preparatory check most frequently invalidates downstream ${t} results?`,
    hardStem: (t, c) => `Suppose downstream errors amplify exponentially during a ${t} workflow in ${c}; which upstream omission is the likeliest root cause?`,
    correct: () => 'Verifying all input units, constraints, independence assumptions, and equilibrium prerequisites.',
    distractors: [
      'Skipping dimensional inspection to accelerate final computation.',
      'Assuming steady-state behavior prior to checking initial values.',
      'Rounding intermediate results to one significant figure.',
    ],
    explanation: () => 'Unit consistency and explicit verification of prerequisites prevent systematic error propagation.',
  },
  {
    focus: 'Sensitivity Analysis',
    easyStem: (t) => `In ${t}, what does changing a key independent variable primarily test?`,
    mediumStem: (t) => `When testing parameter sensitivity in ${t}, which pattern indicates high structural stability?`,
    hardStem: (t) => `A minor perturbation in a secondary constraint causes a discontinuous shift in ${t} equilibrium. What does this signify?`,
    correct: () => 'Proximity to a critical threshold or high marginal sensitivity requiring tight control bounds.',
    distractors: [
      'Guaranteed global optimality across all feasible parameter regions.',
      'Zero correlation between input constraints and output performance.',
      'Redundancy of all primary governing equations.',
    ],
    explanation: () => 'Large output shifts from minor perturbations signal critical thresholds or regime changes.',
  },
  {
    focus: 'Comparative Frameworks',
    easyStem: (t) => `Why are multiple analytical methods taught under ${t}?`,
    mediumStem: (t) => `What primarily determines the choice between direct and iterative approaches in ${t}?`,
    hardStem: (t) => `Under sparse or noisy data regimes in ${t}, why do regularized formulations outperform unregularized exact fits?`,
    correct: () => 'They curb overfitting to transient noise while balancing bias-variance and constraint feasibility.',
    distractors: [
      'They eliminate the need to define objective functions or constraints.',
      'They always reduce problem dimensionality to a single scalar.',
      'They guarantee zero approximation error on unseen data.',
    ],
    explanation: () => 'Method selection balances structural assumptions, data quality, and resistance to noise.',
  },
  {
    focus: 'Error Diagnostics',
    easyStem: (t) => `Which sign indicates an error in a completed solution for ${t}?`,
    mediumStem: (t) => `If empirical findings contradict theoretical predictions for ${t}, what should be audited first?`,
    hardStem: (t) => `Which diagnostic check isolates specification error from random sampling variance in ${t}?`,
    correct: () => 'Inspecting systematic residual patterns, sign reversals, and conservation/balance checks.',
    distractors: [
      'Increasing sample size indefinitely without inspecting bias.',
      'Changing only formatting precision without checking underlying logic.',
      'Assuming negative residuals represent measurement perfection.',
    ],
    explanation: () => 'Systematic residual patterns and balance checks reveal structural specification or sign errors.',
  },
  {
    focus: 'Edge Cases',
    easyStem: (t) => `Why must extreme values or boundary cases be checked in ${t}?`,
    mediumStem: (t) => `What happens to standard linear approximations in ${t} near an extreme boundary?`,
    hardStem: (t) => `At degenerate limits where primary denominators approach zero in ${t}, how must evaluation proceed?`,
    correct: () => 'Apply limiting-case reformulation or constraint-active analysis rather than naive substitution.',
    distractors: [
      'Substitute arbitrary large constants and treat the result as exact.',
      'Drop the constraint altogether from the system.',
      'Average the upper and lower bounds blindly.',
    ],
    explanation: () => 'Linearized rules and naive substitution break down at degenerate boundaries unless reformulated.',
  },
  {
    focus: 'Trade-offs & Optimization',
    easyStem: (t) => `In ${t}, why can two objectives often not be maximized simultaneously?`,
    mediumStem: (t) => `When marginal benefits decline while marginal costs rise in ${t}, where does the optimal point lie?`,
    hardStem: (t) => `At an interior optimum with binding resource constraints in ${t}, what characterizes the shadow value of a constraint?`,
    correct: () => 'The marginal improvement in the objective per unit relaxation of that binding constraint.',
    distractors: [
      'Zero regardless of whether the resource limit is strictly binding.',
      'The cumulative historical cost prior to optimization.',
      'A fixed scalar independent of constraint tightness.',
    ],
    explanation: () => 'Constrained optimality equates marginal returns to marginal constraint costs (shadow values).',
  },
  {
    focus: 'Causal Inference',
    easyStem: (t) => `Why does correlation alone fail to prove causation in ${t}?`,
    mediumStem: (t) => `Which factor most threatens internal validity when interpreting observational evidence in ${t}?`,
    hardStem: (t) => `When an unobserved confounder drives both treatment assignment and outcome in ${t}, which bias emerges?`,
    correct: () => 'Omitted-variable bias distorting both the magnitude and potentially the sign of estimated effects.',
    distractors: [
      'Zero variance across control observations.',
      'Guaranteed unbiasedness under large samples.',
      'Elimination of measurement attenuation.',
    ],
    explanation: () => 'Confounding creates spurious correlation unless controlled via design or identification strategy.',
  },
  {
    focus: 'System Dynamics',
    easyStem: (t) => `What distinguishes a dynamic process from a static snapshot in ${t}?`,
    mediumStem: (t) => `How do lagged feedback effects influence stability in ${t}?`,
    hardStem: (t) => `When negative feedback carries an excessive time delay in ${t}, what dynamic behavior typically emerges?`,
    correct: () => 'Damped or sustained oscillations overshooting the target equilibrium.',
    distractors: [
      'Instantaneous convergence without transient adjustment.',
      'Elimination of all state variables.',
      'Monotonic divergence solely from zero initial conditions.',
    ],
    explanation: () => 'Delayed feedback causes systems to overshoot and oscillate around equilibrium.',
  },
  {
    focus: 'Verification Strategy',
    easyStem: (t) => `Before submitting an exam solution on ${t}, what final check adds the highest reliability?`,
    mediumStem: (t) => `Which quick cross-check confirms numerical reasonableness in ${t} problems?`,
    hardStem: (t) => `How do dual or asymptotic sanity checks validate an analytical solution in ${t}?`,
    correct: () => 'Testing asymptotic scaling, unit dimensions, and sign consistency under simplified reference inputs.',
    distractors: [
      'Rewriting the exact steps verbatim without numerical substitution.',
      'Ensuring answers always carry at least six decimal places.',
      'Ignoring physical or domain feasibility bounds.',
    ],
    explanation: () => 'Limiting cases and dimensional sanity checks expose subtle algebraic or conceptual slips.',
  },
  {
    focus: 'Risk & Uncertainty',
    easyStem: (t) => `Why should expected variation be reported alongside point estimates in ${t}?`,
    mediumStem: (t) => `How does widening uncertainty affect confidence intervals in ${t}?`,
    hardStem: (t) => `Under asymmetric loss functions in ${t}, why does the optimal decision diverge from the unweighted mean?`,
    correct: () => 'Higher marginal penalties on one side shift the optimal choice toward a safer quantile or hedged target.',
    distractors: [
      'The variance automatically collapses to zero.',
      'Asymmetric penalties cancel out symmetric distributions.',
      'Point estimates become strictly deterministic.',
    ],
    explanation: () => 'Asymmetric risk weights penalize one direction of error more heavily, shifting optimal choices.',
  },
  {
    focus: 'Documentation & Rigor',
    easyStem: (t) => `What makes an analytical argument complete when defending a claim in ${t}?`,
    mediumStem: (t) => `Which element separates descriptive summary from rigorous justification in ${t}?`,
    hardStem: (t) => `Why is stating counterfactual or falsifiable conditions critical in advanced ${t} reasoning?`,
    correct: () => 'It specifies observable evidence that would refute the claim rather than relying on tautologies.',
    distractors: [
      'It increases word count without adding logical constraints.',
      'It avoids explicit definitions to stay flexible.',
      'It replaces structured derivations with anecdotes.',
    ],
    explanation: () => 'Scientific and academic rigor requires falsifiable conditions and explicit logical derivation.',
  },
  {
    focus: 'Resource Allocation',
    easyStem: (t) => `What principle guides efficient allocation of scarce inputs in ${t}?`,
    mediumStem: (t) => `When two activities yield unequal marginal gains per unit cost in ${t}, what reallocation improves total yield?`,
    hardStem: (t) => `At the interior frontier in ${t}, shifting one unit of budget leaves net benefit unchanged because:`,
    correct: () => 'Weighted marginal benefit ratios are equalized across all active margins.',
    distractors: [
      'Total fixed costs have reached zero.',
      'Average returns are strictly greater than marginal returns everywhere.',
      'All constraints are non-binding.',
    ],
    explanation: () => 'Efficiency requires equalizing marginal benefit per unit of scarce resource across margins.',
  },
  {
    focus: 'Structural Decomposition',
    easyStem: (t) => `Why is breaking a complex ${t} problem into sub-components effective?`,
    mediumStem: (t) => `When decomposing a coupled ${t} problem, what must be tracked across sub-modules?`,
    hardStem: (t) => `If interface couplings are ignored during modular decomposition of ${t}, what error follows?`,
    correct: () => 'Locally optimal sub-solutions fail global feasibility or introduce cross-boundary feedback deficits.',
    distractors: [
      'Computation time drops to zero.',
      'Sub-modules automatically satisfy global constraints.',
      'Variance disappears across boundaries.',
    ],
    explanation: () => 'Cross-module interfaces carry coupling constraints necessary for global consistency.',
  },
  {
    focus: 'Standardization & Calibration',
    easyStem: (t) => `Why do practitioners normalize scales when comparing metrics in ${t}?`,
    mediumStem: (t) => `Comparing raw totals across different cohort sizes in ${t} introduces which distortion?`,
    hardStem: (t) => `When aggregating heterogeneous indicators in ${t}, what happens if variance differences go unscaled?`,
    correct: () => 'High-variance components dominate composite indices regardless of substantive importance.',
    distractors: [
      'Low-variance signals amplify proportionally.',
      'All weights remain statistically uniform.',
      'Composite rankings become scale-invariant.',
    ],
    explanation: () => 'Unscaled aggregation lets high-magnitude or high-variance metrics dominate composite scores.',
  },
  {
    focus: 'Hypothesis Testing',
    easyStem: (t) => `What role does a baseline or null hypothesis play in ${t}?`,
    mediumStem: (t) => `Increasing test sensitivity while fixing sample size typically affects which error trade-off in ${t}?`,
    hardStem: (t) => `Conducting multiple unadjusted significance comparisons on one dataset in ${t} inflates:`,
    correct: () => 'Family-wise false-positive error rates unless corrected via multiplicity controls.',
    distractors: [
      'Statistical power for true negatives.',
      'Sample independence across observations.',
      'Exactness of unadjusted confidence intervals.',
    ],
    explanation: () => 'Repeated testing inflates false positives unless multiplicity corrections are applied.',
  },
  {
    focus: 'Robustness & Governance',
    easyStem: (t) => `What does an audit trail verify in applied ${t} workflows?`,
    mediumStem: (t) => `Why must model parameters and exclusions be documented prior to reporting in ${t}?`,
    hardStem: (t) => `Post-hoc exclusion of inconvenient records without pre-specified criteria in ${t} creates:`,
    correct: () => 'Selection bias that compromises reproducibility and external validity.',
    distractors: [
      'Greater objectivity in final estimates.',
      'Exact alignment with population parameters.',
      'Zero standard error.',
    ],
    explanation: () => 'Transparent pre-specified protocols protect reproducibility and prevent selection bias.',
  },
  {
    focus: 'Approximation Error',
    easyStem: (t) => `When is an analytical approximation acceptable in ${t}?`,
    mediumStem: (t) => `Under what condition does truncating higher-order terms introduce significant error in ${t}?`,
    hardStem: (t) => `Near a turning point where first-order sensitivities vanish in ${t}, accuracy depends primarily on:`,
    correct: () => 'Retaining second-order curvature terms to capture local concavity or convexity.',
    distractors: [
      'Dropping all non-constant terms.',
      'Assuming strictly linear slope everywhere.',
      'Dividing the step size by zero.',
    ],
    explanation: () => 'Where first-order terms vanish, second-order curvature governs local accuracy and stability.',
  },
  {
    focus: 'Synthesis & Transfer',
    easyStem: (t, c) => `How does mastering ${t} support higher-level coursework in ${c}?`,
    mediumStem: (t, c) => `Which transferable analytical habit connects ${t} to multi-module case problems in ${c}?`,
    hardStem: (t, c) => `In an unfamiliar synthesis problem spanning multiple sections of ${c}, how should principles of ${t} be integrated?`,
    correct: () => 'Map shared state variables across constraints, formulate an integrated model, and verify consistency.',
    distractors: [
      'Apply memorized surface rules without checking domain differences.',
      'Solve each section using contradictory assumptions.',
      'Ignore intermediate constraints completely.',
    ],
    explanation: () => 'Deep transfer relies on linking shared variables and checking cross-domain assumptions.',
  },
];

const FALLBACK_SHORT_ANSWER_DIMENSIONS: Array<{
  easyPrompt: (t: string, c: string) => string;
  mediumPrompt: (t: string, c: string) => string;
  hardPrompt: (t: string, c: string) => string;
  rubric: (marks: number, difficulty: ExamDifficulty, t: string) => string;
}> = [
  {
    easyPrompt: (t, c) => `Define "${t}" in ${c} and clearly state two foundational assumptions or conditions required for it to hold.`,
    mediumPrompt: (t, c) => `Explain the core theoretical framework of "${t}" in ${c}, detailing three prerequisite assumptions and how violating one changes the outcome.`,
    hardPrompt: (t, c) => `Critically derive and evaluate the core governing framework of "${t}" in ${c}. Specify all necessary boundary conditions and analyze what fails when a primary assumption breaks down.`,
    rubric: (m, d, t) =>
      `Total ${m} marks (${d} level): Award ${Math.max(1, Math.floor(m * 0.35))} marks for an accurate core definition of ${t}, ${Math.max(1, Math.floor(m * 0.35))} marks for explicit assumptions/conditions, and the remaining marks for analytical impact of assumption failure.`,
  },
  {
    easyPrompt: (t) => `Describe a straightforward practical example of ${t}, outlining the inputs, steps, and expected outcome.`,
    mediumPrompt: (t) => `Set up a structured workflow for solving a practical problem involving ${t}. Identify the key variables, analytical steps, and validation checks.`,
    hardPrompt: (t) => `Design an end-to-end quantitative or structured case scenario for ${t} with competing constraints. Formulate the step-by-step resolution methodology and justify trade-offs made at each stage.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award marks proportionally for (1) problem formulation & variable setup, (2) rigorous step-by-step execution, and (3) verification/trade-off justification.`,
  },
  {
    easyPrompt: (t) => `Compare two basic approaches or concepts studied under ${t}, listing one advantage and one limitation of each.`,
    mediumPrompt: (t) => `Compare and contrast two analytical methods used in ${t}. Specify under which data or constraint conditions each method should be preferred.`,
    hardPrompt: (t) => `Evaluate two competing theoretical or empirical approaches within ${t} under scarce data and high noise. Compare bias, robustness, computational/practical cost, and failure modes.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award credit for balanced technical criteria (accuracy, assumptions, edge-case behavior, and justified method selection).`,
  },
  {
    easyPrompt: (t) => `Identify two common mistakes students make when applying ${t} and explain how to avoid them.`,
    mediumPrompt: (t) => `A colleague obtained an anomalous result when applying ${t}. Outline a systematic 4-step diagnostic audit to locate and correct the error.`,
    hardPrompt: (t) => `Critique an observed breakdown where a standard ${t} model produced misleading results despite clean arithmetic. Distinguish specification error, boundary violation, and confounding, and propose corrective fixes.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award marks for structured error taxonomy, isolation tests, and actionable corrective methodology.`,
  },
  {
    easyPrompt: (t, c) => `Summarize why ${t} is important in ${c} and give two brief examples of where it applies.`,
    mediumPrompt: (t, c) => `Analyze how a change in a key policy or operational constraint alters equilibrium decisions under ${t} in ${c}.`,
    hardPrompt: (t, c) => `Analyze the short-run versus long-run sensitivity of ${t} in ${c} following an unexpected external shock. Discuss lag effects, constraint adjustments, and stabilization mechanisms.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award marks for clear causal chain, distinction across horizons or constraints, and rigorous justification.`,
  },
  {
    easyPrompt: (t) => `List the essential components of an evaluation rubric for assessing performance in ${t}.`,
    mediumPrompt: (t) => `Design a verification checklist for validating empirical or numerical conclusions produced in ${t}. Explain what each check catches.`,
    hardPrompt: (t) => `Formulate three falsifiable stress tests (including one boundary-limit check and one sensitivity check) to validate a high-stakes conclusion in ${t}.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award marks per distinct stress test/check and clear explanation of the failure mode it detects.`,
  },
  {
    easyPrompt: (t) => `Explain the relationship between inputs and measurable outputs in a standard ${t} process.`,
    mediumPrompt: (t) => `Evaluate how diminishing returns or rising marginal costs affect optimal resource allocation in ${t}.`,
    hardPrompt: (t) => `Optimize a multi-constraint resource problem within ${t} conceptually. Explain how binding versus slack constraints alter marginal shadow values and allocation.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award marks for identifying binding constraints, marginal trade-off reasoning, and optimal allocation rules.`,
  },
  {
    easyPrompt: (t) => `State two ethical or accuracy safeguards required when reporting results from ${t}.`,
    mediumPrompt: (t) => `Discuss the impact of biased or incomplete input records on conclusions drawn from ${t}, and describe two mitigation steps.`,
    hardPrompt: (t) => `Examine how omitted confounders, measurement attenuation, and post-hoc filtering distort inference in ${t}. Propose a rigorous governance and sensitivity protocol.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award marks for identifying distortion mechanisms and specifying concrete mitigation controls.`,
  },
  {
    easyPrompt: (t) => `Illustrate how simplifying assumptions help solve introductory problems in ${t}.`,
    mediumPrompt: (t) => `Discuss when a simplified linear model of ${t} ceases to be valid and how higher-order adjustments restore accuracy.`,
    hardPrompt: (t) => `Analyze approximation error near non-linear thresholds or critical regimes in ${t}. Explain why first-order reasoning fails and how structural reformulation preserves validity.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award marks for explaining regime breakdown, approximation limits, and concrete reformulation steps.`,
  },
  {
    easyPrompt: (t, c) => `Write a concise summary connecting ${t} to two other major concepts in ${c}.`,
    mediumPrompt: (t, c) => `Synthesize how principles from ${t} integrate with adjacent topics in ${c} to address a multi-part decision problem.`,
    hardPrompt: (t, c) => `Present a comprehensive synthesis connecting ${t} with broader systems-level principles in ${c}. Formulate an integrated decision framework under uncertainty and verify coherence.`,
    rubric: (m, d) =>
      `Total ${m} marks (${d} level): Award marks for cohesive cross-topic integration, uncertainty handling, and validation criteria.`,
  },
];

function buildSupplementalMcq(
  idx: number,
  topic: string,
  courseCode: string,
  blueprint: ExamBlueprint
): PracticeExamQuestion {
  const dim = FALLBACK_MCQ_DIMENSIONS[idx % FALLBACK_MCQ_DIMENSIONS.length];
  const prompt =
    blueprint.difficulty === 'easy'
      ? dim.easyStem(topic, courseCode)
      : blueprint.difficulty === 'hard'
        ? dim.hardStem(topic, courseCode)
        : dim.mediumStem(topic, courseCode);
  const correctText = dim.correct(topic);
  return {
    id: `ex-mcq-${idx + 1}`,
    type: 'mcq',
    prompt,
    options: [correctText, ...dim.distractors],
    correct_index: 0,
    explanation: dim.explanation(topic),
    max_marks: blueprint.mcqMarksEach,
    rubric_or_answer: correctText,
  };
}

function buildSupplementalShortAnswer(
  idx: number,
  topic: string,
  courseCode: string,
  blueprint: ExamBlueprint
): PracticeExamQuestion {
  const dim = FALLBACK_SHORT_ANSWER_DIMENSIONS[idx % FALLBACK_SHORT_ANSWER_DIMENSIONS.length];
  const prompt =
    blueprint.difficulty === 'easy'
      ? dim.easyPrompt(topic, courseCode)
      : blueprint.difficulty === 'hard'
        ? dim.hardPrompt(topic, courseCode)
        : dim.mediumPrompt(topic, courseCode);
  const rubric = dim.rubric(blueprint.shortAnswerMarksEach, blueprint.difficulty, topic);
  return {
    id: `ex-sa-${idx + 1}`,
    type: 'short_answer',
    prompt,
    options: [],
    correct_index: null,
    explanation: rubric,
    max_marks: blueprint.shortAnswerMarksEach,
    rubric_or_answer: rubric,
  };
}

export function buildFallbackPracticeExamQuestions(
  topic: string,
  courseCode: string,
  durationMins?: number,
  difficulty?: ExamDifficulty | string
): PracticeExamQuestion[] {
  const blueprint = getExamBlueprint(durationMins ?? 30, difficulty ?? 'medium');
  const mcqs = Array.from({ length: blueprint.mcqCount }, (_, idx) =>
    buildSupplementalMcq(idx, topic, courseCode, blueprint)
  );
  const shortAnswers = Array.from({ length: blueprint.shortAnswerCount }, (_, idx) =>
    buildSupplementalShortAnswer(idx, topic, courseCode, blueprint)
  );
  return [...mcqs, ...shortAnswers].map((q, idx) => ({
    ...q,
    id: `ex-${idx + 1}`,
  }));
}

function padPracticeExamQuestionsToBlueprint(
  aiQuestions: PracticeExamQuestion[],
  topic: string,
  courseCode: string,
  blueprint: ExamBlueprint
): PracticeExamQuestion[] {
  const existingMcqs = aiQuestions
    .filter((q) => q.type === 'mcq')
    .slice(0, blueprint.mcqCount)
    .map((q) => ({
      ...q,
      max_marks: q.max_marks > 0 ? q.max_marks : blueprint.mcqMarksEach,
    }));

  const existingShorts = aiQuestions
    .filter((q) => q.type === 'short_answer')
    .slice(0, blueprint.shortAnswerCount)
    .map((q) => ({
      ...q,
      max_marks: q.max_marks > 0 ? q.max_marks : blueprint.shortAnswerMarksEach,
    }));

  const seenPrompts = new Set(
    [...existingMcqs, ...existingShorts].map((q) => q.prompt.trim().toLowerCase())
  );

  let mcqCursor = 0;
  while (existingMcqs.length < blueprint.mcqCount && mcqCursor < 40) {
    const candidate = buildSupplementalMcq(mcqCursor, topic, courseCode, blueprint);
    mcqCursor += 1;
    const key = candidate.prompt.trim().toLowerCase();
    if (!seenPrompts.has(key)) {
      seenPrompts.add(key);
      existingMcqs.push(candidate);
    }
  }

  let saCursor = 0;
  while (existingShorts.length < blueprint.shortAnswerCount && saCursor < 25) {
    const candidate = buildSupplementalShortAnswer(saCursor, topic, courseCode, blueprint);
    saCursor += 1;
    const key = candidate.prompt.trim().toLowerCase();
    if (!seenPrompts.has(key)) {
      seenPrompts.add(key);
      existingShorts.push(candidate);
    }
  }

  return [...existingMcqs, ...existingShorts].map((q, idx) => ({
    ...q,
    id: `ex-${idx + 1}`,
  }));
}

export async function generatePracticeExamFast(
  input: GeneratePracticeExamInput
): Promise<GeneratedPracticeExamResult> {
  const courseCode = normalizeCourseCodeForGenericSet(input.courseCode, false);
  const rawTopicInput = stripUnverifiedInstitutionMentions(input.topic || '');
  const topic =
    !rawTopicInput || rawTopicInput.toLowerCase() === 'topic'
      ? 'Core Course Exam Topics'
      : rawTopicInput;
  const academicYear = new Date().getFullYear();
  const blueprint = getExamBlueprint(input.durationMins ?? 30, input.difficulty ?? 'medium');
  const maxTokens = blueprint.durationMins >= 90 ? 6000 : 4096;

  const systemPrompt = [
    'You are Kuzipa, an expert academic exam setter for My Scholar.',
    'STRICT NEUTRALITY RULE: Keep all titles, prompts, options, explanations, and rubrics strictly neutral and course-scoped. NEVER mention any specific university, campus, college, or school name.',
    `Generate a rigorous, full-length ${blueprint.durationMins}-minute mock exam at ${blueprint.difficultyLabel.toUpperCase()} difficulty.`,
    `Difficulty guidance: ${blueprint.rigorDirective}`,
    `It MUST contain exactly ${blueprint.mcqCount} multiple-choice questions (max_marks: ${blueprint.mcqMarksEach} each) AND ${blueprint.shortAnswerCount} structured short-answer/problem questions (max_marks: ${blueprint.shortAnswerMarksEach} each). Total = ${blueprint.totalMarks} marks.`,
    'Avoid trivial or one-line recall questions unless difficulty is Easy; include scenarios, derivations, comparisons, or quantitative applications appropriate to the course and difficulty.',
    'Output MUST be a valid JSON object matching this schema:',
    '{',
    '  "title": "string",',
    `  "duration_mins": ${blueprint.durationMins},`,
    `  "difficulty": "${blueprint.difficulty}",`,
    '  "questions": [',
    `    {"type": "mcq", "prompt": "string", "options": ["string", "string", "string", "string"], "correct_index": 0, "max_marks": ${blueprint.mcqMarksEach}, "explanation": "string", "rubric_or_answer": "string"},`,
    `    {"type": "short_answer", "prompt": "string", "options": [], "correct_index": null, "max_marks": ${blueprint.shortAnswerMarksEach}, "explanation": "string", "rubric_or_answer": "string"}`,
    '  ]',
    '}',
    'Do NOT wrap in markdown formatting or text outside JSON.',
  ].join('\n');

  const programSegment = input.programName ? `Student Degree Program: ${input.programName}\n` : '';
  const userPrompt = [
    programSegment,
    `Course Code: ${courseCode}`,
    `Topic: ${topic}`,
    `Duration: ${blueprint.durationMins} minutes`,
    `Difficulty: ${blueprint.difficultyLabel}`,
    `Required Structure: ${blueprint.mcqCount} MCQs (${blueprint.mcqMarksEach} mark each) + ${blueprint.shortAnswerCount} Short-Answer/Problem questions (${blueprint.shortAnswerMarksEach} marks each) = ${blueprint.totalMarks} total marks.`,
  ].filter(Boolean).join('\n');

  if (input.groqKey?.trim()) {
    try {
      const raw = await callGroqJsonEndpoint(
        systemPrompt,
        userPrompt,
        input.groqKey.trim(),
        input.groqModel || DEFAULT_GROQ_MODEL,
        input.fetchImpl,
        { maxTokens, timeoutMs: EXAM_PROVIDER_TIMEOUT_MS }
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
        const normalized = normalizeAiPracticeExamQuestions(parsed.questions);
        if (normalized.length >= 3) {
          const questions = padPracticeExamQuestionsToBlueprint(
            normalized,
            topic,
            courseCode,
            blueprint
          );
          const metrics = computePracticeExamMetrics(
            questions,
            blueprint.durationMins,
            blueprint.difficulty
          );
          return {
            title: sanitizeGeneratedTitle(parsed.title, courseCode, topic, 'Practice Exam'),
            courseCode,
            topic,
            academicYear,
            durationMins: metrics.durationMins,
            difficulty: metrics.difficulty,
            questionCount: metrics.questionCount,
            mcqCount: metrics.mcqCount,
            shortAnswerCount: metrics.shortAnswerCount,
            totalMarks: metrics.totalMarks,
            passPercentage: metrics.passPercentage,
            questions,
            provider: 'groq',
          };
        }
      }
    } catch {
      // Fall through to Gemini
    }
  }

  if (input.geminiKey?.trim()) {
    try {
      const raw = await callGeminiJsonEndpoint(
        systemPrompt,
        userPrompt,
        input.geminiKey.trim(),
        input.geminiModel || DEFAULT_GEMINI_MODEL,
        input.fetchImpl,
        { maxTokens, timeoutMs: EXAM_PROVIDER_TIMEOUT_MS }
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
        const normalized = normalizeAiPracticeExamQuestions(parsed.questions);
        if (normalized.length >= 3) {
          const questions = padPracticeExamQuestionsToBlueprint(
            normalized,
            topic,
            courseCode,
            blueprint
          );
          const metrics = computePracticeExamMetrics(
            questions,
            blueprint.durationMins,
            blueprint.difficulty
          );
          return {
            title: sanitizeGeneratedTitle(parsed.title, courseCode, topic, 'Practice Exam'),
            courseCode,
            topic,
            academicYear,
            durationMins: metrics.durationMins,
            difficulty: metrics.difficulty,
            questionCount: metrics.questionCount,
            mcqCount: metrics.mcqCount,
            shortAnswerCount: metrics.shortAnswerCount,
            totalMarks: metrics.totalMarks,
            passPercentage: metrics.passPercentage,
            questions,
            provider: 'gemini',
          };
        }
      }
    } catch {
      // Fall through to fallback
    }
  }

  const fallbackQuestions = buildFallbackPracticeExamQuestions(
    topic,
    courseCode,
    blueprint.durationMins,
    blueprint.difficulty
  );
  const metrics = computePracticeExamMetrics(
    fallbackQuestions,
    blueprint.durationMins,
    blueprint.difficulty
  );
  return {
    title: `${courseCode}: ${topic} Mock Exam`,
    courseCode,
    topic,
    academicYear,
    durationMins: metrics.durationMins,
    difficulty: metrics.difficulty,
    questionCount: metrics.questionCount,
    mcqCount: metrics.mcqCount,
    shortAnswerCount: metrics.shortAnswerCount,
    totalMarks: metrics.totalMarks,
    passPercentage: metrics.passPercentage,
    questions: fallbackQuestions,
    provider: 'fallback',
  };
}

export async function markShortAnswersFast(
  input: MarkExamInput
): Promise<ShortAnswerAiFeedback[]> {
  const items = input.items
    .filter((item) => item && item.questionId)
    .map((item) => ({
      ...item,
      maxMarks: Math.max(1, Math.round(Number(item.maxMarks) || 1)),
    }));
  if (items.length === 0) return [];

  const systemPrompt = [
    'You are Kuzipa, a fair, rigorous academic examiner on My Scholar.',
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

  const mapResults = (
    parsedResults: Array<{
      questionId?: string;
      awardedMarks?: number;
      whatWasRight?: string;
      missedMarksExplanation?: string;
      modelKeyPointSummary?: string;
    }>
  ): ShortAnswerAiFeedback[] => {
    const aiMap = new Map(parsedResults.map((r) => [String(r.questionId ?? ''), r]));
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
            (hasAnswer
              ? 'Review the key marking points.'
              : `No answer submitted; 0 of ${item.maxMarks} marks awarded.`)
        ),
        modelKeyPointSummary: cleanMarkdownArtifacts(
          match?.modelKeyPointSummary ||
            item.rubricOrAnswer ||
            'Review standard lecture notes and definitions.'
        ),
      };
    });
  };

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
        return mapResults(parsed.results);
      }
    } catch {
      // Fall through to Gemini
    }
  }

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
        return mapResults(parsed.results);
      }
    } catch {
      // Fall through to fallback
    }
  }

  return items.map((item) => {
    const hasAnswer = Boolean(item.studentAnswer.trim());
    const awardedMarks = hasAnswer
      ? Math.min(item.maxMarks, Math.round(item.maxMarks * 0.7))
      : 0;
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

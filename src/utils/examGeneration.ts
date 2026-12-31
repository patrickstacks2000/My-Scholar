import {
  computePracticeExamMetrics,
  computeQuizletMetrics,
  getExamBlueprint,
  hasMultiPartSubQuestions,
  normalizeCourseCodeForGenericSet,
  stripUnverifiedInstitutionMentions,
  validateExamMatchesBlueprint,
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
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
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

function splitThreeParts(totalMarks: number): [number, number, number] {
  const safe = Math.max(10, Math.min(15, Math.round(totalMarks)));
  if (safe === 15) return [4, 6, 5];
  if (safe === 14) return [4, 5, 5];
  if (safe === 13) return [4, 5, 4];
  if (safe === 12) return [3, 5, 4];
  if (safe === 11) return [3, 4, 4];
  return [3, 4, 3]; // 10 marks
}

const FALLBACK_SHORT_ANSWER_DIMENSIONS: Array<{
  easyPrompt: (t: string, c: string, m: number) => string;
  mediumPrompt: (t: string, c: string, m: number) => string;
  hardPrompt: (t: string, c: string, m: number) => string;
  rubric: (marks: number, difficulty: ExamDifficulty, t: string) => string;
}> = [
  {
    easyPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Case Scenario — Foundations of ${t} (${c}): A regional enterprise in Lusaka is training junior analysts to apply "${t}" during quarterly reporting reviews.\n(a) Define "${t}" clearly and identify two foundational assumptions required for valid application. [${p1} marks]\n(b) Explain step by step how an analyst should apply "${t}" to a routine Zambian operational dataset, noting the key inputs and outputs. [${p2} marks]\n(c) Discuss one limitation analysts face when baseline assumptions break down and suggest a practical mitigation step. [${p3} marks]`;
    },
    mediumPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Applied Case Study — Theoretical Framework of ${t} (${c}): A Zambian advisory team is evaluating two competing quarterly forecasts built on "${t}" amid volatile fuel prices and supply delays.\n(a) Outline the core theoretical mechanism of "${t}" and state three prerequisite conditions required for reliable conclusions. [${p1} marks]\n(b) Analyze how violating one major prerequisite distorts the team's findings and quantify or trace the direction of bias. [${p2} marks]\n(c) Recommend a concrete verification workflow the team should adopt before presenting results to executive stakeholders. [${p3} marks]`;
    },
    hardPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Critical Evaluation — Boundary Conditions of ${t} (${c}): Following a sharp external price and logistics shock across the Copperbelt and Lusaka corridors, a standard "${t}" model returned anomalous policy recommendations.\n(a) Derive or formally articulate the governing principles of "${t}" and specify all essential boundary conditions. [${p1} marks]\n(b) Critically evaluate how regime shifts invalidate primary assumptions and produce systematic specification or forecast error. [${p2} marks]\n(c) Propose a robust reformulated analytical protocol that restores decision reliability under severe uncertainty. [${p3} marks]`;
    },
    rubric: (m, d, t) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Total ${m} marks (${d} level): Part (a) [${p1}m]: Accurate definition and explicit assumptions of ${t}. Part (b) [${p2}m]: Structured step-by-step trace/impact analysis grounded in the scenario. Part (c) [${p3}m]: Justified mitigation/verification protocol addressing failure modes.`;
    },
  },
  {
    easyPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Practical Workflow — Applying ${t} (${c}): A mid-sized agribusiness serving Southern African markets wants to standardize its workflow for "${t}".\n(a) Identify the primary input variables and baseline data sources required to begin the process. [${p1} marks]\n(b) Describe a structured, sequential method for executing "${t}" from problem setup to final interpretation. [${p2} marks]\n(c) State two quality-control checks the manager must verify before signing off on the final output. [${p3} marks]`;
    },
    mediumPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Structured Problem — End-to-End Resolution in ${t} (${c}): A municipal service utility in Zambia faces rising demand, constrained budget allocation, and incomplete historical records while applying "${t}".\n(a) Formulate the decision problem formally by specifying objectives, measurable indicators, and binding constraints. [${p1} marks]\n(b) Execute a step-by-step analytical workflow demonstrating how conflicting constraints should be balanced and tested. [${p2} marks]\n(c) Design a post-implementation audit check to detect drift, missing data bias, or miscalibrated assumptions. [${p3} marks]`;
    },
    hardPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Multi-Constraint Case — High-Stakes Application of ${t} (${c}): A cross-border logistics consortium operating along the Lusaka–Dar es Salaam corridor must deploy "${t}" under capital rationing and seasonal volatility.\n(a) Construct a complete analytical specification detailing state variables, structural constraints, and identification criteria. [${p1} marks]\n(b) Execute a rigorous comparative trade-off analysis showing how binding constraints alter optimal decisions across scenarios. [${p2} marks]\n(c) Defend your final recommendation with explicit stress tests, sensitivity thresholds, and governance controls. [${p3} marks]`;
    },
    rubric: (m, d) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Total ${m} marks (${d} level): Part (a) [${p1}m]: Clear formulation, variables, and constraints. Part (b) [${p2}m]: Rigorous step-by-step execution and trade-off reasoning. Part (c) [${p3}m]: Concrete validation checks and governance controls.`;
    },
  },
  {
    easyPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Comparative Brief — Two Approaches to ${t} (${c}): A district planning office must choose between two standard approaches used within "${t}".\n(a) Describe Approach 1 and Approach 2 clearly, highlighting the core mechanism of each. [${p1} marks]\n(b) Compare their strengths and operational limitations with respect to cost, accuracy, and data requirements. [${p2} marks]\n(c) Recommend which approach fits a resource-constrained Zambian organization better and justify your choice. [${p3} marks]`;
    },
    mediumPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Method Comparison — ${t} Under Data Constraints (${c}): An analyst team preparing a policy memo compares a simplified baseline method against an advanced method for "${t}".\n(a) Contrast the underlying assumptions and diagnostic requirements of both methods. [${p1} marks]\n(b) Evaluate how each method performs when sample records are noisy, uneven, or partially missing. [${p2} marks]\n(c) Propose clear selection rules explaining when management should switch from the baseline to the advanced method. [${p3} marks]`;
    },
    hardPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Advanced Methodological Critique — Competing Frameworks in ${t} (${c}): Researchers across Southern Africa debate whether parametric/structured models or flexible/adaptive methods yield superior inference for "${t}".\n(a) Compare bias-variance, robustness, and interpretability trade-offs across the two frameworks formally. [${p1} marks]\n(b) Analyze concrete failure modes of each approach under structural breaks, extreme outliers, and small sample sizes. [${p2} marks]\n(c) Design a hybrid validation benchmark that objectively selects or combines methods before policy deployment. [${p3} marks]`;
    },
    rubric: (m, d) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Total ${m} marks (${d} level): Part (a) [${p1}m]: Accurate conceptual distinction of both approaches. Part (b) [${p2}m]: Balanced technical evaluation across accuracy, noise, and failure modes. Part (c) [${p3}m]: Defensible selection criteria tailored to the scenario.`;
    },
  },
  {
    easyPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Diagnostic Audit — Troubleshooting ${t} (${c}): A trainee submitted a report applying "${t}" whose conclusions contradicted observed field records.\n(a) Identify two common mistakes trainees commit when preparing inputs or assumptions for "${t}". [${p1} marks]\n(b) Walk through a clear step-by-step check to locate whether the error came from inputs, calculations, or interpretation. [${p2} marks]\n(c) Explain how correcting these errors improves the credibility and decision value of the final report. [${p3} marks]`;
    },
    mediumPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Error Investigation — Anomalous Results in ${t} (${c}): A commercial team in Ndola discovered that its "${t}" projections consistently diverged from actual monthly performance despite error-free arithmetic.\n(a) Distinguish between input measurement error, omitted-variable confounding, and specification error in this context. [${p1} marks]\n(b) Outline a systematic 4-step diagnostic audit to isolate the dominant source of divergence. [${p2} marks]\n(c) Specify two corrective adjustments and explain how you would test whether the revised output is reliable. [${p3} marks]`;
    },
    hardPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Forensic Review — Structural Breakdown in ${t} (${c}): Despite passing basic internal sign-offs, a high-stakes "${t}" analysis triggered costly misallocation across regional branches.\n(a) Formulate a rigorous taxonomy of latent failure mechanisms (boundary violations, endogeneity, aggregation bias, or lag mismatch). [${p1} marks]\n(b) Design three falsifiable diagnostic tests capable of separating these competing explanations empirically. [${p2} marks]\n(c) Draft an institutional governance reform ensuring independent replication and pre-specified sensitivity reporting. [${p3} marks]`;
    },
    rubric: (m, d) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Total ${m} marks (${d} level): Part (a) [${p1}m]: Accurate error taxonomy tied to the scenario. Part (b) [${p2}m]: Systematic diagnostic or falsifiable isolation tests. Part (c) [${p3}m]: Actionable corrective controls and validation standard.`;
    },
  },
  {
    easyPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Policy & Impact Brief — Role of ${t} in ${c}: Local decision-makers frequently rely on "${t}" when setting operational budgets and service targets.\n(a) Summarize why "${t}" is foundational to sound decision-making in ${c}. [${p1} marks]\n(b) Explain two practical Zambian or regional contexts where applying "${t}" changes real outcomes. [${p2} marks]\n(c) Discuss one trade-off or stakeholder risk that leaders must weigh before implementing recommendations. [${p3} marks]`;
    },
    mediumPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Shock Analysis — Policy Sensitivity Under ${t} (${c}): Suppose an unexpected shift in borrowing costs, import prices, or regulatory compliance standards hits institutions relying on "${t}".\n(a) Trace the immediate short-run transmission channels linking the external shock to core indicators in ${c}. [${p1} marks]\n(b) Contrast short-run rigidities with medium-run adjustment mechanisms and explain how equilibrium shifts. [${p2} marks]\n(c) Evaluate two targeted policy responses highlighting distributional impacts and fiscal or operational constraints. [${p3} marks]`;
    },
    hardPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Dynamic Policy Assessment — Stabilization & ${t} (${c}): Following twin domestic and external shocks in a developing regional economy, policymakers must balance short-term stabilization against long-term structural resilience using "${t}".\n(a) Analyze dynamic adjustment paths, feedback lags, and expectation effects triggered by the dual shock. [${p1} marks]\n(b) Evaluate competing policy packages across efficiency, equity, sustainability, and implementation feasibility. [${p2} marks]\n(c) Synthesize a sequenced policy roadmap with measurable monitoring triggers and contingency exits. [${p3} marks]`;
    },
    rubric: (m, d) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Total ${m} marks (${d} level): Part (a) [${p1}m]: Clear causal/transmission mechanism. Part (b) [${p2}m]: Horizon or multi-criteria comparative analysis. Part (c) [${p3}m]: Sequenced, realistic policy recommendation with safeguards.`;
    },
  },
  {
    easyPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Resource Allocation — Inputs & Outputs in ${t} (${c}): A growing cooperative must decide how to allocate limited staff time and working capital using "${t}".\n(a) Define the key input-output relationships and measurable performance metrics involved. [${p1} marks]\n(b) Explain how rising costs or bottlenecks affect marginal gains as activity expands. [${p2} marks]\n(c) Recommend two practical steps the cooperative can take to improve efficiency without sacrificing quality. [${p3} marks]`;
    },
    mediumPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Optimization & Constraints — Applied ${t} (${c}): A healthcare or retail distribution network across Zambian provinces faces tight vehicle capacity, fluctuating demand, and working-capital limits.\n(a) Identify which constraints are binding versus slack and explain the operational implications of each. [${p1} marks]\n(b) Apply marginal reasoning under "${t}" to show how resources should be reallocated to raise net benefit. [${p2} marks]\n(c) Evaluate how sensitivity in one unit cost or demand parameter could reverse the optimal allocation. [${p3} marks]`;
    },
    hardPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Strategic Optimization — Multi-Period Allocation in ${t} (${c}): A national infrastructure or enterprise program must allocate multi-year capital using "${t}" under binding debt/budget ceilings and uncertain returns.\n(a) Formulate the marginal optimality conditions and explain the economic/analytical interpretation of shadow values on binding constraints. [${p1} marks]\n(b) Analyze how intertemporal trade-offs and compounding uncertainty reshape project ranking and timing. [${p2} marks]\n(c) Propose a disciplined capital-gating and risk-hedging strategy that protects long-run solvency. [${p3} marks]`;
    },
    rubric: (m, d) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Total ${m} marks (${d} level): Part (a) [${p1}m]: Accurate specification of binding/slack constraints and metrics. Part (b) [${p2}m]: Rigorous marginal trade-off or shadow-value analysis. Part (c) [${p3}m]: Sensitivity-aware strategic recommendation.`;
    },
  },
  {
    easyPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Ethics, Data Quality & Governance in ${t} (${c}): An analyst team compiles survey and transaction records to produce a stakeholder briefing based on "${t}".\n(a) State two data-quality or ethical safeguards required before publishing findings. [${p1} marks]\n(b) Explain how incomplete or biased records distort practical conclusions under "${t}". [${p2} marks]\n(c) Propose a simple documentation standard that lets an independent reviewer audit the briefing. [${p3} marks]`;
    },
    mediumPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Governance Case — Biased Records & ${t} (${c}): A regional fintech or public agency notices that certain rural customer segments are underrepresented in its "${t}" dataset.\n(a) Diagnose how underrepresentation, measurement noise, and selective exclusions introduce systematic bias. [${p1} marks]\n(b) Assess the equity, regulatory, and operational risks of deploying decisions built on unadjusted outputs. [${p2} marks]\n(c) Design a practical remediation plan covering data collection, bias testing, and transparent disclosure. [${p3} marks]`;
    },
    hardPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Accountability & Robustness — High-Stakes ${t} (${c}): An audit committee reviews an automated or policy-critical "${t}" framework after post-hoc record exclusions materially altered headline metrics.\n(a) Critically examine how omitted confounders, measurement attenuation, and selective reporting compromise validity. [${p1} marks]\n(b) Formulate three pre-specified audit and reproducibility controls to prevent manipulation or hidden overfitting. [${p2} marks]\n(c) Construct an accountability charter specifying escalation thresholds, independent review, and stakeholder redress. [${p3} marks]`;
    },
    rubric: (m, d) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Total ${m} marks (${d} level): Part (a) [${p1}m]: Accurate diagnosis of bias/distortion mechanisms. Part (b) [${p2}m]: Concrete risk assessment and controls. Part (c) [${p3}m]: Actionable governance and disclosure framework.`;
    },
  },
  {
    easyPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Cross-Topic Synthesis — Connecting ${t} Across ${c}: Real-world university examinations combine concepts across multiple syllabus units rather than testing isolated definitions.\n(a) Explain how "${t}" links directly to two other foundational topics in ${c}. [${p1} marks]\n(b) Walk through a concise example showing why solving the problem requires combining those topics. [${p2} marks]\n(c) Summarize three key exam checkpoints students should verify when tackling integrated questions. [${p3} marks]`;
    },
    mediumPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Integrated Case — Multi-Unit Application of ${t} (${c}): A cross-functional taskforce must integrate "${t}" with adjacent analytical tools from ${c} to evaluate a proposed expansion across Zambia.\n(a) Map the shared variables, assumptions, and dependencies connecting "${t}" to complementary topics in ${c}. [${p1} marks]\n(b) Formulate a cohesive multi-stage analytical plan demonstrating how outputs from one stage feed the next. [${p2} marks]\n(c) Identify where conflicting assumptions across modules could invalidate conclusions and how to reconcile them. [${p3} marks]`;
    },
    hardPrompt: (t, c, m) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Capstone Synthesis — Systems-Level Decision Framework in ${t} (${c}): Senior decision-makers require an integrated systems evaluation linking "${t}" with broader institutional, financial, and risk frameworks across ${c}.\n(a) Synthesize an overarching conceptual architecture connecting core mechanisms and interdependencies across topics. [${p1} marks]\n(b) Demonstrate how uncertainty propagation across linked modules changes optimal strategic choices. [${p2} marks]\n(c) Establish rigorous coherence checks, falsification criteria, and monitoring KPIs for ongoing governance. [${p3} marks]`;
    },
    rubric: (m, d) => {
      const [p1, p2, p3] = splitThreeParts(m);
      return `Total ${m} marks (${d} level): Part (a) [${p1}m]: Cohesive cross-topic conceptual mapping. Part (b) [${p2}m]: Integrated multi-stage reasoning and uncertainty analysis. Part (c) [${p3}m]: Reconciliation and validation criteria.`;
    },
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
  const dist = blueprint.shortAnswerMarksDistribution;
  const targetMarks = Math.max(
    10,
    Math.min(15, dist[idx % dist.length] ?? blueprint.shortAnswerMarksEach)
  );
  const prompt =
    blueprint.difficulty === 'easy'
      ? dim.easyPrompt(topic, courseCode, targetMarks)
      : blueprint.difficulty === 'hard'
        ? dim.hardPrompt(topic, courseCode, targetMarks)
        : dim.mediumPrompt(topic, courseCode, targetMarks);
  const rubric = dim.rubric(targetMarks, blueprint.difficulty, topic);
  return {
    id: `ex-sa-${idx + 1}`,
    type: 'short_answer',
    prompt,
    options: [],
    correct_index: null,
    explanation: rubric,
    max_marks: targetMarks,
    rubric_or_answer: rubric,
  };
}

function enrichShortAnswerToHeavySpec(
  q: PracticeExamQuestion,
  targetMarks: number,
  topic: string,
  courseCode: string,
  blueprint: ExamBlueprint
): PracticeExamQuestion {
  const safeMarks = Math.max(10, Math.min(15, targetMarks));
  const [p1, p2, p3] = splitThreeParts(safeMarks);
  if (hasMultiPartSubQuestions(q.prompt) && q.max_marks >= 10 && q.max_marks <= 15) {
    return { ...q, max_marks: safeMarks };
  }
  const basePrompt = q.prompt.trim().replace(/[?\s]+$/, '');
  const prompt = hasMultiPartSubQuestions(q.prompt)
    ? q.prompt.trim()
    : `${basePrompt} (${courseCode} — ${topic}).\n(a) State the core theory, definitions, and key assumptions relevant to this scenario. [${p1} marks]\n(b) Work through the analytical explanation, calculation, or case evidence systematically. [${p2} marks]\n(c) Evaluate practical implications, trade-offs, or limitations and justify your conclusion. [${p3} marks]`;
  const rubricBase = q.rubric_or_answer?.trim() || q.explanation?.trim() || `Core marking guide for ${topic}.`;
  const rubric =
    hasMultiPartSubQuestions(q.prompt) && /\[?\d+\s*m/i.test(rubricBase)
      ? rubricBase
      : `Total ${safeMarks} marks (${blueprint.difficulty} level): (a) [${p1}m] Core definition & assumptions. (b) [${p2}m] Structured application: ${rubricBase} (c) [${p3}m] Evaluation, trade-offs, and justified recommendation.`;
  return {
    ...q,
    prompt,
    max_marks: safeMarks,
    explanation: rubric,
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
      max_marks: blueprint.mcqMarksEach,
    }));

  const existingShorts = aiQuestions
    .filter((q) => q.type === 'short_answer')
    .slice(0, blueprint.shortAnswerCount)
    .map((q, idx) => {
      const targetMarks =
        blueprint.shortAnswerMarksDistribution[idx] ?? blueprint.shortAnswerMarksEach;
      return enrichShortAnswerToHeavySpec(q, targetMarks, topic, courseCode, blueprint);
    });

  const seenPrompts = new Set(
    [...existingMcqs, ...existingShorts].map((q) => q.prompt.trim().toLowerCase())
  );

  let mcqCursor = 0;
  while (existingMcqs.length < blueprint.mcqCount && mcqCursor < 80) {
    const candidate = buildSupplementalMcq(mcqCursor, topic, courseCode, blueprint);
    mcqCursor += 1;
    const key = candidate.prompt.trim().toLowerCase();
    if (!seenPrompts.has(key)) {
      seenPrompts.add(key);
      existingMcqs.push(candidate);
    }
  }

  let saCursor = existingShorts.length;
  let attempts = 0;
  while (existingShorts.length < blueprint.shortAnswerCount && attempts < 40) {
    const targetIdx = existingShorts.length;
    const candidate = buildSupplementalShortAnswer(saCursor, topic, courseCode, {
      ...blueprint,
      shortAnswerMarksDistribution: [
        blueprint.shortAnswerMarksDistribution[targetIdx] ?? blueprint.shortAnswerMarksEach,
      ],
    });
    saCursor += 1;
    attempts += 1;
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

type RawAiQuestion = {
  type?: string;
  prompt?: string;
  options?: string[];
  correct_index?: number | null;
  max_marks?: number;
  explanation?: string;
  rubric_or_answer?: string;
};

async function invokeProviderJson(
  provider: 'groq' | 'gemini',
  systemPrompt: string,
  userPrompt: string,
  input: GeneratePracticeExamInput,
  maxTokens: number
): Promise<string> {
  if (provider === 'groq') {
    return callGroqJsonEndpoint(
      systemPrompt,
      userPrompt,
      input.groqKey!.trim(),
      input.groqModel || DEFAULT_GROQ_MODEL,
      input.fetchImpl,
      { maxTokens, timeoutMs: EXAM_PROVIDER_TIMEOUT_MS }
    );
  }
  return callGeminiJsonEndpoint(
    systemPrompt,
    userPrompt,
    input.geminiKey!.trim(),
    input.geminiModel || DEFAULT_GEMINI_MODEL,
    input.fetchImpl,
    { maxTokens, timeoutMs: EXAM_PROVIDER_TIMEOUT_MS }
  );
}

async function generateExamWithProvider(
  provider: 'groq' | 'gemini',
  input: GeneratePracticeExamInput,
  courseCode: string,
  topic: string,
  blueprint: ExamBlueprint
): Promise<{ title?: string; questions: PracticeExamQuestion[] } | null> {
  const programSegment = input.programName ? `Student Degree Program: ${input.programName}\n` : '';
  const marksListStr = blueprint.shortAnswerMarksDistribution.join(', ');
  const useBatchedCalls = blueprint.mcqCount > 20 || blueprint.shortAnswerCount > 4;

  if (!useBatchedCalls) {
    const systemPrompt = [
      'You are Kuzipa, an expert university exam setter for My Scholar.',
      'STRICT NEUTRALITY RULE: Keep all titles, prompts, options, explanations, and rubrics strictly neutral and course-scoped. NEVER mention any specific university, campus, college, or school name.',
      `Generate a heavy university-style ${blueprint.durationMins}-minute exam at ${blueprint.difficultyLabel.toUpperCase()} difficulty.`,
      `Difficulty guidance: ${blueprint.rigorDirective}`,
      `Section A: EXACTLY ${blueprint.mcqCount} MCQs (max_marks: ${blueprint.mcqMarksEach} each, 4 crisp options).`,
      `Section B: EXACTLY ${blueprint.shortAnswerCount} bulky multi-part essays/case studies with marks distribution [${marksListStr}] (each strictly 10–15 marks).`,
      'EVERY Section B question MUST contain a rich scenario (naturally referencing Zambian/Southern African academic, economic, health, or business contexts where relevant) AND explicit sub-parts labeled (a), (b), (c) with mark tags like [4 marks], [5 marks], [5 marks] summing exactly to max_marks.',
      'Output MUST be a valid JSON object matching this schema:',
      '{',
      '  "title": "string",',
      `  "duration_mins": ${blueprint.durationMins},`,
      `  "difficulty": "${blueprint.difficulty}",`,
      '  "questions": [',
      `    {"type": "mcq", "prompt": "string", "options": ["string", "string", "string", "string"], "correct_index": 0, "max_marks": ${blueprint.mcqMarksEach}, "explanation": "string", "rubric_or_answer": "string"},`,
      '    {"type": "short_answer", "prompt": "Scenario...\\n(a) ... [4 marks]\\n(b) ... [5 marks]\\n(c) ... [5 marks]", "options": [], "correct_index": null, "max_marks": 14, "explanation": "Part-by-part marking guide", "rubric_or_answer": "Part-by-part marking guide"}',
      '  ]',
      '}',
      'Do NOT wrap in markdown formatting or text outside JSON.',
    ].join('\n');

    const userPrompt = [
      programSegment,
      `Course Code: ${courseCode}`,
      `Topic: ${topic}`,
      `Duration: ${blueprint.durationMins} minutes`,
      `Difficulty: ${blueprint.difficultyLabel}`,
      `Total Marks Target: ${blueprint.totalMarks} marks (${blueprint.mcqCount} MCQs + ${blueprint.shortAnswerCount} Section B questions with marks [${marksListStr}]).`,
    ]
      .filter(Boolean)
      .join('\n');

    const raw = await invokeProviderJson(provider, systemPrompt, userPrompt, input, 5000);
    const parsed = parseJsonFromAiResponse(raw) as {
      title?: string;
      questions?: RawAiQuestion[];
    } | null;

    if (!parsed || !Array.isArray(parsed.questions) || parsed.questions.length < 3) {
      return null;
    }
    const normalized = normalizeAiPracticeExamQuestions(parsed.questions);
    if (normalized.length < 3) return null;
    return { title: parsed.title, questions: normalized };
  }

  // Batched generation for large exams (60–180+ min) so JSON never truncates
  const collectedMcqs: PracticeExamQuestion[] = [];
  const collectedEssays: PracticeExamQuestion[] = [];
  let title: string | undefined;

  // Section A in batches of up to 20 MCQs
  const mcqBatchSize = 20;
  for (let start = 0; start < blueprint.mcqCount; start += mcqBatchSize) {
    const count = Math.min(mcqBatchSize, blueprint.mcqCount - start);
    const mcqSystem = [
      'You are Kuzipa, an expert university exam setter for My Scholar.',
      'NEVER mention any specific university, campus, college, or school name.',
      `Generate EXACTLY ${count} rigorous Section A MCQs (1 mark each) for a ${blueprint.durationMins}-minute ${blueprint.difficultyLabel} exam.`,
      'Return valid JSON: {"title": "string", "questions": [{"type": "mcq", "prompt": "string", "options": ["A","B","C","D"], "correct_index": 0, "max_marks": 1, "explanation": "string", "rubric_or_answer": "string"}]}',
    ].join('\n');
    const mcqUser = `${programSegment}Course Code: ${courseCode}\nTopic: ${topic}\nBatch: MCQs ${start + 1} to ${start + count} of ${blueprint.mcqCount}.\nDifficulty: ${blueprint.rigorDirective}`;
    try {
      const raw = await invokeProviderJson(provider, mcqSystem, mcqUser, input, 4096);
      const parsed = parseJsonFromAiResponse(raw) as {
        title?: string;
        questions?: RawAiQuestion[];
      } | null;
      if (parsed?.title && !title) title = parsed.title;
      if (parsed && Array.isArray(parsed.questions)) {
        const normalized = normalizeAiPracticeExamQuestions(parsed.questions).filter(
          (q) => q.type === 'mcq'
        );
        collectedMcqs.push(...normalized);
      }
    } catch {
      // Allow fallback padding for missed batch
    }
  }

  // Section B in batches of up to 3 bulky multi-part essays
  const essayBatchSize = 3;
  for (let start = 0; start < blueprint.shortAnswerCount; start += essayBatchSize) {
    const sliceMarks = blueprint.shortAnswerMarksDistribution.slice(start, start + essayBatchSize);
    const essaySystem = [
      'You are Kuzipa, an expert university exam setter for My Scholar.',
      'NEVER mention any specific university, campus, college, or school name.',
      `Generate EXACTLY ${sliceMarks.length} bulky Section B essay/case-study questions with exact mark values [${sliceMarks.join(', ')}].`,
      'EVERY question MUST present a realistic university scenario (Zambian/Southern African contexts where natural) with explicit (a), (b), (c) sub-parts and [x marks] tags summing EXACTLY to max_marks, plus a detailed part-by-part marking rubric.',
      'Return valid JSON: {"questions": [{"type": "short_answer", "prompt": "Scenario...\\n(a) ... [4 marks]\\n(b) ... [6 marks]\\n(c) ... [5 marks]", "options": [], "correct_index": null, "max_marks": 15, "explanation": "Rubric", "rubric_or_answer": "Rubric"}]}',
    ].join('\n');
    const essayUser = `${programSegment}Course Code: ${courseCode}\nTopic: ${topic}\nBatch: Section B Questions ${start + 1} to ${start + sliceMarks.length} of ${blueprint.shortAnswerCount}.\nMarks per question: [${sliceMarks.join(', ')}].\nDifficulty: ${blueprint.rigorDirective}`;
    try {
      const raw = await invokeProviderJson(provider, essaySystem, essayUser, input, 4096);
      const parsed = parseJsonFromAiResponse(raw) as {
        questions?: RawAiQuestion[];
      } | null;
      if (parsed && Array.isArray(parsed.questions)) {
        const normalized = normalizeAiPracticeExamQuestions(parsed.questions).filter(
          (q) => q.type === 'short_answer'
        );
        collectedEssays.push(...normalized);
      }
    } catch {
      // Allow fallback padding for missed batch
    }
  }

  if (collectedMcqs.length + collectedEssays.length < 3) return null;
  return { title, questions: [...collectedMcqs, ...collectedEssays] };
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

  const providers: Array<'groq' | 'gemini'> = [];
  if (input.groqKey?.trim()) providers.push('groq');
  if (input.geminiKey?.trim()) providers.push('gemini');

  for (const provider of providers) {
    try {
      const generated = await generateExamWithProvider(
        provider,
        input,
        courseCode,
        topic,
        blueprint
      );
      if (generated && generated.questions.length >= 3) {
        const questions = padPracticeExamQuestionsToBlueprint(
          generated.questions,
          topic,
          courseCode,
          blueprint
        );
        const validation = validateExamMatchesBlueprint(questions, blueprint);
        const finalQuestions = validation.valid
          ? questions
          : buildFallbackPracticeExamQuestions(
              topic,
              courseCode,
              blueprint.durationMins,
              blueprint.difficulty
            );
        const metrics = computePracticeExamMetrics(
          finalQuestions,
          blueprint.durationMins,
          blueprint.difficulty
        );
        return {
          title: sanitizeGeneratedTitle(generated.title, courseCode, topic, 'Practice Exam'),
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
          questions: finalQuestions,
          provider: validation.valid ? provider : 'fallback',
        };
      }
    } catch {
      // Fall through to next provider or fallback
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

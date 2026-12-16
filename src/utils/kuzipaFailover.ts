import type { GroundingSource } from './grounding.ts';

export const KUZIPA_PROVIDER_TIMEOUT_MS = 10_000;
export const KUZIPA_PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
export const KUZIPA_FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const KUZIPA_DEFAULT_GROQ_MODEL = 'llama-3.1-8b-instant';
export const KUZIPA_DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const KUZIPA_DEFAULT_OPENROUTER_MODEL = 'openai/gpt-4o-mini';

export type KuzipaProviderId = 'gemini' | 'groq' | 'openai' | 'openrouter';

export interface KuzipaChatMessageTurn {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface KuzipaImageInput {
  mimeType: string;
  base64Data: string;
}

export interface KuzipaProviderChainInput {
  systemInstruction: string;
  historyTurns: Array<{ role: 'user' | 'model'; text: string }>;
  userPrompt: string;
  imageAttachment?: KuzipaImageInput | null;
  useGoogleSearch?: boolean;
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
  perProviderTimeoutMs?: number;
  callGemini: (args: {
    apiKey: string;
    model: string;
    signal: AbortSignal;
    useGoogleSearch: boolean;
  }) => Promise<{
    text: string;
    groundingSources?: GroundingSource[];
    webSearchQueries?: string[];
  }>;
  fetchImpl?: typeof fetch;
}

export interface KuzipaProviderChainSuccess {
  reply: string;
  provider: KuzipaProviderId;
  model: string;
  providerLabel: string;
  fallbackUsed: boolean;
  groundingSources: GroundingSource[];
  webSearchQueries: string[];
}

export interface KuzipaProviderStatusSummary {
  configured: boolean;
  liveVoiceConfigured: boolean;
  providers: {
    gemini: boolean;
    groq: boolean;
    openai: boolean;
    openrouter: boolean;
  };
}

export interface OpenAiCompatibleTarget {
  provider: 'openai' | 'openrouter';
  apiKey: string;
  endpointUrl: string;
  model: string;
  extraHeaders: Record<string, string>;
}

export class AllKuzipaProvidersFailedError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  readonly attemptedProviders: string[];
  readonly lastError: unknown;

  constructor(
    message: string,
    options: {
      status: number;
      retryable: boolean;
      attemptedProviders: string[];
      lastError?: unknown;
    }
  ) {
    super(message);
    this.name = 'AllKuzipaProvidersFailedError';
    this.status = options.status;
    this.retryable = options.retryable;
    this.attemptedProviders = options.attemptedProviders;
    this.lastError = options.lastError;
  }
}

export function getKuzipaProviderStatus(
  env: Record<string, string | undefined> = process.env
): KuzipaProviderStatusSummary {
  const gemini = Boolean(env.GEMINI_API_KEY?.trim());
  const groq = Boolean(env.GROQ_API_KEY?.trim());
  const rawOpenAi = env.OPENAI_API_KEY?.trim() || '';
  const rawOpenRouter = env.OPENROUTER_API_KEY?.trim() || '';
  const openAiIsOpenRouter = rawOpenAi.startsWith('sk-or-');

  const openai = Boolean(rawOpenAi && !openAiIsOpenRouter);
  const openrouter = Boolean(rawOpenRouter || openAiIsOpenRouter);

  return {
    configured: gemini || groq || openai || openrouter,
    liveVoiceConfigured: gemini,
    providers: {
      gemini,
      groq,
      openai,
      openrouter,
    },
  };
}

export function resolveOpenAiCompatibleTarget(
  env: Record<string, string | undefined> = process.env
): OpenAiCompatibleTarget | null {
  const openAiKey = env.OPENAI_API_KEY?.trim() || '';
  const openRouterKey = env.OPENROUTER_API_KEY?.trim() || '';

  const useOpenRouter = Boolean(openRouterKey) || openAiKey.startsWith('sk-or-');
  const apiKey = useOpenRouter ? openRouterKey || openAiKey : openAiKey;
  if (!apiKey) return null;

  if (useOpenRouter) {
    const appUrl = env.APP_URL?.trim() || 'https://myscholar.app';
    return {
      provider: 'openrouter',
      apiKey,
      endpointUrl: 'https://openrouter.ai/api/v1/chat/completions',
      model: env.OPENROUTER_MODEL?.trim() || KUZIPA_DEFAULT_OPENROUTER_MODEL,
      extraHeaders: {
        'HTTP-Referer': appUrl,
        'X-Title': 'My Scholar - Kuzipa AI',
      },
    };
  }

  return {
    provider: 'openai',
    apiKey,
    endpointUrl: 'https://api.openai.com/v1/chat/completions',
    model: env.OPENAI_MODEL?.trim() || KUZIPA_DEFAULT_OPENAI_MODEL,
    extraHeaders: {},
  };
}

export function formatKuzipaProviderLabel(provider: KuzipaProviderId, model: string): string {
  switch (provider) {
    case 'gemini':
      return `Gemini · ${model}`;
    case 'groq':
      return `Groq · ${model}`;
    case 'openrouter':
      return `OpenRouter · ${model}`;
    case 'openai':
      return `OpenAI · ${model}`;
  }
}

function createLinkedTimeoutSignal(
  timeoutMs: number,
  outerSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const onOuterAbort = () => {
    controller.abort(
      outerSignal?.reason instanceof Error
        ? outerSignal.reason
        : new DOMException('Request cancelled.', 'AbortError')
    );
  };

  if (outerSignal) {
    if (outerSignal.aborted) {
      onOuterAbort();
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new DOMException(`Provider timed out after ${timeoutMs}ms`, 'TimeoutError')
    );
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (outerSignal) {
        outerSignal.removeEventListener('abort', onOuterAbort);
      }
    },
  };
}

function formatProviderFailureReason(err: unknown, timedOut: boolean): string {
  if (timedOut) return 'timeout';
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : null;
  if (status === 429) return 'rate-limited (429)';
  if (status === 401 || status === 403) return `auth error (${status})`;
  if (status !== null) return `HTTP ${status}`;
  return err instanceof Error ? err.message : String(err);
}

async function callOpenAiCompatibleChat(args: {
  endpointUrl: string;
  apiKey: string;
  model: string;
  extraHeaders?: Record<string, string>;
  systemInstruction: string;
  historyTurns: Array<{ role: 'user' | 'model'; text: string }>;
  userPrompt: string;
  imageAttachment?: KuzipaImageInput | null;
  allowVision: boolean;
  signal: AbortSignal;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: args.systemInstruction },
    ...args.historyTurns.slice(-4).map((turn) => ({
      role: turn.role === 'model' ? 'assistant' : 'user',
      content: turn.text.slice(0, 1200),
    })),
  ];

  if (args.imageAttachment && args.allowVision) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: args.userPrompt },
        {
          type: 'image_url',
          image_url: {
            url: `data:${args.imageAttachment.mimeType};base64,${args.imageAttachment.base64Data}`,
          },
        },
      ],
    });
  } else {
    const promptWithImageNotice = args.imageAttachment
      ? `${args.userPrompt}\n\n[Note: An image attachment was included, but this fallback text model cannot inspect pixels directly. Offer general guidance based on the prompt and suggest retrying if needed.]`
      : args.userPrompt;
    messages.push({
      role: 'user',
      content: promptWithImageNotice,
    });
  }

  const response = await args.fetchImpl(args.endpointUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${args.apiKey}`,
      ...(args.extraHeaders ?? {}),
    },
    body: JSON.stringify({
      model: args.model,
      messages,
      temperature: 0.4,
      max_tokens: 1200,
    }),
    signal: args.signal,
  });

  const rawBody = await response.text();
  if (!response.ok) {
    let providerMsg = rawBody.slice(0, 240);
    try {
      const errJson = JSON.parse(rawBody) as { error?: { message?: string }; message?: string };
      if (errJson?.error?.message) {
        providerMsg = errJson.error.message.slice(0, 240);
      } else if (errJson?.message) {
        providerMsg = errJson.message.slice(0, 240);
      }
    } catch {
      // keep raw snippet when non-JSON error body is returned
    }
    const err = new Error(`Provider HTTP ${response.status}: ${providerMsg}`) as Error & {
      status?: number;
    };
    err.status = response.status;
    throw err;
  }

  let parsed: {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  try {
    parsed = JSON.parse(rawBody) as typeof parsed;
  } catch {
    throw new Error('Provider returned invalid JSON.');
  }

  const content = parsed.choices?.[0]?.message?.content;
  const text =
    typeof content === 'string'
      ? content.trim()
      : Array.isArray(content)
        ? content
            .map((part) => (typeof part?.text === 'string' ? part.text : ''))
            .join('')
            .trim()
        : '';

  if (!text) {
    throw new Error('Provider returned an empty completion.');
  }
  return text;
}

export async function callKuzipaProviderChain(
  input: KuzipaProviderChainInput
): Promise<KuzipaProviderChainSuccess> {
  const env = input.env ?? process.env;
  const timeoutMs = input.perProviderTimeoutMs ?? KUZIPA_PROVIDER_TIMEOUT_MS;
  const fetchImpl = input.fetchImpl ?? fetch;

  const geminiKey = env.GEMINI_API_KEY?.trim() || '';
  const groqKey = env.GROQ_API_KEY?.trim() || '';
  const openAiTarget = resolveOpenAiCompatibleTarget(env);

  if (!geminiKey && !groqKey && !openAiTarget) {
    throw new AllKuzipaProvidersFailedError(
      'Kuzipa AI is not configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in server Secrets.',
      {
        status: 503,
        retryable: false,
        attemptedProviders: [],
      }
    );
  }

  const attemptedProviders: string[] = [];
  let lastError: unknown = null;

  // 1. Primary & secondary fast Gemini models
  if (geminiKey) {
    const geminiModels = [KUZIPA_PRIMARY_GEMINI_MODEL, KUZIPA_FALLBACK_GEMINI_MODEL];
    for (let i = 0; i < geminiModels.length; i += 1) {
      if (input.signal?.aborted) break;
      const model = geminiModels[i];
      attemptedProviders.push(`gemini:${model}`);
      const timer = createLinkedTimeoutSignal(timeoutMs, input.signal);
      try {
        const result = await input.callGemini({
          apiKey: geminiKey,
          model,
          signal: timer.signal,
          useGoogleSearch: Boolean(input.useGoogleSearch),
        });
        const cleanReply = (result.text ?? '').trim();
        if (!cleanReply) {
          throw new Error(`Empty response from ${model}`);
        }
        return {
          reply: cleanReply,
          provider: 'gemini',
          model,
          providerLabel: formatKuzipaProviderLabel('gemini', model),
          fallbackUsed: i > 0,
          groundingSources: result.groundingSources ?? [],
          webSearchQueries: result.webSearchQueries ?? [],
        };
      } catch (err) {
        lastError = err;
        if (input.signal?.aborted) break;
        const reason = formatProviderFailureReason(err, timer.didTimeout());
        console.info(`[kuzipa] Gemini (${model}) skipped (${reason}); trying next provider.`);
      } finally {
        timer.cleanup();
      }
    }
  }

  // 2. Groq fast fallback
  if (groqKey && !input.signal?.aborted) {
    const groqModel = env.GROQ_MODEL?.trim() || KUZIPA_DEFAULT_GROQ_MODEL;
    attemptedProviders.push(`groq:${groqModel}`);
    const timer = createLinkedTimeoutSignal(timeoutMs, input.signal);
    try {
      const reply = await callOpenAiCompatibleChat({
        endpointUrl: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: groqKey,
        model: groqModel,
        systemInstruction: input.systemInstruction,
        historyTurns: input.historyTurns,
        userPrompt: input.userPrompt,
        imageAttachment: input.imageAttachment,
        allowVision: false,
        signal: timer.signal,
        fetchImpl,
      });
      return {
        reply,
        provider: 'groq',
        model: groqModel,
        providerLabel: formatKuzipaProviderLabel('groq', groqModel),
        fallbackUsed: true,
        groundingSources: [],
        webSearchQueries: [],
      };
    } catch (err) {
      lastError = err;
      if (!input.signal?.aborted) {
        const reason = formatProviderFailureReason(err, timer.didTimeout());
        console.info(`[kuzipa] Groq (${groqModel}) skipped (${reason}); trying next provider.`);
      }
    } finally {
      timer.cleanup();
    }
  }

  // 3. OpenAI / OpenRouter final fallback
  if (openAiTarget && !input.signal?.aborted) {
    attemptedProviders.push(`${openAiTarget.provider}:${openAiTarget.model}`);
    const timer = createLinkedTimeoutSignal(timeoutMs, input.signal);
    try {
      const reply = await callOpenAiCompatibleChat({
        endpointUrl: openAiTarget.endpointUrl,
        apiKey: openAiTarget.apiKey,
        model: openAiTarget.model,
        extraHeaders: openAiTarget.extraHeaders,
        systemInstruction: input.systemInstruction,
        historyTurns: input.historyTurns,
        userPrompt: input.userPrompt,
        imageAttachment: input.imageAttachment,
        allowVision: true,
        signal: timer.signal,
        fetchImpl,
      });
      return {
        reply,
        provider: openAiTarget.provider,
        model: openAiTarget.model,
        providerLabel: formatKuzipaProviderLabel(openAiTarget.provider, openAiTarget.model),
        fallbackUsed: true,
        groundingSources: [],
        webSearchQueries: [],
      };
    } catch (err) {
      lastError = err;
      if (!input.signal?.aborted) {
        const reason = formatProviderFailureReason(err, timer.didTimeout());
        console.info(`[kuzipa] ${openAiTarget.provider} (${openAiTarget.model}) skipped (${reason}).`);
      }
    } finally {
      timer.cleanup();
    }
  }

  console.warn(
    `[kuzipa] All configured providers failed (${attemptedProviders.join(', ') || 'none'}).`
  );
  throw new AllKuzipaProvidersFailedError(
    'Kuzipa AI is temporarily unavailable across all configured providers. Please click Retry in a moment.',
    {
      status: 503,
      retryable: true,
      attemptedProviders,
      lastError,
    }
  );
}

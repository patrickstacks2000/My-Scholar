export const PRIMARY_SHORT_COURSE_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_SHORT_COURSE_MODEL = 'gemini-3.1-flash-lite';

export type GeminiErrorCode =
  | 'AI_BUSY'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'AUTH_ERROR'
  | 'MODEL_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export const KUZIPA_TIMEOUT_MS = 25_000;

export class AiServiceError extends Error {
  readonly status: number;
  readonly code: GeminiErrorCode;
  readonly retryable: boolean;

  constructor(
    message: string,
    options?: {
      status?: number;
      code?: GeminiErrorCode;
      retryable?: boolean;
    }
  ) {
    super(message);
    this.name = 'AiServiceError';
    this.status = options?.status ?? 500;
    this.code = options?.code ?? 'INTERNAL_ERROR';
    this.retryable = Boolean(options?.retryable);
  }
}

export interface ParsedGeminiErrorDetails {
  code?: number;
  statusText?: string;
  message: string;
  rawText: string;
}

export function extractGeminiErrorDetails(err: unknown): ParsedGeminiErrorDetails {
  const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : null;
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : errObj && typeof errObj.message === 'string'
          ? errObj.message
          : String(err ?? '');

  let numericCode: number | undefined =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.code === 'number'
        ? errObj.code
        : undefined;

  let statusText: string | undefined =
    typeof errObj?.statusText === 'string'
      ? errObj.statusText
      : typeof errObj?.status === 'string'
        ? errObj.status
        : undefined;

  let cleanMessage = rawMessage.trim();

  // Handle nested SDK error objects or JSON-stringified {"error":{"code":503,...}}
  const nestedErrorObj =
    errObj && typeof errObj.error === 'object' && errObj.error !== null
      ? (errObj.error as Record<string, unknown>)
      : null;

  if (nestedErrorObj) {
    if (typeof nestedErrorObj.code === 'number') numericCode = nestedErrorObj.code;
    if (typeof nestedErrorObj.status === 'string') statusText = nestedErrorObj.status;
    if (typeof nestedErrorObj.message === 'string' && nestedErrorObj.message.trim()) {
      cleanMessage = nestedErrorObj.message.trim();
    }
  }

  // Try parsing rawMessage if it contains JSON payload
  const jsonStart = rawMessage.indexOf('{');
  const jsonEnd = rawMessage.lastIndexOf('}');
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    const candidate = rawMessage.slice(jsonStart, jsonEnd + 1);
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      const inner =
        typeof parsed.error === 'object' && parsed.error !== null
          ? (parsed.error as Record<string, unknown>)
          : parsed;
      if (typeof inner.code === 'number') numericCode = inner.code;
      if (typeof inner.status === 'string') statusText = inner.status;
      if (typeof inner.message === 'string' && inner.message.trim()) {
        cleanMessage = inner.message.trim();
      }
    } catch {
      // Not valid JSON; keep rawMessage inspection
    }
  }

  return {
    code: numericCode,
    statusText,
    message: cleanMessage,
    rawText: rawMessage,
  };
}

export function isServiceUnavailable503(err: unknown): boolean {
  const details = extractGeminiErrorDetails(err);
  const combined = `${details.statusText ?? ''} ${details.message} ${details.rawText}`.toLowerCase();

  return (
    details.code === 503 ||
    combined.includes('503') ||
    combined.includes('unavailable') ||
    combined.includes('overloaded') ||
    combined.includes('high demand') ||
    combined.includes('service unavailable')
  );
}

export function isRateLimit429(err: unknown): boolean {
  const details = extractGeminiErrorDetails(err);
  const combined = `${details.statusText ?? ''} ${details.message} ${details.rawText}`.toLowerCase();

  return (
    details.code === 429 ||
    combined.includes('429') ||
    combined.includes('resource_exhausted') ||
    combined.includes('rate limit') ||
    combined.includes('too many requests') ||
    combined.includes('quota')
  );
}

export function isTimeoutOrAbortError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return true;
  }
  const details = extractGeminiErrorDetails(err);
  const combined = `${details.statusText ?? ''} ${details.message} ${details.rawText}`.toLowerCase();
  return (
    details.code === 504 ||
    combined.includes('abort') ||
    combined.includes('timed out') ||
    combined.includes('timeout')
  );
}

export function isQuotaExhaustedError(err: unknown): boolean {
  if (!isRateLimit429(err)) return false;
  const details = extractGeminiErrorDetails(err);
  const combined = `${details.message} ${details.rawText}`.toLowerCase();
  return (
    combined.includes('exceeded your current quota') ||
    combined.includes('check your plan and billing') ||
    combined.includes('billing')
  );
}

export function isTransientGeminiError(err: unknown): boolean {
  if (isTimeoutOrAbortError(err)) return false;
  return isServiceUnavailable503(err) || isRateLimit429(err);
}

export function looksLikeRawJsonPayload(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    return true;
  }
  return /\{\s*"error"\s*:/.test(trimmed) || /"status"\s*:\s*"UNAVAILABLE"/.test(trimmed);
}

export function sanitizeStudentFacingAiError(rawInput: unknown, statusHint?: number): string {
  const details =
    typeof rawInput === 'string'
      ? extractGeminiErrorDetails(rawInput)
      : extractGeminiErrorDetails(rawInput);

  const effectiveStatus = statusHint ?? details.code;

  if (effectiveStatus === 504 || isTimeoutOrAbortError(rawInput)) {
    return 'Kuzipa AI timed out after 25 seconds. Please try again with a shorter prompt or retry in a moment.';
  }

  if (effectiveStatus === 503 || isServiceUnavailable503(rawInput)) {
    return 'Kuzipa AI is temporarily busy due to high demand. Please wait a few seconds and click Try Again — your typed answer is still saved.';
  }

  if (effectiveStatus === 429 || isRateLimit429(rawInput)) {
    if (isQuotaExhaustedError(rawInput)) {
      return 'Gemini API quota has been reached for the current key. Please try again later or select a billing-enabled API key in Settings > Secrets.';
    }
    return 'AI service rate limit or quota reached right now. Please wait a moment and try again.';
  }

  if (effectiveStatus === 401) {
    return 'Your session has expired. Please sign in again to check your response.';
  }

  if (effectiveStatus === 403) {
    return 'Kuzipa AI is currently unavailable because the AI service configuration needs attention.';
  }

  const candidate = details.message.trim();
  if (!candidate || looksLikeRawJsonPayload(candidate) || looksLikeRawJsonPayload(details.rawText)) {
    return 'Kuzipa AI could not check your response right now. Please try again in a moment.';
  }

  return candidate;
}

export function classifyGeminiServerError(err: unknown): {
  status: number;
  code: GeminiErrorCode;
  retryable: boolean;
  message: string;
} {
  if (isTimeoutOrAbortError(err)) {
    return {
      status: 504,
      code: 'TIMEOUT',
      retryable: true,
      message:
        'Kuzipa AI took longer than 25 seconds to respond. Please try again.',
    };
  }

  if (isServiceUnavailable503(err)) {
    return {
      status: 503,
      code: 'AI_BUSY',
      retryable: true,
      message:
        'Kuzipa AI is temporarily busy due to high demand. Please wait a few seconds and try again.',
    };
  }

  if (isRateLimit429(err)) {
    if (isQuotaExhaustedError(err)) {
      return {
        status: 429,
        code: 'RATE_LIMITED',
        retryable: true,
        message:
          'Gemini API quota has been reached for the current key. Please try again later or select a billing-enabled API key in Settings > Secrets.',
      };
    }
    return {
      status: 429,
      code: 'RATE_LIMITED',
      retryable: true,
      message:
        'Kuzipa AI is experiencing high request volume right now. Please wait a moment and try again.',
    };
  }

  const details = extractGeminiErrorDetails(err);
  const lower = `${details.statusText ?? ''} ${details.message} ${details.rawText}`.toLowerCase();

  if (
    details.code === 403 ||
    details.code === 401 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('api key not valid')
  ) {
    return {
      status: 403,
      code: 'AUTH_ERROR',
      retryable: false,
      message:
        'Server AI credentials were rejected or lack permission. Please ask an administrator to check server configuration.',
    };
  }

  if (details.code === 404 || lower.includes('404') || lower.includes('not_found')) {
    return {
      status: 503,
      code: 'MODEL_UNAVAILABLE',
      retryable: true,
      message: 'Kuzipa AI model is temporarily unavailable. Please try again in a moment.',
    };
  }

  return {
    status: 500,
    code: 'INTERNAL_ERROR',
    retryable: false,
    message: sanitizeStudentFacingAiError(err, 500),
  };
}

export function isRetryableAiError(err: unknown): boolean {
  if (err instanceof AiServiceError) {
    return err.retryable || err.status === 503 || err.status === 429;
  }
  return isTransientGeminiError(err);
}

export function computeBackoffDelayMs(
  retryIndex: number,
  baseDelayMs = 1000,
  jitterMaxMs = 350,
  randomFn: () => number = Math.random
): number {
  const exponential = baseDelayMs * Math.pow(2, retryIndex);
  const clampedRandom = Math.max(0, Math.min(1, randomFn()));
  return Math.round(exponential + clampedRandom * jitterMaxMs);
}

export interface GeminiRetryOptions {
  primaryModel?: string;
  fallbackModel?: string;
  /** Number of retries on primaryModel after initial attempt (e.g. 2 => 3 total attempts on primary). */
  maxPrimaryRetries?: number;
  baseDelayMs?: number;
  jitterMaxMs?: number;
  abortSignal?: AbortSignal;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  onRetry?: (info: {
    attempt: number;
    model: string;
    delayMs: number;
    error: unknown;
    isFallback: boolean;
  }) => void;
}

export interface GeminiRetryResult<T> {
  result: T;
  modelUsed: string;
  attempts: number;
  usedFallback: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function callWithGeminiRetryAndFallback<T>(
  runner: (model: string, signal?: AbortSignal) => Promise<T>,
  options?: GeminiRetryOptions
): Promise<GeminiRetryResult<T>> {
  const primaryModel = options?.primaryModel ?? PRIMARY_SHORT_COURSE_MODEL;
  const fallbackModel = options?.fallbackModel ?? FALLBACK_SHORT_COURSE_MODEL;
  const maxPrimaryRetries = Math.max(0, options?.maxPrimaryRetries ?? 2);
  const baseDelayMs = options?.baseDelayMs ?? 1000;
  const jitterMaxMs = options?.jitterMaxMs ?? 350;
  const abortSignal = options?.abortSignal;
  const sleepFn = options?.sleepFn ?? defaultSleep;
  const randomFn = options?.randomFn ?? Math.random;

  let attempts = 0;
  let lastError: unknown;

  for (let i = 0; i <= maxPrimaryRetries; i++) {
    if (abortSignal?.aborted) {
      throw abortSignal.reason instanceof Error
        ? abortSignal.reason
        : new DOMException('Request timed out', 'AbortError');
    }
    attempts += 1;
    try {
      const result = await runner(primaryModel, abortSignal);
      return {
        result,
        modelUsed: primaryModel,
        attempts,
        usedFallback: false,
      };
    } catch (err) {
      lastError = err;
      if (abortSignal?.aborted || !isTransientGeminiError(err)) {
        throw err;
      }

      if (isQuotaExhaustedError(err)) {
        break;
      }

      if (i < maxPrimaryRetries) {
        const delayMs = computeBackoffDelayMs(i, baseDelayMs, jitterMaxMs, randomFn);
        options?.onRetry?.({
          attempt: attempts,
          model: primaryModel,
          delayMs,
          error: err,
          isFallback: false,
        });
        await sleepFn(delayMs);
      }
    }
  }

  // Primary exhausted with transient 503/429 error -> retry once with fallback Flash model
  if (
    !abortSignal?.aborted &&
    fallbackModel &&
    fallbackModel !== primaryModel &&
    isTransientGeminiError(lastError)
  ) {
    const delayMs = isQuotaExhaustedError(lastError)
      ? 0
      : computeBackoffDelayMs(0, Math.round(baseDelayMs * 0.5), jitterMaxMs, randomFn);
    options?.onRetry?.({
      attempt: attempts,
      model: fallbackModel,
      delayMs,
      error: lastError,
      isFallback: true,
    });
    if (delayMs > 0) {
      await sleepFn(delayMs);
    }
    if (abortSignal?.aborted) {
      throw abortSignal.reason instanceof Error
        ? abortSignal.reason
        : new DOMException('Request timed out', 'AbortError');
    }
    attempts += 1;
    const fallbackResult = await runner(fallbackModel, abortSignal);
    return {
      result: fallbackResult,
      modelUsed: fallbackModel,
      attempts,
      usedFallback: true,
    };
  }

  throw lastError;
}

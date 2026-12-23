const NETWORK_ERROR_PATTERN =
  /failed to fetch|networkerror|network request failed|load failed|err_network|fetch failed|timed out|abort/i;

export function isTimeoutFetchError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return true;
  const msg = String(e.message ?? '');
  return /timed out|timeout|aborted/i.test(msg);
}

export function isNetworkFetchError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return err instanceof TypeError || isTimeoutFetchError(err) || NETWORK_ERROR_PATTERN.test(msg);
}

export function sanitizeHttpErrorMessage(
  rawMessage: string,
  fallbackMessage = 'Request failed. Please try again.'
): string {
  const trimmed = String(rawMessage ?? '').trim();
  if (!trimmed) return fallbackMessage;

  const lower = trimmed.toLowerCase();
  if (
    lower.includes('error 413') ||
    lower.includes('request entity too large') ||
    lower.includes('request that was too large')
  ) {
    return 'Your session credentials or upload exceeded the server request size limit. Please sign in again or retry with a smaller file.';
  }

  if (lower.includes('<!doctype') || lower.includes('<html') || lower.includes('<body')) {
    const titleMatch = trimmed.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch?.[1]?.trim()) {
      const title = titleMatch[1].replace(/!+\d*$/g, '').trim();
      if (/413|too large/i.test(title)) {
        return 'Your session credentials or upload exceeded the server request size limit. Please sign in again or retry with a smaller file.';
      }
      return `${title}. Please try again.`;
    }
    return fallbackMessage;
  }

  return trimmed;
}

export function toFriendlyFetchError(err: unknown, fallbackMessage: string): Error {
  if (err instanceof Error && !isNetworkFetchError(err)) {
    const clean = sanitizeHttpErrorMessage(err.message, fallbackMessage);
    return clean === err.message ? err : new Error(clean);
  }
  return new Error(
    fallbackMessage ||
      'Unable to reach the server right now. Please check your internet connection and try again.'
  );
}

const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

/**
 * Performs a fetch with a bounded AbortController timeout and automatic retry
 * on transient browser network or timeout errors (`TypeError: Failed to fetch` / `AbortError`).
 */
export async function resilientFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: { retries?: number; retryDelayMs?: number; timeoutMs?: number }
): Promise<Response> {
  const retries = options?.retries ?? 1;
  const delayMs = options?.retryDelayMs ?? 300;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const externalSignal = init?.signal;
    if (externalSignal?.aborted) {
      throw externalSignal.reason instanceof Error
        ? externalSignal.reason
        : new DOMException('Request aborted', 'AbortError');
    }

    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onExternalAbort = () => {
      controller.abort(externalSignal?.reason);
    };

    if (externalSignal) {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new DOMException('Request timed out.', 'AbortError'));
      }, timeoutMs);
    }

    try {
      const response = await fetch(input, {
        ...init,
        signal: controller.signal,
      });
      if (response.status === 402 && typeof window !== 'undefined') {
        const urlStr =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.pathname
              : input.url;
        if (urlStr.includes('/api/')) {
          void response
            .clone()
            .json()
            .then((body: { error?: string; redirectTab?: string } | null) => {
              if (
                body?.error === 'SUBSCRIPTION_EXPIRED' ||
                body?.redirectTab === 'payments'
              ) {
                window.dispatchEvent(new CustomEvent('myscholar:subscription-expired'));
              }
            })
            .catch(() => {
              // Ignore non-JSON 402 bodies
            });
        }
      }
      return response;
    } catch (err) {
      // Do not retry if caller explicitly cancelled their own AbortSignal
      if (externalSignal?.aborted && !timedOut) {
        throw err;
      }
      lastErr = timedOut
        ? new Error('Request timed out while connecting to the server.')
        : err;
      if (attempt < retries && (timedOut || isNetworkFetchError(lastErr))) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw lastErr;
    } finally {
      if (timer) clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw lastErr;
}

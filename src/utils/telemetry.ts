export type ClientTelemetryEventType = 'crash' | 'error' | 'latency';

export interface ClientTelemetryInput {
  eventType: ClientTelemetryEventType;
  route?: string | null;
  message?: string | null;
  stackTrace?: string | null;
  latencyMs?: number | null;
  statusCode?: number | null;
  metadata?: Record<string, unknown>;
}

const APP_VERSION = '2026.12.29';
const SLOW_LATENCY_THRESHOLD_MS = 1800;

let accessTokenGetter: (() => Promise<string | null> | string | null) | null = null;
let pendingQueue: ClientTelemetryInput[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function setTelemetryAccessTokenGetter(
  getter: () => Promise<string | null> | string | null
): void {
  accessTokenGetter = getter;
}

function getSafeCurrentRoute(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname}${window.location.search ? '' : ''}`.slice(0, 180) || '/';
}

async function resolveAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (accessTokenGetter) {
    try {
      const token = await accessTokenGetter();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Optional auth
    }
  }
  return headers;
}

async function flushTelemetryQueue(useKeepalive = false): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingQueue.length === 0) return;

  const batch = pendingQueue.slice(0, 10);
  pendingQueue = pendingQueue.slice(10);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }

  try {
    const headers = await resolveAuthHeaders();
    if (!headers.Authorization) {
      return;
    }
    await fetch('/api/telemetry', {
      method: 'POST',
      headers,
      keepalive: useKeepalive,
      body: JSON.stringify({
        events: batch.map((ev) => ({
          ...ev,
          route: ev.route || getSafeCurrentRoute(),
          appVersion: APP_VERSION,
        })),
      }),
    });
  } catch {
    // Telemetry is strictly best-effort
  }
}

export function enqueueTelemetryEvent(event: ClientTelemetryInput, immediate = false): void {
  if (typeof window === 'undefined') return;
  if (pendingQueue.length >= 25) {
    pendingQueue.shift();
  }
  pendingQueue.push({
    ...event,
    route: event.route || getSafeCurrentRoute(),
  });

  if (immediate || event.eventType === 'crash') {
    void flushTelemetryQueue(true);
    return;
  }

  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      void flushTelemetryQueue(false);
    }, 3500);
  }
}

export function reportClientError(
  error: unknown,
  options?: {
    eventType?: 'crash' | 'error';
    route?: string;
    componentStack?: string | null;
    metadata?: Record<string, unknown>;
  }
): void {
  const errObj = error instanceof Error ? error : null;
  const message = errObj?.message || (typeof error === 'string' ? error : 'Unexpected client error');
  const stackTrace = [errObj?.stack, options?.componentStack].filter(Boolean).join('\n') || null;

  enqueueTelemetryEvent(
    {
      eventType: options?.eventType ?? 'error',
      route: options?.route,
      message: message.slice(0, 600),
      stackTrace: stackTrace ? stackTrace.slice(0, 2500) : null,
      metadata: options?.metadata,
    },
    options?.eventType === 'crash'
  );
}

export function reportPaymentCorrelationError(
  error: unknown,
  options: {
    paymentId?: string | null;
    itemKey?: string | null;
    route?: string;
    stage?: string;
  }
): string {
  const errMsg = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Payment error';
  const paymentId = options.paymentId?.trim() || null;
  const itemKey = options.itemKey?.trim() || null;
  const correlationParts = [
    paymentId ? `payment_id=${paymentId}` : null,
    itemKey ? `item_key=${itemKey}` : null,
  ].filter(Boolean);

  reportClientError(errMsg, {
    eventType: 'error',
    route: options.route ?? '/payments',
    metadata: {
      stage: options.stage ?? 'checkout',
      ...(paymentId ? { payment_id: paymentId } : {}),
      ...(itemKey ? { item_key: itemKey } : {}),
    },
  });

  if (correlationParts.length === 0) return errMsg;
  return `${errMsg} (${correlationParts.join(', ')})`;
}

export function trackApiLatency(
  route: string,
  latencyMs: number,
  statusCode?: number | null,
  metadata?: Record<string, unknown>
): void {
  const rounded = Math.max(0, Math.round(latencyMs));
  const isErrorStatus = typeof statusCode === 'number' && statusCode >= 500;
  if (!isErrorStatus && rounded < SLOW_LATENCY_THRESHOLD_MS) {
    return;
  }

  enqueueTelemetryEvent({
    eventType: isErrorStatus ? 'error' : 'latency',
    route: route.slice(0, 240),
    latencyMs: rounded,
    statusCode: statusCode ?? null,
    message: isErrorStatus
      ? `API ${route} returned HTTP ${statusCode}`
      : `Slow API request (${rounded}ms) on ${route}`,
    metadata,
  });
}

export async function fetchWithLatencyTelemetry(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const route =
    typeof input === 'string'
      ? input.split('?')[0]
      : input instanceof URL
        ? input.pathname
        : input.url.split('?')[0];

  try {
    const response = await fetch(input, init);
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
    trackApiLatency(route, elapsed, response.status);
    return response;
  } catch (err) {
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
    reportClientError(err, {
      eventType: 'error',
      route,
      metadata: { latencyMs: Math.round(elapsed), kind: 'network_fetch' },
    });
    throw err;
  }
}

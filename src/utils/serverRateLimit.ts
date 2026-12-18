export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  source: 'postgres' | 'memory';
}

interface MemoryBucket {
  windowStartMs: number;
  count: number;
}

const MAX_MEMORY_BUCKETS = 2_000;
const memoryRateBuckets = new Map<string, MemoryBucket>();

export function clearMemoryRateLimits(): void {
  memoryRateBuckets.clear();
}

export function extractClientIp(req: {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}): string {
  const rawForwarded = req.headers?.['x-forwarded-for'];
  const forwardedStr = Array.isArray(rawForwarded) ? rawForwarded[0] : rawForwarded;
  if (typeof forwardedStr === 'string' && forwardedStr.trim()) {
    const firstIp = forwardedStr.split(',')[0]?.trim();
    if (firstIp) return firstIp.slice(0, 64);
  }
  const fallback = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(fallback).trim().slice(0, 64) || 'unknown';
}

export function checkFixedWindowMemoryLimit(
  bucketKey: string,
  maxRequests = 20,
  windowSeconds = 60,
  nowMs = Date.now()
): RateLimitDecision {
  const windowMs = Math.max(1_000, windowSeconds * 1_000);
  const existing = memoryRateBuckets.get(bucketKey);

  if (!existing || nowMs - existing.windowStartMs >= windowMs) {
    if (memoryRateBuckets.size >= MAX_MEMORY_BUCKETS) {
      const oldest = memoryRateBuckets.keys().next().value;
      if (oldest !== undefined) memoryRateBuckets.delete(oldest);
    }
    memoryRateBuckets.set(bucketKey, { windowStartMs: nowMs, count: 1 });
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - 1),
      retryAfterSeconds: 0,
      source: 'memory',
    };
  }

  existing.count += 1;
  if (existing.count > maxRequests) {
    const remainingMs = Math.max(1_000, windowMs - (nowMs - existing.windowStartMs));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(remainingMs / 1_000),
      source: 'memory',
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    retryAfterSeconds: 0,
    source: 'memory',
  };
}

async function checkPostgresRpcLimit(params: {
  bucketKey: string;
  maxRequests: number;
  windowSeconds: number;
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
}): Promise<RateLimitDecision | null> {
  const doFetch = params.fetchImpl ?? fetch;
  try {
    const res = await doFetch(`${params.supabaseUrl}/rest/v1/rpc/check_ai_rate_limit`, {
      method: 'POST',
      headers: {
        apikey: params.serviceRoleKey,
        Authorization: `Bearer ${params.serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_bucket_key: params.bucketKey,
        p_max_requests: params.maxRequests,
        p_window_seconds: params.windowSeconds,
      }),
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as
      | Array<{ allowed?: boolean; remaining?: number; retry_after_seconds?: number }>
      | { allowed?: boolean; remaining?: number; retry_after_seconds?: number };
    const row = Array.isArray(raw) ? raw[0] : raw;
    if (!row || typeof row.allowed !== 'boolean') return null;
    return {
      allowed: row.allowed,
      remaining: typeof row.remaining === 'number' ? row.remaining : 0,
      retryAfterSeconds:
        typeof row.retry_after_seconds === 'number' ? Math.max(0, row.retry_after_seconds) : 0,
      source: 'postgres',
    };
  } catch {
    return null;
  }
}

export async function enforceAiRateLimit(params: {
  userId?: string | null;
  ip: string;
  routeKey?: string;
  maxRequests?: number;
  windowSeconds?: number;
  supabaseUrl?: string;
  serviceRoleKey?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<RateLimitDecision> {
  const maxRequests = params.maxRequests ?? 20;
  const windowSeconds = params.windowSeconds ?? 60;
  const scope = (params.routeKey || 'ai').trim().toLowerCase();
  const buckets = [`${scope}:ip:${params.ip}`];
  if (params.userId && params.userId.trim()) {
    buckets.push(`${scope}:user:${params.userId.trim()}`);
  }

  let lowestRemaining = maxRequests;
  for (const bucketKey of buckets) {
    let decision: RateLimitDecision | null = null;
    if (params.supabaseUrl && params.serviceRoleKey?.trim()) {
      decision = await checkPostgresRpcLimit({
        bucketKey,
        maxRequests,
        windowSeconds,
        supabaseUrl: params.supabaseUrl,
        serviceRoleKey: params.serviceRoleKey.trim(),
        fetchImpl: params.fetchImpl,
      });
    }
    if (!decision) {
      decision = checkFixedWindowMemoryLimit(bucketKey, maxRequests, windowSeconds);
    }
    if (!decision.allowed) {
      return decision;
    }
    lowestRemaining = Math.min(lowestRemaining, decision.remaining);
  }

  return {
    allowed: true,
    remaining: lowestRemaining,
    retryAfterSeconds: 0,
    source: params.serviceRoleKey?.trim() ? 'postgres' : 'memory',
  };
}

export function redactSensitiveForLog(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(AIza[0-9A-Za-z_-]{16,}|gsk_[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{16,}|sb_secret_[0-9A-Za-z_-]{10,}|eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, '[REDACTED]')
    .replace(/([?&](?:key|api_key|token|secret)=)[^&\s]+/gi, '$1[REDACTED]');
}

export function logServerError(
  scope: string,
  err: unknown,
  meta?: Record<string, unknown>
): void {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const entry = {
    level: 'error',
    ts: new Date().toISOString(),
    scope,
    message: redactSensitiveForLog(rawMessage).slice(0, 400),
    ...(meta ? { meta } : {}),
  };
  console.error(JSON.stringify(entry));
}

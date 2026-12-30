import express, { type Request, type Response } from 'express';
import { supabaseAdmin, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from '../lib/supabaseAdmin.ts';
import { sanitizeTelemetryPayload } from '../lib/notificationsHelper.ts';
import { enforceAiRateLimit, extractClientIp } from '../../src/utils/serverRateLimit.ts';

const router = express.Router();

async function getOptionalUserId(req: Request): Promise<string | null> {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice('Bearer '.length).trim();
  if (!token || token.split('.').length !== 3) return null;

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user?.id) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

router.post('/api/telemetry', async (req: Request, res: Response) => {
  const clientIp = extractClientIp(req);
  const userId = await getOptionalUserId(req);

  const rl = await enforceAiRateLimit({
    userId: userId ?? `anon:${clientIp}`,
    ip: clientIp,
    routeKey: 'telemetry',
    maxRequests: 60,
    windowSeconds: 60,
    supabaseUrl: SUPABASE_URL,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
  });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(Math.max(1, rl.retryAfterSeconds)));
    res.status(429).json({ error: 'Telemetry rate limit exceeded.' });
    return;
  }

  const rawBody = req.body as { events?: unknown[] } | Record<string, unknown> | undefined;
  const rawList = Array.isArray((rawBody as { events?: unknown[] })?.events)
    ? ((rawBody as { events: unknown[] }).events.slice(0, 10))
    : [rawBody];

  const validEvents = rawList
    .map((entry) => sanitizeTelemetryPayload(entry))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (validEvents.length === 0) {
    res.status(400).json({ error: 'No valid telemetry events provided.' });
    return;
  }

  for (const event of validEvents) {
    if (event.eventType === 'crash' || event.eventType === 'error') {
      const meta = event.metadata ?? {};
      console.error('[client-telemetry]', {
        eventType: event.eventType,
        route: event.route,
        statusCode: event.statusCode,
        message: event.message,
        userId: userId ?? null,
        payment_id: typeof meta.payment_id === 'string' ? meta.payment_id : null,
        item_key: typeof meta.item_key === 'string' ? meta.item_key : null,
      });
    }
  }

  try {
    const rows = validEvents.map((event) => ({
      user_id: userId,
      event_type: event.eventType,
      route: event.route,
      message: event.message,
      stack_trace: event.stackTrace,
      latency_ms: event.latencyMs,
      status_code: event.statusCode,
      app_version: event.appVersion,
      metadata: event.metadata,
    }));

    const { error } = await supabaseAdmin.from('client_telemetry_events').insert(rows);
    if (
      error &&
      error.code !== '42P01' &&
      error.code !== 'PGRST205' &&
      !/does not exist|schema cache/i.test(String(error.message ?? ''))
    ) {
      console.warn('[telemetry.insert]', error.code, error.message);
    }
  } catch {
    // Telemetry should never interrupt client flows
  }

  res.status(202).json({ ok: true, accepted: validEvents.length });
});

export default router;

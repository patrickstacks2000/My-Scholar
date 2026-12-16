import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AiServiceError,
  callWithGeminiRetryAndFallback,
  classifyGeminiServerError,
  computeBackoffDelayMs,
  extractGeminiErrorDetails,
  isRetryableAiError,
  isServiceUnavailable503,
  isTransientGeminiError,
  sanitizeStudentFacingAiError,
} from './geminiRetry';

test('extractGeminiErrorDetails parses raw JSON 503 UNAVAILABLE error string', () => {
  const raw =
    'ApiError: {"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}';
  const details = extractGeminiErrorDetails(new Error(raw));
  assert.equal(details.code, 503);
  assert.equal(details.statusText, 'UNAVAILABLE');
  assert.equal(details.message, 'The model is overloaded. Please try again later.');
  assert.equal(isServiceUnavailable503(new Error(raw)), true);
  assert.equal(isTransientGeminiError(new Error(raw)), true);
});

test('sanitizeStudentFacingAiError never exposes raw JSON to students', () => {
  const rawJson =
    '{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}';
  const clean = sanitizeStudentFacingAiError(rawJson, 503);
  assert.equal(clean.includes('{'), false);
  assert.equal(clean.includes('UNAVAILABLE'), false);
  assert.match(clean, /temporarily busy due to high demand/i);
  assert.match(clean, /Try Again/i);

  const unknownJson = '{"error":{"code":500,"message":"Internal stack"}}';
  const clean500 = sanitizeStudentFacingAiError(unknownJson, 500);
  assert.equal(clean500.includes('{'), false);
});

test('classifyGeminiServerError maps 503 to retryable AI_BUSY without raw JSON', () => {
  const rawErr = new Error(
    '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
  );
  const classified = classifyGeminiServerError(rawErr);
  assert.equal(classified.status, 503);
  assert.equal(classified.code, 'AI_BUSY');
  assert.equal(classified.retryable, true);
  assert.equal(classified.message.includes('{'), false);
});

test('computeBackoffDelayMs scales exponentially with bounded jitter', () => {
  assert.equal(computeBackoffDelayMs(0, 1000, 300, () => 0), 1000);
  assert.equal(computeBackoffDelayMs(1, 1000, 300, () => 0.5), 2150);
  assert.equal(computeBackoffDelayMs(2, 1000, 300, () => 1), 4300);
});

test('callWithGeminiRetryAndFallback retries transient 503 on primary and succeeds before fallback', async () => {
  let calls = 0;
  const delays: number[] = [];
  const models: string[] = [];

  const outcome = await callWithGeminiRetryAndFallback(
    async (model) => {
      models.push(model);
      calls += 1;
      if (calls < 3) {
        throw new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}');
      }
      return 'ok-on-third';
    },
    {
      primaryModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.1-flash-lite',
      maxPrimaryRetries: 2,
      baseDelayMs: 1000,
      jitterMaxMs: 200,
      randomFn: () => 0,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    }
  );

  assert.equal(outcome.result, 'ok-on-third');
  assert.equal(outcome.modelUsed, 'gemini-4-hydrogen');
  assert.equal(outcome.usedFallback, false);
  assert.equal(outcome.attempts, 3);
  assert.deepEqual(models, ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-4-hydrogen']);
  assert.deepEqual(delays, [1000, 2000]);
});

test('callWithGeminiRetryAndFallback switches to fallback Flash model when primary exhausts 503 retries', async () => {
  const models: string[] = [];
  const delays: number[] = [];

  const outcome = await callWithGeminiRetryAndFallback(
    async (model) => {
      models.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw new Error('{"error":{"code":503,"message":"Overloaded","status":"UNAVAILABLE"}}');
      }
      return 'fallback-success';
    },
    {
      primaryModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.1-flash-lite',
      maxPrimaryRetries: 2,
      baseDelayMs: 1000,
      jitterMaxMs: 0,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    }
  );

  assert.equal(outcome.result, 'fallback-success');
  assert.equal(outcome.modelUsed, 'gemini-3.1-flash-lite');
  assert.equal(outcome.usedFallback, true);
  assert.equal(outcome.attempts, 4);
  assert.deepEqual(models, [
    'gemini-4-hydrogen',
    'gemini-4-hydrogen',
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
  ]);
  assert.deepEqual(delays, [1000, 2000, 500]);
});

test('callWithGeminiRetryAndFallback does not retry non-transient 403 errors', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      callWithGeminiRetryAndFallback(
        async () => {
          calls += 1;
          throw new Error('403 PERMISSION_DENIED: API key not valid');
        },
        {
          sleepFn: async () => {},
        }
      ),
    /PERMISSION_DENIED/
  );
  assert.equal(calls, 1);
});

test('isRetryableAiError identifies AiServiceError with 503 or retryable flag', () => {
  assert.equal(
    isRetryableAiError(new AiServiceError('Busy', { status: 503, code: 'AI_BUSY', retryable: true })),
    true
  );
  assert.equal(
    isRetryableAiError(new AiServiceError('Bad input', { status: 400, code: 'INTERNAL_ERROR', retryable: false })),
    false
  );
});

test('callWithGeminiRetryAndFallback stops immediately when abortSignal is aborted and sanitizes timeout errors', async () => {
  const controller = new AbortController();
  controller.abort(new DOMException('Timed out', 'AbortError'));
  let calls = 0;

  await assert.rejects(
    () =>
      callWithGeminiRetryAndFallback(
        async () => {
          calls += 1;
          return 'should-not-run';
        },
        { abortSignal: controller.signal }
      ),
    /Timed out/
  );
  assert.equal(calls, 0);

  const serverMapped = classifyGeminiServerError(new DOMException('Aborted', 'AbortError'));
  assert.equal(serverMapped.status, 504);
  assert.equal(serverMapped.code, 'TIMEOUT');
  assert.match(sanitizeStudentFacingAiError(new DOMException('Aborted', 'AbortError')), /25 seconds/i);
});

test('callWithGeminiRetryAndFallback skips redundant primary retries on hard quota 429', async () => {
  const models: string[] = [];
  const delays: number[] = [];

  const outcome = await callWithGeminiRetryAndFallback(
    async (model) => {
      models.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw new Error(
          '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","status":"RESOURCE_EXHAUSTED"}}'
        );
      }
      return 'fallback-ok';
    },
    {
      primaryModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.1-flash-lite',
      maxPrimaryRetries: 2,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    }
  );

  assert.equal(outcome.result, 'fallback-ok');
  assert.equal(outcome.usedFallback, true);
  assert.deepEqual(models, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  assert.deepEqual(delays, []);

  const classifiedQuota = classifyGeminiServerError(
    new Error(
      '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","status":"RESOURCE_EXHAUSTED"}}'
    )
  );
  assert.equal(classifiedQuota.status, 429);
  assert.match(classifiedQuota.message, /Settings > Secrets/);
});

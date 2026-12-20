import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isNetworkFetchError,
  isTimeoutFetchError,
  resilientFetch,
  sanitizeHttpErrorMessage,
  toFriendlyFetchError,
} from './resilientFetch.ts';

describe('resilientFetch', () => {
  it('detects timeout and network errors accurately', () => {
    assert.equal(isTimeoutFetchError(new DOMException('timed out', 'AbortError')), true);
    assert.equal(isNetworkFetchError(new TypeError('Failed to fetch')), true);
    assert.equal(isNetworkFetchError(new Error('Request timed out while connecting')), true);
    assert.equal(isTimeoutFetchError(new Error('Invalid password')), false);
    const friendly = toFriendlyFetchError(new TypeError('Failed to fetch'), 'Connection lost');
    assert.equal(friendly.message, 'Connection lost');
  });

  it('sanitizes HTML Error 413 pages cleanly instead of exposing raw markup', () => {
    const html413 =
      '<!DOCTYPE html><html lang=en><head><title>Error 413 (Request Entity Too Large)!!1</title></head><body>Your client issued a request that was too large.</body></html>';
    const clean = sanitizeHttpErrorMessage(html413, 'Sign in failed.');
    assert.ok(!clean.includes('<!DOCTYPE'), 'should strip raw HTML');
    assert.ok(clean.toLowerCase().includes('size limit'));

    const wrapped = toFriendlyFetchError(new Error(html413), 'Fallback');
    assert.ok(!wrapped.message.includes('<html'));
  });

  it('aborts hung requests cleanly when timeoutMs expires and retries', async () => {
    const originalFetch = globalThis.fetch;
    let attempts = 0;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      attempts += 1;
      if (attempts === 1) {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    try {
      const res = await resilientFetch(
        'https://example.test/ping',
        undefined,
        { retries: 1, retryDelayMs: 5, timeoutMs: 25 }
      );
      assert.equal(res.status, 200);
      assert.equal(attempts, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cachedAsync, invalidateClientCache, setClientCacheValue } from './clientCache.ts';

describe('clientCache', () => {
  it('caches resolved values within TTL and deduplicates concurrent inflight calls', async () => {
    invalidateClientCache();
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { ok: true, n: calls };
    };

    const [a, b] = await Promise.all([
      cachedAsync('test:key1', 5000, fetcher),
      cachedAsync('test:key1', 5000, fetcher),
    ]);
    assert.equal(calls, 1);
    assert.equal(a.n, 1);
    assert.equal(b.n, 1);

    const c = await cachedAsync('test:key1', 5000, fetcher);
    assert.equal(calls, 1);
    assert.equal(c.n, 1);
  });

  it('bypasses cache when forceRefresh is true or key prefix is invalidated', async () => {
    invalidateClientCache();
    setClientCacheValue('pref:item', 'v1', 5000);
    let calls = 0;
    const v1 = await cachedAsync('pref:item', 5000, async () => {
      calls += 1;
      return 'v2';
    });
    assert.equal(v1, 'v1');
    assert.equal(calls, 0);

    const v2 = await cachedAsync(
      'pref:item',
      5000,
      async () => {
        calls += 1;
        return 'v2';
      },
      { forceRefresh: true }
    );
    assert.equal(v2, 'v2');
    assert.equal(calls, 1);

    invalidateClientCache('pref:');
    const v3 = await cachedAsync('pref:item', 5000, async () => {
      calls += 1;
      return 'v3';
    });
    assert.equal(v3, 'v3');
    assert.equal(calls, 2);
  });
});

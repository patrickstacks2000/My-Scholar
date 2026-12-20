interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const valueCache = new Map<string, CacheEntry<unknown>>();
const inflightCache = new Map<string, Promise<unknown>>();

export async function cachedAsync<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  options?: { forceRefresh?: boolean }
): Promise<T> {
  const now = Date.now();
  if (!options?.forceRefresh && ttlMs > 0) {
    const existing = valueCache.get(key) as CacheEntry<T> | undefined;
    if (existing && existing.expiresAt > now) {
      return existing.value;
    }
  }

  if (options?.forceRefresh) {
    valueCache.delete(key);
  } else {
    const pending = inflightCache.get(key) as Promise<T> | undefined;
    if (pending) {
      return pending;
    }
  }

  const promise = fetcher()
    .then((result) => {
      if (ttlMs > 0) {
        valueCache.set(key, {
          value: result,
          expiresAt: Date.now() + ttlMs,
        });
      }
      return result;
    })
    .finally(() => {
      if (inflightCache.get(key) === promise) {
        inflightCache.delete(key);
      }
    });

  inflightCache.set(key, promise);
  return promise;
}

export function invalidateClientCache(keyOrPrefix?: string): void {
  if (!keyOrPrefix) {
    valueCache.clear();
    return;
  }
  for (const key of Array.from(valueCache.keys())) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      valueCache.delete(key);
    }
  }
}

export function setClientCacheValue<T>(key: string, value: T, ttlMs: number): void {
  if (ttlMs <= 0) return;
  valueCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

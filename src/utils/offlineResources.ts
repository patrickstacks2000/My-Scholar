export const STUDY_DOCS_CACHE_NAME = 'myscholar-study-docs-v1';
export const OFFLINE_RESOURCES_STORAGE_KEY = 'myscholar_offline_resources_v1';

export interface OfflineCachedResourceMeta {
  id: string;
  title: string;
  courseCode?: string | null;
  category?: string | null;
  url: string;
  savedAt: string;
  sizeBytes?: number | null;
}

export function getOfflineCachedResourceMap(): Record<string, OfflineCachedResourceMeta> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(OFFLINE_RESOURCES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, OfflineCachedResourceMeta>;
  } catch {
    return {};
  }
}

export function getOfflineCachedResourcesList(): OfflineCachedResourceMeta[] {
  return Object.values(getOfflineCachedResourceMap()).sort((a, b) =>
    String(b.savedAt || '').localeCompare(String(a.savedAt || ''))
  );
}

export function isResourceCachedOffline(resourceId: string): boolean {
  if (!resourceId) return false;
  return Boolean(getOfflineCachedResourceMap()[resourceId]);
}

function saveOfflineResourceMap(map: Record<string, OfflineCachedResourceMeta>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OFFLINE_RESOURCES_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent('myscholar:offline-cache-updated'));
  } catch {
    // Ignore storage quota issues
  }
}

export async function cacheStudyResourceOffline(input: {
  id: string;
  title: string;
  courseCode?: string | null;
  category?: string | null;
  url: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'Offline caching requires a browser.' };
  }
  const url = String(input.url ?? '').trim();
  if (!url) {
    return { ok: false, error: 'No downloadable file URL is attached to this material.' };
  }

  let cachedInBrowser = false;
  let sizeBytes: number | null = null;

  try {
    if ('caches' in window) {
      const cache = await window.caches.open(STUDY_DOCS_CACHE_NAME);
      const response = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit' });
      if (!response.ok) {
        return { ok: false, error: `Could not download file (HTTP ${response.status}).` };
      }
      const lenHeader = response.headers.get('content-length');
      if (lenHeader && Number.isFinite(Number(lenHeader))) {
        sizeBytes = Number(lenHeader);
      }
      await cache.put(url, response.clone());
      cachedInBrowser = true;
    }
  } catch (err) {
    // Fall through to service worker attempt if direct CORS/fetch failed
    console.warn('[offline-cache] direct cache error', err);
  }

  if (navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({
      type: 'CACHE_STUDY_ASSET',
      resourceId: input.id,
      url,
    });
    cachedInBrowser = true;
  }

  if (!cachedInBrowser) {
    return {
      ok: false,
      error: 'Unable to save this file for offline access right now. Try downloading normally while online.',
    };
  }

  const nextMap = {
    ...getOfflineCachedResourceMap(),
    [input.id]: {
      id: input.id,
      title: input.title,
      courseCode: input.courseCode ?? null,
      category: input.category ?? null,
      url,
      savedAt: new Date().toISOString(),
      sizeBytes,
    },
  };
  saveOfflineResourceMap(nextMap);
  return { ok: true };
}

export async function removeOfflineCachedResource(resourceId: string, url?: string | null): Promise<void> {
  if (typeof window === 'undefined') return;
  const current = getOfflineCachedResourceMap();
  const targetUrl = url || current[resourceId]?.url || '';

  if (targetUrl && 'caches' in window) {
    try {
      const cache = await window.caches.open(STUDY_DOCS_CACHE_NAME);
      await cache.delete(targetUrl);
    } catch {
      // Ignore cache delete failure
    }
  }

  if (targetUrl && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({
      type: 'REMOVE_STUDY_ASSET',
      url: targetUrl,
    });
  }

  if (current[resourceId]) {
    const next = { ...current };
    delete next[resourceId];
    saveOfflineResourceMap(next);
  }
}

export async function getOfflineCachedBlobUrl(url: string): Promise<string | null> {
  if (typeof window === 'undefined' || !url || !('caches' in window)) return null;
  try {
    const cache = await window.caches.open(STUDY_DOCS_CACHE_NAME);
    const hit = await cache.match(url);
    if (!hit) return null;
    const blob = await hit.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

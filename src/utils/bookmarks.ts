import type { Profile, Resource } from './academic.ts';

const BOOKMARKS_KEY_PREFIX = 'myscholar:bookmarks:';
const BOOKMARK_META_KEY_PREFIX = 'myscholar:bookmarks-meta:';
const MAX_CACHED_BOOKMARKS = 120;

export interface CachedBookmarkItem {
  id: string;
  title: string;
  hub_type: 'file' | 'video';
  course_code: string | null;
  category: string | null;
  academic_year: number | null;
  media_url: string | null;
  external_url?: string | null;
  source_type?: Resource['source_type'];
  saved_at: string;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const store = (globalThis as { localStorage?: Storage }).localStorage;
      if (store) return store;
    }
  } catch {
    return null;
  }
  return null;
}

export function getBookmarkStorageKey(userId: string | null | undefined): string {
  const clean = (userId ?? '').trim() || 'guest';
  return `${BOOKMARKS_KEY_PREFIX}${clean}`;
}

export function getBookmarkMetaStorageKey(userId: string | null | undefined): string {
  const clean = (userId ?? '').trim() || 'guest';
  return `${BOOKMARK_META_KEY_PREFIX}${clean}`;
}

export function loadBookmarkedResourceIds(
  userId: string | null | undefined,
  storage: Storage | null = getStorage()
): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(getBookmarkStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim() && !seen.has(item.trim())) {
        seen.add(item.trim());
        result.push(item.trim());
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function saveBookmarkedResourceIds(
  userId: string | null | undefined,
  ids: string[],
  storage: Storage | null = getStorage()
): void {
  if (!storage) return;
  try {
    const unique = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean))).slice(
      0,
      MAX_CACHED_BOOKMARKS
    );
    storage.setItem(getBookmarkStorageKey(userId), JSON.stringify(unique));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function loadCachedBookmarkMeta(
  userId: string | null | undefined,
  storage: Storage | null = getStorage()
): Record<string, CachedBookmarkItem> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(getBookmarkMetaStorageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, CachedBookmarkItem>;
  } catch {
    return {};
  }
}

export function saveCachedBookmarkMeta(
  userId: string | null | undefined,
  meta: Record<string, CachedBookmarkItem>,
  storage: Storage | null = getStorage()
): void {
  if (!storage) return;
  try {
    const entries = Object.entries(meta)
      .sort((a, b) => (b[1]?.saved_at || '').localeCompare(a[1]?.saved_at || ''))
      .slice(0, MAX_CACHED_BOOKMARKS);
    storage.setItem(getBookmarkMetaStorageKey(userId), JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function toggleBookmarkedResource(
  userId: string | null | undefined,
  resource: Pick<
    Resource,
    'id' | 'title' | 'hub_type' | 'course_code' | 'category' | 'academic_year' | 'media_url' | 'external_url' | 'source_type'
  >,
  storage: Storage | null = getStorage()
): { ids: string[]; saved: boolean } {
  const current = loadBookmarkedResourceIds(userId, storage);
  const exists = current.includes(resource.id);
  const meta = loadCachedBookmarkMeta(userId, storage);

  let nextIds: string[];
  if (exists) {
    nextIds = current.filter((id) => id !== resource.id);
    delete meta[resource.id];
  } else {
    nextIds = [resource.id, ...current];
    meta[resource.id] = {
      id: resource.id,
      title: resource.title,
      hub_type: resource.hub_type === 'video' ? 'video' : 'file',
      course_code: resource.course_code ?? null,
      category: resource.category ?? null,
      academic_year: resource.academic_year ?? null,
      media_url: resource.media_url ?? null,
      external_url: resource.external_url ?? null,
      source_type: resource.source_type ?? null,
      saved_at: new Date().toISOString(),
    };
  }

  saveBookmarkedResourceIds(userId, nextIds, storage);
  saveCachedBookmarkMeta(userId, meta, storage);
  return { ids: nextIds, saved: !exists };
}

export function canUserManageResource(
  resource: Pick<Resource, 'id' | 'uploaded_by' | 'contributor_id' | 'submitted_by_user_id'>,
  profile: Pick<Profile, 'id' | 'role'> | null | undefined
): boolean {
  if (!profile) return false;
  if (resource.id.startsWith('vhub-')) return false;
  if (profile.role === 'admin') return true;
  if (!profile.id) return false;
  return (
    resource.uploaded_by === profile.id ||
    resource.contributor_id === profile.id ||
    resource.submitted_by_user_id === profile.id
  );
}

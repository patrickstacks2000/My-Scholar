import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUserManageResource,
  loadBookmarkedResourceIds,
  loadCachedBookmarkMeta,
  toggleBookmarkedResource,
} from './bookmarks.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

test('toggleBookmarkedResource saves and removes bookmarks with offline metadata per user', () => {
  const storage = createMemoryStorage();
  const sampleFile = {
    id: 'res-123',
    title: 'EC201 Past Paper 2025',
    hub_type: 'file' as const,
    course_code: 'EC201',
    category: 'past_paper',
    academic_year: 2025,
    media_url: 'https://example.org/ec201.pdf',
    source_type: 'uploaded_file' as const,
  };

  assert.deepEqual(loadBookmarkedResourceIds('user-a', storage), []);

  const added = toggleBookmarkedResource('user-a', sampleFile, storage);
  assert.equal(added.saved, true);
  assert.deepEqual(added.ids, ['res-123']);
  assert.deepEqual(loadBookmarkedResourceIds('user-a', storage), ['res-123']);
  assert.equal(loadCachedBookmarkMeta('user-a', storage)['res-123'].title, 'EC201 Past Paper 2025');

  // Different user does not see user-a bookmarks
  assert.deepEqual(loadBookmarkedResourceIds('user-b', storage), []);

  // Toggle again removes both id and cached meta
  const removed = toggleBookmarkedResource('user-a', sampleFile, storage);
  assert.equal(removed.saved, false);
  assert.deepEqual(removed.ids, []);
  assert.equal(loadCachedBookmarkMeta('user-a', storage)['res-123'], undefined);
});

test('canUserManageResource permits admins and upload owners only', () => {
  const item = {
    id: '11111111-1111-1111-1111-111111111111',
    uploaded_by: 'user-owner',
    contributor_id: null,
    submitted_by_user_id: null,
  };

  assert.equal(canUserManageResource(item, { id: 'user-owner', role: 'student' }), true);
  assert.equal(canUserManageResource(item, { id: 'user-other', role: 'student' }), false);
  assert.equal(canUserManageResource(item, { id: 'user-other', role: 'lecturer' }), false);
  assert.equal(canUserManageResource(item, { id: 'admin-1', role: 'admin' }), true);

  // Catalog stubs starting with vhub- cannot be edited or deleted inline
  assert.equal(
    canUserManageResource({ ...item, id: 'vhub-abc' }, { id: 'admin-1', role: 'admin' }),
    false
  );
});

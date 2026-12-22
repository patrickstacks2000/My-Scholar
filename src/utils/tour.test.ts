import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTourStepsForRole,
  getTourStorageKey,
  hasDismissedTourLocally,
  isForcedTourPreview,
  setTourDismissedLocally,
  shouldAutoOpenTour,
  TOUR_STEPS,
  TOUR_VERSION,
} from '../components/FirstTimeTourModal';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

test('FirstTimeTourModal uses single-source-of-truth key and persists dismissal per userId', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const storage = createMemoryStorage();
  (globalThis as Record<string, unknown>).window = {
    localStorage: storage,
    location: { search: '' },
  };

  try {
    assert.equal(TOUR_VERSION, 'v1');
    assert.equal(getTourStorageKey('user-abc'), 'myscholar:startup_tour:v1:user-abc');
    assert.equal(getTourStorageKey(null), 'myscholar:startup_tour:v1:anon');
    assert.equal(getTourStorageKey(), 'myscholar:startup_tour:v1:anon');

    assert.equal(hasDismissedTourLocally('user-abc'), false);
    setTourDismissedLocally('user-abc');
    assert.equal(storage.getItem('myscholar:startup_tour:v1:user-abc'), '1');
    assert.equal(hasDismissedTourLocally('user-abc'), true);
    assert.equal(hasDismissedTourLocally('user-xyz'), false);

    assert.equal(shouldAutoOpenTour({ userId: 'user-xyz', search: '' }), true);
    assert.equal(shouldAutoOpenTour({ userId: 'user-abc', search: '' }), false);
    assert.equal(
      shouldAutoOpenTour({
        userId: 'user-xyz',
        startupTourDismissedAt: '2026-12-22T00:00:00.000Z',
        search: '',
      }),
      false
    );
    assert.equal(
      shouldAutoOpenTour({
        userId: 'user-xyz',
        legacyTourDismissed: true,
        search: '',
      }),
      false
    );
    assert.equal(
      shouldAutoOpenTour({
        userId: 'user-xyz',
        dismissedInSession: true,
        search: '',
      }),
      false
    );
    assert.equal(isForcedTourPreview('?tour=1'), true);
    assert.equal(shouldAutoOpenTour({ userId: 'user-xyz', search: '?tour=1' }), false);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  }
});

test('FirstTimeTourModal steps align with sidebar order, 50 MB upload limits, and ZMW 30 entitlement boundaries', () => {
  assert.equal(TOUR_STEPS.length, 5);
  assert.deepEqual(
    TOUR_STEPS.map((s) => s.targetSection),
    ['profile', 'social', 'videos', 'courses', 'payments']
  );

  const navStep = TOUR_STEPS.find((s) => s.id === 'nav');
  assert.ok(navStep);
  assert.match(navStep.targetTab, /Dashboard.*Social Hub.*Lecturer Marketplace/);

  const videoStep = TOUR_STEPS.find((s) => s.id === 'videos');
  assert.ok(videoStep);
  assert.match(videoStep.summary, /50 MB/);
  assert.match(videoStep.summary, /External Link/);

  const billingStep = TOUR_STEPS.find((s) => s.id === 'billing');
  assert.ok(billingStep);
  assert.match(billingStep.summary, /Reference \/ SMS Code/i);
  assert.match(billingStep.summary, /ZMW 30/);

  const lecturerSteps = getTourStepsForRole('lecturer');
  assert.match(lecturerSteps[0].summary, /teachable courses/i);
});

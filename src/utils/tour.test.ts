import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTourDismissed,
  getTourStepsForRole,
  getTourStorageKey,
  setTourDismissed,
  TOUR_STEPS,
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

test('FirstTimeTourModal localStorage dismissal persists per userId and honors Never show again toggle', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: createMemoryStorage(),
  };

  try {
    assert.equal(getTourStorageKey('user-abc'), 'my_scholar_tour_dismissed_v1:user-abc');
    assert.equal(getTourStorageKey(), 'my_scholar_tour_dismissed_v1:guest');

    assert.equal(getTourDismissed('user-abc'), false);
    setTourDismissed(true, 'user-abc');
    assert.equal(getTourDismissed('user-abc'), true);
    assert.equal(getTourDismissed('user-xyz'), false);

    setTourDismissed(false, 'user-abc');
    assert.equal(getTourDismissed('user-abc'), false);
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

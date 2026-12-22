import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ADMIN_SESSION_PROFILE_ID,
  fetchProfile,
  fetchUserAccessState,
  subscribeToAccessStateChanges,
  type AccessStateRealtimePayload,
} from '../lib/supabase';
import type { Profile } from '../utils/academic';
import {
  deriveUserAccessState,
  getEntitlementTargetId,
  hasSubscriptionTimestampExpired,
  isEntitlementActive,
  type AccessMode,
  type UserAccessState,
  type UserEntitlement,
} from '../utils/entitlements';

export interface UnlockedRealtimeEvent {
  type: 'subscription' | 'short_course' | 'paid_material' | 'material' | 'tuition' | 'exam_unlock';
  targetId: string;
  at: number;
  label: string;
}

export interface UseAccessStateResult {
  accessState: UserAccessState;
  accessMode: AccessMode;
  subscriptionExpiresAt: string | null;
  activeShortCourseIds: string[];
  activeMaterialIds: string[];
  activeTuitionIds: string[];
  entitlements: UserEntitlement[] | null;
  loading: boolean;
  lastUnlockedEvent: UnlockedRealtimeEvent | null;
  clearLastUnlockedEvent: () => void;
  refresh: () => Promise<UserAccessState | null>;
}

const EXPIRY_CHECK_INTERVAL_MS = 60_000;

export function useAccessState(
  profile: Profile | null,
  options?: {
    onProfileRefreshed?: (updated: Profile) => void;
    onSubscriptionExpired?: () => void;
    onUnlocked?: (event: UnlockedRealtimeEvent) => void;
  }
): UseAccessStateResult {
  const onProfileRefreshedRef = useRef(options?.onProfileRefreshed);
  onProfileRefreshedRef.current = options?.onProfileRefreshed;
  const onSubscriptionExpiredRef = useRef(options?.onSubscriptionExpired);
  onSubscriptionExpiredRef.current = options?.onSubscriptionExpired;
  const onUnlockedRef = useRef(options?.onUnlocked);
  onUnlockedRef.current = options?.onUnlocked;

  const profileRef = useRef<Profile | null>(profile);
  profileRef.current = profile;

  const [accessState, setAccessState] = useState<UserAccessState>(() =>
    profile
      ? deriveUserAccessState({
          role: profile.role,
          subscription_tier: profile.subscription_tier,
          subscription_status: profile.subscription_status,
          subscription_ends_at: profile.subscription_ends_at,
          trial_ends_at: profile.trial_ends_at,
        })
      : {
          access_mode: 'payments_only',
          subscription_status: 'none',
          subscription_expires_at: null,
          active_short_course_ids: [],
          active_material_ids: [],
          active_tuition_ids: [],
          pending_payment_count: 0,
          entitlements: [],
        }
  );
  const [hasLoadedFromBackend, setHasLoadedFromBackend] = useState(false);
  const [loading, setLoading] = useState(false);
  const [lastUnlockedEvent, setLastUnlockedEvent] = useState<UnlockedRealtimeEvent | null>(null);

  const prevModeRef = useRef<AccessMode>(accessState.access_mode);
  const prevShortCoursesRef = useRef<Set<string>>(new Set());
  const prevMaterialsRef = useRef<Set<string>>(new Set());
  const prevTuitionRef = useRef<Set<string>>(new Set());

  const applyAccessState = useCallback((next: UserAccessState, isRealtimeUpdate = false) => {
    const prevMode = prevModeRef.current;
    prevModeRef.current = next.access_mode;
    setAccessState(next);
    setHasLoadedFromBackend(true);

    if (isRealtimeUpdate) {
      if (prevMode === 'payments_only' && next.access_mode === 'full') {
        const unlockedEvent: UnlockedRealtimeEvent = {
          type: 'subscription',
          targetId: 'monthly',
          at: Date.now(),
          label: 'Subscription verified! Full access has been restored.',
        };
        setLastUnlockedEvent(unlockedEvent);
        onUnlockedRef.current?.(unlockedEvent);
      } else {
        const newCourseId = next.active_short_course_ids.find(
          (id) => !prevShortCoursesRef.current.has(id)
        );
        const newMaterialId = next.active_material_ids.find(
          (id) => !prevMaterialsRef.current.has(id)
        );
        const newTuitionId = next.active_tuition_ids.find(
          (id) => !prevTuitionRef.current.has(id)
        );
        if (newCourseId) {
          const evt: UnlockedRealtimeEvent = {
            type: 'short_course',
            targetId: newCourseId,
            at: Date.now(),
            label: 'Short course payment verified! Your course is now unlocked.',
          };
          setLastUnlockedEvent(evt);
          onUnlockedRef.current?.(evt);
        } else if (newMaterialId) {
          const evt: UnlockedRealtimeEvent = {
            type: 'paid_material',
            targetId: newMaterialId,
            at: Date.now(),
            label: 'Material unlocked! You can now open this file or video.',
          };
          setLastUnlockedEvent(evt);
          onUnlockedRef.current?.(evt);
        } else if (newTuitionId) {
          const evt: UnlockedRealtimeEvent = {
            type: 'tuition',
            targetId: newTuitionId,
            at: Date.now(),
            label: 'Tuition payment verified! Your booking is now unlocked.',
          };
          setLastUnlockedEvent(evt);
          onUnlockedRef.current?.(evt);
        }
      }
    }

    prevShortCoursesRef.current = new Set(next.active_short_course_ids);
    prevMaterialsRef.current = new Set(next.active_material_ids);
    prevTuitionRef.current = new Set(next.active_tuition_ids);
  }, []);

  const refresh = useCallback(async (isRealtimeUpdate = false): Promise<UserAccessState | null> => {
    const currentProfile = profileRef.current;
    if (!currentProfile?.id) return null;
    if (currentProfile.id === ADMIN_SESSION_PROFILE_ID || currentProfile.role === 'admin') {
      const adminState = deriveUserAccessState({ role: 'admin' });
      applyAccessState(adminState, false);
      return adminState;
    }

    setLoading(true);
    try {
      const next = await fetchUserAccessState(currentProfile);
      applyAccessState(next, isRealtimeUpdate);
      return next;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, [applyAccessState]);

  // Load on mount / user change and subscribe to Realtime updates
  useEffect(() => {
    const userId = profile?.id;
    if (!userId || userId === ADMIN_SESSION_PROFILE_ID || profile?.role === 'admin') {
      if (profile?.role === 'admin') {
        applyAccessState(deriveUserAccessState({ role: 'admin' }), false);
      } else {
        setHasLoadedFromBackend(false);
      }
      return;
    }

    let active = true;
    const initialDerived = deriveUserAccessState({
      role: profile.role,
      subscription_tier: profile.subscription_tier,
      subscription_status: profile.subscription_status,
      subscription_ends_at: profile.subscription_ends_at,
      trial_ends_at: profile.trial_ends_at,
    });
    prevModeRef.current = initialDerived.access_mode;
    setAccessState(initialDerived);

    void refresh(false);

    const handleRealtimeChange = (payload: AccessStateRealtimePayload) => {
      if (!active) return;

      // Immediately dispatch a granular unlock event when an entitlement row arrives
      if (payload.table === 'user_entitlements' && payload.newRow) {
        const ent = payload.newRow as unknown as UserEntitlement;
        if (isEntitlementActive(ent)) {
          const kind = String(ent.entitlement_type ?? '').trim().toLowerCase();
          const targetId = getEntitlementTargetId(ent);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('myscholar:entitlement-unlocked', {
                detail: { entitlement_type: kind, target_id: targetId, row: ent },
              })
            );
          }
          if (kind === 'subscription') {
            const evt: UnlockedRealtimeEvent = {
              type: 'subscription',
              targetId: targetId || 'monthly',
              at: Date.now(),
              label: 'Subscription verified! Full access has been restored.',
            };
            setLastUnlockedEvent(evt);
            onUnlockedRef.current?.(evt);
          } else if (kind === 'short_course' && targetId) {
            const evt: UnlockedRealtimeEvent = {
              type: 'short_course',
              targetId,
              at: Date.now(),
              label: 'Short course payment verified! Your course is now unlocked.',
            };
            setLastUnlockedEvent(evt);
            onUnlockedRef.current?.(evt);
          } else if ((kind === 'paid_material' || kind === 'material') && targetId) {
            const evt: UnlockedRealtimeEvent = {
              type: kind === 'material' ? 'material' : 'paid_material',
              targetId,
              at: Date.now(),
              label: 'Paid material unlocked! You can now open it immediately.',
            };
            setLastUnlockedEvent(evt);
            onUnlockedRef.current?.(evt);
          } else if (kind === 'tuition' && targetId) {
            const evt: UnlockedRealtimeEvent = {
              type: 'tuition',
              targetId,
              at: Date.now(),
              label: 'Tuition payment verified! Your lesson booking is unlocked.',
            };
            setLastUnlockedEvent(evt);
            onUnlockedRef.current?.(evt);
          }
        }
      }

      if (payload.table === 'short_course_enrollments' && payload.newRow && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('myscholar:enrollment-updated', { detail: payload.newRow })
        );
      }

      if (payload.table === 'payments' && payload.newRow && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('myscholar:payment-updated', { detail: payload.newRow })
        );
      }

      void (async () => {
        const [, refreshedProfile] = await Promise.all([
          refresh(true),
          fetchProfile(userId).catch(() => null),
        ]);
        if (active && refreshedProfile) {
          onProfileRefreshedRef.current?.(refreshedProfile);
        }
      })();
    };

    const unsubscribe = subscribeToAccessStateChanges(userId, handleRealtimeChange);

    return () => {
      active = false;
      unsubscribe();
    };
  }, [profile?.id, profile?.role, applyAccessState, refresh]);

  // 60-second client check against subscription_expires_at so staying on a tab past expiry locks immediately
  useEffect(() => {
    if (!profile?.id || profile.role === 'admin') return;

    const timer = window.setInterval(() => {
      setAccessState((current) => {
        if (
          hasSubscriptionTimestampExpired(current.access_mode, current.subscription_expires_at, {
            isAdmin: false,
            nowMs: Date.now(),
          })
        ) {
          prevModeRef.current = 'payments_only';
          onSubscriptionExpiredRef.current?.();
          return {
            ...current,
            access_mode: 'payments_only',
            subscription_status: 'expired',
          };
        }
        return current;
      });
    }, EXPIRY_CHECK_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [profile?.id, profile?.role]);

  // Listen for HTTP 402 SUBSCRIPTION_EXPIRED responses from protected API routes
  useEffect(() => {
    if (typeof window === 'undefined' || !profile?.id || profile.role === 'admin') return;

    const handleExpiredEvent = () => {
      setAccessState((current) => {
        prevModeRef.current = 'payments_only';
        return {
          ...current,
          access_mode: 'payments_only',
          subscription_status: current.subscription_status === 'revoked' ? 'revoked' : 'expired',
        };
      });
      onSubscriptionExpiredRef.current?.();
      void refresh(false);
    };

    window.addEventListener('myscholar:subscription-expired', handleExpiredEvent);

    // Intercept same-origin /api/* 402 SUBSCRIPTION_EXPIRED responses so every protected route
    // automatically engages the payments-only lock without modifying every individual fetch call.
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const response = await originalFetch(input, init);
      if (response.status === 402) {
        const urlStr =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.pathname
              : input.url;
        if (urlStr.includes('/api/')) {
          void response
            .clone()
            .json()
            .then((body: { error?: string; redirectTab?: string } | null) => {
              if (
                body?.error === 'SUBSCRIPTION_EXPIRED' ||
                body?.redirectTab === 'payments'
              ) {
                window.dispatchEvent(new CustomEvent('myscholar:subscription-expired'));
              }
            })
            .catch(() => {
              // ignore non-JSON 402 bodies
            });
        }
      }
      return response;
    };

    return () => {
      window.removeEventListener('myscholar:subscription-expired', handleExpiredEvent);
      window.fetch = originalFetch;
    };
  }, [profile?.id, profile?.role, refresh]);

  const clearLastUnlockedEvent = useCallback(() => {
    setLastUnlockedEvent(null);
  }, []);

  return {
    accessState,
    accessMode: profile?.role === 'admin' ? 'full' : accessState.access_mode,
    subscriptionExpiresAt: accessState.subscription_expires_at,
    activeShortCourseIds: accessState.active_short_course_ids,
    activeMaterialIds: accessState.active_material_ids,
    activeTuitionIds: accessState.active_tuition_ids,
    entitlements: hasLoadedFromBackend ? accessState.entitlements : null,
    loading,
    lastUnlockedEvent,
    clearLastUnlockedEvent,
    refresh: () => refresh(false),
  };
}

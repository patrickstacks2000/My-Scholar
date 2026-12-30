export type EntitlementType =
  | 'subscription'
  | 'trial'
  | 'course'
  | 'short_course'
  | 'paper'
  | 'paid_material'
  | 'material'
  | 'tuition'
  | 'exam_unlock';

export type EntitlementStatus = 'active' | 'expired' | 'revoked';

export type AccessMode = 'full' | 'payments_only';

export const SUBSCRIPTION_EXPIRED_BANNER =
  'Your subscription has expired. Submit or verify your renewal payment here to restore full access immediately.';

export const ONE_TIME_ENTITLEMENT_TYPES: ReadonlyArray<EntitlementType> = [
  'course',
  'short_course',
  'paper',
  'paid_material',
  'material',
  'tuition',
  'exam_unlock',
];

export const REVOCATION_PAYMENT_STATUSES = [
  'refunded',
  'rejected',
  'cancelled',
  'chargeback',
] as const;

export type RevocationPaymentStatus = (typeof REVOCATION_PAYMENT_STATUSES)[number];

export interface UserEntitlement {
  id?: string;
  user_id: string;
  entitlement_type: EntitlementType | string;
  resource_id?: string | null;
  target_id?: string | null;
  source_payment_id?: string | null;
  status: EntitlementStatus | string;
  starts_at?: string | null;
  expires_at?: string | null;
  revoked_at?: string | null;
  revoked_reason?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface UserAccessState {
  access_mode: AccessMode;
  subscription_status: 'active' | 'trial' | 'expired' | 'revoked' | 'none';
  subscription_expires_at: string | null;
  active_short_course_ids: string[];
  active_material_ids: string[];
  active_tuition_ids: string[];
  pending_payment_count: number;
  entitlements: UserEntitlement[];
}

export function isRevocationPaymentStatus(status: unknown): status is RevocationPaymentStatus {
  const clean = String(status ?? '').trim().toLowerCase();
  return (REVOCATION_PAYMENT_STATUSES as ReadonlyArray<string>).includes(clean);
}

export function isOneTimeEntitlementType(entitlementType: unknown): boolean {
  const clean = String(entitlementType ?? '').trim().toLowerCase();
  return (ONE_TIME_ENTITLEMENT_TYPES as ReadonlyArray<string>).includes(clean);
}

export function getEntitlementTargetId(
  entitlement: Pick<UserEntitlement, 'resource_id' | 'target_id'> | null | undefined
): string {
  return String(entitlement?.target_id ?? entitlement?.resource_id ?? '').trim();
}

/**
 * Single canonical entitlement check matching public.active_user_entitlements:
 * status = 'active' AND (expires_at IS NULL OR expires_at > now()).
 *
 * Note: Time-limited plans (subscription / trial) must always store a concrete expires_at;
 * one-time purchases (short_course, paid_material/material, tuition, exam_unlock) use expires_at = null
 * so they remain unlocked even after a subscription expires.
 */
export function isEntitlementActive(
  entitlement: Pick<UserEntitlement, 'status' | 'expires_at' | 'entitlement_type'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!entitlement) return false;
  if (String(entitlement.status ?? '').trim().toLowerCase() !== 'active') {
    return false;
  }
  const rawExpires = entitlement.expires_at;
  if (rawExpires === null || rawExpires === undefined || rawExpires === '') {
    // Only one-time purchases may remain active with NULL expires_at.
    // Subscriptions/trials without expires_at are strictly treated as expired.
    const kind = String(entitlement.entitlement_type ?? '').trim().toLowerCase();
    if (kind === 'subscription' || kind === 'trial') {
      return false;
    }
    return true;
  }
  const expiresMs = Date.parse(String(rawExpires));
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

export function getActiveEntitlements<
  T extends Pick<UserEntitlement, 'status' | 'expires_at' | 'entitlement_type'>
>(entitlements: ReadonlyArray<T> | null | undefined, nowMs: number = Date.now()): T[] {
  if (!Array.isArray(entitlements)) return [];
  return entitlements.filter((row) => isEntitlementActive(row, nowMs));
}

export function getLatestActiveSubscriptionEntitlement(
  entitlements: ReadonlyArray<UserEntitlement> | null | undefined,
  nowMs: number = Date.now()
): UserEntitlement | null {
  const activeSubs = getActiveEntitlements(entitlements, nowMs).filter(
    (e) => String(e.entitlement_type ?? '').trim().toLowerCase() === 'subscription'
  );
  if (activeSubs.length === 0) return null;
  activeSubs.sort((a, b) => Date.parse(String(b.expires_at)) - Date.parse(String(a.expires_at)));
  return activeSubs[0];
}

export function getLatestActiveTrialEntitlement(
  entitlements: ReadonlyArray<UserEntitlement> | null | undefined,
  nowMs: number = Date.now()
): UserEntitlement | null {
  const activeTrials = getActiveEntitlements(entitlements, nowMs).filter(
    (e) => String(e.entitlement_type ?? '').trim().toLowerCase() === 'trial'
  );
  if (activeTrials.length === 0) return null;
  activeTrials.sort((a, b) => Date.parse(String(b.expires_at)) - Date.parse(String(a.expires_at)));
  return activeTrials[0];
}

export function hasActiveSubscriptionEntitlement(
  entitlements: ReadonlyArray<UserEntitlement> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  return getLatestActiveSubscriptionEntitlement(entitlements, nowMs) !== null;
}

export function hasActiveResourceEntitlement(
  entitlements: ReadonlyArray<UserEntitlement> | null | undefined,
  entitlementType: 'short_course' | 'paid_material' | 'material' | 'tuition' | 'exam_unlock',
  resourceId: string,
  nowMs: number = Date.now()
): boolean {
  const cleanId = String(resourceId ?? '').trim();
  if (!cleanId) return false;
  const matchesType = (raw: unknown): boolean => {
    const t = String(raw ?? '').trim().toLowerCase();
    if (entitlementType === 'paid_material' || entitlementType === 'material') {
      return t === 'paid_material' || t === 'material';
    }
    return t === entitlementType;
  };
  return getActiveEntitlements(entitlements, nowMs).some(
    (e) => matchesType(e.entitlement_type) && getEntitlementTargetId(e) === cleanId
  );
}

/**
 * Derive a profile's subscription_status summary from user_entitlements.
 * Never returns 'active' if no non-expired active subscription entitlement exists.
 */
export function deriveSubscriptionStatus(
  entitlements: ReadonlyArray<UserEntitlement> | null | undefined,
  nowMs: number = Date.now()
): 'active' | 'trial' | 'expired' | 'revoked' | 'none' {
  if (hasActiveSubscriptionEntitlement(entitlements, nowMs)) return 'active';
  if (getLatestActiveTrialEntitlement(entitlements, nowMs)) return 'trial';
  const rows = Array.isArray(entitlements) ? entitlements : [];
  const subOrTrial = rows.filter((e) => {
    const t = String(e.entitlement_type ?? '').trim().toLowerCase();
    return t === 'subscription' || t === 'trial';
  });
  if (
    subOrTrial.some((e) => {
      if (String(e.status ?? '').toLowerCase() === 'expired') return true;
      if (String(e.status ?? '').toLowerCase() === 'active' && e.expires_at) {
        const ms = Date.parse(String(e.expires_at));
        return Number.isFinite(ms) && ms <= nowMs;
      }
      return false;
    })
  ) {
    return 'expired';
  }
  if (subOrTrial.some((e) => String(e.status ?? '').toLowerCase() === 'revoked')) {
    return 'revoked';
  }
  return 'none';
}

function toStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((item) => String(item ?? '').trim())
        .filter(Boolean)
    )
  );
}

export const PAID_SUBSCRIPTION_TIERS = new Set([
  'tier_1',
  'tier_2',
  'tier_2_pro',
  'monthly',
  'quarterly',
  'semester',
  'annual',
  'yearly',
  'student',
  'lecturer',
  'subscription',
  'subscription_30',
  'subscription:30d',
]);

export function isPaidSubscriptionTier(rawTier: string | null | undefined): boolean {
  const cleaned = String(rawTier ?? '').trim().toLowerCase();
  if (!cleaned) return false;
  return PAID_SUBSCRIPTION_TIERS.has(cleaned) || cleaned.startsWith('subscription:');
}

/**
 * Normalize an RPC response from public.get_user_access_state and re-check
 * subscription_expires_at against nowMs so stale tabs lock immediately.
 */
export function normalizeUserAccessState(
  raw: unknown,
  options?: { isAdmin?: boolean; nowMs?: number }
): UserAccessState {
  const nowMs = options?.nowMs ?? Date.now();
  const unwrapped = Array.isArray(raw) ? raw[0] : raw;
  const obj =
    unwrapped && typeof unwrapped === 'object' ? (unwrapped as Record<string, unknown>) : {};
  const entitlements = Array.isArray(obj.entitlements)
    ? getActiveEntitlements(obj.entitlements as UserEntitlement[], nowMs)
    : [];

  const activeShortCourseIds = toStringArray(obj.active_short_course_ids);
  const activeMaterialIds = toStringArray(obj.active_material_ids);
  const activeTuitionIds = toStringArray(obj.active_tuition_ids);

  for (const ent of entitlements) {
    const t = String(ent.entitlement_type ?? '').trim().toLowerCase();
    const targetId = getEntitlementTargetId(ent);
    if (!targetId) continue;
    if (t === 'short_course' && !activeShortCourseIds.includes(targetId)) {
      activeShortCourseIds.push(targetId);
    } else if ((t === 'paid_material' || t === 'material') && !activeMaterialIds.includes(targetId)) {
      activeMaterialIds.push(targetId);
    } else if (t === 'tuition' && !activeTuitionIds.includes(targetId)) {
      activeTuitionIds.push(targetId);
    }
  }

  const rawExpires =
    typeof obj.subscription_expires_at === 'string' && obj.subscription_expires_at.trim()
      ? obj.subscription_expires_at.trim()
      : null;

  if (options?.isAdmin) {
    return {
      access_mode: 'full',
      subscription_status: 'active',
      subscription_expires_at: null,
      active_short_course_ids: activeShortCourseIds,
      active_material_ids: activeMaterialIds,
      active_tuition_ids: activeTuitionIds,
      pending_payment_count: Number(obj.pending_payment_count) || 0,
      entitlements,
    };
  }

  const rawMode = String(obj.access_mode ?? '').trim().toLowerCase();
  const rawSubStatus = String(obj.subscription_status ?? 'none').trim().toLowerCase();
  const expiresMs = rawExpires ? Date.parse(rawExpires) : NaN;
  const isTimeValid = Number.isFinite(expiresMs) && expiresMs > nowMs;

  const modeFromRpc: AccessMode =
    rawMode === 'full' && isTimeValid ? 'full' : 'payments_only';

  const normalizedSubStatus: UserAccessState['subscription_status'] =
    modeFromRpc === 'full'
      ? rawSubStatus === 'trial'
        ? 'trial'
        : 'active'
      : rawSubStatus === 'revoked'
        ? 'revoked'
        : rawSubStatus === 'expired' ||
            (rawMode === 'full' && !isTimeValid) ||
            (rawExpires !== null && Number.isFinite(expiresMs) && expiresMs <= nowMs)
          ? 'expired'
          : 'none';

  return {
    access_mode: modeFromRpc,
    subscription_status: normalizedSubStatus,
    subscription_expires_at: rawExpires,
    active_short_course_ids: activeShortCourseIds,
    active_material_ids: activeMaterialIds,
    active_tuition_ids: activeTuitionIds,
    pending_payment_count: Number(obj.pending_payment_count) || 0,
    entitlements,
  };
}

/**
 * Fallback helper when get_user_access_state RPC has not been applied yet.
 * Strictly requires a concrete future expires_at for full access.
 */
export function deriveUserAccessState(params: {
  role?: string | null;
  subscription_tier?: string | null;
  subscription_status?: string | null;
  subscription_ends_at?: string | null;
  trial_ends_at?: string | null;
  entitlements?: ReadonlyArray<UserEntitlement> | null;
  nowMs?: number;
}): UserAccessState {
  const nowMs = params.nowMs ?? Date.now();
  const hasEntitlements = Array.isArray(params.entitlements);
  const activeEnts = hasEntitlements ? getActiveEntitlements(params.entitlements, nowMs) : [];

  const activeShortCourseIds = activeEnts
    .filter((e) => String(e.entitlement_type ?? '').trim().toLowerCase() === 'short_course')
    .map((e) => getEntitlementTargetId(e))
    .filter(Boolean);
  const activeMaterialIds = activeEnts
    .filter((e) => {
      const t = String(e.entitlement_type ?? '').trim().toLowerCase();
      return t === 'paid_material' || t === 'material';
    })
    .map((e) => getEntitlementTargetId(e))
    .filter(Boolean);
  const activeTuitionIds = activeEnts
    .filter((e) => String(e.entitlement_type ?? '').trim().toLowerCase() === 'tuition')
    .map((e) => getEntitlementTargetId(e))
    .filter(Boolean);

  if (String(params.role ?? '').trim().toLowerCase() === 'admin') {
    return {
      access_mode: 'full',
      subscription_status: 'active',
      subscription_expires_at: null,
      active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
      active_material_ids: Array.from(new Set(activeMaterialIds)),
      active_tuition_ids: Array.from(new Set(activeTuitionIds)),
      pending_payment_count: 0,
      entitlements: activeEnts,
    };
  }

  const rawTier = String(params.subscription_tier ?? '').trim().toLowerCase();
  const rawStatus = String(params.subscription_status ?? '').trim().toLowerCase();

  if (hasEntitlements) {
    const activeSub = getLatestActiveSubscriptionEntitlement(params.entitlements, nowMs);
    const activeTrial = getLatestActiveTrialEntitlement(params.entitlements, nowMs);
    if (activeSub?.expires_at) {
      return {
        access_mode: 'full',
        subscription_status: 'active',
        subscription_expires_at: String(activeSub.expires_at),
        active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
        active_material_ids: Array.from(new Set(activeMaterialIds)),
        active_tuition_ids: Array.from(new Set(activeTuitionIds)),
        pending_payment_count: 0,
        entitlements: activeEnts,
      };
    }
    if (activeTrial?.expires_at) {
      return {
        access_mode: 'full',
        subscription_status: 'trial',
        subscription_expires_at: String(activeTrial.expires_at),
        active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
        active_material_ids: Array.from(new Set(activeMaterialIds)),
        active_tuition_ids: Array.from(new Set(activeTuitionIds)),
        pending_payment_count: 0,
        entitlements: activeEnts,
      };
    }
    const hasSubRecord = (params.entitlements ?? []).some(
      (e) => String(e.entitlement_type ?? '').trim().toLowerCase() === 'subscription'
    );
    const hasRevokedSub = (params.entitlements ?? []).some(
      (e) =>
        String(e.entitlement_type ?? '').trim().toLowerCase() === 'subscription' &&
        String(e.status ?? '').trim().toLowerCase() === 'revoked'
    );
    const hasTrialRecord = (params.entitlements ?? []).some(
      (e) => String(e.entitlement_type ?? '').trim().toLowerCase() === 'trial'
    );
    const profileSubMs = params.subscription_ends_at ? Date.parse(params.subscription_ends_at) : NaN;
    const hasFutureProfilePaidSub =
      isPaidSubscriptionTier(rawTier) &&
      rawStatus !== 'revoked' &&
      !hasRevokedSub &&
      Number.isFinite(profileSubMs) &&
      profileSubMs > nowMs;

    if (hasRevokedSub || rawStatus === 'revoked') {
      return {
        access_mode: 'payments_only',
        subscription_status: 'revoked',
        subscription_expires_at: params.subscription_ends_at ?? params.trial_ends_at ?? null,
        active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
        active_material_ids: Array.from(new Set(activeMaterialIds)),
        active_tuition_ids: Array.from(new Set(activeTuitionIds)),
        pending_payment_count: 0,
        entitlements: activeEnts,
      };
    }

    // Do not let an old expired trial row shadow a valid paid subscription date on profiles.
    if (hasFutureProfilePaidSub && !hasSubRecord) {
      return {
        access_mode: 'full',
        subscription_status: 'active',
        subscription_expires_at: params.subscription_ends_at ?? null,
        active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
        active_material_ids: Array.from(new Set(activeMaterialIds)),
        active_tuition_ids: Array.from(new Set(activeTuitionIds)),
        pending_payment_count: 0,
        entitlements: activeEnts,
      };
    }

    if (hasSubRecord || hasTrialRecord) {
      const derived = deriveSubscriptionStatus(params.entitlements, nowMs);
      return {
        access_mode: 'payments_only',
        subscription_status:
          derived === 'active' || derived === 'trial' ? 'expired' : derived,
        subscription_expires_at: params.subscription_ends_at ?? params.trial_ends_at ?? null,
        active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
        active_material_ids: Array.from(new Set(activeMaterialIds)),
        active_tuition_ids: Array.from(new Set(activeTuitionIds)),
        pending_payment_count: 0,
        entitlements: activeEnts,
      };
    }
  }

  const isPaidTier = isPaidSubscriptionTier(rawTier);

  const subMs = params.subscription_ends_at ? Date.parse(params.subscription_ends_at) : NaN;
  if (isPaidTier && rawStatus !== 'revoked' && Number.isFinite(subMs) && subMs > nowMs) {
    return {
      access_mode: 'full',
      subscription_status: 'active',
      subscription_expires_at: params.subscription_ends_at ?? null,
      active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
      active_material_ids: Array.from(new Set(activeMaterialIds)),
      active_tuition_ids: Array.from(new Set(activeTuitionIds)),
      pending_payment_count: 0,
      entitlements: activeEnts,
    };
  }

  const trialMs = params.trial_ends_at ? Date.parse(params.trial_ends_at) : NaN;
  if (rawTier === 'trial' && rawStatus !== 'revoked' && Number.isFinite(trialMs) && trialMs > nowMs) {
    return {
      access_mode: 'full',
      subscription_status: 'trial',
      subscription_expires_at: params.trial_ends_at ?? null,
      active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
      active_material_ids: Array.from(new Set(activeMaterialIds)),
      active_tuition_ids: Array.from(new Set(activeTuitionIds)),
      pending_payment_count: 0,
      entitlements: activeEnts,
    };
  }

  return {
    access_mode: 'payments_only',
    subscription_status:
      rawStatus === 'revoked'
        ? 'revoked'
        : isPaidTier || rawStatus === 'expired' || Number.isFinite(subMs) || Number.isFinite(trialMs)
          ? 'expired'
          : 'none',
    subscription_expires_at: params.subscription_ends_at ?? params.trial_ends_at ?? null,
    active_short_course_ids: Array.from(new Set(activeShortCourseIds)),
    active_material_ids: Array.from(new Set(activeMaterialIds)),
    active_tuition_ids: Array.from(new Set(activeTuitionIds)),
    pending_payment_count: 0,
    entitlements: activeEnts,
  };
}

/**
 * Pure check for the client-side 60-second expiry timer.
 */
export function hasSubscriptionTimestampExpired(
  accessMode: AccessMode,
  subscriptionExpiresAt: string | null | undefined,
  options?: { isAdmin?: boolean; nowMs?: number }
): boolean {
  if (options?.isAdmin) return false;
  if (accessMode !== 'full') return false;
  if (!subscriptionExpiresAt) return true;
  const expiresMs = Date.parse(subscriptionExpiresAt);
  const nowMs = options?.nowMs ?? Date.now();
  return !Number.isFinite(expiresMs) || expiresMs <= nowMs;
}


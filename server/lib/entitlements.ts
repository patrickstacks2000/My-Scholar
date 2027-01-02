import type { Request, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createScopedSupabaseClient,
  supabaseAdmin,
  SUPABASE_SERVICE_ROLE_KEY,
} from './supabaseAdmin.ts';
import {
  deriveSubscriptionStatus,
  deriveUserAccessState,
  getActiveEntitlements,
  hasActiveSubscriptionEntitlement,
  isEntitlementActive,
  isPaidSubscriptionTier,
  isRevocationPaymentStatus,
  normalizeUserAccessState,
  type EntitlementType,
  type UserAccessState,
  type UserEntitlement,
} from '../../src/utils/entitlements.ts';
import {
  getSubscriptionDurationDays,
  isSubscriptionPaymentRecord,
} from '../../src/utils/paymentConstraints.ts';
import { isStrictUuid } from '../../src/utils/paymentCheckout.ts';
import {
  evaluatePaidAccessRecord,
  type PaidAccessDecision,
  type PaidAccessEvaluationInput,
  type PaidAccessIdentity,
  type PaidAccessPolicy,
} from './paidAccessPolicy.ts';

export {
  evaluatePaidAccessRecord,
  getActiveEntitlements,
  hasActiveSubscriptionEntitlement,
  isEntitlementActive,
  isRevocationPaymentStatus,
  type EntitlementType,
  type PaidAccessDecision,
  type PaidAccessEvaluationInput,
  type PaidAccessIdentity,
  type PaidAccessPolicy,
  type UserAccessState,
  type UserEntitlement,
};

let entitlementsTableAvailable: boolean | null = null;
let paidMaterialUnlocksTableAvailable: boolean | null = null;
let loggedEntitlementPermissionWarning = false;

function normalizeEntitlementRow(row: Record<string, unknown>): UserEntitlement {
  const resourceId = row.resource_id ?? row.target_id ?? null;
  return {
    ...(row as unknown as UserEntitlement),
    resource_id: resourceId !== null && resourceId !== undefined ? String(resourceId) : undefined,
  };
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const msg = String(error.message ?? '').toLowerCase();
  return (
    (msg.includes('user_entitlements') || msg.includes('active_user_entitlements')) &&
    (msg.includes('does not exist') || msg.includes('could not find') || msg.includes('schema cache'))
  );
}

function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  return /column .* does not exist|schema cache/i.test(String(error.message ?? ''));
}

function isPermissionDeniedError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42501') return true;
  return /permission denied|row-level security/i.test(String(error.message ?? ''));
}

function logPermissionWarningOnce(context: string): void {
  if (loggedEntitlementPermissionWarning) return;
  loggedEntitlementPermissionWarning = true;
  console.warn(
    `[entitlements] Skipping ${context}: SUPABASE_SERVICE_ROLE_KEY is required for user_entitlements writes.`
  );
}

/**
 * Fetch all active entitlements for a user from public.active_user_entitlements
 * (falling back to public.user_entitlements filtered by status='active' and expires_at).
 * Returns null if the user_entitlements migration has not been applied yet.
 */
export async function getActiveUserEntitlements(
  userId: string,
  client: SupabaseClient = supabaseAdmin
): Promise<UserEntitlement[] | null> {
  const cleanUserId = String(userId ?? '').trim();
  if (!cleanUserId) return [];
  if (entitlementsTableAvailable === false) return null;

  const viewRes = await client
    .from('active_user_entitlements')
    .select(
      'id, user_id, entitlement_type, resource_id, source_payment_id, status, starts_at, expires_at, revoked_at, revoked_reason, metadata, created_at, updated_at'
    )
    .eq('user_id', cleanUserId);

  if (!viewRes.error) {
    entitlementsTableAvailable = true;
    return getActiveEntitlements(
      ((viewRes.data ?? []) as Array<Record<string, unknown>>).map(normalizeEntitlementRow)
    );
  }

  let tableRes = await client
    .from('user_entitlements')
    .select(
      'id, user_id, entitlement_type, resource_id, source_payment_id, status, starts_at, expires_at, revoked_at, revoked_reason, metadata, created_at, updated_at'
    )
    .eq('user_id', cleanUserId)
    .eq('status', 'active');

  if (tableRes.error && isMissingColumnError(tableRes.error)) {
    const legacyTableRes = await client
      .from('user_entitlements')
      .select(
        'id, user_id, entitlement_type, target_id, source_payment_id, status, starts_at, expires_at, created_at, updated_at'
      )
      .eq('user_id', cleanUserId)
      .eq('status', 'active');
    tableRes = legacyTableRes as unknown as typeof tableRes;
  }

  if (tableRes.error) {
    if (isMissingTableError(tableRes.error)) {
      entitlementsTableAvailable = false;
      return null;
    }
    if (!isPermissionDeniedError(tableRes.error)) {
      console.error(
        `[entitlements] Failed to query user_entitlements: ${JSON.stringify({
          code: tableRes.error.code,
          message: tableRes.error.message,
          userId: cleanUserId,
        })}`
      );
    }
    return [];
  }

  entitlementsTableAvailable = true;
  return getActiveEntitlements(
    ((tableRes.data ?? []) as Array<Record<string, unknown>>).map(normalizeEntitlementRow)
  );
}

/**
 * Look up a specific entitlement row (including revoked/expired) so we can block
 * access immediately when revoked even if a legacy enrollment table still exists.
 */
async function fetchSingleEntitlement(
  userId: string,
  entitlementType: EntitlementType,
  resourceId: string
): Promise<{ missingTable: boolean; row: UserEntitlement | null }> {
  if (entitlementsTableAvailable === false) {
    return { missingTable: true, row: null };
  }

  let res = await supabaseAdmin
    .from('user_entitlements')
    .select(
      'id, user_id, entitlement_type, resource_id, source_payment_id, status, starts_at, expires_at, revoked_at, revoked_reason'
    )
    .eq('user_id', userId)
    .eq('entitlement_type', entitlementType)
    .eq('resource_id', resourceId)
    .maybeSingle();

  if (res.error && isMissingColumnError(res.error)) {
    const legacyRes = await supabaseAdmin
      .from('user_entitlements')
      .select(
        'id, user_id, entitlement_type, target_id, source_payment_id, status, starts_at, expires_at'
      )
      .eq('user_id', userId)
      .eq('entitlement_type', entitlementType)
      .eq('target_id', resourceId)
      .maybeSingle();
    res = legacyRes as unknown as typeof res;
  }

  if (res.error) {
    if (isMissingTableError(res.error)) {
      entitlementsTableAvailable = false;
      return { missingTable: true, row: null };
    }
    if (!isPermissionDeniedError(res.error)) {
      console.error(
        `[entitlements] fetchSingleEntitlement failed: ${JSON.stringify({
          code: res.error.code,
          message: res.error.message,
          userId,
          entitlementType,
          resourceId,
        })}`
      );
    }
    return { missingTable: false, row: null };
  }

  entitlementsTableAvailable = true;
  return {
    missingTable: false,
    row: res.data ? normalizeEntitlementRow(res.data as unknown as Record<string, unknown>) : null,
  };
}

/**
 * Grant or renew a user_entitlements row.
 * One-time purchases (short_course, paid_material, tuition, exam_unlock) pass expiresAt = null.
 * Subscriptions & trials MUST pass a concrete future ISO timestamp for expiresAt.
 */
export async function grantUserEntitlement(params: {
  userId: string;
  entitlementType: EntitlementType;
  resourceId?: string;
  sourcePaymentId?: string | null;
  expiresAt?: string | null;
  startsAt?: string;
  metadata?: Record<string, unknown>;
}): Promise<boolean> {
  const cleanUserId = String(params.userId ?? '').trim();
  if (!cleanUserId) return false;
  if (entitlementsTableAvailable === false) return false;
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    logPermissionWarningOnce('grantUserEntitlement');
    return false;
  }

  const resourceId =
    params.resourceId !== undefined && params.resourceId !== null
      ? String(params.resourceId).trim()
      : params.entitlementType === 'subscription'
        ? 'monthly'
        : params.entitlementType === 'trial'
          ? 'default'
          : '';

  const nowIso = new Date().toISOString();
  const payload = {
    user_id: cleanUserId,
    entitlement_type: params.entitlementType,
    resource_id: resourceId,
    source_payment_id: params.sourcePaymentId ?? null,
    status: 'active',
    starts_at: params.startsAt ?? nowIso,
    expires_at: params.expiresAt ?? null,
    revoked_at: null,
    revoked_reason: null,
    metadata: params.metadata ?? {},
    updated_at: nowIso,
  };

  let { error } = await supabaseAdmin
    .from('user_entitlements')
    .upsert(payload, { onConflict: 'user_id,entitlement_type,resource_id' });

  // Retry without source_payment_id if FK fails on synthetic/non-matching payment ID
  if (
    error &&
    error.code === '23503' &&
    payload.source_payment_id &&
    String(error.message ?? '').toLowerCase().includes('source_payment_id')
  ) {
    const retryNoPayment = await supabaseAdmin
      .from('user_entitlements')
      .upsert(
        { ...payload, source_payment_id: null },
        { onConflict: 'user_id,entitlement_type,resource_id' }
      );
    error = retryNoPayment.error;
  }

  // Fallback to manual select -> update/insert if ON CONFLICT unique constraint is missing
  if (error && error.code === '42P10') {
    const existing = await supabaseAdmin
      .from('user_entitlements')
      .select('id')
      .eq('user_id', cleanUserId)
      .eq('entitlement_type', params.entitlementType)
      .eq('resource_id', resourceId)
      .maybeSingle();

    if (!existing.error && existing.data?.id) {
      const upd = await supabaseAdmin
        .from('user_entitlements')
        .update(payload)
        .eq('id', existing.data.id);
      error = upd.error;
    } else if (!existing.error) {
      const ins = await supabaseAdmin.from('user_entitlements').insert(payload);
      error = ins.error;
    }
  }

  // Fallback to legacy live schema (target_id instead of resource_id, no revoked_at/revoked_reason/metadata)
  if (error && isMissingColumnError(error)) {
    const legacyPayload: Record<string, unknown> = {
      user_id: cleanUserId,
      entitlement_type: params.entitlementType,
      target_id: resourceId,
      source_payment_id: params.sourcePaymentId ?? null,
      status: 'active',
      starts_at: params.startsAt ?? nowIso,
      expires_at: params.expiresAt ?? null,
      updated_at: nowIso,
    };
    const existingLegacy = await supabaseAdmin
      .from('user_entitlements')
      .select('id')
      .eq('user_id', cleanUserId)
      .eq('entitlement_type', params.entitlementType)
      .eq('target_id', resourceId)
      .maybeSingle();
    if (!existingLegacy.error && existingLegacy.data?.id) {
      const upd = await supabaseAdmin
        .from('user_entitlements')
        .update(legacyPayload)
        .eq('id', existingLegacy.data.id);
      error = upd.error;
    } else if (!existingLegacy.error) {
      const ins = await supabaseAdmin.from('user_entitlements').insert(legacyPayload);
      error = ins.error;
    } else {
      error = existingLegacy.error;
    }
  }

  if (error) {
    if (isMissingTableError(error)) {
      entitlementsTableAvailable = false;
      return false;
    }
    if (isPermissionDeniedError(error)) {
      logPermissionWarningOnce('grantUserEntitlement');
      return false;
    }
    console.error(
      `[entitlements] grantUserEntitlement failed: ${JSON.stringify({
        code: error.code ?? null,
        message: error.message ?? null,
        details: (error as { details?: string | null }).details ?? null,
        hint: (error as { hint?: string | null }).hint ?? null,
        userId: cleanUserId,
        entitlementType: params.entitlementType,
        resourceId,
      })}`
    );
    return false;
  }

  entitlementsTableAvailable = true;

  const derivedItemType =
    params.entitlementType === 'paid_material'
      ? 'paper'
      : params.entitlementType;
  const derivedItemKey =
    params.entitlementType === 'subscription'
      ? 'subscription:30d'
      : `${derivedItemType}:${resourceId}`;
  const billingModeMeta =
    params.metadata && String(params.metadata.billing_mode ?? '').toLowerCase() === 'advance'
      ? 'advance'
      : 'standard';
  const periodsMeta = Number(params.metadata?.periods ?? 1);
  await syncEntitlementLedgerEntry({
    userId: cleanUserId,
    itemType: derivedItemType,
    itemKey: derivedItemKey,
    courseId: derivedItemType === 'course' && isStrictUuid(resourceId) ? resourceId : null,
    shortCourseId: derivedItemType === 'short_course' && isStrictUuid(resourceId) ? resourceId : null,
    paperId: derivedItemType === 'paper' && isStrictUuid(resourceId) ? resourceId : null,
    billingMode: billingModeMeta,
    periods: Number.isInteger(periodsMeta) && periodsMeta >= 1 ? periodsMeta : 1,
    sourcePaymentId: params.sourcePaymentId ?? null,
    startsAt: params.startsAt ?? nowIso,
    expiresAt: params.expiresAt ?? null,
  });

  return true;
}

export async function checkActiveEntitlementLedgerServer(
  userId: string,
  itemKey: string
): Promise<{ active: boolean; expiresAt: string | null }> {
  const cleanUserId = String(userId ?? '').trim();
  const cleanKey = String(itemKey ?? '').trim();
  if (!cleanUserId || !cleanKey) return { active: false, expiresAt: null };

  const colonIdx = cleanKey.indexOf(':');
  const keyType = (colonIdx > 0 ? cleanKey.slice(0, colonIdx) : cleanKey).toLowerCase();
  const keyTarget = colonIdx > 0 ? cleanKey.slice(colonIdx + 1).trim() : '';
  const isMaterialKey = (keyType === 'paper' || keyType === 'paid_material') && Boolean(keyTarget);
  const candidateKeys = isMaterialKey
    ? [`paper:${keyTarget}`, `paid_material:${keyTarget}`]
    : [cleanKey];

  const nowMs = Date.now();
  const { data: ledgerRows, error: ledgerErr } = await supabaseAdmin
    .from('entitlement_ledger')
    .select('id, status, expires_at')
    .eq('user_id', cleanUserId)
    .in('item_key', candidateKeys)
    .eq('status', 'active')
    .limit(5);

  if (!ledgerErr && Array.isArray(ledgerRows)) {
    for (const row of ledgerRows as Array<{ expires_at?: string | null }>) {
      if (!row.expires_at) {
        return { active: true, expiresAt: null };
      }
      const expMs = Date.parse(String(row.expires_at));
      if (Number.isFinite(expMs) && expMs > nowMs) {
        return { active: true, expiresAt: String(row.expires_at) };
      }
    }
    if (!isMaterialKey) {
      return { active: false, expiresAt: null };
    }
  }

  // Fallback when entitlement_ledger table is not yet created or material was unlocked via paid_material_unlocks
  const entType = (keyType === 'paper' ? 'paid_material' : keyType) as EntitlementType;
  const entResource = keyType === 'subscription' ? 'monthly' : keyTarget;

  if (keyType === 'subscription') {
    const activeSub = await checkActiveSubscriptionAccess(cleanUserId);
    if (activeSub) {
      const { data: prof } = await supabaseAdmin
        .from('profiles')
        .select('subscription_ends_at')
        .eq('id', cleanUserId)
        .maybeSingle();
      return {
        active: true,
        expiresAt: prof?.subscription_ends_at ? String(prof.subscription_ends_at) : null,
      };
    }
    return { active: false, expiresAt: null };
  }

  const single = await fetchSingleEntitlement(cleanUserId, entType, entResource);
  if (single.row && isEntitlementActive(single.row, nowMs)) {
    return {
      active: true,
      expiresAt: single.row.expires_at ? String(single.row.expires_at) : null,
    };
  }

  if (isMaterialKey && paidMaterialUnlocksTableAvailable !== false) {
    const { data: unlockRow, error: unlockErr } = await supabaseAdmin
      .from('paid_material_unlocks')
      .select('id, verified')
      .eq('user_id', cleanUserId)
      .eq('resource_id', keyTarget)
      .eq('verified', true)
      .limit(1)
      .maybeSingle();
    if (unlockErr && isMissingTableError(unlockErr)) {
      paidMaterialUnlocksTableAvailable = false;
    } else if (!unlockErr && unlockRow) {
      paidMaterialUnlocksTableAvailable = true;
      return { active: true, expiresAt: null };
    }
  }

  return { active: false, expiresAt: null };
}

export async function syncEntitlementLedgerEntry(params: {
  userId: string;
  itemType: string;
  itemKey: string;
  courseId?: string | null;
  shortCourseId?: string | null;
  paperId?: string | null;
  billingMode?: 'standard' | 'advance';
  periods?: number;
  sourcePaymentId?: string | null;
  startsAt?: string;
  expiresAt?: string | null;
}): Promise<void> {
  if (!SUPABASE_SERVICE_ROLE_KEY) return;
  const cleanUserId = String(params.userId ?? '').trim();
  const cleanItemKey = String(params.itemKey ?? '').trim();
  if (!cleanUserId || !cleanItemKey) return;

  const nowIso = new Date().toISOString();
  const rowPayload = {
    user_id: cleanUserId,
    item_type: params.itemType,
    item_key: cleanItemKey,
    course_id: params.courseId && isStrictUuid(params.courseId) ? params.courseId : null,
    short_course_id:
      params.shortCourseId && isStrictUuid(params.shortCourseId) ? params.shortCourseId : null,
    paper_id: params.paperId && isStrictUuid(params.paperId) ? params.paperId : null,
    billing_mode: params.billingMode === 'advance' ? 'advance' : 'standard',
    periods: Number.isInteger(params.periods) && (params.periods as number) >= 1 ? params.periods : 1,
    source_payment_id: params.sourcePaymentId ?? null,
    status: 'active',
    starts_at: params.startsAt ?? nowIso,
    expires_at: params.expiresAt ?? null,
    updated_at: nowIso,
  };

  const { data: existing, error: lookupErr } = await supabaseAdmin
    .from('entitlement_ledger')
    .select('id')
    .eq('user_id', cleanUserId)
    .eq('item_key', cleanItemKey)
    .eq('status', 'active')
    .maybeSingle();

  if (lookupErr && (lookupErr.code === '42P01' || lookupErr.code === 'PGRST205')) {
    return;
  }

  if (existing?.id) {
    await supabaseAdmin
      .from('entitlement_ledger')
      .update(rowPayload)
      .eq('id', existing.id);
  } else {
    const ins = await supabaseAdmin.from('entitlement_ledger').insert(rowPayload);
    if (ins.error && ins.error.code === '23503') {
      await supabaseAdmin
        .from('entitlement_ledger')
        .insert({ ...rowPayload, source_payment_id: null });
    }
  }
}

/**
 * Recompute profiles.subscription_status (and clear stale active flags) from user_entitlements.
 * Never revokes one-time purchases.
 */
export async function refreshUserSubscriptionStatus(
  userId: string
): Promise<'active' | 'trial' | 'expired' | 'revoked' | 'none' | null> {
  const cleanUserId = String(userId ?? '').trim();
  if (!cleanUserId) return null;
  if (entitlementsTableAvailable === false || !SUPABASE_SERVICE_ROLE_KEY) return null;

  const rpcRes = await supabaseAdmin.rpc('refresh_user_subscription_status', {
    p_user_id: cleanUserId,
  });
  if (!rpcRes.error && typeof rpcRes.data === 'string') {
    const rpcStatus = rpcRes.data as 'active' | 'trial' | 'expired' | 'revoked' | 'none';
    if (rpcStatus === 'none') {
      const { data: prof } = await supabaseAdmin
        .from('profiles')
        .select('role, subscription_tier, subscription_status, subscription_ends_at, trial_ends_at')
        .eq('id', cleanUserId)
        .maybeSingle();
      const nowMs = Date.now();
      const rawTier = String(prof?.subscription_tier ?? '').trim().toLowerCase();
      const isPaidTier = isPaidSubscriptionTier(rawTier);
      const subMs = prof?.subscription_ends_at ? Date.parse(String(prof.subscription_ends_at)) : NaN;
      if (isPaidTier && Number.isFinite(subMs) && subMs > nowMs) {
        await supabaseAdmin
          .from('profiles')
          .update({ subscription_status: 'active' })
          .eq('id', cleanUserId)
          .neq('role', 'admin');
        return 'active';
      }
      const trialMs = prof?.trial_ends_at ? Date.parse(String(prof.trial_ends_at)) : NaN;
      if (rawTier === 'trial' && Number.isFinite(trialMs) && trialMs > nowMs) {
        await supabaseAdmin
          .from('profiles')
          .update({ subscription_status: 'trial' })
          .eq('id', cleanUserId)
          .neq('role', 'admin');
        return 'trial';
      }
    }
    return rpcStatus;
  }

  // Direct query fallback when RPC hasn't been deployed yet
  const { data: rows, error } = await supabaseAdmin
    .from('user_entitlements')
    .select('id, user_id, entitlement_type, resource_id, status, expires_at')
    .eq('user_id', cleanUserId)
    .in('entitlement_type', ['subscription', 'trial']);

  if (error) {
    if (isMissingTableError(error)) {
      entitlementsTableAvailable = false;
    } else if (!isPermissionDeniedError(error)) {
      console.error(
        `[entitlements] refreshUserSubscriptionStatus failed: ${JSON.stringify({
          code: error.code,
          message: error.message,
          userId: cleanUserId,
        })}`
      );
    }
    return null;
  }

  const typedRows = (rows ?? []) as UserEntitlement[];
  const nowMs = Date.now();

  const { data: prof } = await supabaseAdmin
    .from('profiles')
    .select('role, subscription_tier, subscription_status, subscription_ends_at, trial_ends_at')
    .eq('id', cleanUserId)
    .maybeSingle();

  // If no subscription/trial entitlement row exists yet, do NOT overwrite an active
  // profile subscription_ends_at / trial_ends_at back to 'none'.
  if (typedRows.length === 0) {
    const rawTier = String(prof?.subscription_tier ?? '').trim().toLowerCase();
    const rawStatus = String(prof?.subscription_status ?? '').trim().toLowerCase();
    if (rawStatus === 'revoked') return 'revoked';
    const isPaidTier = isPaidSubscriptionTier(rawTier);
    const subMs = prof?.subscription_ends_at ? Date.parse(String(prof.subscription_ends_at)) : NaN;
    if (isPaidTier && Number.isFinite(subMs) && subMs > nowMs) {
      return 'active';
    }
    const trialMs = prof?.trial_ends_at ? Date.parse(String(prof.trial_ends_at)) : NaN;
    if (rawTier === 'trial' && Number.isFinite(trialMs) && trialMs > nowMs) {
      return 'trial';
    }
  }

  const nextStatus = deriveSubscriptionStatus(typedRows, nowMs);

  // Mark overdue active subscription/trial rows expired
  const overdueIds = typedRows
    .filter(
      (r) =>
        r.id &&
        r.status === 'active' &&
        r.expires_at &&
        Number.isFinite(Date.parse(String(r.expires_at))) &&
        Date.parse(String(r.expires_at)) <= nowMs
    )
    .map((r) => String(r.id));

  if (overdueIds.length > 0) {
    await supabaseAdmin
      .from('user_entitlements')
      .update({ status: 'expired', updated_at: new Date().toISOString() })
      .in('id', overdueIds);
  }

  if (prof?.role !== 'admin') {
    const patch: Record<string, unknown> = { subscription_status: nextStatus };
    const activeSubs = typedRows
      .filter((r) => r.entitlement_type === 'subscription' && isEntitlementActive(r, nowMs))
      .sort((a, b) => Date.parse(String(b.expires_at)) - Date.parse(String(a.expires_at)));
    if (nextStatus === 'active' && activeSubs[0]?.expires_at) {
      patch.subscription_tier = 'tier_2';
      patch.subscription_ends_at = activeSubs[0].expires_at;
    } else if (nextStatus === 'revoked' || nextStatus === 'expired') {
      patch.subscription_ends_at = new Date(nowMs - 1000).toISOString();
    }
    const { error: profErr } = await supabaseAdmin
      .from('profiles')
      .update(patch)
      .eq('id', cleanUserId);
    if (profErr && isMissingColumnError(profErr)) {
      const { subscription_status: _ignored, ...legacyPatch } = patch;
      void _ignored;
      if (Object.keys(legacyPatch).length > 0) {
        await supabaseAdmin.from('profiles').update(legacyPatch).eq('id', cleanUserId);
      }
    }
  }

  return nextStatus;
}

/**
 * Revoke all entitlements linked to a refunded/rejected/cancelled/chargeback payment,
 * sync legacy enrollment/unlock tables, and refresh profiles.subscription_status.
 */
export async function revokeEntitlementsForPayment(
  paymentId: string,
  reason: string,
  fallback?: {
    userId?: string | null;
    plan?: string | null;
    paymentCategory?: string | null;
    bookingId?: string | null;
  }
): Promise<void> {
  const cleanPaymentId = String(paymentId ?? '').trim();
  const cleanReason = String(reason || 'refunded').trim().toLowerCase();
  const nowIso = new Date().toISOString();

  if (cleanPaymentId) {
    const rpcRes = await supabaseAdmin.rpc('revoke_entitlements_for_payment', {
      p_payment_id: cleanPaymentId,
      p_reason: cleanReason,
    });

    if (rpcRes.error && !isMissingTableError(rpcRes.error)) {
      // Fall back to direct updates (supports both modern resource_id and legacy target_id schemas)
      let updRes = await supabaseAdmin
        .from('user_entitlements')
        .update({
          status: 'revoked',
          revoked_at: nowIso,
          revoked_reason: cleanReason,
          updated_at: nowIso,
        })
        .eq('source_payment_id', cleanPaymentId)
        .neq('status', 'revoked');
      if (updRes.error && isMissingColumnError(updRes.error)) {
        updRes = await supabaseAdmin
          .from('user_entitlements')
          .update({
            status: 'revoked',
            updated_at: nowIso,
          })
          .eq('source_payment_id', cleanPaymentId)
          .neq('status', 'revoked');
      }
      if (updRes.error && !isMissingTableError(updRes.error)) {
        console.error(
          `[entitlements] revokeEntitlementsForPayment update failed: ${JSON.stringify({
            code: updRes.error.code,
            message: updRes.error.message,
            paymentId: cleanPaymentId,
          })}`
        );
      }
    }

    // Keep short_course_enrollments in sync when status/payment_id columns exist
    const enrollSync = await supabaseAdmin
      .from('short_course_enrollments')
      .update({ status: 'revoked', payment_verified: false })
      .eq('payment_id', cleanPaymentId);
    if (enrollSync.error && !isMissingColumnError(enrollSync.error) && !isMissingTableError(enrollSync.error)) {
      console.error(
        `[entitlements] short_course_enrollments revoke sync failed: ${JSON.stringify({
          code: enrollSync.error.code,
          message: enrollSync.error.message,
          paymentId: cleanPaymentId,
        })}`
      );
    }

    // Skip paid_material_unlocks once confirmed absent in live schema (PGRST205 / 42P01)
    if (paidMaterialUnlocksTableAvailable !== false) {
      const unlockSync = await supabaseAdmin
        .from('paid_material_unlocks')
        .update({ verified: false })
        .eq('payment_id', cleanPaymentId);
      if (unlockSync.error && isMissingTableError(unlockSync.error)) {
        paidMaterialUnlocksTableAvailable = false;
      } else if (!unlockSync.error) {
        paidMaterialUnlocksTableAvailable = true;
      }
    }

    await supabaseAdmin
      .from('entitlement_ledger')
      .update({ status: 'revoked', updated_at: nowIso })
      .eq('source_payment_id', cleanPaymentId)
      .neq('status', 'revoked')
      .then(() => undefined, () => undefined);
  }

  const userId = String(fallback?.userId ?? '').trim();
  const planStr = String(fallback?.plan ?? '').trim();
  const category = String(fallback?.paymentCategory ?? '').trim().toLowerCase();

  if (userId) {
    if (isSubscriptionPaymentRecord({ category, plan: planStr })) {
      // Ensure subscription entitlement is revoked if linked without source_payment_id or legacy payment
      let subRev = await supabaseAdmin
        .from('user_entitlements')
        .update({
          status: 'revoked',
          revoked_at: nowIso,
          revoked_reason: cleanReason,
          updated_at: nowIso,
        })
        .eq('user_id', userId)
        .eq('entitlement_type', 'subscription')
        .or(`source_payment_id.eq.${cleanPaymentId},source_payment_id.is.null`);
      if (subRev.error && isMissingColumnError(subRev.error)) {
        subRev = await supabaseAdmin
          .from('user_entitlements')
          .update({
            status: 'revoked',
            updated_at: nowIso,
          })
          .eq('user_id', userId)
          .eq('entitlement_type', 'subscription')
          .or(`source_payment_id.eq.${cleanPaymentId},source_payment_id.is.null`);
      }
      if (subRev.error && !isMissingTableError(subRev.error)) {
        console.error(
          `[entitlements] subscription revoke fallback failed: ${JSON.stringify({
            code: subRev.error.code,
            message: subRev.error.message,
          })}`
        );
      }

      await supabaseAdmin
        .from('subscriptions')
        .update({ status: cleanReason, expires_at: nowIso })
        .eq('user_id', userId);
    } else if (planStr.startsWith('short_course:')) {
      const courseId = planStr.slice('short_course:'.length).trim();
      if (courseId) {
        const modernRev = await supabaseAdmin
          .from('user_entitlements')
          .update({
            status: 'revoked',
            revoked_at: nowIso,
            revoked_reason: cleanReason,
            updated_at: nowIso,
          })
          .eq('user_id', userId)
          .eq('entitlement_type', 'short_course')
          .eq('resource_id', courseId);
        if (modernRev.error && isMissingColumnError(modernRev.error)) {
          await supabaseAdmin
            .from('user_entitlements')
            .update({ status: 'revoked', updated_at: nowIso })
            .eq('user_id', userId)
            .eq('entitlement_type', 'short_course')
            .eq('target_id', courseId);
        }

        await supabaseAdmin
          .from('short_course_enrollments')
          .update({ status: 'revoked', payment_verified: false })
          .eq('user_id', userId)
          .eq('course_id', courseId);
      }
    } else if (planStr.startsWith('paid_material:') || planStr.startsWith('paper:')) {
      const resourceId = planStr.startsWith('paid_material:')
        ? planStr.slice('paid_material:'.length).trim()
        : planStr.slice('paper:'.length).trim();
      if (resourceId) {
        const modernRev = await supabaseAdmin
          .from('user_entitlements')
          .update({
            status: 'revoked',
            revoked_at: nowIso,
            revoked_reason: cleanReason,
            updated_at: nowIso,
          })
          .eq('user_id', userId)
          .eq('entitlement_type', 'paid_material')
          .eq('resource_id', resourceId);
        if (modernRev.error && isMissingColumnError(modernRev.error)) {
          await supabaseAdmin
            .from('user_entitlements')
            .update({ status: 'revoked', updated_at: nowIso })
            .eq('user_id', userId)
            .eq('entitlement_type', 'paid_material')
            .eq('target_id', resourceId);
        }

        if (paidMaterialUnlocksTableAvailable !== false) {
          const unlockRev = await supabaseAdmin
            .from('paid_material_unlocks')
            .update({ verified: false })
            .eq('user_id', userId)
            .eq('resource_id', resourceId);
          if (unlockRev.error && isMissingTableError(unlockRev.error)) {
            paidMaterialUnlocksTableAvailable = false;
          }
        }
      }
    } else if (
      category === 'tuition' ||
      planStr === 'tuition_booking' ||
      planStr.startsWith('tuition_booking:')
    ) {
      const bookingId =
        String(fallback?.bookingId ?? '').trim() ||
        (planStr.startsWith('tuition_booking:')
          ? planStr.slice('tuition_booking:'.length).split(':')[0].trim()
          : '');
      if (bookingId && /^[A-Za-z0-9-]+$/.test(bookingId)) {
        await supabaseAdmin
          .from('user_entitlements')
          .update({
            status: 'revoked',
            revoked_at: nowIso,
            revoked_reason: cleanReason,
            updated_at: nowIso,
          })
          .eq('user_id', userId)
          .eq('entitlement_type', 'tuition')
          .eq('resource_id', bookingId);

        await supabaseAdmin
          .from('tuition_bookings')
          .update({ status: 'cancelled' })
          .eq('id', bookingId);
      }
    }

    await refreshUserSubscriptionStatus(userId);
  }
}

export async function checkPaidCourseEnrollment(
  userId: string,
  courseId: string,
  isAdmin = false
): Promise<{ enrolled: boolean; isOwner: boolean }> {
  if (isAdmin) return { enrolled: true, isOwner: true };

  const { data: courseRow } = await supabaseAdmin
    .from('short_courses')
    .select('lecturer_id')
    .eq('id', courseId)
    .maybeSingle();

  const isOwner = Boolean(courseRow?.lecturer_id && courseRow.lecturer_id === userId);
  if (isOwner) return { enrolled: true, isOwner: true };

  // 1. Check authoritative user_entitlements table first (handles revocations & expirations)
  const entLookup = await fetchSingleEntitlement(userId, 'short_course', courseId);
  if (!entLookup.missingTable && entLookup.row) {
    const decision = evaluatePaidAccessRecord({
      isAdmin,
      isCourseOwner: isOwner,
      requiresPaidCourse: courseId,
      courseEntitlement: entLookup.row,
    });
    return { enrolled: decision.allowed, isOwner: false };
  }

  // 2. Fallback to verified modern/legacy enrollment tables while checking payment is not revoked
  const { data: modernEnroll } = await supabaseAdmin
    .from('course_enrollments')
    .select('id, payment_id')
    .eq('course_id', courseId)
    .eq('user_id', userId)
    .maybeSingle();

  if (modernEnroll?.id) {
    if (modernEnroll.payment_id) {
      const { data: payRow } = await supabaseAdmin
        .from('payments')
        .select('status')
        .eq('id', modernEnroll.payment_id)
        .maybeSingle();
      if (payRow && isRevocationPaymentStatus(payRow.status)) {
        return { enrolled: false, isOwner: false };
      }
    }
    return { enrolled: true, isOwner: false };
  }

  // Check short_course_enrollments with strict payment verification
  let legacyEnroll:
    | {
        id?: string | null;
        status?: string | null;
        payment_verified?: boolean | null;
        payment_id?: string | null;
      }
    | null = null;
  const legacyRes = await supabaseAdmin
    .from('short_course_enrollments')
    .select('id, status, payment_verified, payment_id')
    .eq('course_id', courseId)
    .eq('user_id', userId)
    .maybeSingle();

  if (!legacyRes.error) {
    const parsedLegacy = legacyRes.data as {
      id?: string | null;
      status?: string | null;
      payment_verified?: boolean | null;
      payment_id?: string | null;
    } | null;
    legacyEnroll = parsedLegacy;
    if (parsedLegacy?.payment_id) {
      const { data: payRow } = await supabaseAdmin
        .from('payments')
        .select('status')
        .eq('id', parsedLegacy.payment_id)
        .maybeSingle();
      if (payRow && isRevocationPaymentStatus(payRow.status)) {
        return { enrolled: false, isOwner: false };
      }
    }
  } else if (
    isMissingColumnError(legacyRes.error) ||
    (legacyRes.error.message ?? '').toLowerCase().includes('payment_verified')
  ) {
    const fallback = await supabaseAdmin
      .from('short_course_enrollments')
      .select('id')
      .eq('course_id', courseId)
      .eq('user_id', userId)
      .maybeSingle();
    if (fallback.data?.id) {
      const { data: paymentRow } = await supabaseAdmin
        .from('payments')
        .select('id, status')
        .eq('user_id', userId)
        .eq('plan', `short_course:${courseId}`)
        .in('status', ['approved', 'completed'])
        .limit(1)
        .maybeSingle();
      legacyEnroll = {
        id: fallback.data.id,
        status: 'active',
        payment_verified: Boolean(paymentRow?.id),
      };
    }
  }

  const decision = evaluatePaidAccessRecord({
    isAdmin,
    isCourseOwner: isOwner,
    requiresPaidCourse: courseId,
    courseEnrollment: modernEnroll,
    legacyCourseEnrollment: legacyEnroll,
  });

  return { enrolled: decision.allowed, isOwner: false };
}

export async function checkActiveSubscriptionAccess(userId: string): Promise<boolean> {
  const cleanUserId = String(userId ?? '').trim();
  if (!cleanUserId) return false;

  const { data: prof } = await supabaseAdmin
    .from('profiles')
    .select('role, subscription_tier, subscription_status, trial_ends_at, subscription_ends_at')
    .eq('id', cleanUserId)
    .maybeSingle();

  if (prof?.role === 'admin') return true;
  if (String(prof?.subscription_status ?? '').trim().toLowerCase() === 'revoked') {
    return false;
  }

  const ents = await getActiveUserEntitlements(cleanUserId);
  if (ents !== null) {
    if (
      hasActiveSubscriptionEntitlement(ents) ||
      ents.some((e) => e.entitlement_type === 'trial' && isEntitlementActive(e))
    ) {
      return true;
    }
    // Check whether user_entitlements actually has any revoked/expired sub/trial rows for this user
    const { data: anySubRows } = await supabaseAdmin
      .from('user_entitlements')
      .select('id')
      .eq('user_id', cleanUserId)
      .in('entitlement_type', ['subscription', 'trial'])
      .limit(1);
    if (Array.isArray(anySubRows) && anySubRows.length > 0) {
      return false;
    }
  }

  // Fallback when user_entitlements has no rows for this user yet: strict future expiry check
  const nowMs = Date.now();
  const rawTier = String(prof?.subscription_tier ?? '').trim().toLowerCase();
  if (rawTier === 'trial') {
    const trialMs = prof?.trial_ends_at ? Date.parse(String(prof.trial_ends_at)) : NaN;
    return Number.isFinite(trialMs) && trialMs > nowMs;
  }
  if (isPaidSubscriptionTier(rawTier)) {
    const subMs = prof?.subscription_ends_at ? Date.parse(String(prof.subscription_ends_at)) : NaN;
    return Number.isFinite(subMs) && subMs > nowMs;
  }
  return false;
}

export async function assertPaidAccess(
  identity: PaidAccessIdentity | null,
  policy: PaidAccessPolicy
): Promise<PaidAccessDecision> {
  if (!identity || (!identity.isAdmin && !identity.userId)) {
    return {
      allowed: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication is required.',
    };
  }

  if (identity.isAdmin) {
    return { allowed: true };
  }

  const userId = String(identity.userId || '').trim();
  if (!userId) {
    return {
      allowed: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication is required.',
    };
  }

  if (policy.requiresPaidCourse) {
    const check = await checkPaidCourseEnrollment(userId, policy.requiresPaidCourse, false);
    if (!check.enrolled) {
      return {
        allowed: false,
        status: 403,
        code: 'PAID_COURSE_REQUIRED',
        error:
          'Active verified short-course enrollment is required. A ZMW 30 monthly subscription does not unlock paid Short Courses.',
      };
    }
  }

  if (policy.requiresPaidMaterial) {
    const resourceId = policy.requiresPaidMaterial;
    let isPaidResource = true;
    let isResourceOwner = false;

    const { data: resRow, error: resErr } = await supabaseAdmin
      .from('resources')
      .select('id, is_paid, submitted_by_user_id, contributor_id, uploaded_by')
      .eq('id', resourceId)
      .maybeSingle();

    if (!resErr && resRow) {
      isPaidResource = resRow.is_paid === true;
      isResourceOwner =
        resRow.submitted_by_user_id === userId ||
        resRow.contributor_id === userId ||
        resRow.uploaded_by === userId;
    } else if (resErr && isMissingColumnError(resErr)) {
      isPaidResource = false;
    }

    let materialEntitlement: UserEntitlement | null = null;
    let unlockRow: { id?: string | null; verified?: boolean | null; payment_id?: string | null } | null = null;

    if (isPaidResource && !isResourceOwner) {
      const entLookup = await fetchSingleEntitlement(userId, 'paid_material', resourceId);
      if (!entLookup.missingTable && entLookup.row) {
        materialEntitlement = entLookup.row;
      } else if (paidMaterialUnlocksTableAvailable !== false) {
        const { data: unlockData, error: unlockErr } = await supabaseAdmin
          .from('paid_material_unlocks')
          .select('id, verified, payment_id')
          .eq('user_id', userId)
          .eq('resource_id', resourceId)
          .maybeSingle();
        if (unlockErr && isMissingTableError(unlockErr)) {
          paidMaterialUnlocksTableAvailable = false;
        } else if (!unlockErr && unlockData) {
          paidMaterialUnlocksTableAvailable = true;
          if (unlockData.payment_id) {
            const { data: payRow } = await supabaseAdmin
              .from('payments')
              .select('status')
              .eq('id', unlockData.payment_id)
              .maybeSingle();
            if (payRow && isRevocationPaymentStatus(payRow.status)) {
              unlockRow = { id: unlockData.id, verified: false };
            } else {
              unlockRow = unlockData;
            }
          } else {
            unlockRow = unlockData;
          }
        }
      }
    }

    const decision = evaluatePaidAccessRecord({
      isAdmin: false,
      isResourceOwner,
      requiresPaidMaterial: resourceId,
      isPaidResource,
      materialEntitlement,
      materialUnlock: unlockRow,
    });
    if (!decision.allowed) return decision;
  }

  return { allowed: true };
}

export async function getUserAccessState(
  userId: string,
  authHeader?: string | null,
  forceAdmin = false
): Promise<UserAccessState> {
  if (forceAdmin) {
    return deriveUserAccessState({ role: 'admin' });
  }
  const cleanUserId = String(userId ?? '').trim();
  if (!cleanUserId) {
    return deriveUserAccessState({ role: 'student' });
  }

  // Forward the caller's verified Supabase JWT when SUPABASE_SERVICE_ROLE_KEY is absent
  // so RLS allows reading the user's own profile, entitlements, and subscriptions rows.
  const dbClient = createScopedSupabaseClient(authHeader);

  const { data: prof } = await dbClient
    .from('profiles')
    .select('role, subscription_tier, subscription_status, subscription_ends_at, trial_ends_at')
    .eq('id', cleanUserId)
    .maybeSingle();

  if (prof?.role === 'admin') {
    return deriveUserAccessState({ role: 'admin' });
  }

  let baseState: UserAccessState;
  const rpcRes = await dbClient.rpc('get_user_access_state', {
    p_user_id: cleanUserId,
  });

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    baseState = normalizeUserAccessState(rpcRes.data, {
      isAdmin: false,
    });
  } else {
    const ents = await getActiveUserEntitlements(cleanUserId, dbClient);
    baseState = deriveUserAccessState({
      role: prof?.role ?? 'student',
      subscription_tier: prof?.subscription_tier ?? null,
      subscription_status: prof?.subscription_status ?? null,
      subscription_ends_at: prof?.subscription_ends_at ?? null,
      trial_ends_at: prof?.trial_ends_at ?? null,
      entitlements: ents,
    });
  }

  if (baseState.access_mode === 'payments_only') {
    const nowMs = Date.now();
    const { data: subRows, error: subRowsErr } = await dbClient
      .from('user_entitlements')
      .select('*')
      .eq('user_id', cleanUserId)
      .in('entitlement_type', ['subscription', 'trial']);

    let hasSubEntitlementRow = false;
    let hasTrialEntitlementRow = false;
    let latestRevokedMs = -Infinity;
    const revokedPaymentIds = new Set<string>();

    if (!subRowsErr && Array.isArray(subRows)) {
      let bestActiveSubIso: string | null = null;
      let bestActiveSubMs = -Infinity;
      for (const r of subRows as Array<Record<string, unknown>>) {
        const type = String(r.entitlement_type ?? '').trim().toLowerCase();
        const status = String(r.status ?? '').trim().toLowerCase();
        const expRaw = typeof r.expires_at === 'string' ? r.expires_at : null;
        const expMs = expRaw ? Date.parse(expRaw) : NaN;
        if (type === 'subscription') {
          hasSubEntitlementRow = true;
          if (status === 'active' && Number.isFinite(expMs) && expMs > nowMs && expMs > bestActiveSubMs) {
            bestActiveSubMs = expMs;
            bestActiveSubIso = expRaw;
          } else if (status === 'revoked') {
            const revTs =
              (typeof r.revoked_at === 'string' && r.revoked_at) ||
              (typeof r.updated_at === 'string' && r.updated_at) ||
              null;
            const revMs = revTs ? Date.parse(revTs) : NaN;
            if (Number.isFinite(revMs) && revMs > latestRevokedMs) {
              latestRevokedMs = revMs;
            } else if (latestRevokedMs === -Infinity) {
              latestRevokedMs = 0;
            }
            if (r.source_payment_id) {
              revokedPaymentIds.add(String(r.source_payment_id));
            }
          }
        } else if (type === 'trial') {
          hasTrialEntitlementRow = true;
        }
      }
      if (bestActiveSubIso) {
        return {
          ...baseState,
          access_mode: 'full',
          subscription_status: 'active',
          subscription_expires_at: bestActiveSubIso,
        };
      }
    }

    const isAfterLatestRevoke = (ts: string | null | undefined): boolean => {
      if (latestRevokedMs === -Infinity) return true;
      const ms = ts ? Date.parse(String(ts)) : NaN;
      return Number.isFinite(ms) && ms > latestRevokedMs;
    };

    // Check entitlement_ledger for active future subscription grant
    const { data: ledgerRows, error: ledgerErr } = await dbClient
      .from('entitlement_ledger')
      .select('*')
      .eq('user_id', cleanUserId)
      .eq('item_type', 'subscription')
      .eq('status', 'active')
      .order('expires_at', { ascending: false })
      .limit(10);
    if (!ledgerErr && Array.isArray(ledgerRows)) {
      for (const row of ledgerRows as Array<Record<string, unknown>>) {
        if (row.source_payment_id && revokedPaymentIds.has(String(row.source_payment_id))) continue;
        const expRaw = typeof row.expires_at === 'string' ? row.expires_at : null;
        const expMs = expRaw ? Date.parse(expRaw) : NaN;
        const anchor =
          (typeof row.updated_at === 'string' && row.updated_at) ||
          (typeof row.starts_at === 'string' && row.starts_at) ||
          (typeof row.created_at === 'string' && row.created_at) ||
          null;
        if (Number.isFinite(expMs) && expMs > nowMs && isAfterLatestRevoke(anchor)) {
          return {
            ...baseState,
            access_mode: 'full',
            subscription_status: 'active',
            subscription_expires_at: expRaw,
          };
        }
      }
    }

    // Check verified non-refunded subscription payments (schema-tolerant; also handles NULL entitlement_expires_at)
    const { data: payRows, error: payErr } = await dbClient
      .from('payments')
      .select('*')
      .eq('user_id', cleanUserId)
      .order('created_at', { ascending: false })
      .limit(30);
    if (!payErr && Array.isArray(payRows)) {
      const profSubEndsAt =
        typeof prof?.subscription_ends_at === 'string' ? prof.subscription_ends_at : null;
      const profSubEndsMs = profSubEndsAt ? Date.parse(profSubEndsAt) : NaN;
      let bestPayExpIso: string | null = null;
      let bestPayExpMs = -Infinity;

      for (const pay of payRows as Array<Record<string, unknown>>) {
        if (pay.id && revokedPaymentIds.has(String(pay.id))) continue;
        if (pay.is_refunded === true) continue;
        const st = String(pay.status ?? '').trim().toLowerCase();
        const vst = String(pay.verification_status ?? '').trim().toLowerCase();
        const isRevokedPay =
          st === 'refunded' || st === 'rejected' || st === 'cancelled' || st === 'chargeback' ||
          vst === 'refunded' || vst === 'rejected' || vst === 'cancelled' || vst === 'chargeback';
        const isSettled =
          st === 'verified' || st === 'approved' || st === 'completed' || vst === 'verified';
        if (isRevokedPay || !isSettled) continue;

        const meta =
          pay.metadata && typeof pay.metadata === 'object'
            ? (pay.metadata as Record<string, unknown>)
            : {};
        const iType = String(pay.item_type ?? meta.item_type ?? '').trim().toLowerCase();
        const iKey = String(pay.item_key ?? meta.item_key ?? '').trim().toLowerCase();
        const cat = String(pay.payment_category ?? meta.payment_category ?? '').trim().toLowerCase();
        const payType = String(pay.payment_type ?? '').trim().toLowerCase();
        const plan = String(pay.plan ?? meta.plan ?? '').trim().toLowerCase();
        const isSubPayment =
          iType === 'subscription' ||
          iKey.startsWith('subscription:') ||
          cat === 'subscription' ||
          isSubscriptionPaymentRecord({
            category: cat,
            paymentType: payType,
            metaPaymentType: typeof meta.payment_type === 'string' ? meta.payment_type : null,
            paymentKind: typeof meta.payment_kind === 'string' ? meta.payment_kind : null,
            plan,
          });
        if (!isSubPayment) continue;

        const settledAnchor =
          (typeof pay.verified_at === 'string' && pay.verified_at) ||
          (typeof pay.reviewed_at === 'string' && pay.reviewed_at) ||
          (typeof pay.created_at === 'string' && pay.created_at) ||
          null;
        if (!isAfterLatestRevoke(settledAnchor)) continue;

        const rawPeriods = Number(pay.periods ?? meta.periods ?? 1);
        const periods = Number.isFinite(rawPeriods) && rawPeriods >= 1 ? Math.floor(rawPeriods) : 1;
        const durationDays = getSubscriptionDurationDays(plan || iKey || 'monthly') * periods;

        let effectiveExpIso =
          (typeof pay.entitlement_expires_at === 'string' && pay.entitlement_expires_at) ||
          (typeof pay.expires_at === 'string' && pay.expires_at) ||
          (typeof meta.entitlement_expires_at === 'string' && meta.entitlement_expires_at) ||
          null;

        const isProfRevoked =
          String(prof?.subscription_status ?? '').trim().toLowerCase() === 'revoked';
        if (
          !effectiveExpIso &&
          !isProfRevoked &&
          Number.isFinite(profSubEndsMs) &&
          profSubEndsMs > nowMs
        ) {
          effectiveExpIso = profSubEndsAt;
        }
        if (!effectiveExpIso && settledAnchor) {
          const anchorMs = Date.parse(settledAnchor);
          if (Number.isFinite(anchorMs)) {
            effectiveExpIso = new Date(anchorMs + durationDays * 24 * 60 * 60 * 1000).toISOString();
          }
        }

        const expMs = effectiveExpIso ? Date.parse(effectiveExpIso) : NaN;
        if (Number.isFinite(expMs) && expMs > nowMs && expMs > bestPayExpMs) {
          bestPayExpMs = expMs;
          bestPayExpIso = effectiveExpIso;
        }
      }

      if (bestPayExpIso) {
        return {
          ...baseState,
          access_mode: 'full',
          subscription_status: 'active',
          subscription_expires_at: bestPayExpIso,
        };
      }
    }

    // Check active row in public.subscriptions
    const { data: subRow } = await dbClient
      .from('subscriptions')
      .select('*')
      .eq('user_id', cleanUserId)
      .eq('status', 'active')
      .order('expires_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const subRowRecord = (subRow ?? null) as Record<string, unknown> | null;
    const subRowExpiresAt =
      typeof subRowRecord?.expires_at === 'string' ? subRowRecord.expires_at : null;
    const subRowUpdatedAt =
      (typeof subRowRecord?.updated_at === 'string' && subRowRecord.updated_at) ||
      (typeof subRowRecord?.created_at === 'string' && subRowRecord.created_at) ||
      null;
    if (
      subRowExpiresAt &&
      Date.parse(subRowExpiresAt) > nowMs &&
      isAfterLatestRevoke(subRowUpdatedAt)
    ) {
      return {
        ...baseState,
        access_mode: 'full',
        subscription_status: 'active',
        subscription_expires_at: subRowExpiresAt,
      };
    }

    if (
      latestRevokedMs === -Infinity &&
      baseState.subscription_status !== 'revoked' &&
      String(prof?.subscription_status ?? '').trim().toLowerCase() !== 'revoked' &&
      !hasSubEntitlementRow
    ) {
      const rawTier = String(prof?.subscription_tier ?? '').trim().toLowerCase();
      const isPaidTier = isPaidSubscriptionTier(rawTier);
      const subMs = prof?.subscription_ends_at ? Date.parse(String(prof.subscription_ends_at)) : NaN;
      if (isPaidTier && Number.isFinite(subMs) && subMs > nowMs) {
        return {
          ...baseState,
          access_mode: 'full',
          subscription_status: 'active',
          subscription_expires_at: prof?.subscription_ends_at ?? null,
        };
      }
      if (!hasTrialEntitlementRow) {
        const trialMs = prof?.trial_ends_at ? Date.parse(String(prof.trial_ends_at)) : NaN;
        if (rawTier === 'trial' && Number.isFinite(trialMs) && trialMs > nowMs) {
          return {
            ...baseState,
            access_mode: 'full',
            subscription_status: 'trial',
            subscription_expires_at: prof?.trial_ends_at ?? null,
          };
        }
      }
    }
  }

  return baseState;
}

export function isPathAllowedWhenExpired(pathname: string): boolean {
  const clean = String(pathname ?? '').split('?')[0].toLowerCase();
  if (
    clean === '/api/health' ||
    clean === '/api/payments' ||
    clean.startsWith('/api/payments/') ||
    clean === '/api/auth' ||
    clean.startsWith('/api/auth/')
  ) {
    return true;
  }
  return false;
}

export function requireFullAccessMiddleware(
  resolveIdentity: (req: Request) => Promise<{ valid: boolean; userId?: string; isAdmin?: boolean }>,
  extractAuthHeader: (req: Request) => string | undefined = (req) => req.headers.authorization
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const pathToCheck = `${req.baseUrl || ''}${req.path || ''}` || req.originalUrl || '';
    if (isPathAllowedWhenExpired(pathToCheck)) {
      next();
      return;
    }

    const identity = await resolveIdentity(req);
    if (!identity.valid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (identity.isAdmin || !identity.userId) {
      next();
      return;
    }

    const state = await getUserAccessState(identity.userId, extractAuthHeader(req));
    if (state.access_mode === 'payments_only') {
      res.status(402).json({
        error: 'SUBSCRIPTION_EXPIRED',
        redirectTab: 'payments',
      });
      return;
    }

    next();
  };
}

export function assertPaidAccessMiddleware(
  resolvePolicy: (req: Request) => PaidAccessPolicy,
  resolveIdentity: (req: Request) => Promise<PaidAccessIdentity | null>
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const identity = await resolveIdentity(req);
    const decision = await assertPaidAccess(identity, resolvePolicy(req));
    if (!decision.allowed) {
      res.status(decision.status).json({ error: decision.error, code: decision.code });
      return;
    }
    next();
  };
}


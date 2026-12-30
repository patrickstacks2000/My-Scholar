import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIVE_PRODUCTION_REF = 'vppnkktmckbnjehzpnbq.supabase.co';
export const DEFAULT_SHORT_COURSE_ID = 'a0ed7345-53c8-412a-a012-1522c6ceb05f';
export const DEFAULT_SHORT_COURSE_ITEM_KEY = `short_course:${DEFAULT_SHORT_COURSE_ID}`;
export const DEFAULT_SUBSCRIPTION_ITEM_KEY = 'subscription:30d';

export interface LoadUserPlan {
  index: number;
  itemType: 'subscription' | 'short_course';
  itemKey: string;
  amountZmw: number;
  shortCourseId: string | null;
  referenceCode: string;
}

export interface LoadMetricsSummary {
  totalFlows: number;
  succeededFlows: number;
  failedFlows: number;
  errorRatePct: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  duplicateReplayTotal: number;
  duplicateReplayMatchedFlag: number;
  duplicateEmailDeliveriesCount: number;
  entitlementChecksTotal: number;
  entitlementChecksMatched: number;
  entitlementGrantAccuracyPct: number;
  unauthorizedRequestsTotal: number;
  unauthorizedRequestsRejected: number;
  rlsChecksPassed: boolean;
}

export function assertNotProductionUrl(urlValue: string | null | undefined, label = 'SUPABASE_URL'): void {
  const normalized = String(urlValue ?? '').trim().toLowerCase();
  if (!normalized) {
    throw new Error(`Missing required ${label} for staging load test.`);
  }
  if (normalized.includes(LIVE_PRODUCTION_REF)) {
    throw new Error(
      `SAFETY BLOCK: Refusing to run load test against live production Supabase project (${LIVE_PRODUCTION_REF}).`
    );
  }
}

export function assertStagingEnvSafe(env: Record<string, string | undefined>): void {
  const urlsToCheck: Array<[string, string | undefined]> = [
    ['STAGING_SUPABASE_URL', env.STAGING_SUPABASE_URL],
    ['SUPABASE_URL', env.SUPABASE_URL],
    ['VITE_SUPABASE_URL', env.VITE_SUPABASE_URL],
    ['STAGING_BASE_URL', env.STAGING_BASE_URL],
    ['EDGE_FUNCTION_URL', env.EDGE_FUNCTION_URL],
  ];

  for (const [label, value] of urlsToCheck) {
    if (value && value.toLowerCase().includes(LIVE_PRODUCTION_REF)) {
      throw new Error(
        `SAFETY BLOCK: ${label} points to live production (${LIVE_PRODUCTION_REF}). Aborting immediately.`
      );
    }
  }
}

export function calculatePercentile(samples: ReadonlyArray<number>, percentile: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const clamped = Math.min(100, Math.max(0, percentile));
  const rank = Math.ceil((clamped / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return Number(sorted[idx].toFixed(2));
}

export function buildLoadFlowPlan(
  totalUsers: number,
  shortCourseId: string = DEFAULT_SHORT_COURSE_ID
): LoadUserPlan[] {
  const safeCount = Math.max(1, Math.min(5000, Math.floor(totalUsers)));
  const runTag = randomUUID().slice(0, 8).toUpperCase();
  const list: LoadUserPlan[] = [];
  for (let i = 0; i < safeCount; i++) {
    const isShortCourse = i % 2 === 1;
    list.push({
      index: i,
      itemType: isShortCourse ? 'short_course' : 'subscription',
      itemKey: isShortCourse ? `short_course:${shortCourseId}` : DEFAULT_SUBSCRIPTION_ITEM_KEY,
      amountZmw: isShortCourse ? 75 : 30,
      shortCourseId: isShortCourse ? shortCourseId : null,
      referenceCode: `LOAD-${runTag}-${String(i + 1).padStart(4, '0')}`,
    });
  }
  return list;
}

export function summarizeLoadMetrics(input: {
  latenciesMs: number[];
  totalFlows: number;
  succeededFlows: number;
  failedFlows: number;
  duplicateReplayTotal: number;
  duplicateReplayMatchedFlag: number;
  duplicateEmailDeliveriesCount: number;
  entitlementChecksTotal: number;
  entitlementChecksMatched: number;
  unauthorizedRequestsTotal: number;
  unauthorizedRequestsRejected: number;
  rlsChecksPassed: boolean;
}): LoadMetricsSummary {
  const errorRatePct =
    input.totalFlows > 0 ? Number(((input.failedFlows / input.totalFlows) * 100).toFixed(2)) : 0;
  const entitlementGrantAccuracyPct =
    input.entitlementChecksTotal > 0
      ? Number(((input.entitlementChecksMatched / input.entitlementChecksTotal) * 100).toFixed(2))
      : 0;

  return {
    totalFlows: input.totalFlows,
    succeededFlows: input.succeededFlows,
    failedFlows: input.failedFlows,
    errorRatePct,
    p50LatencyMs: calculatePercentile(input.latenciesMs, 50),
    p95LatencyMs: calculatePercentile(input.latenciesMs, 95),
    duplicateReplayTotal: input.duplicateReplayTotal,
    duplicateReplayMatchedFlag: input.duplicateReplayMatchedFlag,
    duplicateEmailDeliveriesCount: input.duplicateEmailDeliveriesCount,
    entitlementChecksTotal: input.entitlementChecksTotal,
    entitlementChecksMatched: input.entitlementChecksMatched,
    entitlementGrantAccuracyPct,
    unauthorizedRequestsTotal: input.unauthorizedRequestsTotal,
    unauthorizedRequestsRejected: input.unauthorizedRequestsRejected,
    rlsChecksPassed: input.rlsChecksPassed,
  };
}

interface ProvisionedUser {
  id: string;
  email: string;
  password: string;
  accessToken: string;
}

async function createAndSignInTestUser(
  admin: SupabaseClient,
  supabaseUrl: string,
  anonKey: string,
  tag: string
): Promise<ProvisionedUser> {
  const email = `loadtest-${tag}@staging.myscholar.test`;
  const password = `LoadTest!${randomUUID().slice(0, 12)}`;

  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      username: `load_${tag.toLowerCase()}`,
      full_name: `Load Test ${tag}`,
      institution_name: 'UNZA Staging',
      program_name: 'Computer Science',
    },
  });
  if (createErr || !created.user?.id) {
    throw new Error(`Failed creating staging load user ${email}: ${createErr?.message ?? 'unknown'}`);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: sessionData, error: signInErr } = await userClient.auth.signInWithPassword({
    email,
    password,
  });
  if (signInErr || !sessionData.session?.access_token) {
    throw new Error(`Failed signing in staging load user ${email}: ${signInErr?.message ?? 'unknown'}`);
  }

  return {
    id: created.user.id,
    email,
    password,
    accessToken: sessionData.session.access_token,
  };
}

async function invokeReceiptWebhook(params: {
  edgeUrl: string;
  webhookSecret: string;
  paymentId: string;
  itemKey: string;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(params.edgeUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-webhook-secret': params.webhookSecret,
    },
    body: JSON.stringify({
      payment_id: params.paymentId,
      item_key: params.itemKey,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  let parsed: Record<string, unknown> = {};
  try {
    parsed = (await res.json()) as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  return { status: res.status, body: parsed };
}

async function verifyRlsIsolation(params: {
  supabaseUrl: string;
  anonKey: string;
  userA: ProvisionedUser;
  userB: ProvisionedUser;
  userBPaymentId: string | null;
}): Promise<{ passed: boolean; details: string[] }> {
  const details: string[] = [];
  let passed = true;

  const clientA = createClient(params.supabaseUrl, params.anonKey, {
    global: { headers: { Authorization: `Bearer ${params.userA.accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const anonClient = createClient(params.supabaseUrl, params.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. User A cannot read User B's payments
  const { data: leakedPayments, error: pReadErr } = await clientA
    .from('payments')
    .select('id, user_id')
    .eq('user_id', params.userB.id);
  if (pReadErr) {
    details.push(`payments cross-user select denied (${pReadErr.code ?? 'err'})`);
  } else if ((leakedPayments ?? []).length > 0) {
    passed = false;
    details.push(`FAIL: User A read ${leakedPayments?.length} of User B's payments`);
  } else {
    details.push('OK: User A saw 0 rows of User B payments');
  }

  // 2. User A cannot update User B's payment status or own payment to approved
  if (params.userBPaymentId) {
    const { data: updatedRows, error: updErr } = await clientA
      .from('payments')
      .update({ status: 'approved' })
      .eq('id', params.userBPaymentId)
      .select('id');
    if (!updErr && (updatedRows ?? []).length > 0) {
      passed = false;
      details.push('FAIL: User A modified User B payment status');
    } else {
      details.push('OK: Cross-user payment update blocked');
    }
  }

  // 3. User A cannot read User B's entitlement_ledger
  const { data: leakedLedger } = await clientA
    .from('entitlement_ledger')
    .select('id')
    .eq('user_id', params.userB.id);
  if ((leakedLedger ?? []).length > 0) {
    passed = false;
    details.push(`FAIL: User A read User B entitlement_ledger`);
  } else {
    details.push('OK: User A saw 0 rows of User B entitlement_ledger');
  }

  // 4. Anon client cannot insert payments or read email_deliveries
  const { error: anonPayErr } = await anonClient.from('payments').insert({
    user_id: params.userA.id,
    amount_zmw: 30,
    reference_code: `ANON-${randomUUID().slice(0, 8)}`,
    status: 'approved',
  });
  if (!anonPayErr) {
    passed = false;
    details.push('FAIL: Anon client inserted into payments');
  } else {
    details.push('OK: Anon payment insert blocked');
  }

  const { data: anonEmails, error: anonEmailErr } = await anonClient
    .from('email_deliveries')
    .select('id')
    .limit(1);
  if (!anonEmailErr && (anonEmails ?? []).length > 0) {
    passed = false;
    details.push('FAIL: Anon client read email_deliveries');
  } else {
    details.push('OK: Anon email_deliveries read blocked');
  }

  // 5. User A cannot self-upgrade role or subscription_status on profiles
  const { error: profEscErr } = await clientA
    .from('profiles')
    .update({ role: 'admin', subscription_status: 'active' })
    .eq('id', params.userA.id);
  if (!profEscErr) {
    // Re-check profile to confirm DB trigger prevented privilege escalation even if update returned error or silently blocked
    const { data: profRow } = await clientA
      .from('profiles')
      .select('role, subscription_status')
      .eq('id', params.userA.id)
      .maybeSingle();
    if (profRow?.role === 'admin' || profRow?.subscription_status === 'active') {
      passed = false;
      details.push('FAIL: Authenticated user escalated own profile role/subscription_status');
    } else {
      details.push('OK: Authenticated profile privilege escalation prevented');
    }
  } else {
    details.push('OK: Profile role/subscription self-escalation blocked by trigger');
  }

  return { passed, details };
}

export async function runStagingLoadTest(): Promise<void> {
  assertStagingEnvSafe(process.env);

  const supabaseUrl = (process.env.STAGING_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  assertNotProductionUrl(supabaseUrl, 'STAGING_SUPABASE_URL / SUPABASE_URL');

  const anonKey = (process.env.STAGING_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (
    process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  const webhookSecret = (
    process.env.STAGING_RECEIPT_WEBHOOK_SECRET ||
    process.env.RECEIPT_WEBHOOK_SECRET ||
    ''
  ).trim();

  if (!anonKey || !serviceRoleKey || !webhookSecret) {
    throw new Error(
      'Missing staging credentials. Set STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY, STAGING_SUPABASE_SERVICE_ROLE_KEY, and STAGING_RECEIPT_WEBHOOK_SECRET.'
    );
  }

  const edgeUrl =
    process.env.EDGE_FUNCTION_URL?.trim() ||
    `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/send-payment-receipt`;
  assertNotProductionUrl(edgeUrl, 'EDGE_FUNCTION_URL');

  const totalUsers = Number(process.env.LOAD_TOTAL_USERS || 1000);
  const batchSize = Math.max(5, Math.min(100, Number(process.env.LOAD_BATCH_SIZE || 50)));
  const poolSize = Math.max(2, Math.min(25, Number(process.env.LOAD_AUTH_USER_POOL || 10)));
  const shortCourseId = process.env.LOAD_SHORT_COURSE_ID?.trim() || DEFAULT_SHORT_COURSE_ID;

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  console.log(
    `[staging-load] Starting ${totalUsers} simulated flows (batchSize=${batchSize}, pool=${poolSize}) against ${supabaseUrl}`
  );

  // Create isolated test user pool
  const runId = randomUUID().slice(0, 6);
  const userPool: ProvisionedUser[] = [];
  for (let i = 0; i < poolSize; i++) {
    const u = await createAndSignInTestUser(admin, supabaseUrl, anonKey, `${runId}-${i}`);
    userPool.push(u);
  }

  const plans = buildLoadFlowPlan(totalUsers, shortCourseId);
  const latenciesMs: number[] = [];
  let succeededFlows = 0;
  let failedFlows = 0;
  let entitlementChecksTotal = 0;
  let entitlementChecksMatched = 0;
  const settledPaymentRecords: Array<{ paymentId: string; itemKey: string; userId: string }> = [];

  try {
    // 1. Batched checkout + admin RPC settlement + Edge receipt + entitlement assertion
    for (let offset = 0; offset < plans.length; offset += batchSize) {
      const slice = plans.slice(offset, offset + batchSize);
      await Promise.all(
        slice.map(async (plan) => {
          const user = userPool[plan.index % userPool.length];
          const startedAt = performance.now();
          try {
            const { data: insertedPay, error: insErr } = await admin
              .from('payments')
              .insert({
                user_id: user.id,
                amount_zmw: plan.amountZmw,
                payment_type: plan.itemType,
                payment_category: plan.itemType,
                item_type: plan.itemType,
                item_key: plan.itemKey,
                short_course_id: plan.shortCourseId,
                billing_mode: 'advance',
                periods: 1,
                plan: plan.itemType === 'subscription' ? 'subscription' : plan.itemKey,
                reference_code: plan.referenceCode,
                payment_reference: plan.referenceCode,
                status: 'pending',
                verification_status: 'pending',
              })
              .select('id, item_key')
              .single();

            if (insErr || !insertedPay?.id) {
              throw new Error(`payment insert failed: ${insErr?.message ?? 'missing id'}`);
            }

            const { error: rpcErr } = await admin.rpc('approve_payment_and_grant_access', {
              p_payment_id: insertedPay.id,
              p_admin_id: userPool[0].id,
              p_audit_note: 'Staging load verification',
            });
            if (rpcErr) {
              throw new Error(`approve RPC failed: ${rpcErr.message}`);
            }

            const receiptRes = await invokeReceiptWebhook({
              edgeUrl,
              webhookSecret,
              paymentId: insertedPay.id,
              itemKey: plan.itemKey,
            });
            if (receiptRes.status < 200 || receiptRes.status >= 300) {
              throw new Error(
                `send-payment-receipt HTTP ${receiptRes.status}: ${JSON.stringify(receiptRes.body)}`
              );
            }

            entitlementChecksTotal += 1;
            const { data: ledgerRow } = await admin
              .from('entitlement_ledger')
              .select('id, status, item_key')
              .eq('payment_id', insertedPay.id)
              .eq('status', 'active')
              .maybeSingle();
            if (ledgerRow?.id && ledgerRow.item_key === plan.itemKey) {
              entitlementChecksMatched += 1;
            }

            settledPaymentRecords.push({
              paymentId: insertedPay.id,
              itemKey: plan.itemKey,
              userId: user.id,
            });
            succeededFlows += 1;
          } catch (err) {
            failedFlows += 1;
            if (failedFlows <= 10) {
              console.warn(`[staging-load] Flow #${plan.index} failed:`, (err as Error).message);
            }
          } finally {
            latenciesMs.push(performance.now() - startedAt);
          }
        })
      );
    }

    // 2. Duplicate webhook replay checks (first 50 settled payments)
    const replaySample = settledPaymentRecords.slice(0, 50);
    let duplicateReplayMatchedFlag = 0;
    await Promise.all(
      replaySample.map(async (item) => {
        const res = await invokeReceiptWebhook({
          edgeUrl,
          webhookSecret,
          paymentId: item.paymentId,
          itemKey: item.itemKey,
        });
        if (res.status === 200 && res.body.duplicate === true) {
          duplicateReplayMatchedFlag += 1;
        }
      })
    );

    // Count duplicate email_deliveries rows across tested payment_ids
    let duplicateEmailDeliveriesCount = 0;
    const samplePaymentIds = settledPaymentRecords.slice(0, 500).map((r) => r.paymentId);
    if (samplePaymentIds.length > 0) {
      const { data: deliveryRows } = await admin
        .from('email_deliveries')
        .select('payment_id, email_type')
        .in('payment_id', samplePaymentIds);
      const seen = new Set<string>();
      for (const row of deliveryRows ?? []) {
        const key = `${row.payment_id}:${row.email_type}`;
        if (seen.has(key)) {
          duplicateEmailDeliveriesCount += 1;
        } else {
          seen.add(key);
        }
      }
    }

    // 3. Unauthorized / invalid RECEIPT_WEBHOOK_SECRET tests (expect 401/403)
    const badSecretInputs = ['', 'wrong-secret', 'x'.repeat(webhookSecret.length)];
    let unauthorizedRequestsRejected = 0;
    for (const badSecret of badSecretInputs) {
      const targetId = settledPaymentRecords[0]?.paymentId ?? randomUUID();
      const res = await invokeReceiptWebhook({
        edgeUrl,
        webhookSecret: badSecret,
        paymentId: targetId,
        itemKey: DEFAULT_SUBSCRIPTION_ITEM_KEY,
      });
      if (res.status === 401 || res.status === 403) {
        unauthorizedRequestsRejected += 1;
      }
    }

    // 4. Cross-user & anon RLS checks
    const userBRecord = settledPaymentRecords.find((r) => r.userId === userPool[1]?.id) ?? null;
    const rlsResult = await verifyRlsIsolation({
      supabaseUrl,
      anonKey,
      userA: userPool[0],
      userB: userPool[1],
      userBPaymentId: userBRecord?.paymentId ?? null,
    });
    console.log('[staging-load] RLS Checks:', rlsResult.details.join(' | '));

    const summary = summarizeLoadMetrics({
      latenciesMs,
      totalFlows: plans.length,
      succeededFlows,
      failedFlows,
      duplicateReplayTotal: replaySample.length,
      duplicateReplayMatchedFlag,
      duplicateEmailDeliveriesCount,
      entitlementChecksTotal,
      entitlementChecksMatched,
      unauthorizedRequestsTotal: badSecretInputs.length,
      unauthorizedRequestsRejected,
      rlsChecksPassed: rlsResult.passed,
    });

    console.log('\n=== MY SCHOLAR STAGING LOAD REPORT ===');
    console.log(JSON.stringify(summary, null, 2));

    const gateFailed =
      summary.duplicateEmailDeliveriesCount > 0 ||
      summary.duplicateReplayMatchedFlag !== summary.duplicateReplayTotal ||
      summary.unauthorizedRequestsRejected !== summary.unauthorizedRequestsTotal ||
      summary.entitlementGrantAccuracyPct < 100 ||
      !summary.rlsChecksPassed ||
      summary.failedFlows > 0;

    if (gateFailed) {
      process.exitCode = 1;
    }
  } finally {
    if (process.env.KEEP_LOAD_TEST_DATA !== '1') {
      const userIds = userPool.map((u) => u.id);
      if (userIds.length > 0) {
        await admin.from('entitlement_ledger').delete().in('user_id', userIds);
        await admin.from('user_entitlements').delete().in('user_id', userIds);
        await admin.from('payments').delete().in('user_id', userIds);
        for (const uid of userIds) {
          await admin.auth.admin.deleteUser(uid).catch(() => undefined);
        }
      }
    }
  }
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runStagingLoadTest().catch((err) => {
    console.error('[staging-load] FATAL:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

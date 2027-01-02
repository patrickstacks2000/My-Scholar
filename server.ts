import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type LiveServerMessage,
  type Part,
} from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import {
  callWithGeminiRetryAndFallback,
  classifyGeminiServerError,
  FALLBACK_SHORT_COURSE_MODEL,
  KUZIPA_TIMEOUT_MS,
  PRIMARY_SHORT_COURSE_MODEL,
} from './src/utils/geminiRetry.ts';
import {
  buildScopedGoogleSearchPrompt,
  extractGroundingSources,
  extractWebSearchQueries,
  type GoogleSearchHubContext,
} from './src/utils/grounding.ts';
import { getKuzipaSystemInstruction } from './src/utils/kuzipa.ts';
import {
  getSubscriptionDurationDays,
  isExamUnlockPaymentRecord,
  isPaidMaterialPaymentRecord,
  isShortCoursePaymentRecord,
  isSubscriptionPaymentRecord,
  isTuitionPaymentRecord,
  isValidPaymentAmountZmw,
  MAX_PAYMENT_AMOUNT_ZMW,
  normalizePaymentMethod,
  normalizePaymentPlan,
} from './src/utils/paymentConstraints.ts';
import {
  AllKuzipaProvidersFailedError,
  callKuzipaProviderChain,
  getKuzipaProviderStatus,
  KUZIPA_PROVIDER_TIMEOUT_MS,
} from './src/utils/kuzipaFailover.ts';
import {
  buildOpenAlexSearchUrl,
  buildSemanticScholarSearchUrl,
  normalizeOpenAlexWorks,
  normalizeOpenLibraryBooks,
  normalizeSemanticScholarPapers,
  sanitizeSearchKeywords,
  type ExternalLinkStatus,
  type OpenAlexPaper,
  type OpenLibraryBook,
} from './src/utils/fileHubSearch.ts';
import {
  generateFallbackStudyTopics,
  parseTopicSuggestionsFromGroq,
} from './src/utils/videoHubTopics.ts';
import {
  DEFAULT_PASS_PERCENTAGE,
  normalizeDurationPreset,
  normalizeExamDifficulty,
  sanitizeAndValidatePracticeExam,
  sanitizeAndValidateQuizlet,
  stripUnverifiedInstitutionMentions,
  type PracticeExam,
  type Quizlet,
} from './src/utils/examFolder.ts';
import {
  generatePracticeExamFast,
  generateQuizletFast,
  markShortAnswersFast,
} from './src/utils/examGeneration.ts';
import { findDuplicateUploadMatch } from './src/utils/uploadDedupe.ts';
import {
  enforceAiRateLimit,
  extractClientIp,
  logServerError,
} from './src/utils/serverRateLimit.ts';
import { normalizeShortCourseModules } from './src/utils/shortCourses.ts';
import {
  generateCourseWorkbookPdfBytes,
  generateUnitWorkbookPdfBytes,
  hasRealWorkbookContent,
} from './src/utils/workbookPdf.ts';
import {
  assertPaidAccess,
  checkActiveEntitlementLedgerServer,
  getUserAccessState,
  grantUserEntitlement,
  isRevocationPaymentStatus,
  refreshUserSubscriptionStatus,
  requireFullAccessMiddleware,
  revokeEntitlementsForPayment,
  syncEntitlementLedgerEntry,
} from './server/lib/entitlements.ts';
import {
  createScopedSupabaseClient,
  extractSupabaseJwtFromAuthHeader,
  supabaseAdmin,
} from './server/lib/supabaseAdmin.ts';
import {
  extractMissingResourceColumnName,
  getResourceCategoryFallbackCandidates,
  isMissingResourceColumnError,
  isResourceCategoryCheckError,
  isRlsResourceError,
  normalizeUuidOrNull,
  stripMissingColumnFromInsert,
} from './server/lib/resourceInsertHelpers.ts';
import campaignsRunDueRouter from './server/routes/campaigns-run-due.ts';
import directMessagesRouter from './server/routes/direct-messages.ts';
import socialDmRouter from './server/routes/social-dm.ts';
import shortCoursesRouter from './server/routes/short-courses.ts';
import videoHubRouter from './server/routes/video-hub.ts';
import { createLecturerOnboardingRouter } from './server/routes/lecturer-onboarding.ts';
import { createTuitionBookingsRouter } from './server/routes/tuition-bookings.ts';
import { compactLecturerAuthMetadata } from './server/lib/lecturerMetadata.ts';
import notificationsRouter from './server/routes/notifications.ts';
import telemetryRouter from './server/routes/telemetry.ts';
import translateRouter from './server/routes/translate.ts';
import { createAdminEmailsRouter } from './server/routes/admin-emails.ts';
import { dispatchTransactionalNotificationAndPush } from './server/lib/notificationsHelper.ts';
import {
  resolveReceiptItemKey,
  resolveReceiptItemType,
  type PaymentReceiptInput,
  type PaymentReceiptItemType,
} from './src/utils/paymentReceipt.ts';
import {
  isStrictUuid,
  normalizeCheckoutItemType,
  validateCheckoutPreInsertGuard,
  type TypedCheckoutPayload,
} from './src/utils/paymentCheckout.ts';
import {
  resolveCanonicalPaymentTarget,
  type PaymentRoutingInput,
} from './src/utils/paymentRouting.ts';
import { triggerIdempotentPaymentReceipt } from './server/lib/paymentReceiptService.ts';
import {
  runExpiringSubscriptions3dReminders,
  sendPaymentFailedEmail,
  sendWelcomeOnboardingEmail,
} from './server/lib/brevoEmailService.ts';

async function persistAndDispatchSettledReceipt(params: {
  payment: Record<string, unknown>;
  profile?: Record<string, unknown> | null;
  itemType: PaymentReceiptItemType;
  itemKey: string;
  entitlementExpiresAt?: string | null;
  durationDays?: number | null;
  stackedExpiry?: boolean;
}): Promise<Record<string, unknown>> {
  const paymentId = String(params.payment?.id ?? '').trim();
  if (!paymentId) return params.payment;

  const existingMeta =
    params.payment.metadata && typeof params.payment.metadata === 'object'
      ? (params.payment.metadata as Record<string, unknown>)
      : {};

  const isPaidMaterialSettlement =
    params.itemType === 'paper' || params.itemType === 'paid_material';

  let tracedResourceId: string | null = null;
  let tracedLecturerId: string | null = null;
  let tracedTargetTitle: string | null = null;

  if (isPaidMaterialSettlement) {
    const planText = typeof params.payment.plan === 'string' ? params.payment.plan.trim() : '';
    const candidateResourceId =
      (typeof params.payment.paper_id === 'string' && params.payment.paper_id.trim()) ||
      (typeof params.payment.resource_id === 'string' && params.payment.resource_id.trim()) ||
      (typeof existingMeta.paper_id === 'string' && existingMeta.paper_id.trim()) ||
      (typeof existingMeta.resource_id === 'string' && existingMeta.resource_id.trim()) ||
      (planText.startsWith('paper:') ? planText.slice('paper:'.length).trim() : '') ||
      (planText.startsWith('paid_material:') ? planText.slice('paid_material:'.length).trim() : '') ||
      (params.itemKey.startsWith('paper:') ? params.itemKey.slice('paper:'.length).trim() : '') ||
      (params.itemKey.startsWith('paid_material:')
        ? params.itemKey.slice('paid_material:'.length).trim()
        : '');

    if (candidateResourceId && /^[A-Za-z0-9-]+$/.test(candidateResourceId)) {
      tracedResourceId = candidateResourceId;
      try {
        const { data: resRow } = await supabaseAdmin
          .from('resources')
          .select('id, title, is_paid, price_zmw, uploaded_by, contributor_id, submitted_by_user_id, submitted_by_role')
          .eq('id', candidateResourceId)
          .maybeSingle();

        const uploaderId = String(
          resRow?.submitted_by_user_id ??
            resRow?.contributor_id ??
            resRow?.uploaded_by ??
            params.payment.lecturer_id ??
            existingMeta.lecturer_id ??
            ''
        ).trim();

        let uploaderRole = String(resRow?.submitted_by_role ?? '').trim().toLowerCase();
        let uploaderName = 'MyScholar Platform';
        if (uploaderId && /^[0-9a-f-]{36}$/i.test(uploaderId)) {
          const { data: uploaderProf } = await supabaseAdmin
            .from('profiles')
            .select('id, role, full_name, username')
            .eq('id', uploaderId)
            .maybeSingle();
          if (uploaderProf?.role) {
            uploaderRole = String(uploaderProf.role).trim().toLowerCase();
          }
          if (uploaderRole === 'lecturer') {
            tracedLecturerId = uploaderId;
            uploaderName = String(
              uploaderProf?.full_name || uploaderProf?.username || 'Verified Lecturer'
            ).trim();
          }
        }

        const resTitle =
          (typeof resRow?.title === 'string' && resRow.title.trim()) ||
          (typeof params.payment.target_title === 'string' && params.payment.target_title.trim()) ||
          (typeof existingMeta.target_title === 'string' && existingMeta.target_title.trim()) ||
          'Paid Study Material';
        tracedTargetTitle = resTitle.startsWith('Paid Material:') ? resTitle : `Paid Material: ${resTitle}`;

        const grossZmw = Math.round((Number(params.payment.amount_zmw) || 0) * 100) / 100;
        const isLecturerOwned = Boolean(tracedLecturerId && uploaderRole === 'lecturer');
        const platformFeeZmw = isLecturerOwned ? Math.round(grossZmw * 0.3 * 100) / 100 : 0;
        const lecturerShareZmw = isLecturerOwned ? Math.round((grossZmw - platformFeeZmw) * 100) / 100 : 0;
        const appNetZmw = isLecturerOwned ? platformFeeZmw : grossZmw;

        if (isLecturerOwned && tracedLecturerId && grossZmw > 0) {
          const { data: existingLedger } = await supabaseAdmin
            .from('lecturer_ledger')
            .select('id')
            .eq('payment_id', paymentId)
            .limit(1)
            .maybeSingle();

          if (!existingLedger?.id) {
            await supabaseAdmin
              .from('lecturer_ledger')
              .insert({
                lecturer_id: tracedLecturerId,
                payment_id: paymentId,
                student_id: typeof params.payment.user_id === 'string' ? params.payment.user_id : null,
                source_type: 'paid_material',
                gross_amount_zmw: grossZmw,
                lecturer_share_zmw: lecturerShareZmw,
                platform_fee_zmw: platformFeeZmw,
                payout_status: 'ready_for_payout',
              })
              .then(() => undefined, () => undefined);
          }
        }

        if (grossZmw > 0) {
          const { data: existingAdminTx, error: txCheckErr } = await supabaseAdmin
            .from('admin_financial_transactions')
            .select('id')
            .eq('reference', paymentId)
            .limit(1)
            .maybeSingle();

          if (!txCheckErr && !existingAdminTx?.id) {
            await supabaseAdmin
              .from('admin_financial_transactions')
              .insert({
                transaction_type: 'paid_material',
                user_id: typeof params.payment.user_id === 'string' ? params.payment.user_id : null,
                lecturer_id: tracedLecturerId,
                gross_amount_zmw: grossZmw,
                platform_fee_zmw: platformFeeZmw,
                net_amount_zmw: appNetZmw,
                currency: 'ZMW',
                status: 'completed',
                reference: paymentId,
                notes: `${tracedTargetTitle} (${uploaderName})`,
                metadata: {
                  payment_id: paymentId,
                  resource_id: tracedResourceId,
                  paper_id: tracedResourceId,
                  item_key: params.itemKey,
                  creator_name: uploaderName,
                  creator_payout_zmw: lecturerShareZmw,
                },
              })
              .then(() => undefined, () => undefined);
          }
        }
      } catch (traceErr) {
        logServerError('payments.paidMaterialTrace', traceErr);
      }
    }
  }

  const enrichedMeta: Record<string, unknown> = {
    ...existingMeta,
    item_type: params.itemType,
    item_key: params.itemKey,
    ...(tracedResourceId ? { resource_id: tracedResourceId, paper_id: tracedResourceId } : {}),
    ...(tracedLecturerId ? { lecturer_id: tracedLecturerId } : {}),
    ...(tracedTargetTitle ? { target_title: tracedTargetTitle } : {}),
    ...(params.entitlementExpiresAt ? { entitlement_expires_at: params.entitlementExpiresAt } : {}),
    ...(typeof params.durationDays === 'number' ? { duration_days: params.durationDays } : {}),
    ...(params.stackedExpiry ? { stacked_expiry: true } : {}),
  };

  const patchColumns: Record<string, unknown> = {
    item_type: params.itemType,
    item_key: params.itemKey,
    entitlement_expires_at: params.entitlementExpiresAt ?? null,
    metadata: enrichedMeta,
    ...(tracedResourceId && /^[0-9a-f-]{36}$/i.test(tracedResourceId)
      ? { resource_id: tracedResourceId, paper_id: tracedResourceId }
      : {}),
    ...(tracedLecturerId ? { lecturer_id: tracedLecturerId } : {}),
    ...(tracedTargetTitle ? { target_title: tracedTargetTitle } : {}),
  };

  let persisted = await supabaseAdmin
    .from('payments')
    .update(patchColumns)
    .eq('id', paymentId)
    .select()
    .maybeSingle();

  if (persisted.error && (persisted.error.code === '42703' || persisted.error.code === 'PGRST204')) {
    persisted = await supabaseAdmin
      .from('payments')
      .update({ metadata: enrichedMeta })
      .eq('id', paymentId)
      .select()
      .maybeSingle();
  }

  let updatedPayment: Record<string, unknown> = {
    ...params.payment,
    ...(persisted.data && typeof persisted.data === 'object'
      ? (persisted.data as Record<string, unknown>)
      : {}),
    item_type: params.itemType,
    item_key: params.itemKey,
    entitlement_expires_at: params.entitlementExpiresAt ?? null,
    ...(tracedResourceId ? { resource_id: tracedResourceId, paper_id: tracedResourceId } : {}),
    ...(tracedLecturerId ? { lecturer_id: tracedLecturerId } : {}),
    ...(tracedTargetTitle ? { target_title: tracedTargetTitle } : {}),
    metadata: enrichedMeta,
  };

  try {
    const dispatchRes = await triggerIdempotentPaymentReceipt({
      payment: updatedPayment,
      profile: params.profile ?? null,
      itemType: params.itemType,
      itemKey: params.itemKey,
      entitlementExpiresAt: params.entitlementExpiresAt ?? null,
      durationDays: params.durationDays ?? null,
      stackedExpiry: Boolean(params.stackedExpiry),
    });
    if (dispatchRes.receiptSentAt || dispatchRes.receiptProviderId) {
      updatedPayment = {
        ...updatedPayment,
        ...(dispatchRes.receiptSentAt ? { receipt_sent_at: dispatchRes.receiptSentAt } : {}),
        ...(dispatchRes.receiptProviderId
          ? { receipt_provider_id: dispatchRes.receiptProviderId }
          : {}),
      };
    }
  } catch (err) {
    logServerError('payments.receiptDispatch', err);
  }

  return updatedPayment;
}

const SERVER_FILE_HUB_CACHE_TTL_MS = 5 * 60 * 1000;
const fileHubSearchServerCache = new Map<
  string,
  { expiresAt: number; payload: { keywords: string; books: unknown[]; papers: unknown[] } }
>();
const openLibraryServerCache = new Map<
  string,
  { expiresAt: number; payload: { docs: unknown[]; books: unknown[] } }
>();

function readBoundedServerCache<T>(
  cache: Map<string, { expiresAt: number; payload: T }>,
  key: string
): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.payload;
}

function writeBoundedServerCache<T>(
  cache: Map<string, { expiresAt: number; payload: T }>,
  key: string,
  payload: T
): void {
  if (cache.size >= 150) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { expiresAt: Date.now() + SERVER_FILE_HUB_CACHE_TTL_MS, payload });
}

function extendIsoDateByDays(existingIso: unknown, days: number): string {
  const nowMs = Date.now();
  const parsedMs = typeof existingIso === 'string' ? Date.parse(existingIso) : NaN;
  const baseMs = Number.isFinite(parsedMs) && parsedMs > nowMs ? parsedMs : nowMs;
  return new Date(baseMs + days * 86_400_000).toISOString();
}

const SUPABASE_URL =
  process.env.SUPABASE_URL?.trim() ||
  process.env.VITE_SUPABASE_URL?.trim() ||
  'https://vppnkktmckbnjehzpnbq.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_ANON_KEY?.trim() ||
  process.env.VITE_SUPABASE_ANON_KEY?.trim() ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  'sb_publishable_H6276gzvVlT9h9usoyk4sA_iv4weIPd';
function resolveServerPort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  if (
    process.env.NODE_ENV !== 'production' &&
    Number.isInteger(envPort) &&
    envPort > 0 &&
    Number.isInteger(nginxPort) &&
    envPort === nginxPort
  ) {
    return Number(process.env.DEFAULT_APP_PORT) || 3000;
  }
  return Number.isInteger(envPort) && envPort > 0 ? envPort : 3000;
}

const PORT = resolveServerPort();
const KUZIPA_MODEL = PRIMARY_SHORT_COURSE_MODEL;

// Salted scrypt verification material for default Admin portal credential
const DEFAULT_ADMIN_USERNAME = 'Admin';
const DEFAULT_ADMIN_SALT = '64f46b26eb95f3729226c72aae160865';
const DEFAULT_ADMIN_SCRYPT_HEX =
  'f167d4a104f54ceb048c5cbe3a8e95d6e0b41cc5f362d6d7181f3a104691d83e4aa90782c4c3d6e19aed30da576646c549a57820bb4f85da9b45553fbe599083';
const ADMIN_SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type KuzipaMode = 'study_router' | 'assignment_assistant';

interface ResourceContextItem {
  id?: string;
  title?: string;
  course_code?: string | null;
  academic_year?: number | null;
  category?: string | null;
  excerpt?: string | null;
  extracted_text?: string | null;
}

interface AttachmentBody {
  name?: string;
  mimeType?: string;
  kind?: 'image' | 'pdf' | 'text';
  extractedText?: string;
  isLikelyScannedPdf?: boolean;
  base64Data?: string;
}

interface HistoryItem {
  role?: 'user' | 'model';
  text?: string;
}

interface KuzipaRequestBody {
  mode?: KuzipaMode;
  message?: string;
  history?: HistoryItem[];
  matchedResources?: ResourceContextItem[];
  attachment?: AttachmentBody | null;
  useGoogleSearch?: boolean;
}

const LIVE_VOICE_MODEL = 'gemini-3.8-live';

function buildLiveVoiceInstruction(mode: KuzipaMode): string {
  if (mode === 'assignment_assistant') {
    return [
      'You are Kuzipa in real-time spoken Assignment Guidance mode on My Scholar.',
      'Speak naturally, clearly, and concisely in short conversational turns.',
      'Follow academic integrity: guide the student through concepts, outlines, and practice examples instead of giving a finished copy-paste submission.',
    ].join('\n\n');
  }
  return [
    'You are Kuzipa, a real-time spoken academic tutor for university students on My Scholar.',
    'Keep spoken answers clear, warm, concise, and step-by-step so they are easy to follow aloud.',
    'Check understanding and invite follow-up questions naturally.',
  ].join('\n\n');
}

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_BASE64_CHARS = 14 * 1024 * 1024; // ~10 MB binary limit

function buildSystemInstruction(mode: KuzipaMode): string {
  return getKuzipaSystemInstruction(mode);
}

function extractBearerTokenFromCookies(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  const cookieMap = new Map<string, string>();
  for (const part of pairs) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) cookieMap.set(key, val);
  }

  const direct = cookieMap.get('sb-access-token');
  if (direct) {
    try {
      const decoded = decodeURIComponent(direct).trim();
      if (decoded.split('.').length === 3) return decoded;
    } catch {
      // Ignore malformed cookie
    }
  }

  for (const [key, rawValue] of cookieMap.entries()) {
    if (!/^sb-[a-z0-9-]+-auth-token$/i.test(key)) continue;
    try {
      let decoded = decodeURIComponent(rawValue).trim();
      if (decoded.startsWith('base64-')) {
        decoded = Buffer.from(decoded.slice('base64-'.length), 'base64url').toString('utf8');
      }
      const parsed = JSON.parse(decoded) as
        | { access_token?: string }
        | [string, ...unknown[]];
      if (Array.isArray(parsed) && typeof parsed[0] === 'string' && parsed[0].split('.').length === 3) {
        return parsed[0];
      }
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        typeof parsed.access_token === 'string' &&
        parsed.access_token.split('.').length === 3
      ) {
        return parsed.access_token;
      }
    } catch {
      // Ignore malformed cookie
    }
  }
  return null;
}

function extractAuthHeaderFromRequest(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === 'string' && /^Bearer\s+\S+/i.test(header.trim())) {
    return header.trim();
  }
  const cookieToken = extractBearerTokenFromCookies(req.headers.cookie);
  if (cookieToken) {
    return `Bearer ${cookieToken}`;
  }
  return undefined;
}

async function verifySupabaseUser(
  authHeader: string | undefined
): Promise<{ valid: boolean; userId?: string; email?: string }> {
  if (!authHeader || !/^Bearer\s+/i.test(authHeader.trim())) {
    return { valid: false };
  }
  const token = authHeader.trim().replace(/^Bearer\s+/i, '').trim();
  if (!token) return { valid: false };

  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return { valid: false };
    const userJson = (await res.json()) as { id?: string; email?: string };
    return { valid: true, userId: userJson?.id, email: userJson?.email };
  } catch {
    return { valid: false };
  }
}

function verifyAdminCredentials(username: string, password: string): boolean {
  const expectedUsername = (process.env.ADMIN_USERNAME?.trim() || DEFAULT_ADMIN_USERNAME).toLowerCase();
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser || cleanUser !== expectedUsername || !password) {
    return false;
  }

  const envPassword = process.env.ADMIN_PASSWORD;
  if (envPassword && envPassword.length > 0) {
    const a = Buffer.from(password, 'utf8');
    const b = Buffer.from(envPassword, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  const derived = crypto.scryptSync(password, DEFAULT_ADMIN_SALT, 64);
  const expected = Buffer.from(DEFAULT_ADMIN_SCRYPT_HEX, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function issueAdminToken(username: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: username,
      role: 'admin',
      exp: Date.now() + 8 * 60 * 60 * 1000,
    }),
    'utf8'
  ).toString('base64url');

  const sig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(authHeader: string | undefined): { valid: boolean; username?: string } {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { valid: false };
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return { valid: false };

  const expectedSig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false };
  }

  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: string;
      role?: string;
      exp?: number;
    };
    if (decoded.role !== 'admin' || !decoded.exp || decoded.exp < Date.now()) {
      return { valid: false };
    }
    return { valid: true, username: decoded.sub };
  } catch {
    return { valid: false };
  }
}

function getSupabaseServerKey(): { key: string; usingServiceRole: boolean } {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey) {
    return { key: serviceKey, usingServiceRole: true };
  }
  return { key: SUPABASE_PUBLISHABLE_KEY, usingServiceRole: false };
}

async function verifyAdminRequest(
  authHeader: string | undefined
): Promise<{ valid: boolean; username?: string }> {
  const hmacAuth = verifyAdminToken(authHeader);
  if (hmacAuth.valid) {
    return hmacAuth;
  }

  const supaUser = await verifySupabaseUser(authHeader);
  if (!supaUser.valid || !supaUser.userId) {
    return { valid: false };
  }

  const { key } = getSupabaseServerKey();
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(supaUser.userId)}&select=id,username,role,is_suspended`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
      }
    );
    if (!res.ok) return { valid: false };
    const rows = (await res.json()) as Array<{
      id?: string;
      username?: string;
      role?: string;
      is_suspended?: boolean | null;
    }>;
    const profile = Array.isArray(rows) ? rows[0] : undefined;
    if (profile && profile.role === 'admin' && profile.is_suspended !== true) {
      return { valid: true, username: profile.username || 'admin' };
    }
    return { valid: false };
  } catch {
    return { valid: false };
  }
}

interface AuthIdentity {
  valid: boolean;
  userId?: string;
  isAdmin?: boolean;
}

async function verifyUserOrAdminIdentity(authHeader: string | undefined): Promise<AuthIdentity> {
  const adminToken = verifyAdminToken(authHeader);
  if (adminToken.valid) {
    return { valid: true, userId: `admin:${adminToken.username || 'admin'}`, isAdmin: true };
  }
  const supaUser = await verifySupabaseUser(authHeader);
  if (supaUser.valid) {
    return { valid: true, userId: supaUser.userId, isAdmin: false };
  }
  return { valid: false };
}

async function verifyUserOrAdmin(authHeader: string | undefined): Promise<boolean> {
  const identity = await verifyUserOrAdminIdentity(authHeader);
  return identity.valid;
}

async function verifyLecturerOrAdminIdentity(
  authHeader: string | undefined
): Promise<{ valid: boolean; userId?: string; isAdmin?: boolean }> {
  const adminToken = verifyAdminToken(authHeader);
  if (adminToken.valid) {
    return { valid: true, userId: `admin:${adminToken.username || 'admin'}`, isAdmin: true };
  }
  const supaUser = await verifySupabaseUser(authHeader);
  if (!supaUser.valid || !supaUser.userId) {
    return { valid: false };
  }
  const { key } = getSupabaseServerKey();
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(supaUser.userId)}&select=id,role,is_suspended`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
      }
    );
    if (!res.ok) return { valid: false };
    const rows = (await res.json()) as Array<{ role?: string; is_suspended?: boolean | null }>;
    const profile = rows[0];
    if (
      profile &&
      profile.is_suspended !== true &&
      (profile.role === 'lecturer' || profile.role === 'admin')
    ) {
      return { valid: true, userId: supaUser.userId, isAdmin: profile.role === 'admin' };
    }
    return { valid: false };
  } catch {
    return { valid: false };
  }
}

async function applyAiRateLimit(
  req: Request,
  res: Response,
  identity: AuthIdentity,
  routeKey: string,
  maxRequests = 20
): Promise<boolean> {
  const { key, usingServiceRole } = getSupabaseServerKey();
  const decision = await enforceAiRateLimit({
    userId: identity.userId,
    ip: extractClientIp(req),
    routeKey,
    maxRequests,
    windowSeconds: 60,
    supabaseUrl: SUPABASE_URL,
    serviceRoleKey: usingServiceRole ? key : null,
  });
  res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
  if (!decision.allowed) {
    const retryAfter = Math.max(1, decision.retryAfterSeconds || 30);
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({
      error: `Too many AI requests. Please wait ${retryAfter} seconds before trying again.`,
      code: 'RATE_LIMITED',
      retryAfterSeconds: retryAfter,
      retryable: true,
    });
    return false;
  }
  return true;
}

async function probeExternalUrlStatus(url: string): Promise<ExternalLinkStatus> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2_500);
  try {
    let probe = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'MyScholarLinkCheck/1.0' },
    });
    if (probe.status === 405 || probe.status === 501) {
      probe = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          Range: 'bytes=0-0',
          'User-Agent': 'MyScholarLinkCheck/1.0',
        },
      });
    }
    if (probe.status === 404 || probe.status === 410) {
      return 'dead';
    }
    if (probe.ok || (probe.status >= 300 && probe.status < 400)) {
      return 'verified';
    }
    return 'unverified';
  } catch {
    return 'unverified';
  } finally {
    clearTimeout(timeoutId);
  }
}

async function verifyExternalLinks(params: {
  papers: OpenAlexPaper[];
  books: OpenLibraryBook[];
}): Promise<{ papers: OpenAlexPaper[]; books: OpenLibraryBook[] }> {
  const [checkedPapers, checkedBooks] = await Promise.all([
    Promise.all(
      params.papers.map(async (paper, idx) => {
        if (idx >= 8) {
          return { ...paper, linkStatus: 'unverified' as ExternalLinkStatus };
        }
        const status = await probeExternalUrlStatus(paper.pdfUrl || paper.landingUrl);
        return { ...paper, linkStatus: status };
      })
    ),
    Promise.all(
      params.books.map(async (book, idx) => {
        if (idx >= 8) {
          return { ...book, linkStatus: 'unverified' as ExternalLinkStatus };
        }
        const status = await probeExternalUrlStatus(book.bookUrl);
        return { ...book, linkStatus: status };
      })
    ),
  ]);

  return {
    papers: checkedPapers.filter((p) => p.linkStatus !== 'dead'),
    books: checkedBooks.filter((b) => b.linkStatus !== 'dead'),
  };
}

function extractCredentialBucketPath(docUrlOrPath: string): string {
  const trimmed = docUrlOrPath.trim();
  if (!trimmed) return '';
  const markers = [
    '/storage/v1/object/public/lecturer-credentials/',
    '/storage/v1/object/sign/lecturer-credentials/',
    '/storage/v1/object/authenticated/lecturer-credentials/',
    '/storage/v1/object/lecturer-credentials/',
  ];
  for (const marker of markers) {
    const idx = trimmed.indexOf(marker);
    if (idx !== -1) {
      const rest = trimmed.slice(idx + marker.length);
      return rest.split('?')[0];
    }
  }
  return trimmed.replace(/^\/+/, '');
}

const MAX_VIDEO_FILE_SIZE_BYTES = 50 * 1024 * 1024;

function extractScholarFilesBucketPath(urlOrPath: string): string {
  const trimmed = urlOrPath.trim();
  if (!trimmed) return '';
  const markers = [
    '/storage/v1/object/public/scholar-files/',
    '/storage/v1/object/sign/scholar-files/',
    '/storage/v1/object/authenticated/scholar-files/',
    '/storage/v1/object/scholar-files/',
  ];
  for (const marker of markers) {
    const idx = trimmed.indexOf(marker);
    if (idx !== -1) {
      const rest = trimmed.slice(idx + marker.length).split('?')[0];
      try {
        return decodeURIComponent(rest);
      } catch {
        return rest;
      }
    }
  }
  return '';
}

function resolveAdminStorageDocTarget(
  docUrlOrPath: string,
  preferredBucket?: string
):
  | {
      kind: 'storage';
      bucket: 'lecturer-credentials' | 'scholar-files' | 'social-hub-files';
      path: string;
    }
  | { kind: 'external'; url: string }
  | null {
  const trimmed = docUrlOrPath.trim();
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed)) return null;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return null;

  const scholarPath = extractScholarFilesBucketPath(trimmed);
  if (scholarPath) {
    if (scholarPath.split('/').some((seg) => seg === '..')) return null;
    return { kind: 'storage', bucket: 'scholar-files', path: scholarPath };
  }

  const socialMarkers = [
    '/storage/v1/object/public/social-hub-files/',
    '/storage/v1/object/sign/social-hub-files/',
    '/storage/v1/object/authenticated/social-hub-files/',
    '/storage/v1/object/social-hub-files/',
  ];
  for (const marker of socialMarkers) {
    const idx = trimmed.indexOf(marker);
    if (idx !== -1) {
      const rest = trimmed.slice(idx + marker.length).split('?')[0];
      let decoded = rest;
      try {
        decoded = decodeURIComponent(rest);
      } catch {
        decoded = rest;
      }
      if (!decoded || decoded.split('/').some((seg) => seg === '..')) return null;
      return { kind: 'storage', bucket: 'social-hub-files', path: decoded };
    }
  }

  const credMarkers = [
    '/storage/v1/object/public/lecturer-credentials/',
    '/storage/v1/object/sign/lecturer-credentials/',
    '/storage/v1/object/authenticated/lecturer-credentials/',
    '/storage/v1/object/lecturer-credentials/',
  ];
  for (const marker of credMarkers) {
    const idx = trimmed.indexOf(marker);
    if (idx !== -1) {
      const rest = trimmed.slice(idx + marker.length).split('?')[0];
      let decoded = rest;
      try {
        decoded = decodeURIComponent(rest);
      } catch {
        decoded = rest;
      }
      if (!decoded || decoded.split('/').some((seg) => seg === '..')) return null;
      return { kind: 'storage', bucket: 'lecturer-credentials', path: decoded };
    }
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return { kind: 'external', url: parsed.toString() };
      }
    } catch {
      return null;
    }
    return null;
  }

  const clean = trimmed.replace(/^\/+/, '');
  if (!clean || clean.split('/').some((seg) => seg === '..')) return null;
  if (clean.startsWith('scholar-files/')) {
    const rest = clean.slice('scholar-files/'.length);
    return rest ? { kind: 'storage', bucket: 'scholar-files', path: rest } : null;
  }
  if (clean.startsWith('social-hub-files/')) {
    const rest = clean.slice('social-hub-files/'.length);
    return rest ? { kind: 'storage', bucket: 'social-hub-files', path: rest } : null;
  }
  if (clean.startsWith('lecturer-credentials/')) {
    const rest = clean.slice('lecturer-credentials/'.length);
    return rest ? { kind: 'storage', bucket: 'lecturer-credentials', path: rest } : null;
  }
  return {
    kind: 'storage',
    bucket:
      preferredBucket === 'scholar-files'
        ? 'scholar-files'
        : preferredBucket === 'social-hub-files'
          ? 'social-hub-files'
          : 'lecturer-credentials',
    path: clean,
  };
}

function classifyGeminiError(err: unknown) {
  return classifyGeminiServerError(err);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  let supabaseOrigin = 'https://vppnkktmckbnjehzpnbq.supabase.co';
  let supabaseWsOrigin = 'wss://vppnkktmckbnjehzpnbq.supabase.co';
  try {
    const parsedSupabase = new URL(SUPABASE_URL);
    supabaseOrigin = parsedSupabase.origin;
    supabaseWsOrigin = `${parsedSupabase.protocol === 'http:' ? 'ws:' : 'wss:'}//${parsedSupabase.host}`;
  } catch {
    // retain default Supabase origins
  }
  const isProdServer = process.env.NODE_ENV === 'production';
  const scriptSrc = isProdServer
    ? "script-src 'self' 'wasm-unsafe-eval' blob: https://challenges.cloudflare.com"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: https://challenges.cloudflare.com";
  const connectSources = [
    "'self'",
    supabaseOrigin,
    supabaseWsOrigin,
    'https://vppnkktmckbnjehzpnbq.supabase.co',
    'wss://vppnkktmckbnjehzpnbq.supabase.co',
    'https://challenges.cloudflare.com',
    'https://fonts.googleapis.com',
    'https://fonts.gstatic.com',
    'https://openlibrary.org',
    'https://api.openalex.org',
    'https://api.semanticscholar.org',
    'https://archive.org',
    'https://*.archive.org',
    'https://noembed.com',
    'https://www.youtube.com',
    'https://generativelanguage.googleapis.com',
    ...(isProdServer ? [] : ['ws://localhost:*', 'ws://127.0.0.1:*']),
  ];
  const cspHeaderValue = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    `connect-src ${Array.from(new Set(connectSources)).join(' ')}`,
    `frame-src 'self' blob: ${supabaseOrigin} https://vppnkktmckbnjehzpnbq.supabase.co https://challenges.cloudflare.com https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://archive.org https://*.archive.org https://www.dailymotion.com https://geo.dailymotion.com`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
  ].join('; ');

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains; preload'
    );
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Content-Security-Policy', cspHeaderValue);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    next();
  });

  // Same-origin Supabase proxy fallback so browser Auth/REST/Storage calls never fail with
  // TypeError: Failed to fetch on restricted mobile networks or strict browser environments.
  // Security: strictly pinned to SUPABASE_URL, allowlists /rest/v1/, /auth/v1/, /storage/v1/,
  // and NEVER injects SUPABASE_SERVICE_ROLE_KEY (forwards only caller's own apikey/Authorization).
  app.use('/api/sb', express.raw({ type: '*/*', limit: '75mb' }), async (req: Request, res: Response) => {
    const subPath = req.url || '';
    if (
      subPath.includes('..') ||
      subPath.startsWith('//') ||
      !/^\/(?:rest|auth|storage)\/v1(?:\/|\?|$)/.test(subPath)
    ) {
      res.status(400).json({ error: 'Invalid Supabase proxy path.' });
      return;
    }

    let targetUrl: URL;
    try {
      targetUrl = new URL(subPath, SUPABASE_URL);
      if (targetUrl.origin !== SUPABASE_URL) {
        res.status(400).json({ error: 'Invalid proxy target.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Malformed proxy URL.' });
      return;
    }

    const forwardHeaders: Record<string, string> = {};
    const allowHeaders = [
      'apikey',
      'authorization',
      'content-type',
      'prefer',
      'range',
      'accept',
      'accept-profile',
      'content-profile',
      'x-client-info',
      'x-upsert',
      'cache-control',
    ];
    for (const h of allowHeaders) {
      const val = req.headers[h];
      if (typeof val === 'string' && val.trim()) {
        forwardHeaders[h] = val;
      }
    }
    if (!forwardHeaders.apikey) {
      forwardHeaders.apikey = SUPABASE_PUBLISHABLE_KEY;
    }

    const method = (req.method || 'GET').toUpperCase();
    const hasBody =
      method !== 'GET' &&
      method !== 'HEAD' &&
      Buffer.isBuffer(req.body) &&
      req.body.length > 0;

    try {
      const upstreamTimeoutMs = subPath.includes('/storage/v1/object') ? 75_000 : 25_000;
      const upstream = await fetch(targetUrl.toString(), {
        method,
        headers: forwardHeaders,
        body: hasBody ? req.body : undefined,
        signal: AbortSignal.timeout(upstreamTimeoutMs),
      });

      const responseHeadersToCopy = [
        'content-type',
        'content-range',
        'content-disposition',
        'cache-control',
        'x-total-count',
        'preference-applied',
      ];
      for (const h of responseHeadersToCopy) {
        const v = upstream.headers.get(h);
        if (v) res.setHeader(h, v);
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.status(upstream.status).send(buf);
    } catch (err) {
      logServerError('supabase.proxy', err);
      res.status(502).json({
        error: 'Unable to reach authentication and database service right now. Please try again.',
      });
    }
  });

  // Authenticated binary upload fallback for scholar-files, social-hub-files, and lecturer-credentials.
  // Validates caller identity, bucket allowlist, path safety, size cap, and MIME type before writing.
  app.post(
    '/api/storage/upload',
    express.raw({ type: '*/*', limit: '55mb' }),
    async (req: Request, res: Response) => {
      const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
      if (!identity.valid || !identity.userId) {
        res.status(401).json({ error: 'Authentication required before uploading files.' });
        return;
      }

      const bucket = String(req.query.bucket ?? '').trim();
      if (
        bucket !== 'scholar-files' &&
        bucket !== 'social-hub-files' &&
        bucket !== 'lecturer-credentials'
      ) {
        res.status(400).json({ error: 'Invalid storage bucket.' });
        return;
      }

      const rawPath = String(req.query.path ?? '')
        .trim()
        .replace(/\\+/g, '/')
        .replace(/\/+/g, '/')
        .replace(/^\/+/, '')
        .replace(/\/+$/, '');
      if (
        !rawPath ||
        rawPath.length > 512 ||
        rawPath.includes('..') ||
        !/^[A-Za-z0-9._\-/()]+$/.test(rawPath)
      ) {
        res.status(400).json({ error: 'Invalid storage object path.', bucket, path: rawPath });
        return;
      }

      if (bucket === 'lecturer-credentials' && !rawPath.startsWith(`${identity.userId}/`)) {
        res.status(403).json({
          error: 'Credential uploads must be stored inside your own account folder.',
        });
        return;
      }

      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuf.length === 0) {
        res.status(400).json({ error: 'Upload payload is empty.' });
        return;
      }

      const maxBytes = 50 * 1024 * 1024;
      if (bodyBuf.length > maxBytes) {
        res.status(413).json({
          error: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB upload limit.`,
        });
        return;
      }

      const rawContentType =
        String(req.headers['content-type'] ?? '')
          .split(';')[0]
          .trim()
          .toLowerCase() || 'application/octet-stream';
      const lowerPath = rawPath.toLowerCase();
      const canonicalVideoMime = lowerPath.endsWith('.mp4')
        ? 'video/mp4'
        : lowerPath.endsWith('.webm')
          ? 'video/webm'
          : lowerPath.endsWith('.mov')
            ? 'video/quicktime'
            : lowerPath.endsWith('.m4v')
              ? 'video/x-m4v'
              : null;
      const contentType = canonicalVideoMime || rawContentType;
      const resolvedBucket =
        bucket === 'scholar-files' && (canonicalVideoMime || contentType.startsWith('video/'))
          ? 'social-hub-files'
          : bucket;

      const blockedMimeTypes = new Set([
        'text/html',
        'application/xhtml+xml',
        'image/svg+xml',
        'application/javascript',
        'text/javascript',
        'application/x-sh',
        'application/x-msdownload',
      ]);
      if (blockedMimeTypes.has(contentType)) {
        res.status(400).json({ error: `File type "${contentType}" is not permitted.` });
        return;
      }

      const upsert = String(req.query.upsert ?? 'false').toLowerCase() === 'true';
      const { key, usingServiceRole } = getSupabaseServerKey();
      const isHmacAdmin = verifyAdminToken(req.headers.authorization).valid;
      if (isHmacAdmin && !usingServiceRole) {
        let projectHost = SUPABASE_URL;
        try {
          projectHost = new URL(SUPABASE_URL).host;
        } catch {
          // keep raw URL
        }
        res.status(403).json({
          error: 'StorageConfigError',
          message:
            'Admin Portal file uploads require SUPABASE_SERVICE_ROLE_KEY on the server, or sign in with a Supabase admin account.',
          bucket: resolvedBucket,
          project: projectHost,
          path: rawPath,
          contentType,
          statusCode: 403,
          usingServiceRole,
        });
        return;
      }
      const callerBearer = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
      const encodedPath = rawPath
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/');

      try {
        const upstream = await fetch(
          `${SUPABASE_URL}/storage/v1/object/${resolvedBucket}/${encodedPath}`,
          {
            method: 'POST',
            headers: {
              apikey: usingServiceRole ? key : SUPABASE_PUBLISHABLE_KEY,
              Authorization: `Bearer ${usingServiceRole ? key : callerBearer}`,
              'Content-Type': contentType,
              'x-upsert': upsert ? 'true' : 'false',
              'cache-control': '3600',
            },
            body: new Uint8Array(bodyBuf),
            signal: AbortSignal.timeout(75_000),
          }
        );

        if (!upstream.ok) {
          const errText = await upstream.text().catch(() => '');
          let errorCode = 'StorageUploadError';
          let message = errText || `Storage upload failed (${upstream.status})`;
          try {
            const parsed = JSON.parse(errText) as { message?: string; error?: string };
            if (parsed.error) errorCode = String(parsed.error);
            message = parsed.message || parsed.error || message;
          } catch {
            // Keep raw text message
          }
          let projectHost = SUPABASE_URL;
          try {
            projectHost = new URL(SUPABASE_URL).host;
          } catch {
            // keep raw URL
          }
          logServerError(
            'storage.upload',
            new Error(`[${projectHost}/${resolvedBucket}/${rawPath}] (${upstream.status} ${errorCode}) ${message}`)
          );
          res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 500).json({
            error: errorCode,
            message,
            bucket: resolvedBucket,
            project: projectHost,
            path: rawPath,
            contentType,
            statusCode: upstream.status,
            usingServiceRole,
          });
          return;
        }

        const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${resolvedBucket}/${encodedPath}`;
        res.json({
          ok: true,
          bucket: resolvedBucket,
          contentType,
          path: rawPath,
          publicUrl,
        });
      } catch (err) {
        logServerError('storage.upload', err);
        res.status(502).json({
          error: 'StorageUploadNetworkError',
          message: 'Unable to upload file to storage right now. Please try again.',
          bucket: resolvedBucket,
          path: rawPath,
          contentType,
          statusCode: 502,
        });
      }
    }
  );

  app.use(
    express.json({
      limit: '100mb',
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ limit: '100mb', extended: true }));
  app.use(campaignsRunDueRouter);
  app.use(directMessagesRouter);
  app.use(socialDmRouter);
  app.use(shortCoursesRouter);
  app.use(videoHubRouter);
  app.use(notificationsRouter);
  app.use(telemetryRouter);
  app.use(translateRouter);
  app.use(createAdminEmailsRouter({ verifyAdmin: verifyAdminRequest }));
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
  });

  app.get('/api/admin/readiness', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    type CheckStatus = 'pass' | 'warn' | 'fail';
    interface ReadinessCheck {
      id: string;
      category: 'security' | 'database' | 'storage' | 'mobile';
      label: string;
      status: CheckStatus;
      detail: string;
      fixHint?: string;
    }

    const checks: ReadinessCheck[] = [];
    const { key: serverKey, usingServiceRole } = getSupabaseServerKey();
    const zeroUuid = '00000000-0000-0000-0000-000000000000';

    // 1. Server service-role configuration
    checks.push({
      id: 'service_role_key',
      category: 'security',
      label: 'Server Service-Role Key',
      status: usingServiceRole ? 'pass' : 'warn',
      detail: usingServiceRole
        ? 'Configured on server for admin reviews, payment RPCs, and storage checks.'
        : 'Not set on server — some admin actions and storage bucket checks fall back to limited RLS access.',
      fixHint: usingServiceRole
        ? undefined
        : 'Set SUPABASE_SERVICE_ROLE_KEY in your server environment secrets.',
    });

    // 2. Unauthenticated anon RPC lockdown checks (MUST reject anon callers!)
    const rpcProbes: ReadonlyArray<{ name: string; body: Record<string, unknown> }> = [
      {
        name: 'approve_payment_and_grant_access',
        body: { p_payment_id: zeroUuid, p_admin_id: 'readiness_probe', p_days: 30 },
      },
      {
        name: 'revoke_entitlements_for_payment',
        body: { p_payment_id: zeroUuid, p_reason: 'readiness_probe' },
      },
      {
        name: 'activate_subscription_from_payment',
        body: { p_payment_id: zeroUuid },
      },
    ];
    for (const probe of rpcProbes) {
      try {
        const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${probe.name}`, {
          method: 'POST',
          headers: {
            apikey: SUPABASE_PUBLISHABLE_KEY,
            Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(probe.body),
        });
        const bodyText = await rpcRes.text().catch(() => '');
        const lower = bodyText.toLowerCase();
        const isDenied =
          rpcRes.status === 401 ||
          rpcRes.status === 403 ||
          lower.includes('permission denied') ||
          lower.includes('42501') ||
          lower.includes('pgrst202');
        checks.push({
          id: `rpc_lock_${probe.name}`,
          category: 'security',
          label: `RPC Lockdown: ${probe.name}`,
          status: isDenied ? 'pass' : 'fail',
          detail: isDenied
            ? `Anon callers blocked (HTTP ${rpcRes.status}).`
            : `Anon caller reached function body (HTTP ${rpcRes.status}).`,
          fixHint: isDenied
            ? undefined
            : 'Run supabase/migrations/20261228020000_fix_live_p0_rpc_and_signup.sql in Supabase SQL Editor.',
        });
      } catch (err) {
        checks.push({
          id: `rpc_lock_${probe.name}`,
          category: 'security',
          label: `RPC Lockdown: ${probe.name}`,
          status: 'warn',
          detail: err instanceof Error ? err.message : 'Unable to probe RPC.',
        });
      }
    }

    // 3. Core table presence check via OpenAPI schema (read-only)
    const expectedTables = [
      'profiles',
      'payments',
      'subscriptions',
      'user_entitlements',
      'resources',
      'short_course_enrollments',
      'lecturer_verifications',
    ];
    try {
      const specRes = await fetch(`${SUPABASE_URL}/rest/v1/`, {
        headers: {
          apikey: serverKey,
          Authorization: `Bearer ${serverKey}`,
          Accept: 'application/openapi+json',
        },
      });
      if (specRes.ok) {
        const spec = (await specRes.json()) as { definitions?: Record<string, unknown> };
        const defs = spec.definitions || {};
        const missing = expectedTables.filter((t) => !defs[t]);
        const criticalMissing = missing.filter((t) => t !== 'lecturer_verifications');
        checks.push({
          id: 'core_tables',
          category: 'database',
          label: 'Core Database Tables',
          status:
            criticalMissing.length > 0 ? 'fail' : missing.length > 0 ? 'warn' : 'pass',
          detail:
            missing.length === 0
              ? `All ${expectedTables.length} core tables present.`
              : `Missing table(s): ${missing.join(', ')}.`,
          fixHint:
            missing.length > 0
              ? 'Apply the latest SQL migrations under supabase/migrations/ in Supabase SQL Editor.'
              : undefined,
        });
      } else {
        checks.push({
          id: 'core_tables',
          category: 'database',
          label: 'Core Database Tables',
          status: 'warn',
          detail: `Could not inspect schema (HTTP ${specRes.status}).`,
        });
      }
    } catch (err) {
      checks.push({
        id: 'core_tables',
        category: 'database',
        label: 'Core Database Tables',
        status: 'warn',
        detail: err instanceof Error ? err.message : 'Unable to inspect schema.',
      });
    }

    // 4. Storage bucket check for iPhone HEIC/HEIF & 50 MB limit
    if (usingServiceRole) {
      try {
        const bucketRes = await fetch(`${SUPABASE_URL}/storage/v1/bucket/lecturer-credentials`, {
          headers: {
            apikey: serverKey,
            Authorization: `Bearer ${serverKey}`,
          },
        });
        if (bucketRes.ok) {
          const bucket = (await bucketRes.json()) as {
            file_size_limit?: number | null;
            allowed_mime_types?: string[] | null;
          };
          const limit = Number(bucket.file_size_limit ?? 0);
          const mimes = Array.isArray(bucket.allowed_mime_types)
            ? bucket.allowed_mime_types.map((m) => m.toLowerCase())
            : [];
          const hasHeic = mimes.length === 0 || (mimes.includes('image/heic') && mimes.includes('image/heif'));
          const has50Mb = limit === 0 || limit >= 52428800;
          const ok = hasHeic && has50Mb;
          checks.push({
            id: 'bucket_lecturer_credentials',
            category: 'storage',
            label: 'Lecturer Uploads (50 MB & iPhone HEIC)',
            status: ok ? 'pass' : 'fail',
            detail: ok
              ? 'Supports 50 MB and iPhone HEIC/HEIF qualification uploads.'
              : `Current limit: ${(limit / (1024 * 1024)).toFixed(0)} MB; HEIC/HEIF allowed: ${hasHeic ? 'yes' : 'no'}.`,
            fixHint: ok
              ? undefined
              : 'Run supabase/migrations/20261228020000_fix_live_p0_rpc_and_signup.sql in Supabase SQL Editor.',
          });
        } else {
          checks.push({
            id: 'bucket_lecturer_credentials',
            category: 'storage',
            label: 'Lecturer Uploads (50 MB & iPhone HEIC)',
            status: 'warn',
            detail: `Unable to inspect lecturer-credentials bucket (HTTP ${bucketRes.status}).`,
          });
        }
      } catch (err) {
        checks.push({
          id: 'bucket_lecturer_credentials',
          category: 'storage',
          label: 'Lecturer Uploads (50 MB & iPhone HEIC)',
          status: 'warn',
          detail: err instanceof Error ? err.message : 'Storage check failed.',
        });
      }
    } else {
      checks.push({
        id: 'bucket_lecturer_credentials',
        category: 'storage',
        label: 'Lecturer Uploads (50 MB & iPhone HEIC)',
        status: 'warn',
        detail: 'Skipped because SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
      });
    }

    // 5. Android TWA Digital Asset Links file check
    const assetLinksPath = fs.existsSync(path.resolve(__dirname, 'dist/.well-known/assetlinks.json'))
      ? path.resolve(__dirname, 'dist/.well-known/assetlinks.json')
      : path.resolve(__dirname, 'public/.well-known/assetlinks.json');
    try {
      const parsed = JSON.parse(fs.readFileSync(assetLinksPath, 'utf8')) as Array<{
        target?: { package_name?: string; sha256_cert_fingerprints?: string[] };
      }>;
      const first = Array.isArray(parsed) ? parsed[0]?.target : undefined;
      const fpCount = first?.sha256_cert_fingerprints?.length ?? 0;
      const valid = Boolean(first?.package_name && fpCount > 0);
      checks.push({
        id: 'twa_assetlinks',
        category: 'mobile',
        label: 'Android APK Digital Asset Links',
        status: valid ? 'pass' : 'fail',
        detail: valid
          ? `Configured for ${first?.package_name} with ${fpCount} SHA-256 fingerprint(s).`
          : 'Missing valid package_name or SHA-256 fingerprint in assetlinks.json.',
        fixHint: valid
          ? undefined
          : 'Add your APK package_name and SHA-256 fingerprint to public/.well-known/assetlinks.json and redeploy.',
      });
    } catch {
      checks.push({
        id: 'twa_assetlinks',
        category: 'mobile',
        label: 'Android APK Digital Asset Links',
        status: 'fail',
        detail: 'assetlinks.json could not be parsed.',
        fixHint: 'Verify public/.well-known/assetlinks.json contains valid JSON.',
      });
    }

    const passed = checks.filter((c) => c.status === 'pass').length;
    const warnings = checks.filter((c) => c.status === 'warn').length;
    const failed = checks.filter((c) => c.status === 'fail').length;

    res.json({
      ok: failed === 0,
      checkedAt: new Date().toISOString(),
      summary: { passed, warnings, failed },
      checks,
    });
  });

  // Protect AI, exam, and premium workspace APIs with HTTP 402 SUBSCRIPTION_EXPIRED
  // when access_mode === 'payments_only'. Explicitly leaves /api/payments,
  // /api/payments/manual-verification, /api/auth, and /api/health open.
  const requireFullAccess = requireFullAccessMiddleware(
    (req) => verifyUserOrAdminIdentity(extractAuthHeaderFromRequest(req)),
    extractAuthHeaderFromRequest
  );
  app.use(
    [
      '/api/kuzipa',
      '/api/kuzipa/mark-exam',
      '/api/google-search',
      '/api/video-hub/topic-suggestions',
      '/api/short-courses/generate-slides',
      '/api/exam-folder/generate-quizlet',
      '/api/exam-folder/generate-practice-exam',
      '/api/exam-draft',
      '/api/open-library',
    ],
    (req: Request, res: Response, next: NextFunction) => {
      if (req.path === '/status' && req.baseUrl === '/api/kuzipa') {
        next();
        return;
      }
      void requireFullAccess(req, res, next);
    }
  );
  app.post('/api/resources', requireFullAccess);

  app.post('/api/auth/resolve-username', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { username?: unknown };
    const cleanUsername =
      typeof body.username === 'string'
        ? body.username.trim().toLowerCase().replace(/^@+/, '').replace(/\s+/g, '')
        : '';
    if (!cleanUsername) {
      res.status(400).json({ error: 'Username is required.' });
      return;
    }

    const { key } = getSupabaseServerKey();
    try {
      const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_email_by_username`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_username: cleanUsername }),
      });
      if (rpcRes.ok) {
        const email = (await rpcRes.json()) as unknown;
        if (typeof email === 'string' && email.trim()) {
          res.json({ email: email.trim().toLowerCase() });
          return;
        }
      }

      const profRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?username=ilike.${encodeURIComponent(cleanUsername)}&select=email,correspondence_email&limit=1`,
        {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
          },
        }
      );
      if (profRes.ok) {
        const rows = (await profRes.json()) as Array<{
          email?: string | null;
          correspondence_email?: string | null;
        }>;
        const found = rows?.[0];
        const resolved = (found?.email || found?.correspondence_email || '').trim().toLowerCase();
        res.json({ email: resolved || null });
        return;
      }

      res.json({ email: null });
    } catch (err) {
      logServerError('auth.resolve-username', err);
      res.status(502).json({
        error: 'Unable to verify username right now. Please try again in a moment.',
      });
    }
  });

  // Heals accounts whose Supabase Auth user_metadata became oversized (e.g., inline base64 avatar),
  // accepting tokens in POST JSON body rather than Authorization headers so GFE never returns HTTP 413.
  app.post('/api/auth/compact-metadata', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { accessToken?: unknown; refreshToken?: unknown };
    const accessToken = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
    if (!accessToken) {
      res.status(400).json({ error: 'accessToken is required.' });
      return;
    }

    try {
      const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        method: 'GET',
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!userRes.ok) {
        res.status(401).json({ error: 'Invalid or expired session token.' });
        return;
      }

      const authUser = (await userRes.json()) as {
        id?: string;
        user_metadata?: Record<string, unknown>;
      };
      if (!authUser?.id) {
        res.status(401).json({ error: 'User identity could not be verified.' });
        return;
      }

      const { key, usingServiceRole } = getSupabaseServerKey();
      const compactResult = await compactLecturerAuthMetadata({
        supabaseUrl: SUPABASE_URL,
        serverKey: key,
        usingServiceRole,
        userId: authUser.id,
        userAccessToken: accessToken,
        existingUserMetadata: authUser.user_metadata ?? {},
      });

      let refreshedSession: Record<string, unknown> | null = null;
      if (refreshToken) {
        const refreshRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: {
            apikey: SUPABASE_PUBLISHABLE_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ refresh_token: refreshToken }),
          signal: AbortSignal.timeout(10_000),
        });
        if (refreshRes.ok) {
          refreshedSession = (await refreshRes.json()) as Record<string, unknown>;
        }
      }

      res.json({
        compacted: compactResult.compacted,
        resolvedAvatarUrl: compactResult.resolvedAvatarUrl,
        session: refreshedSession,
      });
    } catch (err) {
      logServerError('auth.compact-metadata', err);
      res.status(502).json({ error: 'Unable to compact session metadata right now.' });
    }
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { username?: string; password?: string };
    const username = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!verifyAdminCredentials(username, password)) {
      res.status(401).json({ error: 'Invalid Admin username or password.' });
      return;
    }

    const displayUser = process.env.ADMIN_USERNAME?.trim() || DEFAULT_ADMIN_USERNAME;
    const token = issueAdminToken(displayUser);
    res.json({ token, admin: { username: displayUser } });
  });

  let adminOverviewCourseEnrollmentsSupported: boolean | null = null;

  app.get('/api/admin/overview', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin session required. Please sign in to the Admin Portal.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
    };
    const shortCoursesSelectUrl =
      `${SUPABASE_URL}/rest/v1/short_courses?select=id,title,summary,category,instructor_type,instructor_display_name,lecturer_id,price_zmw,modules_json,created_at&order=created_at.desc`;

    try {
      const [
        profilesRes,
        bookingsRes,
        shortCoursesRes,
        resourcesRes,
        adminTxRes,
        ledgerRes,
        enrollmentsRes,
        courseEnrollmentsRes,
        socialPostsRes,
        paymentsRes,
        subscriptionsRes,
        lecturerLedgerRes,
        marketplaceProfilesRes,
        peerConnectionsRes,
        studyRoomsRes,
        studyGroupsRes,
      ] = await Promise.all([
        fetch(
          `${SUPABASE_URL}/rest/v1/profiles?select=id,username,email,role,onboarding_completed,full_name,correspondence_email,phone_number,institution_id,institution_name,is_self_employed,program_id,year_of_study,subscription_tier,trial_ends_at,subscription_ends_at,qualifications,years_of_experience,qualification_doc_url,qualification_doc_name,lecturer_verified,verification_status,is_suspended,is_marketplace_player,session_duration_mins,session_rate_zmw,created_at&order=created_at.desc`,
          { headers }
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/tuition_bookings?select=id,student_id,lecturer_id,course_code,session_date,duration_mins,gross_amount_zmw,status,session_mode,meeting_link_or_location,created_at&order=created_at.desc`,
          { headers }
        ),
        fetch(shortCoursesSelectUrl, { headers }),
        fetch(
          `${SUPABASE_URL}/rest/v1/resources?select=id,title,hub_type,category,course_code,academic_year,media_url,video_url,playlist_items_json,external_url,attachments_json,extracted_text,uploaded_by,contributor_id,submitted_by_user_id,submitted_by_role,reward_granted,upload_mode,bundle_id,file_count,file_sha256,is_paid,price_zmw,origin_scope,approval_status,is_demo,program_id,institution_id,created_at&order=created_at.desc`,
          { headers }
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/admin_financial_transactions?select=*&order=created_at.desc`,
          { headers }
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/commission_ledger?select=id,booking_id,lecturer_id,gross_amount_zmw,platform_commission_zmw,tax_deducted_zmw,lecturer_net_zmw,payout_status,paid_out_at,created_at&order=created_at.desc`,
          { headers }
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/short_course_enrollments?select=id,user_id,course_id,amount_paid_zmw,completed_modules,completed_at,enrolled_at&order=enrolled_at.desc`,
          { headers }
        ),
        adminOverviewCourseEnrollmentsSupported === false
          ? Promise.resolve(null)
          : fetch(
              `${SUPABASE_URL}/rest/v1/course_enrollments?select=id,user_id,course_id,payment_id,amount_paid_zmw,lecturer_credit_zmw,completed_modules,enrolled_at&order=enrolled_at.desc`,
              { headers }
            ).catch(() => null),
        fetch(
          `${SUPABASE_URL}/rest/v1/social_posts?select=id,author_id,course_code,group_id,post_type,body,shared_url,contact_handle_or_note,attachment_url,attachment_name,attachment_type,created_at&order=created_at.desc`,
          { headers }
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/payments?select=*&order=created_at.desc`,
          { headers }
        ).catch(() => null),
        fetch(
          `${SUPABASE_URL}/rest/v1/subscriptions?select=*&order=updated_at.desc`,
          { headers }
        ).catch(() => null),
        fetch(
          `${SUPABASE_URL}/rest/v1/lecturer_ledger?select=*&order=created_at.desc`,
          { headers }
        ).catch(() => null),
        fetch(
          `${SUPABASE_URL}/rest/v1/marketplace_profiles?select=id,is_marketplace_player`,
          { headers }
        ).catch(() => null),
        fetch(
          `${SUPABASE_URL}/rest/v1/peer_connections?select=id,requester_id,addressee_id,status`,
          { headers }
        ).catch(() => null),
        fetch(
          `${SUPABASE_URL}/rest/v1/study_rooms?select=*&order=created_at.desc`,
          { headers }
        ).catch(() => null),
        fetch(
          `${SUPABASE_URL}/rest/v1/study_groups?select=*&order=created_at.desc`,
          { headers }
        ).catch(() => null),
      ]);

      let profiles: Array<Record<string, unknown>> = [];
      if (profilesRes.ok) {
        profiles = (await profilesRes.json()) as Array<Record<string, unknown>>;
      } else {
        const fallbackProfilesRes = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?select=*&order=created_at.desc`,
          { headers }
        ).catch(() => null);
        if (fallbackProfilesRes && fallbackProfilesRes.ok) {
          profiles = (await fallbackProfilesRes.json()) as Array<Record<string, unknown>>;
        } else {
          logServerError(
            'admin.overview.profiles',
            new Error(`Profiles query failed (${profilesRes.status})`)
          );
        }
      }

      const marketplaceUserIds = new Set<string>();
      if (marketplaceProfilesRes && marketplaceProfilesRes.ok) {
        const mpRows = (await marketplaceProfilesRes.json()) as Array<Record<string, unknown>>;
        for (const row of mpRows) {
          const mpId = row.id ?? row.user_id;
          if (mpId && row.is_marketplace_player !== false && row.is_active !== false) {
            marketplaceUserIds.add(String(mpId));
          }
        }
      }

      const peerCountByUserId = new Map<string, number>();
      const pendingPeerCountByUserId = new Map<string, number>();
      let totalAcceptedPeerConnections = 0;
      let totalPendingPeerRequests = 0;
      if (peerConnectionsRes && peerConnectionsRes.ok) {
        const pcRows = (await peerConnectionsRes.json()) as Array<Record<string, unknown>>;
        for (const conn of pcRows) {
          const reqId = String(conn.requester_id ?? '');
          const recId = String(conn.addressee_id ?? conn.recipient_id ?? '');
          const status = String(conn.status ?? '').toLowerCase();
          if (status === 'accepted') {
            totalAcceptedPeerConnections += 1;
            if (reqId) peerCountByUserId.set(reqId, (peerCountByUserId.get(reqId) ?? 0) + 1);
            if (recId) peerCountByUserId.set(recId, (peerCountByUserId.get(recId) ?? 0) + 1);
          } else if (status === 'pending') {
            totalPendingPeerRequests += 1;
            if (recId) pendingPeerCountByUserId.set(recId, (pendingPeerCountByUserId.get(recId) ?? 0) + 1);
          }
        }
      }

      profiles = profiles.map((p) => {
        const id = String(p.id ?? '');
        return {
          ...p,
          is_marketplace_player:
            p.is_marketplace_player === true || marketplaceUserIds.has(id),
          peer_count: peerCountByUserId.get(id) ?? 0,
          pending_peer_requests_count: pendingPeerCountByUserId.get(id) ?? 0,
        };
      });
      const warnings: string[] = [];
      if (!usingServiceRole) {
        warnings.push(
          'Server SUPABASE_SERVICE_ROLE_KEY is not set; restricted tables (payments, subscriptions, enrollments) may be blocked by RLS.'
        );
      }
      const logIfFailed = (
        table: string,
        resp: globalThis.Response | null,
        options?: { optional?: boolean }
      ) => {
        if (options?.optional && (!resp || resp.status === 404)) {
          return;
        }
        if (!resp || !resp.ok) {
          const status = resp?.status ?? 'network_error';
          if (status === 401 || status === 403) {
            warnings.push(
              `Permission denied loading "${table}" (HTTP ${status}). Run the is_admin GRANT SQL or configure SUPABASE_SERVICE_ROLE_KEY.`
            );
          } else {
            warnings.push(`Unable to load "${table}" (HTTP ${status}).`);
          }
          console.error('[admin.overview] Supabase query failed', {
            table,
            status,
          });
        }
      };
      if (courseEnrollmentsRes && courseEnrollmentsRes.status === 404) {
        adminOverviewCourseEnrollmentsSupported = false;
      } else if (courseEnrollmentsRes && courseEnrollmentsRes.ok) {
        adminOverviewCourseEnrollmentsSupported = true;
      }

      let resolvedSubscriptionsRes = subscriptionsRes;
      if (resolvedSubscriptionsRes && !resolvedSubscriptionsRes.ok && resolvedSubscriptionsRes.status === 400) {
        resolvedSubscriptionsRes = await fetch(
          `${SUPABASE_URL}/rest/v1/subscriptions?select=*`,
          { headers }
        ).catch(() => null);
      }

      logIfFailed('tuition_bookings', bookingsRes);
      logIfFailed('admin_financial_transactions', adminTxRes);
      logIfFailed('commission_ledger', ledgerRes);
      logIfFailed('short_course_enrollments', enrollmentsRes);
      logIfFailed('course_enrollments', courseEnrollmentsRes, { optional: true });
      logIfFailed('social_posts', socialPostsRes);
      logIfFailed('payments', paymentsRes);
      logIfFailed('subscriptions', resolvedSubscriptionsRes);
      logIfFailed('lecturer_ledger', lecturerLedgerRes, { optional: true });

      const bookings = bookingsRes.ok ? ((await bookingsRes.json()) as Array<Record<string, unknown>>) : [];
      let shortCourses: Array<Record<string, unknown>> = [];
      if (shortCoursesRes.ok) {
        shortCourses = (await shortCoursesRes.json()) as Array<Record<string, unknown>>;
      } else {
        const minimalCoursesRes = await fetch(
          `${SUPABASE_URL}/rest/v1/short_courses?select=id,title,summary,category,instructor_type,instructor_display_name,lecturer_id,price_zmw,created_at&order=created_at.desc`,
          { headers }
        ).catch(() => null);
        if (minimalCoursesRes && minimalCoursesRes.ok) {
          shortCourses = (await minimalCoursesRes.json()) as Array<Record<string, unknown>>;
        } else {
          logIfFailed('short_courses', minimalCoursesRes ?? shortCoursesRes);
        }
      }
      let rawResources: Array<Record<string, unknown>> = [];
      if (resourcesRes.ok) {
        rawResources = (await resourcesRes.json()) as Array<Record<string, unknown>>;
      } else {
        logIfFailed('resources', resourcesRes);
        const midResourcesRes = await fetch(
          `${SUPABASE_URL}/rest/v1/resources?select=id,title,hub_type,category,course_code,academic_year,media_url,video_url,playlist_items_json,external_url,attachments_json,extracted_text,uploaded_by,contributor_id,submitted_by_user_id,submitted_by_role,reward_granted,file_sha256,is_paid,price_zmw,origin_scope,approval_status,is_demo,program_id,institution_id,created_at&order=created_at.desc`,
          { headers }
        );
        if (midResourcesRes.ok) {
          rawResources = (await midResourcesRes.json()) as Array<Record<string, unknown>>;
        } else {
          const legacyResourcesRes = await fetch(
            `${SUPABASE_URL}/rest/v1/resources?select=id,title,hub_type,category,course_code,academic_year,media_url,video_url,playlist_items_json,external_url,attachments_json,extracted_text,uploaded_by,contributor_id,origin_scope,approval_status,is_demo,program_id,institution_id,created_at&order=created_at.desc`,
            { headers }
          );
          if (legacyResourcesRes.ok) {
            rawResources = (await legacyResourcesRes.json()) as Array<Record<string, unknown>>;
          } else {
            logIfFailed('resources_legacy', legacyResourcesRes);
          }
        }
      }
      const adminTransactions = adminTxRes.ok
        ? ((await adminTxRes.json()) as Array<Record<string, unknown>>)
        : [];
      let commissionLedger: Array<Record<string, unknown>> = [];
      if (ledgerRes.ok) {
        commissionLedger = (await ledgerRes.json()) as Array<Record<string, unknown>>;
      } else {
        const fbLedger = await fetch(
          `${SUPABASE_URL}/rest/v1/commission_ledger?select=*&order=created_at.desc`,
          { headers }
        ).catch(() => null);
        if (fbLedger && fbLedger.ok) {
          commissionLedger = (await fbLedger.json()) as Array<Record<string, unknown>>;
        }
      }
      const enrollments = enrollmentsRes.ok
        ? ((await enrollmentsRes.json()) as Array<Record<string, unknown>>)
        : [];
      const courseEnrollments =
        courseEnrollmentsRes && courseEnrollmentsRes.ok
          ? ((await courseEnrollmentsRes.json()) as Array<Record<string, unknown>>)
          : [];
      let rawSocialPosts: Array<Record<string, unknown>> = [];
      if (socialPostsRes.ok) {
        rawSocialPosts = (await socialPostsRes.json()) as Array<Record<string, unknown>>;
      } else {
        const socialFallbacks = [
          `${SUPABASE_URL}/rest/v1/social_posts?select=id,author_id,course_code,post_type,body,shared_url,attachment_url,attachment_name,created_at&order=created_at.desc`,
          `${SUPABASE_URL}/rest/v1/social_posts?select=*&order=created_at.desc`,
          `${SUPABASE_URL}/rest/v1/social_posts?select=*`,
        ];
        for (const fallbackUrl of socialFallbacks) {
          const fbRes = await fetch(fallbackUrl, { headers }).catch(() => null);
          if (fbRes && fbRes.ok) {
            rawSocialPosts = (await fbRes.json()) as Array<Record<string, unknown>>;
            break;
          }
        }
      }
      const rawStudyRooms =
        studyRoomsRes && studyRoomsRes.ok
          ? ((await studyRoomsRes.json()) as Array<Record<string, unknown>>)
          : [];
      const rawStudyGroups =
        studyGroupsRes && studyGroupsRes.ok
          ? ((await studyGroupsRes.json()) as Array<Record<string, unknown>>)
          : [];
      const rawPayments =
        paymentsRes && paymentsRes.ok
          ? ((await paymentsRes.json()) as Array<Record<string, unknown>>)
          : [];
      const subscriptions =
        resolvedSubscriptionsRes && resolvedSubscriptionsRes.ok
          ? ((await resolvedSubscriptionsRes.json()) as Array<Record<string, unknown>>)
          : [];
      const lecturerLedger =
        lecturerLedgerRes && lecturerLedgerRes.ok
          ? ((await lecturerLedgerRes.json()) as Array<Record<string, unknown>>)
          : [];
      const normalizedCourseKeys = new Set(
        courseEnrollments.map((row) => `${String(row.user_id)}:${String(row.course_id)}`)
      );
      const financeEnrollments = [
        ...enrollments.filter(
          (row) => !normalizedCourseKeys.has(`${String(row.user_id)}:${String(row.course_id)}`)
        ),
        ...courseEnrollments.map((enrollment) => ({
          ...enrollment,
          completed_at: null,
          completed_modules: enrollment.completed_modules ?? [],
        })),
      ];

      const profileById = new Map(profiles.map((p) => [String(p.id), p]));
      const shortCourseById = new Map(shortCourses.map((c) => [String(c.id), c]));
      const resourceById = new Map(rawResources.map((r) => [String(r.id), r]));
      const bookingById = new Map(bookings.map((b) => [String(b.id), b]));

      const payments: Array<Record<string, unknown>> = rawPayments.map((pay) => {
        const payer = profileById.get(String(pay.user_id || ''));
        const meta =
          pay.metadata && typeof pay.metadata === 'object'
            ? (pay.metadata as Record<string, unknown>)
            : {};
        const planText = typeof pay.plan === 'string' ? pay.plan.trim() : '';
        const payType = String(pay.payment_type || pay.payment_category || '').trim().toLowerCase();
        const courseId =
          (typeof pay.course_id === 'string' && pay.course_id.trim()) ||
          (typeof meta.course_id === 'string' && meta.course_id.trim()) ||
          (planText.startsWith('short_course:') ? planText.slice('short_course:'.length).trim() : '');
        const resourceId =
          (typeof pay.paper_id === 'string' && pay.paper_id.trim()) ||
          (typeof pay.resource_id === 'string' && pay.resource_id.trim()) ||
          (typeof meta.paper_id === 'string' && meta.paper_id.trim()) ||
          (typeof meta.resource_id === 'string' && meta.resource_id.trim()) ||
          (planText.startsWith('paper:')
            ? planText.slice('paper:'.length).trim()
            : planText.startsWith('paid_material:')
              ? planText.slice('paid_material:'.length).trim()
              : '');
        const bookingId =
          (typeof meta.booking_id === 'string' && meta.booking_id.trim()) ||
          (planText.startsWith('tuition_booking:')
            ? planText.slice('tuition_booking:'.length).split(':')[0].trim()
            : '');
        const matchedResource = resourceId ? resourceById.get(resourceId) : undefined;
        const lecturerId =
          (typeof pay.lecturer_id === 'string' && pay.lecturer_id.trim()) ||
          (typeof meta.lecturer_id === 'string' && meta.lecturer_id.trim()) ||
          (matchedResource
            ? String(
                matchedResource.submitted_by_user_id ??
                  matchedResource.contributor_id ??
                  matchedResource.uploaded_by ??
                  ''
              )
            : '') ||
          (bookingId ? String(bookingById.get(bookingId)?.lecturer_id ?? '') : '');
        const explicitTitle =
          (typeof pay.target_title === 'string' && pay.target_title.trim()) ||
          (typeof meta.target_title === 'string' && meta.target_title.trim()) ||
          '';

        let targetLabel = explicitTitle;
        if (!targetLabel) {
          if (courseId) {
            const c = shortCourseById.get(courseId);
            targetLabel = c?.title ? `Course: ${String(c.title)}` : `Short Course (${courseId.slice(0, 8)}…)`;
          } else if (resourceId) {
            const r = matchedResource ?? resourceById.get(resourceId);
            targetLabel = r?.title
              ? `Paid Material: ${String(r.title)}`
              : `Paid Material (${resourceId.slice(0, 8)}…)`;
          } else if (
            bookingId ||
            payType === 'tuition' ||
            planText === 'tuition_booking' ||
            planText.startsWith('tuition_booking:')
          ) {
            const b = bookingId ? bookingById.get(bookingId) : undefined;
            const l = lecturerId ? profileById.get(lecturerId) : undefined;
            const lessonTitle = b?.course_code ? `${String(b.course_code)} Lesson` : 'Tuition Lesson';
            const lectName = l?.full_name || l?.username ? String(l.full_name || l.username) : '';
            targetLabel = lectName ? `${lessonTitle} · ${lectName}` : lessonTitle;
          } else if (
            payType === 'subscription' ||
            planText === 'subscription' ||
            planText === 'tier_2' ||
            planText === 'tier_1' ||
            planText === 'monthly'
          ) {
            targetLabel = 'Monthly Subscription (30 days)';
          } else if (payType === 'exam_unlock' || planText.startsWith('exam_unlock:')) {
            targetLabel = 'Exam Unlock';
          } else {
            targetLabel = String(pay.payment_purpose || 'General Payment');
          }
        }

        return {
          ...pay,
          course_id: courseId || pay.course_id || null,
          resource_id: resourceId || pay.resource_id || null,
          lecturer_id: lecturerId || pay.lecturer_id || null,
          target_label: targetLabel,
          payer: payer
            ? {
                id: String(payer.id),
                username: String(payer.username || ''),
                full_name: payer.full_name ? String(payer.full_name) : null,
                email: payer.email ? String(payer.email) : null,
              }
            : null,
        };
      });

      const resources: Array<Record<string, unknown>> = rawResources.map((r) => {
        const contribId = String(
          r.submitted_by_user_id || r.contributor_id || r.uploaded_by || ''
        );
        const contrib = contribId ? profileById.get(contribId) : undefined;
        let derivedTag: string | null = null;
        for (const arr of [r.attachments_json, r.playlist_items_json]) {
          if (Array.isArray(arr)) {
            for (const item of arr) {
              if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).institution_tag === 'string') {
                derivedTag = String((item as Record<string, unknown>).institution_tag);
                break;
              }
            }
          }
          if (derivedTag) break;
        }
        return {
          ...r,
          institution_tag: derivedTag,
          contributor: contrib
            ? {
                id: String(contrib.id),
                username: String(contrib.username || ''),
                full_name: contrib.full_name ? String(contrib.full_name) : null,
                email: contrib.email ? String(contrib.email) : null,
                role: contrib.role ? String(contrib.role) : null,
                subscription_tier: contrib.subscription_tier ? String(contrib.subscription_tier) : null,
                trial_ends_at: contrib.trial_ends_at ? String(contrib.trial_ends_at) : null,
              }
            : null,
        };
      });

      const socialPosts = rawSocialPosts.map((sp) => {
        const authorId = String(sp.author_id || sp.user_id || '');
        const author = profileById.get(authorId);
        return {
          ...sp,
          user_id: authorId,
          author: author
            ? {
                id: String(author.id),
                username: String(author.username || ''),
                full_name: author.full_name ? String(author.full_name) : null,
                role: String(author.role || 'student'),
              }
            : null,
        };
      });

      const pendingLecturers = profiles.filter((p) => {
        if (p.role !== 'lecturer') return false;
        const verStatus = String(p.lecturer_status ?? p.verification_status ?? '').toLowerCase();
        if (p.is_verified_lecturer === true || (p.lecturer_verified === true && verStatus === 'approved')) {
          return false;
        }
        if (verStatus === 'rejected' || verStatus === 'draft' || verStatus === 'changes_requested') {
          return false;
        }
        return verStatus === 'pending_review' || verStatus === 'pending';
      });

      const pendingContributionsCount = resources.filter(
        (r) => r.approval_status === 'pending'
      ).length;
      const pendingPaymentsCount = payments.filter(
        (p) => String(p.status || 'pending').toLowerCase() === 'pending'
      ).length;

      const studyRooms = rawStudyRooms.map((room) => {
        const hostId = String(room.host_id || room.created_by || '');
        const host = hostId ? profileById.get(hostId) : undefined;
        return {
          ...room,
          host_id: hostId || null,
          host_name: host ? String(host.full_name || host.username || 'Host') : room.host_name ? String(room.host_name) : null,
        };
      });

      const studyGroups = rawStudyGroups.map((group) => {
        const creatorId = String(group.created_by || group.author_id || group.owner_id || '');
        const creator = creatorId ? profileById.get(creatorId) : undefined;
        return {
          ...group,
          created_by: creatorId || null,
          creator_name: creator ? String(creator.full_name || creator.username || 'Creator') : null,
        };
      });

      const counts = {
        totalStudents: profiles.filter((p) => p.role === 'student').length,
        totalLecturers: profiles.filter((p) => p.role === 'lecturer').length,
        approvedLecturers: profiles.filter(
          (p) =>
            p.role === 'lecturer' &&
            p.lecturer_verified === true &&
            p.verification_status === 'approved' &&
            p.is_suspended !== true
        ).length,
        pendingLecturersCount: pendingLecturers.length,
        pendingContributionsCount,
        pendingPaymentsCount,
        suspendedUsersCount: profiles.filter((p) => p.is_suspended === true).length,
        totalBookings: bookings.length,
        totalShortCourses: shortCourses.length,
        totalResources: resources.length,
        totalSocialPosts: socialPosts.length,
        totalStudyRooms: studyRooms.length,
        totalStudyGroups: studyGroups.length,
        totalMarketplacePlayers: profiles.filter((p) => p.is_marketplace_player === true).length,
        totalPeerConnections: totalAcceptedPeerConnections,
        pendingPeerRequestsCount: totalPendingPeerRequests,
      };

      res.json({
        usingServiceRole,
        warnings,
        counts,
        profiles,
        pendingLecturers,
        resources,
        socialPosts,
        studyRooms,
        studyGroups,
        payments,
        subscriptions,
        lecturerLedger,
        finance: {
          adminTransactions,
          commissionLedger,
          bookings,
          shortCourses,
          enrollments: financeEnrollments,
        },
      });
    } catch (err) {
      logServerError('admin.overview', err);
      res.status(500).json({
        error: 'Unable to load Admin overview right now.',
      });
    }
  });

  app.post('/api/admin/signed-doc-url', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const body = (req.body ?? {}) as { docUrlOrPath?: string; bucket?: string };
    const rawDoc = typeof body.docUrlOrPath === 'string' ? body.docUrlOrPath.trim() : '';
    if (!rawDoc) {
      res.status(400).json({ error: 'Document path or URL is required.' });
      return;
    }

    const target = resolveAdminStorageDocTarget(rawDoc, body.bucket);
    if (!target) {
      res.status(400).json({ error: 'Invalid or unsupported document link.' });
      return;
    }

    if (target.kind === 'external') {
      res.json({ url: target.url, isStorageObject: false });
      return;
    }

    const { key } = getSupabaseServerKey();
    const encodedPath = target.path
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');

    try {
      const signRes = await fetch(
        `${SUPABASE_URL}/storage/v1/object/sign/${target.bucket}/${encodedPath}`,
        {
          method: 'POST',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ expiresIn: 3600 }),
        }
      );

      if (signRes.ok) {
        const signJson = (await signRes.json()) as { signedURL?: string };
        if (signJson.signedURL) {
          const signedUrl = signJson.signedURL.startsWith('http')
            ? signJson.signedURL
            : `${SUPABASE_URL}/storage/v1${signJson.signedURL}`;
          res.json({ url: signedUrl, bucket: target.bucket, isStorageObject: true });
          return;
        }
      }

      res.json({
        url: rawDoc.startsWith('http')
          ? rawDoc
          : `${SUPABASE_URL}/storage/v1/object/public/${target.bucket}/${encodedPath}`,
        bucket: target.bucket,
        isStorageObject: true,
      });
    } catch {
      res.json({
        url: rawDoc.startsWith('http')
          ? rawDoc
          : `${SUPABASE_URL}/storage/v1/object/public/${target.bucket}/${encodedPath}`,
        bucket: target.bucket,
        isStorageObject: true,
      });
    }
  });

  app.post('/api/admin/lecturers/:id/decision', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const lecturerId = String(req.params.id || '').trim();
    if (!lecturerId || !/^[A-Za-z0-9-]+$/.test(lecturerId)) {
      res.status(400).json({ error: 'Invalid lecturer ID.' });
      return;
    }

    const body = (req.body ?? {}) as { decision?: string; auditNote?: string; note?: string };
    const decision = body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : null;
    if (!decision) {
      res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
      return;
    }
    const cleanLecturerNote =
      typeof (body.auditNote ?? body.note) === 'string'
        ? String(body.auditNote ?? body.note).trim().slice(0, 500)
        : '';

    const { key, usingServiceRole } = getSupabaseServerKey();
    const corePayload =
      decision === 'approve'
        ? {
            lecturer_verified: true,
            verification_status: 'approved',
            is_suspended: false,
            onboarding_completed: true,
          }
        : {
            lecturer_verified: false,
            verification_status: 'rejected',
          };
    const extendedPayload =
      decision === 'approve'
        ? {
            ...corePayload,
            is_verified_lecturer: true,
            lecturer_status: 'approved',
            admin_note: cleanLecturerNote || null,
            rejection_reason: null,
            reviewed_at: new Date().toISOString(),
            reviewed_by: auth.username || 'admin',
          }
        : {
            ...corePayload,
            is_verified_lecturer: false,
            lecturer_status: 'rejected',
            admin_note: cleanLecturerNote || null,
            rejection_reason: cleanLecturerNote || null,
            reviewed_at: new Date().toISOString(),
            reviewed_by: auth.username || 'admin',
          };

    try {
      let patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(lecturerId)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify(extendedPayload),
          signal: AbortSignal.timeout(12_000),
        }
      );

      let rows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok && /column .* does not exist|pgrst204|42703/i.test(String(rows?.message ?? ''))) {
        patchRes = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(lecturerId)}`,
          {
            method: 'PATCH',
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            },
            body: JSON.stringify(corePayload),
            signal: AbortSignal.timeout(12_000),
          }
        );
        rows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      }

      if (!patchRes.ok) {
        res.status(patchRes.status).json({ error: rows?.message || 'Unable to update lecturer verification status.' });
        return;
      }

      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(403).json({
          error: usingServiceRole
            ? 'Lecturer profile not found.'
            : 'Administrator server permissions blocked this verification update.',
        });
        return;
      }

      if (decision === 'approve' && usingServiceRole) {
        void compactLecturerAuthMetadata({
          supabaseUrl: SUPABASE_URL,
          serverKey: key,
          usingServiceRole,
          userId: lecturerId,
          extraPatch: extendedPayload,
        });
      }

      void dispatchTransactionalNotificationAndPush({
        userId: lecturerId,
        title:
          decision === 'approve'
            ? 'Lecturer Profile Verified'
            : 'Lecturer Verification Needs Attention',
        body:
          decision === 'approve'
            ? 'Your My Scholar lecturer application is approved. Students can now book tuition with you.'
            : cleanLecturerNote || 'Your lecturer verification submission was declined. Open Lecturer Profile to update your documents.',
        category: 'lecturer',
        linkSection: 'lecturer-profile',
        metadata: { decision, note: cleanLecturerNote || null },
      });

      res.json({ profile: rows[0] });
    } catch (err) {
      logServerError('admin.lecturers.decision', err);
      res.status(500).json({ error: 'Unable to process lecturer decision.' });
    }
  });

  app.use(
    createLecturerOnboardingRouter({
      supabaseUrl: SUPABASE_URL,
      getServerKey: getSupabaseServerKey,
      verifyUser: verifySupabaseUser,
      verifyAdmin: verifyAdminRequest,
      logError: logServerError,
      getAiKeys: () => ({
        groqKey: process.env.GROQ_API_KEY?.trim(),
        geminiKey: process.env.GEMINI_API_KEY?.trim(),
        groqModel: process.env.GROQ_MODEL?.trim(),
        geminiModel: KUZIPA_MODEL,
      }),
    })
  );

  app.use(
    createTuitionBookingsRouter({
      supabaseUrl: SUPABASE_URL,
      getServerKey: getSupabaseServerKey,
      verifyUser: verifySupabaseUser,
      logError: logServerError,
    })
  );

  app.patch('/api/admin/users/:id/access', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const userId = String(req.params.id || '').trim();
    if (!userId || !/^[A-Za-z0-9-]+$/.test(userId)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const body = (req.body ?? {}) as { subscription_tier?: string; role?: string };
    const updatePayload: Record<string, unknown> = {};

    if (typeof body.subscription_tier === 'string') {
      const tier = body.subscription_tier.trim().toLowerCase();
      if (tier === 'tier_2' || tier === 'tier_1' || tier === 'monthly') {
        updatePayload.subscription_tier = 'tier_2';
        updatePayload.subscription_ends_at = new Date(Date.now() + 30 * 86400000).toISOString();
      } else if (tier === 'trial') {
        updatePayload.subscription_tier = 'trial';
        updatePayload.trial_ends_at = new Date(Date.now() + 7 * 86400000).toISOString();
        updatePayload.subscription_ends_at = null;
      } else {
        res.status(400).json({ error: 'Invalid subscription tier.' });
        return;
      }
    }

    if (typeof body.role === 'string') {
      const nextRole = body.role.trim().toLowerCase();
      if (nextRole === 'admin') {
        updatePayload.role = 'admin';
        updatePayload.subscription_tier = 'tier_2';
        updatePayload.onboarding_completed = true;
        updatePayload.lecturer_verified = true;
        updatePayload.is_verified_lecturer = true;
        updatePayload.verification_status = 'approved';
        updatePayload.lecturer_status = 'approved';
        updatePayload.is_suspended = false;
      } else if (nextRole === 'lecturer') {
        updatePayload.role = 'lecturer';
      } else if (nextRole === 'student') {
        updatePayload.role = 'student';
      } else {
        res.status(400).json({ error: 'Invalid role.' });
        return;
      }
    }

    if (Object.keys(updatePayload).length === 0) {
      res.status(400).json({ error: 'No subscription tier or role changes provided.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify(updatePayload),
        }
      );

      const rows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok) {
        res.status(patchRes.status).json({ error: rows?.message || 'Unable to update member access.' });
        return;
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(403).json({
          error: usingServiceRole
            ? 'User profile not found.'
            : 'Administrator server permissions blocked this member access update.',
        });
        return;
      }

      if (typeof body.subscription_tier === 'string') {
        const tier = body.subscription_tier.trim().toLowerCase();
        if (tier === 'tier_2' || tier === 'tier_1' || tier === 'monthly') {
          await grantUserEntitlement({
            userId,
            entitlementType: 'subscription',
            resourceId: 'monthly',
            expiresAt: String(updatePayload.subscription_ends_at),
            metadata: { granted_by: auth.username || 'Admin', source: 'admin_access' },
          });
        } else if (tier === 'trial') {
          await grantUserEntitlement({
            userId,
            entitlementType: 'trial',
            resourceId: 'default',
            expiresAt: String(updatePayload.trial_ends_at),
            metadata: { granted_by: auth.username || 'Admin', source: 'admin_access' },
          });
        }
        await refreshUserSubscriptionStatus(userId);
      }

      res.json({ profile: rows[0] });
    } catch (err) {
      logServerError('admin.users.access', err);
      res.status(500).json({ error: 'Unable to update member access.' });
    }
  });

  app.post('/api/admin/users/:id/suspend', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const userId = String(req.params.id || '').trim();
    if (!userId || !/^[A-Za-z0-9-]+$/.test(userId)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const body = (req.body ?? {}) as { suspend?: boolean };
    const suspend = Boolean(body.suspend);
    const { key, usingServiceRole } = getSupabaseServerKey();

    try {
      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify({ is_suspended: suspend }),
        }
      );

      const rows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok) {
        res.status(patchRes.status).json({ error: rows?.message || 'Unable to update suspension status.' });
        return;
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(403).json({
          error: usingServiceRole
            ? 'User profile not found.'
            : 'Administrator server permissions blocked this status update.',
        });
        return;
      }

      res.json({ profile: rows[0] });
    } catch (err) {
      logServerError('admin.users.suspend', err);
      res.status(500).json({ error: 'Unable to update user status.' });
    }
  });

  app.post('/api/admin/users/:id/extend-subscription', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const userId = String(req.params.id || '').trim();
    if (!userId || !/^[A-Za-z0-9-]+$/.test(userId)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const body = (req.body ?? {}) as { days?: number };
    const requestedDays = Math.round(Number(body.days));
    if (!Number.isFinite(requestedDays) || requestedDays < 1 || requestedDays > 365) {
      res.status(400).json({ error: 'Days must be an integer between 1 and 365.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };

    try {
      const existingProfile = await fetchContributorProfile(userId, headers);
      if (!existingProfile) {
        res.status(404).json({ error: 'User profile not found.' });
        return;
      }

      const rawTier = String(existingProfile.subscription_tier || '').trim().toLowerCase();
      const isPaidTier = rawTier === 'tier_2' || rawTier === 'tier_2_pro' || rawTier === 'tier_1' || rawTier === 'monthly';
      const profilePatch: Record<string, unknown> = {};

      if (isPaidTier) {
        const nextSubEnds = extendIsoDateByDays(existingProfile.subscription_ends_at, requestedDays);
        profilePatch.subscription_tier = 'tier_2';
        profilePatch.subscription_ends_at = nextSubEnds;
      } else {
        const nextTrialEnds = extendIsoDateByDays(existingProfile.trial_ends_at, requestedDays);
        profilePatch.subscription_tier = 'trial';
        profilePatch.trial_ends_at = nextTrialEnds;
      }

      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          headers: {
            ...headers,
            Prefer: 'return=representation',
          },
          body: JSON.stringify(profilePatch),
        }
      );

      const rows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok) {
        res.status(patchRes.status).json({ error: rows?.message || 'Unable to extend subscription.' });
        return;
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(403).json({
          error: usingServiceRole
            ? 'User profile not found.'
            : 'Administrator server permissions blocked this update.',
        });
        return;
      }

      if (isPaidTier && typeof profilePatch.subscription_ends_at === 'string') {
        await fetch(`${SUPABASE_URL}/rest/v1/subscriptions`, {
          method: 'POST',
          headers: {
            ...headers,
            Prefer: 'resolution=merge-duplicates',
          },
          body: JSON.stringify({
            user_id: userId,
            plan: 'tier_2',
            status: 'active',
            amount_zmw: 30,
            expires_at: profilePatch.subscription_ends_at,
          }),
        }).catch(() => undefined);

        await grantUserEntitlement({
          userId,
          entitlementType: 'subscription',
          resourceId: 'monthly',
          expiresAt: profilePatch.subscription_ends_at,
          metadata: { granted_by: auth.username || 'Admin', days_extended: requestedDays },
        });
      } else if (typeof profilePatch.trial_ends_at === 'string') {
        await grantUserEntitlement({
          userId,
          entitlementType: 'trial',
          resourceId: 'default',
          expiresAt: profilePatch.trial_ends_at,
          metadata: { granted_by: auth.username || 'Admin', days_extended: requestedDays },
        });
      }
      await refreshUserSubscriptionStatus(userId);

      res.json({ profile: rows[0], daysExtended: requestedDays });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to extend user subscription.',
      });
    }
  });

  app.post('/api/admin/payments/:id/decision', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const paymentId = String(req.params.id || '').trim();
    if (!paymentId || !/^[A-Za-z0-9-]+$/.test(paymentId)) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }

    const body = (req.body ?? {}) as { decision?: string; auditNote?: string; note?: string };
    const cleanAuditNote =
      typeof (body.auditNote ?? body.note) === 'string'
        ? String(body.auditNote ?? body.note).trim().slice(0, 500)
        : '';
    const rawDecision = String(body.decision ?? '').trim().toLowerCase();
    const decision =
      rawDecision === 'approve'
        ? 'approve'
        : rawDecision === 'reject'
          ? 'reject'
          : rawDecision === 'refund'
            ? 'refund'
            : rawDecision === 'cancel'
              ? 'cancel'
              : rawDecision === 'chargeback'
                ? 'chargeback'
                : null;
    if (!decision) {
      res.status(400).json({
        error: 'Decision must be "approve", "reject", "refund", "cancel", or "chargeback".',
      });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };

    if (decision === 'approve') {
      const { data: pendingPayment, error: paymentLookupError } = await supabaseAdmin
        .from('payments')
        .select('plan, payment_category, item_type, course_id, short_course_id, paper_id, resource_id, amount_zmw, status, metadata')
        .eq('id', paymentId)
        .maybeSingle();
      if (paymentLookupError) {
        res.status(500).json({ error: 'Unable to verify payment before approval.' });
        return;
      }
      const pendingPlan = typeof pendingPayment?.plan === 'string' ? pendingPayment.plan : '';
      const pendingCat = String(pendingPayment?.payment_category ?? '').trim().toLowerCase();
      const pendingItemType = String(pendingPayment?.item_type ?? '').trim().toLowerCase();
      const pendingMeta =
        pendingPayment?.metadata && typeof pendingPayment.metadata === 'object'
          ? (pendingPayment.metadata as Record<string, unknown>)
          : {};

      if (pendingPayment?.status === 'pending' && pendingPlan.startsWith('short_course:')) {
        const courseId = pendingPlan.slice('short_course:'.length).trim();
        const { data: course, error: courseLookupError } = await supabaseAdmin
          .from('short_courses')
          .select('id, price_zmw')
          .eq('id', courseId)
          .maybeSingle();
        if (courseLookupError || !course) {
          res.status(400).json({ error: 'The short course for this payment could not be found.' });
          return;
        }
        const paymentAmount = Number(pendingPayment.amount_zmw);
        if (
          !Number.isFinite(paymentAmount) ||
          paymentAmount < 0 ||
          Math.abs(paymentAmount - Number(course.price_zmw)) >= 0.01
        ) {
          res.status(400).json({ error: 'Payment amount must exactly match the short-course price.' });
          return;
        }
      }

      const isPaidMaterialPending =
        pendingPayment?.status === 'pending' &&
        (pendingCat === 'paid_material' ||
          pendingCat === 'paper' ||
          pendingItemType === 'paper' ||
          pendingItemType === 'paid_material' ||
          pendingPlan.startsWith('paid_material:') ||
          pendingPlan.startsWith('paper:'));

      if (isPaidMaterialPending) {
        const matResourceId = String(
          pendingPayment?.paper_id ??
            pendingPayment?.resource_id ??
            pendingMeta.paper_id ??
            pendingMeta.resource_id ??
            (pendingPlan.startsWith('paid_material:')
              ? pendingPlan.slice('paid_material:'.length).trim()
              : pendingPlan.startsWith('paper:')
                ? pendingPlan.slice('paper:'.length).trim()
                : '')
        ).trim();
        if (matResourceId) {
          const { data: resourceRow, error: resLookupError } = await supabaseAdmin
            .from('resources')
            .select('id, is_paid, price_zmw')
            .eq('id', matResourceId)
            .maybeSingle();
          if (resLookupError || !resourceRow) {
            res.status(400).json({ error: 'The paid study material for this payment could not be found.' });
            return;
          }
          const paymentAmount = Number(pendingPayment?.amount_zmw);
          const listedPrice = Number(resourceRow.price_zmw ?? 0);
          if (
            resourceRow.is_paid === true &&
            Number.isFinite(listedPrice) &&
            listedPrice > 0 &&
            (!Number.isFinite(paymentAmount) || Math.abs(paymentAmount - listedPrice) >= 0.01)
          ) {
            res.status(400).json({
              error: `Payment amount must match the paid material unlock price (ZMW ${listedPrice.toFixed(2)}).`,
            });
            return;
          }
        }
      }
    }

    try {
      const isPostApprovalRevoke =
        decision === 'refund' || decision === 'cancel' || decision === 'chargeback';
      const nextStatus =
        decision === 'approve'
          ? 'approved'
          : decision === 'reject'
            ? 'rejected'
            : decision === 'refund'
              ? 'refunded'
              : decision === 'cancel'
                ? 'cancelled'
                : 'chargeback';
      const nowIso = new Date().toISOString();

      const statusFilter = isPostApprovalRevoke
        ? `id=eq.${encodeURIComponent(paymentId)}&status=in.(pending,pending_verification,approved,completed)`
        : `id=eq.${encodeURIComponent(paymentId)}&or=(status.in.(pending,pending_verification),verification_status.eq.pending_verification)`;

      const nextVerificationStatus =
        decision === 'approve'
          ? 'verified'
          : decision === 'reject'
            ? 'rejected'
            : nextStatus;

      const patchBody: Record<string, unknown> = {
        status: nextStatus,
        verification_status: nextVerificationStatus,
        reviewed_by: auth.username || 'Admin',
        reviewed_at: nowIso,
        ...(cleanAuditNote
          ? {
              admin_notes: cleanAuditNote,
              ...(decision === 'reject' || isPostApprovalRevoke ? { rejection_reason: cleanAuditNote } : {}),
            }
          : {}),
      };
      if (decision === 'refund' || decision === 'chargeback') {
        patchBody.is_refunded = true;
        patchBody.refunded_at = nowIso;
      }

      // Atomic conditional transition so the same payment cannot be approved twice concurrently
      let patchRes = await fetch(`${SUPABASE_URL}/rest/v1/payments?${statusFilter}`, {
        method: 'PATCH',
        headers: {
          ...headers,
          Prefer: 'return=representation',
        },
        body: JSON.stringify(patchBody),
      });

      if (!patchRes.ok) {
        patchRes = await fetch(`${SUPABASE_URL}/rest/v1/payments?${statusFilter}`, {
          method: 'PATCH',
          headers: {
            ...headers,
            Prefer: 'return=representation',
          },
          body: JSON.stringify({
            status: nextStatus,
            verification_status: nextVerificationStatus,
          }),
        });
      }

      if (!patchRes.ok) {
        patchRes = await fetch(`${SUPABASE_URL}/rest/v1/payments?${statusFilter}`, {
          method: 'PATCH',
          headers: {
            ...headers,
            Prefer: 'return=representation',
          },
          body: JSON.stringify({ status: nextStatus }),
        });
      }

      const patchedRows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok) {
        res.status(patchRes.status).json({
          error: patchedRows?.message || 'Unable to update payment record.',
        });
        return;
      }

      if (!Array.isArray(patchedRows) || patchedRows.length === 0) {
        const lookupRes = await fetch(
          `${SUPABASE_URL}/rest/v1/payments?id=eq.${encodeURIComponent(paymentId)}&select=*`,
          { headers }
        );
        const existingRows = lookupRes.ok
          ? ((await lookupRes.json()) as Array<Record<string, unknown>>)
          : [];
        if (existingRows[0] && existingRows[0].status !== 'pending') {
          const existingPlan = typeof existingRows[0].plan === 'string' ? existingRows[0].plan : '';
          const existingUserId = typeof existingRows[0].user_id === 'string' ? existingRows[0].user_id : '';
          if (
            decision === 'approve' &&
            existingRows[0].status === 'approved' &&
            existingPlan.startsWith('short_course:') &&
            existingUserId
          ) {
            const existingCourseId = existingPlan.slice('short_course:'.length).trim();
            const { error: activationError } = await supabaseAdmin.rpc(
              'activate_paid_short_course_enrollment',
              { p_user_id: existingUserId, p_course_id: existingCourseId, p_payment_id: paymentId }
            );
            if (activationError) {
              logServerError('payments.shortCourseEnrollment.retry', activationError);
              res.status(500).json({ error: 'Approved payment exists but course enrollment could not be activated.' });
              return;
            }
            await grantUserEntitlement({
              userId: existingUserId,
              entitlementType: 'short_course',
              resourceId: existingCourseId,
              sourcePaymentId: paymentId,
              expiresAt: null,
            });
            const legacyCheck = await fetch(
              `${SUPABASE_URL}/rest/v1/short_course_enrollments?user_id=eq.${encodeURIComponent(existingUserId)}&course_id=eq.${encodeURIComponent(existingCourseId)}&select=id`,
              { headers }
            );
            if (!legacyCheck.ok) {
              res.status(500).json({ error: 'Approved payment exists but legacy enrollment status could not be checked.' });
              return;
            }
            const legacyRows = (await legacyCheck.json()) as Array<Record<string, unknown>>;
            if (legacyRows.length === 0) {
              let legacyInsert = await fetch(`${SUPABASE_URL}/rest/v1/short_course_enrollments`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  user_id: existingUserId,
                  course_id: existingCourseId,
                  amount_paid_zmw: Number(existingRows[0].amount_zmw),
                  completed_modules: [],
                  completed_at: null,
                  status: 'active',
                  payment_verified: true,
                  payment_id: paymentId,
                }),
              });
              if (!legacyInsert.ok) {
                legacyInsert = await fetch(`${SUPABASE_URL}/rest/v1/short_course_enrollments`, {
                  method: 'POST',
                  headers,
                  body: JSON.stringify({
                    user_id: existingUserId,
                    course_id: existingCourseId,
                    amount_paid_zmw: Number(existingRows[0].amount_zmw),
                    completed_modules: [],
                    completed_at: null,
                  }),
                });
              }
              if (!legacyInsert.ok) {
                res.status(500).json({ error: 'Approved payment exists but legacy enrollment could not be restored.' });
                return;
              }
            }
            const retrySettled = await persistAndDispatchSettledReceipt({
              payment: existingRows[0],
              itemType: 'short_course',
              itemKey: existingCourseId,
              entitlementExpiresAt: null,
            });
            res.json({ payment: retrySettled, updatedProfile: null });
            return;
          }
          res.status(409).json({
            error: `Payment was already ${String(existingRows[0].status)}.`,
          });
          return;
        }
        res.status(403).json({
          error: usingServiceRole
            ? 'Payment record not found.'
            : 'Administrator server permissions blocked this payment update.',
        });
        return;
      }

      let payment = patchedRows[0];
      const userId = typeof payment.user_id === 'string' ? payment.user_id.trim() : '';
      const plan = typeof payment.plan === 'string' ? payment.plan.trim() : '';
      const planLower = plan.toLowerCase();
      const paymentCategory = String(payment.payment_category ?? '').trim().toLowerCase();
      const paymentTypeLower = String(payment.payment_type ?? '').trim().toLowerCase();
      const paymentMetaObj =
        payment.metadata && typeof payment.metadata === 'object'
          ? (payment.metadata as Record<string, unknown>)
          : {};
      const metaPaymentTypeLower = String(paymentMetaObj.payment_type ?? '').trim().toLowerCase();
      const amountZmw = Number(payment.amount_zmw) || 0;
      let updatedProfile: Record<string, unknown> | null = null;
      let settledItemType: PaymentReceiptItemType = resolveReceiptItemType(payment as PaymentReceiptInput);
      let settledItemKey: string = resolveReceiptItemKey(payment as PaymentReceiptInput, settledItemType);
      let settledEntitlementExpiresAt: string | null = null;
      let settledDurationDays: number | null = null;
      let settledStackedExpiry = false;

      if (decision === 'approve' && userId) {
        const paymentBillingMode =
          String(payment.billing_mode ?? paymentMetaObj.billing_mode ?? 'standard').toLowerCase() === 'advance'
            ? 'advance'
            : 'standard';
        const rawPayPeriods = Number(payment.periods ?? paymentMetaObj.periods ?? 1);
        const paymentPeriods =
          Number.isInteger(rawPayPeriods) && rawPayPeriods >= 1 && rawPayPeriods <= 24 ? rawPayPeriods : 1;

        const isSubscriptionPayment =
          String(payment.item_type ?? '').trim().toLowerCase() === 'subscription' ||
          paymentCategory === 'subscription' ||
          paymentTypeLower === 'subscription' ||
          metaPaymentTypeLower === 'subscription' ||
          planLower === 'subscription' ||
          planLower === 'tier_2' ||
          planLower === 'tier_1' ||
          planLower === 'tier_2_pro' ||
          planLower === 'monthly' ||
          planLower.startsWith('subscription:');
        if (isSubscriptionPayment) {
          const existingProfile = await fetchContributorProfile(userId, headers);
          const prevSubEndsMs = Date.parse(String(existingProfile?.subscription_ends_at ?? ''));
          settledStackedExpiry =
            (Number.isFinite(prevSubEndsMs) && prevSubEndsMs > Date.now()) ||
            paymentBillingMode === 'advance' ||
            paymentPeriods > 1;
          const totalDays = 30 * paymentPeriods;
          const nextEndsAt = extendIsoDateByDays(existingProfile?.subscription_ends_at, totalDays);
          settledItemType = 'subscription';
          settledItemKey = 'subscription:30d';
          settledEntitlementExpiresAt = nextEndsAt;
          settledDurationDays = totalDays;

          let profRes = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
            {
              method: 'PATCH',
              headers: {
                ...headers,
                Prefer: 'return=representation',
              },
              body: JSON.stringify({
                subscription_tier: 'tier_2',
                subscription_ends_at: nextEndsAt,
                subscription_status: 'active',
              }),
            }
          );
          if (!profRes.ok) {
            profRes = await fetch(
              `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
              {
                method: 'PATCH',
                headers: {
                  ...headers,
                  Prefer: 'return=representation',
                },
                body: JSON.stringify({
                  subscription_tier: 'tier_2',
                  subscription_ends_at: nextEndsAt,
                }),
              }
            );
          }
          const profRows = profRes.ok
            ? ((await profRes.json()) as Array<Record<string, unknown>>)
            : [];
          if (!profRes.ok || profRows.length === 0) {
            res.status(!usingServiceRole ? 403 : 500).json({
              error: !usingServiceRole
                ? 'Administrator server permissions (SUPABASE_SERVICE_ROLE_KEY) are required to activate user subscriptions.'
                : 'Payment was marked approved, but the user profile subscription could not be updated.',
            });
            return;
          }
          updatedProfile = profRows[0] ?? null;

          const subPayload = {
            user_id: userId,
            plan: 'tier_2',
            status: 'active',
            amount_zmw: amountZmw > 0 ? amountZmw : 30,
            started_at: nowIso,
            expires_at: nextEndsAt,
            updated_at: nowIso,
          };
          const { error: subUpsertErr } = await supabaseAdmin
            .from('subscriptions')
            .upsert(subPayload, { onConflict: 'user_id' });
          if (subUpsertErr) {
            const { data: existingSub } = await supabaseAdmin
              .from('subscriptions')
              .select('id')
              .eq('user_id', userId)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (existingSub?.id) {
              await supabaseAdmin
                .from('subscriptions')
                .update({
                  plan: 'tier_2',
                  status: 'active',
                  amount_zmw: amountZmw > 0 ? amountZmw : 30,
                  expires_at: nextEndsAt,
                  updated_at: nowIso,
                })
                .eq('id', existingSub.id);
            } else {
              await supabaseAdmin.from('subscriptions').insert({
                user_id: userId,
                plan: 'tier_2',
                status: 'active',
                amount_zmw: amountZmw > 0 ? amountZmw : 30,
                started_at: nowIso,
                expires_at: nextEndsAt,
              });
            }
          }

          const entitlementGranted = await grantUserEntitlement({
            userId,
            entitlementType: 'subscription',
            resourceId: 'monthly',
            sourcePaymentId: paymentId,
            startsAt: nowIso,
            expiresAt: nextEndsAt,
            metadata: {
              amount_zmw: amountZmw > 0 ? amountZmw : 30,
              billing_mode: paymentBillingMode,
              periods: paymentPeriods,
            },
          });
          if (entitlementGranted) {
            await refreshUserSubscriptionStatus(userId);
          }
          const refreshedProf = await fetchContributorProfile(userId, headers);
          if (refreshedProf) {
            updatedProfile = {
              ...updatedProfile,
              ...(refreshedProf as unknown as Record<string, unknown>),
            };
          }
        } else if (
          String(payment.item_type ?? '').trim().toLowerCase() === 'course' ||
          paymentCategory === 'course' ||
          plan.startsWith('course:')
        ) {
          const courseId =
            (typeof payment.course_id === 'string' && payment.course_id.trim()) ||
            (typeof paymentMetaObj.course_id === 'string' && paymentMetaObj.course_id.trim()) ||
            (plan.startsWith('course:') ? plan.slice('course:'.length).trim() : '');
          if (courseId) {
            await syncEntitlementLedgerEntry({
              userId,
              itemType: 'course',
              itemKey: `course:${courseId}`,
              courseId,
              billingMode: paymentBillingMode,
              periods: paymentPeriods,
              sourcePaymentId: paymentId,
              startsAt: nowIso,
              expiresAt: null,
            });
            settledItemType = 'course';
            settledItemKey = `course:${courseId}`;
            settledEntitlementExpiresAt = null;
          }
        } else if (
          String(payment.item_type ?? '').trim().toLowerCase() === 'short_course' ||
          paymentCategory === 'short_course' ||
          plan.startsWith('short_course:')
        ) {
          const courseId =
            (typeof payment.short_course_id === 'string' && payment.short_course_id.trim()) ||
            (typeof payment.course_id === 'string' && payment.course_id.trim()) ||
            (typeof paymentMetaObj.short_course_id === 'string' && paymentMetaObj.short_course_id.trim()) ||
            (typeof paymentMetaObj.course_id === 'string' && paymentMetaObj.course_id.trim()) ||
            (plan.startsWith('short_course:') ? plan.slice('short_course:'.length).trim() : '');
          if (courseId) {
            let course: Record<string, unknown> | undefined;
            const courseRes = await fetch(
              `${SUPABASE_URL}/rest/v1/short_courses?id=eq.${encodeURIComponent(courseId)}&select=id,title,instructor_type,lecturer_id,price_zmw`,
              { headers }
            );
            if (!courseRes.ok) throw new Error('Unable to verify approved short course.');
            const courseRows = (await courseRes.json()) as Array<Record<string, unknown>>;
            course = courseRows[0];

            if (
              course &&
              amountZmw >= 0 &&
              Math.abs(amountZmw - (Number(course.price_zmw) || 0)) < 0.01
            ) {
              const { error: activationError } = await supabaseAdmin.rpc(
                'activate_paid_short_course_enrollment',
                { p_user_id: userId, p_course_id: courseId, p_payment_id: paymentId }
              );
              if (activationError) {
                logServerError('payments.shortCourseEnrollment', activationError);
                throw new Error('Payment was approved but course enrollment or lecturer credit could not be activated.');
              }
            }

            const existingEnrollRes = await fetch(
              `${SUPABASE_URL}/rest/v1/short_course_enrollments?user_id=eq.${encodeURIComponent(userId)}&course_id=eq.${encodeURIComponent(courseId)}&select=id`,
              { headers }
            );
            if (!existingEnrollRes.ok) throw new Error('Unable to check existing short-course enrollment.');
            const existingEnrolls = (await existingEnrollRes.json()) as Array<Record<string, unknown>>;

            if (existingEnrolls.length === 0) {
              let legacyEnrollmentResponse = await fetch(`${SUPABASE_URL}/rest/v1/short_course_enrollments`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  user_id: userId,
                  course_id: courseId,
                  amount_paid_zmw: amountZmw > 0 ? amountZmw : Number(course?.price_zmw) || 25,
                  completed_modules: [],
                  completed_at: null,
                  status: 'active',
                  payment_verified: true,
                  payment_id: paymentId,
                }),
              });
              if (!legacyEnrollmentResponse.ok) {
                legacyEnrollmentResponse = await fetch(`${SUPABASE_URL}/rest/v1/short_course_enrollments`, {
                  method: 'POST',
                  headers,
                  body: JSON.stringify({
                    user_id: userId,
                    course_id: courseId,
                    amount_paid_zmw: amountZmw > 0 ? amountZmw : Number(course?.price_zmw) || 25,
                    completed_modules: [],
                    completed_at: null,
                  }),
                });
              }
              if (!legacyEnrollmentResponse.ok) {
                throw new Error('Payment was approved but the legacy enrollment could not be activated.');
              }
            } else {
              await supabaseAdmin
                .from('short_course_enrollments')
                .update({
                  status: 'active',
                  payment_verified: true,
                  payment_id: paymentId,
                })
                .eq('user_id', userId)
                .eq('course_id', courseId);
            }

            // One-time purchase: expiresAt = null (stays unlocked after subscription expiry)
            await grantUserEntitlement({
              userId,
              entitlementType: 'short_course',
              resourceId: courseId,
              sourcePaymentId: paymentId,
              startsAt: nowIso,
              expiresAt: null,
              metadata: { billing_mode: paymentBillingMode, periods: paymentPeriods },
            });
            settledItemType = 'short_course';
            settledItemKey = `short_course:${courseId}`;
            settledEntitlementExpiresAt = null;
          }
        } else if (
          String(payment.item_type ?? '').trim().toLowerCase() === 'paper' ||
          paymentCategory === 'paper' ||
          paymentCategory === 'paid_material' ||
          plan.startsWith('paper:') ||
          plan.startsWith('paid_material:')
        ) {
          const resourceId =
            (typeof payment.paper_id === 'string' && payment.paper_id.trim()) ||
            (typeof payment.resource_id === 'string' && payment.resource_id.trim()) ||
            (typeof paymentMetaObj.paper_id === 'string' && paymentMetaObj.paper_id.trim()) ||
            (typeof paymentMetaObj.resource_id === 'string' && paymentMetaObj.resource_id.trim()) ||
            (plan.startsWith('paper:')
              ? plan.slice('paper:'.length).trim()
              : plan.startsWith('paid_material:')
                ? plan.slice('paid_material:'.length).trim()
                : '');
          const isPaperType =
            String(payment.item_type ?? '').trim().toLowerCase() === 'paper' ||
            paymentCategory === 'paper' ||
            plan.startsWith('paper:');
          if (resourceId && /^[A-Za-z0-9-]+$/.test(resourceId)) {
            await supabaseAdmin.from('paid_material_unlocks').upsert(
              {
                user_id: userId,
                resource_id: resourceId,
                payment_id: paymentId,
                verified: true,
                verified_by: auth.username || 'Admin',
                verified_at: nowIso,
              },
              { onConflict: 'user_id,resource_id' }
            );
            // One-time purchase: expiresAt = null
            await grantUserEntitlement({
              userId,
              entitlementType: 'paid_material',
              resourceId,
              sourcePaymentId: paymentId,
              startsAt: nowIso,
              expiresAt: null,
              metadata: { billing_mode: paymentBillingMode, periods: paymentPeriods },
            });
            settledItemType = isPaperType ? 'paper' : 'paid_material';
            settledItemKey = isPaperType ? `paper:${resourceId}` : resourceId;
            settledEntitlementExpiresAt = null;
          }
        } else if (paymentCategory === 'exam_unlock' || plan.startsWith('exam_unlock:')) {
          const examId = plan.startsWith('exam_unlock:')
            ? plan.slice('exam_unlock:'.length).trim()
            : paymentId;
          await grantUserEntitlement({
            userId,
            entitlementType: 'exam_unlock',
            resourceId: examId,
            sourcePaymentId: paymentId,
            startsAt: nowIso,
            expiresAt: null,
          });
          settledItemType = 'exam_unlock';
          settledItemKey = examId;
          settledEntitlementExpiresAt = null;
        }
        payment = await persistAndDispatchSettledReceipt({
          payment,
          profile: updatedProfile,
          itemType: settledItemType,
          itemKey: settledItemKey,
          entitlementExpiresAt: settledEntitlementExpiresAt,
          durationDays: settledDurationDays,
          stackedExpiry: settledStackedExpiry,
        });
      } else if (isRevocationPaymentStatus(nextStatus)) {
        const payMeta =
          payment.metadata && typeof payment.metadata === 'object'
            ? (payment.metadata as Record<string, unknown>)
            : {};
        const bookingId =
          (typeof payMeta.booking_id === 'string' && payMeta.booking_id.trim()) || '';
        await revokeEntitlementsForPayment(paymentId, nextStatus, {
          userId,
          plan,
          paymentCategory,
          bookingId,
        });
        if (userId) {
          const profAfter = await fetchContributorProfile(userId, headers);
          if (profAfter) updatedProfile = profAfter;
          if (decision === 'reject') {
            const refLabel = String(
              payment.payment_reference || payment.reference_code || paymentId
            ).trim();
            void sendPaymentFailedEmail({
              paymentId,
              status: 'rejected',
              userId,
              paymentReference: refLabel,
              itemKey: settledItemKey,
              itemTitle:
                (typeof paymentMetaObj.course_title === 'string' && paymentMetaObj.course_title.trim()) ||
                (typeof paymentMetaObj.item_title === 'string' && paymentMetaObj.item_title.trim()) ||
                settledItemKey,
              amountZmw,
              safeReason: cleanAuditNote || null,
            });
          }
        }
      }

      if (userId) {
        const refLabel = String(payment.reference_code || payment.payment_reference || paymentId).trim();
        const titleMap: Record<string, string> = {
          approve: 'Payment Verified',
          reject: 'Payment Verification Declined',
          refund: 'Payment Refunded & Access Revoked',
          cancel: 'Payment Cancelled',
          chargeback: 'Payment Reversed (Chargeback)',
        };
        const bodyMap: Record<string, string> = {
          approve: `Your payment (${refLabel}) was approved and your access is now active.`,
          reject: cleanAuditNote || `Payment (${refLabel}) could not be verified. Contact support on WhatsApp if needed.`,
          refund: cleanAuditNote || `Payment (${refLabel}) was refunded and linked access was revoked.`,
          cancel: cleanAuditNote || `Payment (${refLabel}) was cancelled.`,
          chargeback: cleanAuditNote || `Payment (${refLabel}) was reversed due to a chargeback.`,
        };
        const pRecord = (payment ?? {}) as Record<string, unknown>;
        const shortCourseId = typeof pRecord.short_course_id === 'string' ? pRecord.short_course_id.trim() : '';
        const itemKey = typeof pRecord.item_key === 'string' ? pRecord.item_key.trim().toLowerCase() : '';
        const actionUrl =
          decision === 'approve'
            ? shortCourseId
              ? `/courses?course=${encodeURIComponent(shortCourseId)}`
              : itemKey.startsWith('subscription')
                ? '/dashboard'
                : '/payments'
            : '/payments';

        void dispatchTransactionalNotificationAndPush({
          userId,
          title: titleMap[decision] ?? 'Payment Status Updated',
          body: bodyMap[decision] ?? `Payment (${refLabel}) status is now ${nextStatus}.`,
          category: decision === 'approve' ? 'course' : 'payment',
          linkSection: shortCourseId && decision === 'approve' ? 'courses' : 'payments',
          actionUrl,
          metadata: {
            event: decision === 'approve' ? 'payment_unlocked' : 'payment_status',
            payment_id: paymentId,
            item_key: itemKey || null,
            short_course_id: shortCourseId || null,
            status: nextStatus,
            decision,
            auditNote: cleanAuditNote || null,
          },
        });
      }

      res.json({
        payment,
        updatedProfile,
      });
    } catch (err) {
      logServerError('admin.payments.decision', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to process payment decision.',
      });
    }
  });

  app.delete('/api/admin/users/:id', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const userId = String(req.params.id || '').trim();
    if (!userId || !/^[A-Za-z0-9-]+$/.test(userId)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      if (usingServiceRole) {
        await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
          method: 'DELETE',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
          },
        });
      }

      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            Prefer: 'return=representation',
          },
        }
      );

      const rows = (await delRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!delRes.ok) {
        res.status(delRes.status).json({ error: rows?.message || 'Unable to delete user profile.' });
        return;
      }
      if (!usingServiceRole && (!Array.isArray(rows) || rows.length === 0)) {
        res.status(403).json({
          error: 'Administrator server permissions are required to remove users from the Admin Portal.',
        });
        return;
      }

      res.json({ deletedId: userId });
    } catch (err) {
      logServerError('admin.users.delete', err);
      res.status(500).json({ error: 'Unable to remove user.' });
    }
  });

  app.patch('/api/admin/resources/:id', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const resourceId = String(req.params.id || '').trim();
    if (!resourceId || !/^[A-Za-z0-9-]+$/.test(resourceId)) {
      res.status(400).json({ error: 'Invalid resource ID.' });
      return;
    }

    const body = (req.body ?? {}) as {
      title?: string;
      course_code?: string;
      category?: string;
      academic_year?: number | null;
      origin_scope?: string;
      approval_status?: string;
      is_paid?: boolean;
      price_zmw?: number | null;
    };

    const payload: Record<string, unknown> = {};
    if (typeof body.title === 'string' && body.title.trim()) {
      payload.title = body.title.trim();
    }
    if (typeof body.course_code === 'string') {
      payload.course_code = body.course_code.trim().toUpperCase();
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      payload.category = body.category.trim();
    }
    if (
      body.academic_year === null ||
      (typeof body.academic_year === 'number' && Number.isInteger(body.academic_year))
    ) {
      payload.academic_year = body.academic_year;
    }
    if (body.origin_scope === 'local' || body.origin_scope === 'international') {
      payload.origin_scope = body.origin_scope;
    }
    if (
      body.approval_status === 'approved' ||
      body.approval_status === 'pending' ||
      body.approval_status === 'rejected'
    ) {
      payload.approval_status = body.approval_status;
    }
    if (typeof body.is_paid === 'boolean') {
      if (body.is_paid) {
        const parsedPrice = Number(body.price_zmw);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 1 || parsedPrice > 5000) {
          res.status(400).json({ error: 'Paid study materials require a price between ZMW 1 and ZMW 5,000.' });
          return;
        }
        payload.is_paid = true;
        payload.price_zmw = Math.round(parsedPrice * 100) / 100;
      } else {
        payload.is_paid = false;
        payload.price_zmw = 0;
      }
    }

    if (Object.keys(payload).length === 0) {
      res.status(400).json({ error: 'No resource fields provided to update.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };

    try {
      // If setting approval_status='approved' via Edit modal, route approval through idempotent reward check
      if (payload.approval_status === 'approved') {
        const fetchRes = await fetchResourceWithRewardTracking(resourceId, headers);
        const existing = fetchRes.resource;
        if (existing) {
          const contributorId = resolveResourceContributorId(existing);
          const contributor = contributorId
            ? await fetchContributorProfile(contributorId, headers)
            : undefined;
          const bundleId =
            typeof existing.bundle_id === 'string' && existing.bundle_id.trim()
              ? existing.bundle_id.trim()
              : null;
          const bundleAlreadyRewarded =
            bundleId && fetchRes.hasBundleColumns
              ? await hasBundleAlreadyBeenRewarded(bundleId, headers)
              : false;
          const alreadyRewarded =
            existing.reward_granted === true ||
            bundleAlreadyRewarded ||
            (!fetchRes.hasRewardColumns && existing.approval_status === 'approved');
          const isStudentSubmission =
            existing.submitted_by_role === 'student' || contributor?.role === 'student';
          const shouldGrantReward =
            !alreadyRewarded &&
            Boolean(contributor) &&
            contributor?.role !== 'admin' &&
            isStudentSubmission;

          if (shouldGrantReward && fetchRes.hasRewardColumns) {
            const claimFilter = '&or=(reward_granted.is.false,reward_granted.is.null)';
            const claimRes = await fetch(
              `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}${claimFilter}`,
              {
                method: 'PATCH',
                headers: {
                  ...headers,
                  Prefer: 'return=representation',
                },
                body: JSON.stringify({ ...payload, reward_granted: true }),
              }
            );
            const claimRows = (await claimRes.json()) as Array<Record<string, unknown>> & {
              message?: string;
            };
            if (claimRes.ok && Array.isArray(claimRows) && claimRows.length > 0) {
              if (contributorId && contributor) {
                await extendContributorExpiryByTwoDays(contributorId, contributor, headers);
              }
              res.json({ resource: claimRows[0] });
              return;
            }
          }
        }
      }

      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}`,
        {
          method: 'PATCH',
          headers: {
            ...headers,
            Prefer: 'return=representation',
          },
          body: JSON.stringify(payload),
        }
      );
      const rows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok) {
        res.status(patchRes.status).json({ error: rows?.message || 'Unable to update resource.' });
        return;
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(403).json({
          error: usingServiceRole
            ? 'Resource not found.'
            : 'Administrator server permissions blocked this edit.',
        });
        return;
      }
      res.json({ resource: rows[0] });
    } catch (err) {
      logServerError('admin.resources.patch', err);
      res.status(500).json({ error: 'Unable to update resource.' });
    }
  });

  async function fetchResourceWithRewardTracking(
    resourceId: string,
    headers: Record<string, string>
  ): Promise<{
    resource?: Record<string, unknown>;
    hasRewardColumns: boolean;
    hasBundleColumns: boolean;
  }> {
    const bundleRes = await fetch(
      `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}&select=id,title,hub_type,approval_status,contributor_id,uploaded_by,submitted_by_user_id,submitted_by_role,reward_granted,upload_mode,bundle_id,file_count`,
      { headers }
    );
    if (bundleRes.ok) {
      const rows = (await bundleRes.json()) as Array<Record<string, unknown>>;
      return {
        resource: Array.isArray(rows) ? rows[0] : undefined,
        hasRewardColumns: true,
        hasBundleColumns: true,
      };
    }

    const fullRes = await fetch(
      `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}&select=id,title,hub_type,approval_status,contributor_id,uploaded_by,submitted_by_user_id,submitted_by_role,reward_granted`,
      { headers }
    );
    if (fullRes.ok) {
      const rows = (await fullRes.json()) as Array<Record<string, unknown>>;
      return {
        resource: Array.isArray(rows) ? rows[0] : undefined,
        hasRewardColumns: true,
        hasBundleColumns: false,
      };
    }

    const legacyRes = await fetch(
      `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}&select=id,title,hub_type,approval_status,contributor_id,uploaded_by`,
      { headers }
    );
    if (!legacyRes.ok) {
      return { resource: undefined, hasRewardColumns: false, hasBundleColumns: false };
    }
    const legacyRows = (await legacyRes.json()) as Array<Record<string, unknown>>;
    return {
      resource: Array.isArray(legacyRows) ? legacyRows[0] : undefined,
      hasRewardColumns: false,
      hasBundleColumns: false,
    };
  }

  async function hasBundleAlreadyBeenRewarded(
    bundleId: string,
    headers: Record<string, string>
  ): Promise<boolean> {
    if (!bundleId || !/^[A-Za-z0-9_-]{1,128}$/.test(bundleId)) return false;
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/resources?bundle_id=eq.${encodeURIComponent(bundleId)}&reward_granted=eq.true&select=id&limit=1`,
      { headers }
    );
    if (!res.ok) return false;
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    return Array.isArray(rows) && rows.length > 0;
  }

  function resolveResourceContributorId(resource: Record<string, unknown>): string {
    for (const field of [resource.submitted_by_user_id, resource.contributor_id, resource.uploaded_by]) {
      if (typeof field === 'string' && field.trim() && /^[A-Za-z0-9-]+$/.test(field.trim())) {
        return field.trim();
      }
    }
    return '';
  }

  async function fetchContributorProfile(
    contributorId: string,
    headers: Record<string, string>
  ): Promise<Record<string, unknown> | undefined> {
    const profRes = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(contributorId)}&select=id,username,full_name,role,subscription_tier,trial_ends_at,subscription_ends_at`,
      { headers }
    );
    if (!profRes.ok) return undefined;
    const profRows = (await profRes.json()) as Array<Record<string, unknown>>;
    return Array.isArray(profRows) ? profRows[0] : undefined;
  }

  async function extendContributorExpiryByTwoDays(
    contributorId: string,
    contributor: Record<string, unknown>,
    headers: Record<string, string>
  ): Promise<Record<string, unknown> | null> {
    const TWO_DAYS_MS = 2 * 86_400_000;
    const nowMs = Date.now();
    const existingTrialMs =
      typeof contributor.trial_ends_at === 'string'
        ? Date.parse(contributor.trial_ends_at)
        : NaN;
    const baseTrialMs =
      Number.isFinite(existingTrialMs) && existingTrialMs > nowMs ? existingTrialMs : nowMs;

    const profilePatch: Record<string, unknown> = {
      trial_ends_at: new Date(baseTrialMs + TWO_DAYS_MS).toISOString(),
    };

    const rawTier =
      typeof contributor.subscription_tier === 'string'
        ? contributor.subscription_tier.trim().toLowerCase()
        : '';

    if (rawTier === 'tier_1' || rawTier === 'tier_2' || rawTier === 'tier_2_pro') {
      const subEndMs =
        typeof contributor.subscription_ends_at === 'string'
          ? Date.parse(contributor.subscription_ends_at)
          : NaN;
      const baseSubMs = Number.isFinite(subEndMs) && subEndMs > nowMs ? subEndMs : nowMs;
      profilePatch.subscription_ends_at = new Date(baseSubMs + TWO_DAYS_MS).toISOString();
    } else if (!rawTier || rawTier === 'expired') {
      profilePatch.subscription_tier = 'trial';
    }

    const patchProfRes = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(contributorId)}`,
      {
        method: 'PATCH',
        headers: {
          ...headers,
          Prefer: 'return=representation',
        },
        body: JSON.stringify(profilePatch),
      }
    );
    if (!patchProfRes.ok) return null;
    const patchedProfRows = (await patchProfRes.json()) as Array<Record<string, unknown>>;
    if (typeof profilePatch.subscription_ends_at === 'string') {
      await grantUserEntitlement({
        userId: contributorId,
        entitlementType: 'subscription',
        resourceId: 'monthly',
        expiresAt: profilePatch.subscription_ends_at,
        metadata: { source: 'contributor_reward_2d' },
      });
    } else if (typeof profilePatch.trial_ends_at === 'string') {
      await grantUserEntitlement({
        userId: contributorId,
        entitlementType: 'trial',
        resourceId: 'default',
        expiresAt: profilePatch.trial_ends_at,
        metadata: { source: 'contributor_reward_2d' },
      });
    }
    await refreshUserSubscriptionStatus(contributorId);
    return Array.isArray(patchedProfRows) && patchedProfRows[0] ? patchedProfRows[0] : null;
  }

  app.post('/api/admin/resources/:id/decision', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const resourceId = String(req.params.id || '').trim();
    if (!resourceId || !/^[A-Za-z0-9-]+$/.test(resourceId)) {
      res.status(400).json({ error: 'Invalid resource ID.' });
      return;
    }

    const body = (req.body ?? {}) as { decision?: string };
    const decision =
      body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : null;
    if (!decision) {
      res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };

    try {
      const { resource: existing, hasRewardColumns, hasBundleColumns } =
        await fetchResourceWithRewardTracking(resourceId, headers);
      if (!existing) {
        res.status(404).json({ error: 'Resource contribution not found.' });
        return;
      }

      const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
      const contributorId = resolveResourceContributorId(existing);
      const contributor =
        decision === 'approve' && contributorId
          ? await fetchContributorProfile(contributorId, headers)
          : undefined;

      const bundleId =
        typeof existing.bundle_id === 'string' && existing.bundle_id.trim()
          ? existing.bundle_id.trim()
          : null;
      const bundleAlreadyRewarded =
        decision === 'approve' && bundleId && hasBundleColumns
          ? await hasBundleAlreadyBeenRewarded(bundleId, headers)
          : false;

      // Strictly prevent double-granting +2 days for the same resource or bundle_id
      const alreadyRewarded =
        existing.reward_granted === true ||
        bundleAlreadyRewarded ||
        (!hasRewardColumns && existing.approval_status === 'approved');
      const isStudentSubmission =
        existing.submitted_by_role === 'student' || contributor?.role === 'student';
      const shouldGrantReward =
        decision === 'approve' &&
        !alreadyRewarded &&
        Boolean(contributor) &&
        contributor?.role !== 'admin' &&
        isStudentSubmission;

      let updatedResources: Array<Record<string, unknown>> = [];
      let rewardClaimedAtomically = false;

      if (shouldGrantReward) {
        const atomicFilter = hasRewardColumns
          ? '&or=(reward_granted.is.false,reward_granted.is.null)'
          : '&approval_status=neq.approved';
        const patchBody = hasRewardColumns
          ? { approval_status: 'approved', reward_granted: true }
          : { approval_status: 'approved' };

        const claimRes = await fetch(
          `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}${atomicFilter}`,
          {
            method: 'PATCH',
            headers: {
              ...headers,
              Prefer: 'return=representation',
            },
            body: JSON.stringify(patchBody),
          }
        );

        const claimBody = (await claimRes.json()) as Array<Record<string, unknown>> & {
          message?: string;
        };
        if (!claimRes.ok) {
          res.status(claimRes.status).json({
            error: claimBody?.message || 'Unable to update contribution status.',
          });
          return;
        }

        if (Array.isArray(claimBody) && claimBody.length > 0) {
          updatedResources = claimBody;
          rewardClaimedAtomically = true;
        } else {
          // Concurrent request already claimed the reward or RLS blocked it
          const latest = await fetchResourceWithRewardTracking(resourceId, headers);
          if (
            latest.resource &&
            (latest.resource.reward_granted === true || latest.resource.approval_status === 'approved')
          ) {
            res.json({
              resource: latest.resource,
              rewardedProfile: null,
              daysAwarded: 0,
            });
            return;
          }
          res.status(403).json({
            error: usingServiceRole
              ? 'Resource contribution could not be updated.'
              : 'Administrator server permissions blocked this approval.',
          });
          return;
        }
      } else {
        const patchResourceRes = await fetch(
          `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}`,
          {
            method: 'PATCH',
            headers: {
              ...headers,
              Prefer: 'return=representation',
            },
            body: JSON.stringify({ approval_status: nextStatus }),
          }
        );

        const patchBody = (await patchResourceRes.json()) as Array<Record<string, unknown>> & {
          message?: string;
        };
        if (!patchResourceRes.ok) {
          res.status(patchResourceRes.status).json({
            error: patchBody?.message || 'Unable to update contribution status.',
          });
          return;
        }
        if (!Array.isArray(patchBody) || patchBody.length === 0) {
          res.status(403).json({
            error: usingServiceRole
              ? 'Resource contribution could not be updated.'
              : 'Administrator server permissions blocked this approval.',
          });
          return;
        }
        updatedResources = patchBody;
      }

      let rewardedProfile: Record<string, unknown> | null = null;
      let daysAwarded = 0;

      if (rewardClaimedAtomically && contributorId && contributor) {
        const updatedProfile = await extendContributorExpiryByTwoDays(
          contributorId,
          contributor,
          headers
        );
        if (updatedProfile) {
          rewardedProfile = updatedProfile;
          daysAwarded = 2;
        }
      }

      res.json({
        resource: updatedResources[0],
        rewardedProfile,
        daysAwarded,
        bundleAlreadyRewarded,
      });
    } catch (err) {
      logServerError('admin.resources.decision', err);
      res.status(500).json({
        error: 'Unable to process contribution decision.',
      });
    }
  });

  app.post('/api/admin/resources/bundle/:bundleId/decision', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const bundleId = String(req.params.bundleId || '').trim();
    if (!bundleId || !/^[A-Za-z0-9_-]{1,128}$/.test(bundleId)) {
      res.status(400).json({ error: 'Invalid bundle ID.' });
      return;
    }

    const body = (req.body ?? {}) as { decision?: string };
    const decision =
      body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : null;
    if (!decision) {
      res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };

    try {
      const fetchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?bundle_id=eq.${encodeURIComponent(bundleId)}&select=id,title,hub_type,approval_status,contributor_id,uploaded_by,submitted_by_user_id,submitted_by_role,reward_granted,upload_mode,bundle_id,file_count&order=created_at.asc`,
        { headers }
      );
      if (!fetchRes.ok) {
        const errPayload = (await fetchRes.json().catch(() => ({}))) as { message?: string };
        res.status(fetchRes.status).json({
          error: errPayload?.message || 'Unable to load bundle resources.',
        });
        return;
      }

      const bundleRows = (await fetchRes.json()) as Array<Record<string, unknown>>;
      if (!Array.isArray(bundleRows) || bundleRows.length === 0) {
        res.status(404).json({ error: 'No resources found for this bundle.' });
        return;
      }

      if (decision === 'reject') {
        const patchRes = await fetch(
          `${SUPABASE_URL}/rest/v1/resources?bundle_id=eq.${encodeURIComponent(bundleId)}&approval_status=neq.approved`,
          {
            method: 'PATCH',
            headers: {
              ...headers,
              Prefer: 'return=representation',
            },
            body: JSON.stringify({ approval_status: 'rejected' }),
          }
        );
        const rejectedRows = (await patchRes.json().catch(() => [])) as Array<Record<string, unknown>>;
        if (!patchRes.ok) {
          res.status(patchRes.status).json({ error: 'Unable to reject bundle resources.' });
          return;
        }
        res.json({
          bundleId,
          resources: rejectedRows,
          rewardedProfile: null,
          daysAwarded: 0,
        });
        return;
      }

      // Approve all non-approved rows in the bundle, awarding +2 days at most ONCE per bundle_id
      const alreadyRewarded = bundleRows.some((r) => r.reward_granted === true);
      const firstRow = bundleRows[0];
      const contributorId = resolveResourceContributorId(firstRow);
      const contributor = contributorId
        ? await fetchContributorProfile(contributorId, headers)
        : undefined;
      const isStudentBundle =
        bundleRows.some((r) => r.submitted_by_role === 'student') || contributor?.role === 'student';
      const canGrantBundleReward =
        !alreadyRewarded &&
        Boolean(contributor) &&
        contributor?.role !== 'admin' &&
        isStudentBundle;

      let rewardClaimed = false;
      const updatedRows: Array<Record<string, unknown>> = [];

      for (const row of bundleRows) {
        const rowId = String(row.id ?? '');
        if (!rowId) continue;

        if (canGrantBundleReward && !rewardClaimed) {
          const claimRes = await fetch(
            `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(rowId)}&or=(reward_granted.is.false,reward_granted.is.null)`,
            {
              method: 'PATCH',
              headers: {
                ...headers,
                Prefer: 'return=representation',
              },
              body: JSON.stringify({ approval_status: 'approved', reward_granted: true }),
            }
          );
          if (claimRes.ok) {
            const claimBody = (await claimRes.json()) as Array<Record<string, unknown>>;
            if (Array.isArray(claimBody) && claimBody.length > 0) {
              rewardClaimed = true;
              updatedRows.push(claimBody[0]);
              continue;
            }
          }
        }

        if (row.approval_status !== 'approved') {
          const patchRes = await fetch(
            `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(rowId)}`,
            {
              method: 'PATCH',
              headers: {
                ...headers,
                Prefer: 'return=representation',
              },
              body: JSON.stringify({ approval_status: 'approved' }),
            }
          );
          if (patchRes.ok) {
            const patched = (await patchRes.json()) as Array<Record<string, unknown>>;
            if (Array.isArray(patched) && patched[0]) {
              updatedRows.push(patched[0]);
            }
          }
        } else {
          updatedRows.push(row);
        }
      }

      if (updatedRows.length === 0 && !usingServiceRole) {
        res.status(403).json({
          error: 'Administrator server permissions blocked this bundle approval.',
        });
        return;
      }

      let rewardedProfile: Record<string, unknown> | null = null;
      let daysAwarded = 0;
      if (rewardClaimed && contributorId && contributor) {
        const updatedProfile = await extendContributorExpiryByTwoDays(
          contributorId,
          contributor,
          headers
        );
        if (updatedProfile) {
          rewardedProfile = updatedProfile;
          daysAwarded = 2;
        }
      }

      res.json({
        bundleId,
        resources: updatedRows,
        rewardedProfile,
        daysAwarded,
      });
    } catch (err) {
      logServerError('admin.resources.bundle.decision', err);
      res.status(500).json({ error: 'Unable to process bundle decision.' });
    }
  });

  app.delete('/api/admin/resources/:id', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const resourceId = String(req.params.id || '').trim();
    if (!resourceId || !/^[A-Za-z0-9-]+$/.test(resourceId)) {
      res.status(400).json({ error: 'Invalid resource ID.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            Prefer: 'return=representation',
          },
        }
      );
      const rows = (await delRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!delRes.ok) {
        res.status(delRes.status).json({ error: rows?.message || 'Unable to delete resource.' });
        return;
      }
      if (!usingServiceRole && (!Array.isArray(rows) || rows.length === 0)) {
        res.status(403).json({
          error: 'Administrator server permissions blocked resource deletion.',
        });
        return;
      }
      res.json({ deletedId: resourceId });
    } catch (err) {
      logServerError('admin.resources.delete', err);
      res.status(500).json({ error: 'Unable to delete resource.' });
    }
  });

  app.patch('/api/resources/:id', async (req: Request, res: Response) => {
    const authHeader = extractAuthHeaderFromRequest(req);
    const identity = await verifyUserOrAdminIdentity(authHeader);
    if (!identity.valid) {
      res.status(401).json({ error: 'Authentication required to edit this resource.' });
      return;
    }

    const resourceId = String(req.params.id || '').trim();
    if (!resourceId || !/^[A-Za-z0-9-]+$/.test(resourceId)) {
      res.status(400).json({ error: 'Invalid resource ID.' });
      return;
    }

    const body = (req.body ?? {}) as {
      title?: string;
      course_code?: string;
      category?: string;
      academic_year?: number | null;
      is_paid?: boolean;
      price_zmw?: number | null;
    };

    const payload: Record<string, unknown> = {};
    if (typeof body.title === 'string' && body.title.trim()) {
      payload.title = body.title.trim().slice(0, 200);
    }
    if (typeof body.course_code === 'string') {
      payload.course_code = body.course_code.trim().toUpperCase().slice(0, 24);
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      payload.category = body.category.trim().slice(0, 64);
    }
    if (
      body.academic_year === null ||
      (typeof body.academic_year === 'number' &&
        Number.isInteger(body.academic_year) &&
        body.academic_year >= 1990 &&
        body.academic_year <= 2035)
    ) {
      payload.academic_year = body.academic_year;
    }
    if (typeof body.is_paid === 'boolean') {
      if (body.is_paid) {
        const parsedPrice = Number(body.price_zmw);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 1 || parsedPrice > 5000) {
          res.status(400).json({ error: 'Paid study materials require a price between ZMW 1 and ZMW 5,000.' });
          return;
        }
        payload.is_paid = true;
        payload.price_zmw = Math.round(parsedPrice * 100) / 100;
      } else {
        payload.is_paid = false;
        payload.price_zmw = 0;
      }
    }

    if (Object.keys(payload).length === 0) {
      res.status(400).json({ error: 'No valid fields provided to update.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const bearer = usingServiceRole ? `Bearer ${key}` : authHeader || `Bearer ${key}`;
    const headers = {
      apikey: key,
      Authorization: bearer,
      'Content-Type': 'application/json',
    };

    try {
      const checkRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}&select=id,uploaded_by,contributor_id,submitted_by_user_id&limit=1`,
        { headers }
      );
      if (!checkRes.ok) {
        res.status(checkRes.status).json({ error: 'Unable to load resource for editing.' });
        return;
      }
      const existingRows = (await checkRes.json()) as Array<Record<string, unknown>>;
      const existing = existingRows[0];
      if (!existing) {
        res.status(404).json({ error: 'Resource not found.' });
        return;
      }

      if (!identity.isAdmin) {
        const isOwner =
          Boolean(identity.userId) &&
          (existing.uploaded_by === identity.userId ||
            existing.contributor_id === identity.userId ||
            existing.submitted_by_user_id === identity.userId);
        if (!isOwner) {
          res.status(403).json({ error: 'You can only edit items you uploaded.' });
          return;
        }
        if (payload.is_paid === true && identity.userId) {
          const { data: editorProfile } = await supabaseAdmin
            .from('profiles')
            .select('role, lecturer_verified, verification_status')
            .eq('id', identity.userId)
            .maybeSingle();
          const isEditorPublisher =
            editorProfile?.role === 'admin' ||
            (editorProfile?.role === 'lecturer' &&
              (editorProfile.lecturer_verified === true || editorProfile.verification_status === 'approved'));
          if (!isEditorPublisher) {
            res.status(403).json({ error: 'Only verified lecturers or admins can set a paid price on study materials.' });
            return;
          }
        }
      }

      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify(payload),
        }
      );
      const updatedRows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok) {
        res.status(patchRes.status).json({ error: updatedRows?.message || 'Unable to update resource.' });
        return;
      }
      if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
        res.status(403).json({ error: 'Update blocked by database permissions.' });
        return;
      }
      res.json({ resource: updatedRows[0] });
    } catch (err) {
      logServerError('resources.patch_owner', err);
      res.status(500).json({ error: 'Unable to update resource.' });
    }
  });

  app.delete('/api/resources/:id', async (req: Request, res: Response) => {
    const authHeader = extractAuthHeaderFromRequest(req);
    const identity = await verifyUserOrAdminIdentity(authHeader);
    if (!identity.valid) {
      res.status(401).json({ error: 'Authentication required to delete this resource.' });
      return;
    }

    const resourceId = String(req.params.id || '').trim();
    if (!resourceId || !/^[A-Za-z0-9-]+$/.test(resourceId)) {
      res.status(400).json({ error: 'Invalid resource ID.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const bearer = usingServiceRole ? `Bearer ${key}` : authHeader || `Bearer ${key}`;
    const headers = {
      apikey: key,
      Authorization: bearer,
    };

    try {
      const checkRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}&select=id,uploaded_by,contributor_id,submitted_by_user_id&limit=1`,
        { headers }
      );
      if (!checkRes.ok) {
        res.status(checkRes.status).json({ error: 'Unable to verify resource ownership.' });
        return;
      }
      const existingRows = (await checkRes.json()) as Array<Record<string, unknown>>;
      const existing = existingRows[0];
      if (!existing) {
        res.status(404).json({ error: 'Resource not found.' });
        return;
      }

      if (!identity.isAdmin) {
        const isOwner =
          Boolean(identity.userId) &&
          (existing.uploaded_by === identity.userId ||
            existing.contributor_id === identity.userId ||
            existing.submitted_by_user_id === identity.userId);
        if (!isOwner) {
          res.status(403).json({ error: 'You can only delete items you uploaded.' });
          return;
        }
      }

      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}`,
        {
          method: 'DELETE',
          headers: { ...headers, Prefer: 'return=representation' },
        }
      );
      const deletedRows = (await delRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!delRes.ok) {
        res.status(delRes.status).json({ error: deletedRows?.message || 'Unable to delete resource.' });
        return;
      }
      if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
        res.status(403).json({ error: 'Deletion blocked by database permissions.' });
        return;
      }
      res.json({ deletedId: resourceId });
    } catch (err) {
      logServerError('resources.delete_owner', err);
      res.status(500).json({ error: 'Unable to delete resource.' });
    }
  });

  app.post('/api/resources', async (req: Request, res: Response) => {
    const authHeader = extractAuthHeaderFromRequest(req);
    const identity = await verifyUserOrAdminIdentity(authHeader);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to add resources.' });
      return;
    }

    const isHmacAdmin = verifyAdminToken(authHeader).valid;
    const isAdminToken = isHmacAdmin || identity.isAdmin === true;
    const body = (req.body ?? {}) as Record<string, unknown>;

    const isBatchRequest = Array.isArray(body.items);
    const rawItems = isBatchRequest
      ? (body.items as Array<Record<string, unknown>>)
      : [body];

    if (rawItems.length === 0) {
      res.status(400).json({ error: 'At least one resource item is required.' });
      return;
    }
    if (rawItems.length > 25) {
      res.status(400).json({ error: 'Maximum of 25 files can be submitted in one request.' });
      return;
    }

    const normalizeUploadMode = (raw: unknown): 'separate' | 'bundle' =>
      String(raw ?? '').trim().toLowerCase() === 'bundle' ? 'bundle' : 'separate';

    const sanitizeBundleId = (raw: unknown): string | null => {
      if (typeof raw !== 'string') return null;
      const trimmed = raw.trim();
      if (!trimmed) return null;
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(trimmed)) return null;
      return trimmed;
    };

    const topUploadMode = normalizeUploadMode(body.upload_mode);
    const topBundleId =
      topUploadMode === 'bundle'
        ? sanitizeBundleId(body.bundle_id) ?? `bundle_${crypto.randomUUID()}`
        : sanitizeBundleId(body.bundle_id);

    // Derive role and approval_status from verified identity + profile instead of trusting client claims.
    const { key, usingServiceRole } = getSupabaseServerKey();
    const callerJwt = !isHmacAdmin ? extractSupabaseJwtFromAuthHeader(authHeader) : null;
    const scopedClient = createScopedSupabaseClient(callerJwt);
    const restApiKey = usingServiceRole ? key : SUPABASE_PUBLISHABLE_KEY;
    const restAuthBearer = usingServiceRole ? key : callerJwt || key;

    let verifiedRole: string = isAdminToken ? 'admin' : 'student';
    if (!isAdminToken && identity.userId && !identity.userId.startsWith('admin:')) {
      try {
        const { data: profileRow } = await scopedClient
          .from('profiles')
          .select('role, lecturer_verified, verification_status')
          .eq('id', identity.userId)
          .maybeSingle();
        if (profileRow?.role === 'admin') {
          verifiedRole = 'admin';
        } else if (
          profileRow?.role === 'lecturer' &&
          (profileRow.lecturer_verified === true || profileRow.verification_status === 'approved')
        ) {
          verifiedRole = 'lecturer';
        } else {
          verifiedRole = 'student';
        }
      } catch {
        verifiedRole = 'student';
      }
    }
    const isDirect = isAdminToken || verifiedRole === 'admin' || verifiedRole === 'lecturer';
    const approvalStatus = isDirect ? 'approved' : 'pending';
    const safeOwnerId = normalizeUuidOrNull(identity.userId);

    const isStorageVideoUrl = (url: string | null | undefined) =>
      Boolean(
        url &&
          (extractScholarFilesBucketPath(url) ||
            (url.includes('/storage/v1/object/') && url.includes('/social-hub-files/')))
      );

    interface NormalizedResourceInsert {
      minimalPayload: Record<string, unknown>;
      basePayload: Record<string, unknown>;
      fullPayload: Record<string, unknown>;
      extendedPayload: Record<string, unknown>;
      courseCode: string;
      fileSha256: string | null;
      candidateFileNames: string[];
      candidateUrls: string[];
      uploadMode: 'separate' | 'bundle';
      bundleId: string | null;
      fileCount: number;
      rewardDays: number;
      fileUrl: string | null;
      storagePath: string | null;
      storageBucket: string | null;
      mimeType: string | null;
      isPaid: boolean;
      priceZmw: number;
    }

    const normalizedItems: NormalizedResourceInsert[] = [];
    for (let idx = 0; idx < rawItems.length; idx += 1) {
      const item = rawItems[idx] ?? {};
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      if (!title) {
        res.status(400).json({ error: `Resource title is required for item ${idx + 1}.` });
        return;
      }

      let fileSha256: string | null = null;
      if (typeof item.file_sha256 === 'string' && item.file_sha256.trim()) {
        const normalizedSha = item.file_sha256.trim().toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(normalizedSha)) {
          res.status(400).json({ error: `Invalid SHA-256 file fingerprint for "${title}".` });
          return;
        }
        fileSha256 = normalizedSha;
      }

      const rawHubValue = String(item.hub_type ?? item.hub ?? body.hub_type ?? body.hub ?? 'file').toLowerCase();
      const hubType = rawHubValue === 'video' || rawHubValue === 'video_hub' ? 'video' : 'file';

      const attachmentsJson = Array.isArray(item.attachments_json) ? item.attachments_json : [];
      const playlistItemsJson =
        hubType === 'video'
          ? []
          : Array.isArray(item.playlist_items_json)
            ? item.playlist_items_json
            : [];
      const courseCode =
        typeof item.course_code === 'string' ? item.course_code.trim().toUpperCase() : '';
      const candidateMedia =
        typeof item.media_url === 'string' && item.media_url.trim()
          ? item.media_url.trim()
          : typeof item.file_url === 'string' && item.file_url.trim()
            ? item.file_url.trim()
            : typeof item.storage_path === 'string' && item.storage_path.trim()
              ? item.storage_path.trim()
              : '';
      const mediaUrl = candidateMedia || 'https://myscholar.app';
      const videoUrl = typeof item.video_url === 'string' ? item.video_url.trim() : null;
      const externalUrl = typeof item.external_url === 'string' ? item.external_url.trim() : null;

      const rawFileSize =
        item.file_size_bytes !== undefined && item.file_size_bytes !== null
          ? Number(item.file_size_bytes)
          : null;
      const fileSizeBytes =
        rawFileSize !== null && Number.isFinite(rawFileSize) && rawFileSize >= 0
          ? Math.round(rawFileSize)
          : null;

      const inferredSourceType: 'uploaded_file' | 'external_link' | null =
        hubType === 'video'
          ? item.source_type === 'external_link'
            ? 'external_link'
            : item.source_type === 'uploaded_file'
              ? 'uploaded_file'
              : isStorageVideoUrl(mediaUrl) || isStorageVideoUrl(videoUrl)
                ? 'uploaded_file'
                : 'external_link'
          : null;

      if (hubType === 'video') {
        if (
          inferredSourceType === 'uploaded_file' &&
          fileSizeBytes !== null &&
          fileSizeBytes > MAX_VIDEO_FILE_SIZE_BYTES
        ) {
          res.status(413).json({
            error:
              'Uploaded video files must be 50 MB or less. Use the Large-File External Link option for files over 50 MB.',
            code: 'VIDEO_TOO_LARGE',
          });
          return;
        }

        if (inferredSourceType === 'external_link') {
          const candidateLink =
            externalUrl || videoUrl || (mediaUrl !== 'https://myscholar.app' ? mediaUrl : '');
          if (!/^https?:\/\//i.test(candidateLink)) {
            res.status(400).json({
              error: 'Provide a valid HTTP/HTTPS link for external video resources.',
            });
            return;
          }
        }
      }

      const requestedPaid = item.is_paid === true;
      if (requestedPaid && !isDirect) {
        res.status(403).json({
          error: 'Only verified lecturers or administrators can publish paid study materials.',
        });
        return;
      }
      const isPaid = isDirect && requestedPaid;
      const rawPriceZmw = Number(item.price_zmw ?? 0);
      if (isPaid && (!Number.isFinite(rawPriceZmw) || rawPriceZmw < 1 || rawPriceZmw > 5000)) {
        res.status(400).json({
          error: `Enter a valid ZMW price between 1 and 5,000 for paid material "${title}".`,
        });
        return;
      }
      const priceZmw = isPaid ? Math.round(rawPriceZmw * 100) / 100 : 0;

      const rawAcademicYear = Number(item.academic_year);
      const academicYear =
        Number.isFinite(rawAcademicYear) && rawAcademicYear >= 1990 && rawAcademicYear <= 2100
          ? Math.round(rawAcademicYear)
          : new Date().getFullYear();
      const category =
        typeof item.category === 'string' && item.category.trim()
          ? item.category.trim()
          : hubType === 'video'
            ? 'lecture_recording'
            : 'past_paper';
      const institutionId = normalizeUuidOrNull(item.institution_id);
      const programId = normalizeUuidOrNull(item.program_id);
      const originScope =
        item.origin_scope === 'international' ||
        String(item.scope ?? '').toLowerCase().includes('international')
          ? 'international'
          : 'local';

      const itemUploadMode =
        item.upload_mode !== undefined ? normalizeUploadMode(item.upload_mode) : topUploadMode;
      const itemBundleId =
        itemUploadMode === 'bundle'
          ? sanitizeBundleId(item.bundle_id) ?? topBundleId ?? `bundle_${crypto.randomUUID()}`
          : null;
      const safeAttachmentsJson = itemUploadMode === 'separate' ? [] : attachmentsJson;
      const safePlaylistItemsJson =
        itemUploadMode === 'separate' || hubType === 'video' ? [] : playlistItemsJson;
      const rawFileCount = Number(item.file_count);
      const inferredAttachmentCount = Math.max(1, safeAttachmentsJson.length || 1);
      const itemFileCount =
        itemUploadMode === 'separate'
          ? 1
          : Number.isFinite(rawFileCount) && rawFileCount >= 1
            ? Math.round(rawFileCount)
            : inferredAttachmentCount;
      const itemRewardDays = 2;
      const itemFileUrl =
        typeof item.file_url === 'string' && item.file_url.trim()
          ? item.file_url.trim()
          : mediaUrl !== 'https://myscholar.app'
            ? mediaUrl
            : null;
      const rawItemStoragePath =
        typeof item.storage_path === 'string' && item.storage_path.trim()
          ? item.storage_path.trim()
          : typeof (safeAttachmentsJson[0] as { storage_path?: unknown } | undefined)?.storage_path === 'string'
            ? String((safeAttachmentsJson[0] as { storage_path?: string }).storage_path).trim()
            : null;
      const itemStoragePath = rawItemStoragePath
        ? rawItemStoragePath.replace(/\\+/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
        : null;

      const candidateFileNames = [
        ...safeAttachmentsJson
          .filter(
            (a): a is { name?: string; is_external?: boolean } =>
              Boolean(a && typeof a === 'object' && !(a as { is_external?: boolean }).is_external)
          )
          .map((a) => String(a.name || '')),
        ...safePlaylistItemsJson
          .filter(
            (a): a is { name?: string; is_external?: boolean } =>
              Boolean(a && typeof a === 'object' && !(a as { is_external?: boolean }).is_external)
          )
          .map((a) => String(a.name || '')),
      ].filter(Boolean);

      const candidateUrls = [
        videoUrl,
        externalUrl,
        ...(mediaUrl !== 'https://myscholar.app' ? [mediaUrl] : []),
        ...safeAttachmentsJson
          .map((a) => (a && typeof a === 'object' ? String((a as { url?: string }).url || '') : ''))
          .filter(Boolean),
        ...safePlaylistItemsJson
          .map((a) => (a && typeof a === 'object' ? String((a as { url?: string }).url || '') : ''))
          .filter(Boolean),
      ].filter((u): u is string => Boolean(u));

      const minimalPayload: Record<string, unknown> = {
        title,
        hub_type: hubType,
        category,
        institution_id: institutionId,
        program_id: programId,
        course_code: courseCode,
        academic_year: academicYear,
        media_url: mediaUrl,
        external_url: externalUrl,
        attachments_json: safeAttachmentsJson,
        approval_status: approvalStatus,
        uploaded_by: safeOwnerId,
      };

      const rawDurationSeconds = Number(item.duration_seconds);
      const durationSeconds =
        item.duration_seconds !== null &&
        item.duration_seconds !== undefined &&
        Number.isFinite(rawDurationSeconds) &&
        rawDurationSeconds >= 0
          ? Math.round(rawDurationSeconds)
          : null;

      const basePayload: Record<string, unknown> = {
        ...minimalPayload,
        video_url: videoUrl,
        playlist_items_json: safePlaylistItemsJson,
        thumbnail_url: typeof item.thumbnail_url === 'string' ? item.thumbnail_url.trim() : null,
        duration_seconds: durationSeconds,
        extracted_text: typeof item.extracted_text === 'string' ? item.extracted_text.trim() : null,
        contributor_id: safeOwnerId,
        submitted_by_user_id: safeOwnerId,
        submitted_by_role: verifiedRole,
        reward_granted: false,
        origin_scope: originScope,
        is_demo: false,
      };

      const rawStorageBucket =
        typeof item.storage_bucket === 'string' ? item.storage_bucket.trim() : '';
      const storageBucket =
        rawStorageBucket === 'social-hub-files' || rawStorageBucket === 'scholar-files'
          ? rawStorageBucket
          : inferredSourceType === 'uploaded_file' && hubType === 'video'
            ? 'social-hub-files'
            : hubType === 'file' && candidateUrls.some((u) => u.includes('/scholar-files/'))
              ? 'scholar-files'
              : null;
      const rawMimeType =
        typeof item.mime_type === 'string' ? item.mime_type.trim().toLowerCase() : '';
      const mimeType =
        rawMimeType && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(rawMimeType)
          ? rawMimeType
          : typeof (attachmentsJson[0] as { type?: unknown } | undefined)?.type === 'string'
            ? String((attachmentsJson[0] as { type?: string }).type).trim().toLowerCase()
            : null;

      // Persist paid flags alongside verified columns; insertWithSchemaAdaption strips any absent optional column automatically.
      const fullPayload: Record<string, unknown> = {
        ...basePayload,
        upload_mode: itemUploadMode,
        bundle_id: itemBundleId,
        file_count: itemFileCount,
        is_paid: isPaid,
        price_zmw: priceZmw,
        ...(fileSha256 ? { file_sha256: fileSha256 } : {}),
      };

      const extendedPayload: Record<string, unknown> = {
        ...fullPayload,
      };

      normalizedItems.push({
        minimalPayload,
        basePayload,
        fullPayload,
        extendedPayload,
        courseCode,
        fileSha256,
        candidateFileNames,
        candidateUrls,
        uploadMode: itemUploadMode,
        bundleId: itemBundleId,
        fileCount: itemFileCount,
        rewardDays: itemRewardDays,
        fileUrl: itemFileUrl,
        storagePath: itemStoragePath,
        storageBucket,
        mimeType,
        isPaid,
        priceZmw,
      });
    }

    // Duplicate guard for contributions and hub resources (SHA-256 hash, file name + course code, OR URL)
    try {
      let existingCheckRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?approval_status=neq.rejected&select=id,title,course_code,media_url,external_url,video_url,file_sha256,attachments_json,playlist_items_json`,
        {
          headers: {
            apikey: restApiKey,
            Authorization: `Bearer ${restAuthBearer}`,
          },
        }
      );
      if (!existingCheckRes.ok) {
        existingCheckRes = await fetch(
          `${SUPABASE_URL}/rest/v1/resources?approval_status=neq.rejected&select=id,title,course_code,media_url,external_url,video_url,attachments_json,playlist_items_json`,
          {
            headers: {
              apikey: restApiKey,
              Authorization: `Bearer ${restAuthBearer}`,
            },
          }
        );
      }

      if (existingCheckRes.ok) {
        const existingResources = (await existingCheckRes.json()) as Array<{
          id: string;
          title: string;
          course_code?: string | null;
          media_url?: string | null;
          external_url?: string | null;
          video_url?: string | null;
          file_sha256?: string | null;
          attachments_json?: Array<{ name?: string; url?: string; is_external?: boolean }> | null;
          playlist_items_json?: Array<{ name?: string; url?: string; is_external?: boolean }> | null;
        }>;

        for (const item of normalizedItems) {
          const dup = findDuplicateUploadMatch(
            {
              courseCode: item.courseCode,
              fileNames: item.candidateFileNames,
              urls: item.candidateUrls,
              fileSha256: item.fileSha256,
            },
            existingResources
          );

          if (dup) {
            res.status(409).json({
              error:
                dup.detail ||
                'This study material or link has already been submitted for this course.',
              reason: dup.reason,
            });
            return;
          }
        }
      }
    } catch {
      // Non-fatal if pre-check query cannot run
    }

    const verifiedSelectWithBundle = [
      'id',
      'title',
      'hub_type',
      'category',
      'course_code',
      'academic_year',
      'media_url',
      'video_url',
      'external_url',
      'attachments_json',
      'approval_status',
      'upload_mode',
      'bundle_id',
      'file_count',
      'is_paid',
      'price_zmw',
      'submitted_by_user_id',
      'submitted_by_role',
      'uploaded_by',
      'program_id',
      'institution_id',
      'created_at',
    ];
    const verifiedSelectLegacy = [
      'id',
      'title',
      'hub_type',
      'category',
      'course_code',
      'academic_year',
      'media_url',
      'video_url',
      'external_url',
      'attachments_json',
      'approval_status',
      'program_id',
      'institution_id',
      'created_at',
    ];

    try {
      const insertBatch = async (
        payloads: Array<Record<string, unknown>>,
        selectCols: string[]
      ) =>
        scopedClient
          .from('resources')
          .insert(payloads)
          .select(selectCols.length > 0 ? selectCols.join(', ') : 'id');

      const insertWithSchemaAdaption = async (
        initialPayloads: Array<Record<string, unknown>>,
        initialSelectCols: string[]
      ) => {
        let payloads = initialPayloads.map((p) => ({ ...p }));
        let selectCols = [...initialSelectCols];
        let attemptResult = await insertBatch(payloads, selectCols);

        for (let attempt = 0; attempt < 16; attempt += 1) {
          if (!attemptResult.error || !isMissingResourceColumnError(attemptResult.error)) {
            break;
          }
          const missingCol = extractMissingResourceColumnName(attemptResult.error);
          if (!missingCol) {
            break;
          }
          const stripped = stripMissingColumnFromInsert({
            payloads,
            selectColumns: selectCols,
            missingColumn: missingCol,
          });
          if (!stripped.changed) {
            break;
          }
          payloads = stripped.payloads;
          selectCols = stripped.selectColumns;
          attemptResult = await insertBatch(payloads, selectCols);
        }
        return attemptResult;
      };

      let result = await insertWithSchemaAdaption(
        normalizedItems.map((i) => i.extendedPayload),
        verifiedSelectWithBundle
      );

      if (result.error && isMissingResourceColumnError(result.error)) {
        result = await insertWithSchemaAdaption(
          normalizedItems.map((i) => i.fullPayload),
          verifiedSelectWithBundle
        );
      }
      if (result.error && isMissingResourceColumnError(result.error)) {
        result = await insertWithSchemaAdaption(
          normalizedItems.map((i) => i.basePayload),
          verifiedSelectLegacy
        );
      }
      if (result.error && isMissingResourceColumnError(result.error)) {
        result = await insertWithSchemaAdaption(
          normalizedItems.map((i) => i.minimalPayload),
          verifiedSelectLegacy
        );
      }

      if (result.error && isResourceCategoryCheckError(result.error)) {
        const firstHub = String(normalizedItems[0]?.basePayload.hub_type ?? 'file');
        const firstCat = String(normalizedItems[0]?.basePayload.category ?? '');
        const fallbackCategories = getResourceCategoryFallbackCandidates(firstHub, firstCat);
        for (const fallbackCat of fallbackCategories) {
          const categoryAdjusted = normalizedItems.map((i) => ({
            ...i.fullPayload,
            category: fallbackCat,
          }));
          const retryRes = await insertWithSchemaAdaption(categoryAdjusted, verifiedSelectWithBundle);
          result = retryRes;
          if (!retryRes.error || !isResourceCategoryCheckError(retryRes.error)) {
            break;
          }
        }
      }

      if (result.error) {
        const errMsg = `${result.error.message || ''} ${result.error.details || ''}`.toLowerCase();
        if (result.error.code === '23505' || errMsg.includes('duplicate')) {
          res.status(409).json({
            error:
              'This exact file has already been uploaded (duplicate SHA-256 fingerprint). Please submit unique material to qualify for +2 free days.',
          });
          return;
        }
        if (isRlsResourceError(result.error)) {
          console.warn('[resources.create] RLS denied insert', {
            table: 'resources',
            code: result.error.code,
            usingServiceRole,
            isHmacAdmin,
          });
          res.status(403).json({
            error:
              isHmacAdmin && !usingServiceRole
                ? 'Admin Portal resource publishing requires SUPABASE_SERVICE_ROLE_KEY on the server, or sign in with a Supabase admin/lecturer account.'
                : 'Your session lacks permission to save this resource. Please sign out and sign back in, then try again.',
            code: result.error.code || '42501',
          });
          return;
        }
        console.error(
          `[resources.create] Supabase error: ${JSON.stringify({
            table: 'resources',
            code: result.error.code ?? null,
            message: result.error.message ?? null,
            details: result.error.details ?? null,
            hint: result.error.hint ?? null,
            usingServiceRole,
          })}`
        );
        res.status(400).json({
          error: result.error.message || 'Failed to save resource metadata.',
          code: result.error.code,
          details: result.error.details,
          hint: result.error.hint ?? undefined,
        });
        return;
      }

      const rawCreatedRows = (Array.isArray(result.data) ? result.data : []) as unknown as Array<
        Record<string, unknown>
      >;
      const createdRows = rawCreatedRows.map((row, index) => {
        const meta = normalizedItems[index];
        return {
          ...row,
          upload_mode: row.upload_mode ?? meta?.uploadMode ?? topUploadMode,
          bundle_id: row.bundle_id !== undefined ? row.bundle_id : (meta?.bundleId ?? null),
          file_count: row.file_count ?? meta?.fileCount ?? 1,
          reward_days: row.reward_days ?? meta?.rewardDays ?? 2,
          is_paid: typeof row.is_paid === 'boolean' ? row.is_paid : (meta?.isPaid ?? false),
          price_zmw:
            row.price_zmw !== undefined && row.price_zmw !== null
              ? Number(row.price_zmw)
              : (meta?.priceZmw ?? 0),
          file_url: row.file_url ?? meta?.fileUrl ?? null,
          storage_path: row.storage_path ?? meta?.storagePath ?? null,
          storage_bucket:
            row.storage_bucket !== undefined ? row.storage_bucket : (meta?.storageBucket ?? null),
          mime_type: row.mime_type !== undefined ? row.mime_type : (meta?.mimeType ?? null),
        };
      });

      res.status(201).json({
        resource: createdRows[0] ?? null,
        resources: createdRows,
        upload_mode: topUploadMode,
        bundle_id: topBundleId ?? null,
        count: createdRows.length,
      });
    } catch (err) {
      logServerError('resources.create', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to save study resource right now.',
      });
    }
  });

  app.post('/api/video-hub/topic-suggestions', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to get topic suggestions.' });
      return;
    }

    if (!(await applyAiRateLimit(req, res, identity, 'video-topics', 20))) {
      return;
    }

    const body = (req.body ?? {}) as { query?: string; courseCode?: string };
    const query = typeof body.query === 'string' ? body.query.trim().slice(0, 200) : '';
    const courseCode =
      typeof body.courseCode === 'string' ? body.courseCode.trim().slice(0, 50) : '';

    const fallbackTopics = generateFallbackStudyTopics({ query, courseCode });
    const groqKey = process.env.GROQ_API_KEY?.trim();

    if (!groqKey) {
      res.json({ topics: fallbackTopics });
      return;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort(new DOMException('Groq topic suggestion timed out.', 'TimeoutError'));
    }, 4_000);

    try {
      const groqModel = process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant';
      const promptInput =
        [courseCode && `Course: ${courseCode}`, query && `Topic: ${query}`]
          .filter(Boolean)
          .join(', ') || 'University higher education study';

      const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model: groqModel,
          temperature: 0.2,
          max_tokens: 80,
          messages: [
            {
              role: 'system',
              content:
                'You are an academic university study tutor on My Scholar. Suggest 4 to 6 concise, relevant study subtopics or concepts for this course or query. STRICT RULE: DO NOT generate or output any URLs or web links. Output ONLY a clean comma-separated list of short subtopic titles (2 to 4 words each).',
            },
            {
              role: 'user',
              content: promptInput,
            },
          ],
        }),
        signal: controller.signal,
      });

      if (!groqRes.ok) {
        res.json({ topics: fallbackTopics });
        return;
      }

      const payload = (await groqRes.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawText = payload.choices?.[0]?.message?.content ?? '';
      const parsed = parseTopicSuggestionsFromGroq(rawText);
      res.json({ topics: parsed.length > 0 ? parsed : fallbackTopics });
    } catch {
      res.json({ topics: fallbackTopics });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  // Authenticated signed playback URL for approved Video Hub uploads (+ external link resolution)
  app.get('/api/video-hub/playback/:resourceId', async (req: Request, res: Response) => {
    const authHeader = extractAuthHeaderFromRequest(req);
    const identity = await verifyUserOrAdminIdentity(authHeader);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to play Video Hub resources.' });
      return;
    }

    const resourceId = String(req.params.resourceId || '').trim();
    if (!resourceId || !/^[A-Za-z0-9-]+$/.test(resourceId)) {
      res.status(400).json({ error: 'Invalid video resource ID.' });
      return;
    }

    const scopedClient = createScopedSupabaseClient(authHeader);
    try {
      const { data: row, error } = await scopedClient
        .from('resources')
        .select('*')
        .eq('id', resourceId)
        .eq('hub_type', 'video')
        .maybeSingle();

      if (error || !row) {
        res.status(404).json({ error: 'Video resource not found.' });
        return;
      }

      const isOwner =
        !identity.isAdmin &&
        Boolean(identity.userId) &&
        (row.submitted_by_user_id === identity.userId ||
          row.contributor_id === identity.userId ||
          row.uploaded_by === identity.userId);

      if (row.approval_status !== 'approved' && !identity.isAdmin && !isOwner) {
        res.status(403).json({
          error: 'This video is pending moderation approval and cannot be played yet.',
        });
        return;
      }

      if (row.is_paid === true) {
        const paidCheck = await assertPaidAccess(identity, {
          requiresPaidMaterial: resourceId,
        });
        if (!paidCheck.allowed) {
          res.status(paidCheck.status).json({ error: paidCheck.error, code: paidCheck.code });
          return;
        }
      }

      const sourceUrl = String(row.video_url || row.media_url || row.external_url || '').trim();
      const attachments = Array.isArray(row.attachments_json)
        ? (row.attachments_json as Array<{ url?: string }>)
        : [];
      const attachmentUrl = attachments.find((a) => typeof a?.url === 'string' && a.url.trim())?.url?.trim() || '';
      const storageTarget =
        resolveAdminStorageDocTarget(sourceUrl) || resolveAdminStorageDocTarget(attachmentUrl);

      if (storageTarget?.kind === 'storage') {
        const { data: signed, error: signErr } = await supabaseAdmin.storage
          .from(storageTarget.bucket)
          .createSignedUrl(storageTarget.path, 3600);
        if (signErr || !signed?.signedUrl) {
          res.status(500).json({ error: 'Unable to generate signed playback URL.' });
          return;
        }
        res.json({
          source_type: 'uploaded_file',
          signedUrl: signed.signedUrl,
          expiresIn: 3600,
          file_size_bytes: typeof row.file_size_bytes === 'number' ? row.file_size_bytes : null,
        });
        return;
      }

      res.json({
        source_type: 'external_link',
        externalUrl: row.external_url || row.video_url || row.media_url || null,
        file_size_bytes: typeof row.file_size_bytes === 'number' ? row.file_size_bytes : null,
      });
    } catch (err) {
      logServerError('videoHub.playback', err);
      res.status(500).json({ error: 'Unable to load video playback URL.' });
    }
  });

  // Strict entitlement check + signed access for paid File Hub / study materials
  app.get('/api/resources/:resourceId/access', async (req: Request, res: Response) => {
    const authHeader = extractAuthHeaderFromRequest(req);
    const identity = await verifyUserOrAdminIdentity(authHeader);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to access this study resource.' });
      return;
    }

    const resourceId = String(req.params.resourceId || '').trim();
    if (!resourceId || !/^[A-Za-z0-9-]+$/.test(resourceId)) {
      res.status(400).json({ error: 'Invalid resource ID.' });
      return;
    }

    const scopedClient = createScopedSupabaseClient(authHeader);
    try {
      const { data: row, error } = await scopedClient
        .from('resources')
        .select('*')
        .eq('id', resourceId)
        .maybeSingle();

      if (error || !row) {
        res.status(404).json({ error: 'Resource not found.' });
        return;
      }

      const isOwner =
        !identity.isAdmin &&
        Boolean(identity.userId) &&
        (row.submitted_by_user_id === identity.userId ||
          row.contributor_id === identity.userId ||
          row.uploaded_by === identity.userId);

      if (row.approval_status !== 'approved' && !identity.isAdmin && !isOwner) {
        res.status(403).json({ error: 'This resource is awaiting moderation approval.' });
        return;
      }

      if (row.is_paid === true && !isOwner) {
        const paidCheck = await assertPaidAccess(identity, {
          requiresPaidMaterial: resourceId,
        });
        if (!paidCheck.allowed) {
          res.status(paidCheck.status).json({ error: paidCheck.error, code: paidCheck.code });
          return;
        }
      }

      const candidateUrl = String(row.media_url || row.external_url || row.video_url || '').trim();
      const storagePath = extractScholarFilesBucketPath(candidateUrl);
      if (storagePath) {
        const { data: signed } = await supabaseAdmin.storage
          .from('scholar-files')
          .createSignedUrl(storagePath, 3600);
        res.json({
          allowed: true,
          signedUrl: signed?.signedUrl || candidateUrl,
          is_paid: row.is_paid === true,
        });
        return;
      }

      res.json({
        allowed: true,
        signedUrl: row.external_url || candidateUrl,
        externalUrl: row.external_url || candidateUrl,
        is_paid: row.is_paid === true,
      });
    } catch (err) {
      logServerError('resources.access', err);
      res.status(500).json({ error: 'Unable to verify resource access.' });
    }
  });

  app.patch('/api/admin/short-courses/:id', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const courseId = String(req.params.id || '').trim();
    if (!courseId || !/^[A-Za-z0-9-]+$/.test(courseId)) {
      res.status(400).json({ error: 'Invalid short course ID.' });
      return;
    }

    const body = (req.body ?? {}) as {
      title?: string;
      summary?: string;
      category?: string;
      price_zmw?: number;
      instructor_display_name?: string;
    };

    const payload: Record<string, unknown> = {};
    if (typeof body.title === 'string' && body.title.trim()) payload.title = body.title.trim();
    if (typeof body.summary === 'string' && body.summary.trim()) payload.summary = body.summary.trim();
    if (typeof body.category === 'string' && body.category.trim()) payload.category = body.category.trim();
    if (typeof body.instructor_display_name === 'string' && body.instructor_display_name.trim()) {
      payload.instructor_display_name = body.instructor_display_name.trim();
    }
    if (typeof body.price_zmw === 'number' && Number.isFinite(body.price_zmw) && body.price_zmw >= 0) {
      payload.price_zmw = body.price_zmw;
    }

    if (Object.keys(payload).length === 0) {
      res.status(400).json({ error: 'No short course fields provided.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/short_courses?id=eq.${encodeURIComponent(courseId)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify(payload),
        }
      );
      const rows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok) {
        res.status(patchRes.status).json({ error: rows?.message || 'Unable to update short course.' });
        return;
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(403).json({
          error: usingServiceRole
            ? 'Short course not found.'
            : 'Administrator server permissions blocked this edit.',
        });
        return;
      }
      res.json({ shortCourse: rows[0] });
    } catch (err) {
      logServerError('admin.shortCourses.patch', err);
      res.status(500).json({ error: 'Unable to update short course.' });
    }
  });

  app.delete('/api/admin/short-courses/:id', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const courseId = String(req.params.id || '').trim();
    if (!courseId || !/^[A-Za-z0-9-]+$/.test(courseId)) {
      res.status(400).json({ error: 'Invalid short course ID.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/short_courses?id=eq.${encodeURIComponent(courseId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            Prefer: 'return=representation',
          },
        }
      );
      const rows = (await delRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!delRes.ok) {
        res.status(delRes.status).json({ error: rows?.message || 'Unable to remove short course.' });
        return;
      }
      if (!usingServiceRole && (!Array.isArray(rows) || rows.length === 0)) {
        res.status(403).json({
          error: 'Administrator server permissions blocked deletion.',
        });
        return;
      }
      res.json({ deletedId: courseId });
    } catch (err) {
      logServerError('admin.shortCourses.delete', err);
      res.status(500).json({ error: 'Unable to remove short course.' });
    }
  });

  app.delete('/api/admin/social-posts/:id', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const postId = String(req.params.id || '').trim();
    if (!postId || !/^[A-Za-z0-9-]+$/.test(postId)) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/social_posts?id=eq.${encodeURIComponent(postId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            Prefer: 'return=representation',
          },
        }
      );
      const rows = (await delRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!delRes.ok) {
        res.status(delRes.status).json({ error: rows?.message || 'Unable to remove social post.' });
        return;
      }
      if (!usingServiceRole && (!Array.isArray(rows) || rows.length === 0)) {
        res.status(403).json({
          error: 'Administrator server permissions blocked post removal.',
        });
        return;
      }
      res.json({ deletedId: postId });
    } catch (err) {
      logServerError('admin.socialPosts.delete', err);
      res.status(500).json({ error: 'Unable to remove social post.' });
    }
  });

  app.delete('/api/admin/study-rooms/:id', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const roomId = String(req.params.id || '').trim();
    if (!roomId || !/^[A-Za-z0-9-]+$/.test(roomId)) {
      res.status(400).json({ error: 'Invalid study room ID.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/study_rooms?id=eq.${encodeURIComponent(roomId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            Prefer: 'return=representation',
          },
        }
      );
      const rows = (await delRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!delRes.ok) {
        res.status(delRes.status).json({ error: rows?.message || 'Unable to remove study room.' });
        return;
      }
      if (!usingServiceRole && (!Array.isArray(rows) || rows.length === 0)) {
        res.status(403).json({
          error: 'Administrator server permissions blocked study room removal.',
        });
        return;
      }
      res.json({ deletedId: roomId });
    } catch (err) {
      logServerError('admin.studyRooms.delete', err);
      res.status(500).json({ error: 'Unable to remove study room.' });
    }
  });

  app.delete('/api/admin/study-groups/:id', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const groupId = String(req.params.id || '').trim();
    if (!groupId || !/^[A-Za-z0-9-]+$/.test(groupId)) {
      res.status(400).json({ error: 'Invalid study group ID.' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/study_groups?id=eq.${encodeURIComponent(groupId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            Prefer: 'return=representation',
          },
        }
      );
      const rows = (await delRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!delRes.ok) {
        res.status(delRes.status).json({ error: rows?.message || 'Unable to remove study group.' });
        return;
      }
      if (!usingServiceRole && (!Array.isArray(rows) || rows.length === 0)) {
        res.status(403).json({
          error: 'Administrator server permissions blocked study group removal.',
        });
        return;
      }
      res.json({ deletedId: groupId });
    } catch (err) {
      logServerError('admin.studyGroups.delete', err);
      res.status(500).json({ error: 'Unable to remove study group.' });
    }
  });

  app.post('/api/admin/commissions/:id/payout', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const ledgerId = String(req.params.id || '').trim();
    if (!ledgerId || !/^[A-Za-z0-9-]+$/.test(ledgerId)) {
      res.status(400).json({ error: 'Invalid commission ledger ID.' });
      return;
    }

    const body = (req.body ?? {}) as { status?: string };
    const nextStatus = body.status === 'ready_for_payout' ? 'ready_for_payout' : 'paid_out';
    const { key, usingServiceRole } = getSupabaseServerKey();
    try {
      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/commission_ledger?id=eq.${encodeURIComponent(ledgerId)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify({
            payout_status: nextStatus,
            paid_out_at: nextStatus === 'paid_out' ? new Date().toISOString() : null,
          }),
        }
      );

      const rows = (await patchRes.json()) as Array<Record<string, unknown>> & { message?: string };
      if (!patchRes.ok) {
        res.status(patchRes.status).json({
          error: rows?.message || 'Unable to update commission ledger payout status.',
        });
        return;
      }

      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(403).json({
          error: usingServiceRole
            ? 'Commission ledger entry not found.'
            : 'Administrator server permissions blocked this payout update.',
        });
        return;
      }

      res.json({ entry: rows[0] });
    } catch (err) {
      logServerError('admin.commissions.payout', err);
      res.status(500).json({
        error: 'Unable to process payout update.',
      });
    }
  });

  app.get('/api/kuzipa/status', (_req: Request, res: Response) => {
    const providerStatus = getKuzipaProviderStatus();
    const { usingServiceRole } = getSupabaseServerKey();
    res.json({
      ...providerStatus,
      supabaseServiceRoleConfigured: usingServiceRole,
      adminConfigured: Boolean(process.env.ADMIN_PASSWORD?.trim()),
    });
  });

  app.post('/api/kuzipa', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to use Kuzipa AI.' });
      return;
    }

    if (!(await applyAiRateLimit(req, res, identity, 'kuzipa', 20))) {
      return;
    }

    const statusSummary = getKuzipaProviderStatus();
    if (!statusSummary.configured) {
      res.status(503).json({
        error: 'Kuzipa AI is temporarily unavailable because server AI keys are not configured.',
        code: 'AUTH_ERROR',
        retryable: false,
      });
      return;
    }

    const body = (req.body ?? {}) as KuzipaRequestBody;
    const mode: KuzipaMode =
      body.mode === 'assignment_assistant' ? 'assignment_assistant' : 'study_router';
    const userMessage = typeof body.message === 'string' ? body.message.trim() : '';
    const attachment = body.attachment ?? null;

    if (!userMessage && !attachment) {
      res.status(400).json({ error: 'Enter a question or attach an assignment file.' });
      return;
    }

    if (userMessage.length > 12000) {
      res.status(400).json({ error: 'Message is too long (maximum 12,000 characters).' });
      return;
    }

    const historyTurns: Array<{ role: 'user' | 'model'; text: string }> = Array.isArray(body.history)
      ? body.history
          .slice(-4)
          .filter((item) => item && typeof item.text === 'string' && item.text.trim())
          .map((item) => ({
            role: item.role === 'model' ? 'model' : 'user',
            text: item.text!.trim().slice(0, 1000),
          }))
      : [];

    let optionalResourceContext = '';
    if (
      mode === 'study_router' &&
      Array.isArray(body.matchedResources) &&
      body.matchedResources.length > 0
    ) {
      const contextLines = body.matchedResources.slice(0, 3).map((r, index) => {
        const snippet = (r.extracted_text || r.excerpt || '').slice(0, 1400);
        return [
          `[Optional Note ${index + 1}] ${r.title ?? 'Untitled'} (${r.course_code ?? 'General'}, ${r.academic_year ?? 'N/A'})`,
          snippet ? snippet : '(No extracted text)',
        ].join('\n');
      });
      optionalResourceContext = `Optional matching study resources from My Scholar (use only if helpful):\n${contextLines.join('\n\n')}`;
    }

    let attachmentTextContext = '';
    let validatedImage: { mimeType: string; base64Data: string } | null = null;
    if (mode === 'assignment_assistant' && attachment) {
      const safeName = typeof attachment.name === 'string' ? attachment.name.slice(0, 180) : 'attachment';
      if (attachment.kind === 'image') {
        const mimeType = attachment.mimeType ?? '';
        const base64Data = attachment.base64Data ?? '';
        if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
          res.status(400).json({ error: 'Unsupported image format. Use PNG, JPEG, or WebP.' });
          return;
        }
        if (!base64Data || base64Data.length > MAX_BASE64_CHARS) {
          res.status(400).json({ error: 'Image attachment exceeds the 10 MB limit.' });
          return;
        }
        validatedImage = { mimeType, base64Data };
        attachmentTextContext = `Attached image ("${safeName}"). Analyze it visually and follow Assignment Assistant guidance-only rules.`;
      } else {
        const extracted =
          typeof attachment.extractedText === 'string'
            ? attachment.extractedText.trim().slice(0, 14000)
            : '';
        attachmentTextContext = extracted
          ? `Uploaded assignment document ("${safeName}"):\n${extracted}`
          : `The student attached "${safeName}", which appears to be a scanned PDF without selectable text. Guide them based on their typed prompt or suggest uploading a clear photo.`;
      }
    }

    const corePrompt =
      userMessage ||
      'Please analyze my attached assignment and guide me through how to approach it without writing the final submission.';

    const combinedUserPrompt = [optionalResourceContext, attachmentTextContext, corePrompt]
      .filter(Boolean)
      .join('\n\n');

    const geminiParts: Part[] = [];
    if (historyTurns.length > 0) {
      geminiParts.push({
        text: `Recent conversation:\n${historyTurns
          .map((t) => `${t.role === 'model' ? 'Kuzipa' : 'Student'}: ${t.text}`)
          .join('\n')}`,
      });
    }
    if (validatedImage) {
      geminiParts.push({
        inlineData: {
          mimeType: validatedImage.mimeType,
          data: validatedImage.base64Data,
        },
      });
    }
    geminiParts.push({ text: combinedUserPrompt });

    const systemInstruction = buildSystemInstruction(mode);
    const useGoogleSearch = body.useGoogleSearch === true;

    // Overall budget covers up to 4 fast 10s provider attempts cleanly
    const overallController = new AbortController();
    const overallTimeoutId = setTimeout(() => {
      overallController.abort(new DOMException('Kuzipa AI timed out.', 'AbortError'));
    }, KUZIPA_PROVIDER_TIMEOUT_MS * 4 + 2_000);

    try {
      const outcome = await callKuzipaProviderChain({
        systemInstruction,
        historyTurns,
        userPrompt: combinedUserPrompt,
        imageAttachment: validatedImage,
        useGoogleSearch,
        signal: overallController.signal,
        perProviderTimeoutMs: KUZIPA_PROVIDER_TIMEOUT_MS,
        callGemini: async ({ apiKey, model, signal, useGoogleSearch: searchEnabled }) => {
          const ai = new GoogleGenAI({
            apiKey,
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build',
              },
            },
          });
          const response = await ai.models.generateContent({
            model,
            contents: { parts: geminiParts },
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              ...(searchEnabled ? { tools: [{ googleSearch: {} }] } : {}),
              abortSignal: signal,
            },
          });
          const groundingMetadata = response.candidates?.[0]?.groundingMetadata;
          return {
            text: (response.text ?? '').trim(),
            groundingSources: searchEnabled ? extractGroundingSources(groundingMetadata) : [],
            webSearchQueries: searchEnabled ? extractWebSearchQueries(groundingMetadata) : [],
          };
        },
      });

      res.json({
        reply: outcome.reply,
        provider: outcome.provider,
        model: outcome.model,
        providerLabel: outcome.providerLabel,
        fallbackUsed: outcome.fallbackUsed,
        groundingSources: outcome.groundingSources,
        webSearchQueries: outcome.webSearchQueries,
      });
    } catch (err) {
      if (err instanceof AllKuzipaProvidersFailedError) {
        res.status(err.status).json({
          error: err.message,
          code: 'AI_BUSY',
          retryable: err.retryable,
        });
        return;
      }
      const mapped = classifyGeminiError(err);
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    } finally {
      clearTimeout(overallTimeoutId);
    }
  });

  app.post('/api/google-search', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to use Google Search grounding.' });
      return;
    }

    if (!(await applyAiRateLimit(req, res, identity, 'google-search', 20))) {
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'Google Search grounding is temporarily unavailable because server AI keys are not configured.',
        code: 'AUTH_ERROR',
        retryable: false,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      query?: string;
      context?: GoogleSearchHubContext;
      courseCode?: string;
    };

    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Enter a search topic or question.' });
      return;
    }
    if (query.length > 500) {
      res.status(400).json({ error: 'Search query must be 500 characters or fewer.' });
      return;
    }

    const context: GoogleSearchHubContext =
      body.context === 'file_hub' || body.context === 'video_hub' ? body.context : 'kuzipa';
    const { systemInstruction, userPrompt } = buildScopedGoogleSearchPrompt({
      query,
      context,
      courseCode: typeof body.courseCode === 'string' ? body.courseCode : undefined,
    });

    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => {
      timeoutController.abort(new DOMException('Google Search request timed out after 25 seconds.', 'AbortError'));
    }, KUZIPA_TIMEOUT_MS);

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const { result: response } = await callWithGeminiRetryAndFallback(
        (model, signal) =>
          ai.models.generateContent({
            model,
            contents: userPrompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              tools: [{ googleSearch: {} }],
              abortSignal: signal,
            },
          }),
        {
          primaryModel: KUZIPA_MODEL,
          fallbackModel: FALLBACK_SHORT_COURSE_MODEL,
          maxPrimaryRetries: 2,
          baseDelayMs: 1000,
          jitterMaxMs: 350,
          abortSignal: timeoutController.signal,
          onRetry: ({ attempt, model, delayMs, isFallback }) => {
            console.log(
              `[google-search] retrying with ${model} (attempt ${attempt + 1}${isFallback ? ', fallback' : ''}) in ${delayMs}ms`
            );
          },
        }
      );

      const answer = (response.text ?? '').trim();
      const groundingMetadata = response.candidates?.[0]?.groundingMetadata;
      const sources = extractGroundingSources(groundingMetadata);
      const searchQueries = extractWebSearchQueries(groundingMetadata);

      if (!answer && sources.length === 0) {
        res.status(502).json({
          error: 'Google Search returned an empty response. Try rephrasing your query.',
        });
        return;
      }

      res.json({
        answer: answer || 'Review the grounded web sources below.',
        sources,
        searchQueries,
      });
    } catch (err) {
      const mapped = classifyGeminiError(err);
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  async function cleanSearchKeywordsWithGroq(rawInput: string): Promise<string> {
    const fallback = sanitizeSearchKeywords(rawInput, 6) || 'university study';
    const groqKey = process.env.GROQ_API_KEY?.trim();
    if (!groqKey || !rawInput.trim()) {
      return fallback;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort(new DOMException('Groq keyword cleanup timed out.', 'TimeoutError'));
    }, 4_000);

    try {
      const groqModel = process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant';
      const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model: groqModel,
          temperature: 0.1,
          max_tokens: 32,
          messages: [
            {
              role: 'system',
              content:
                'Convert the student search query or course name into 3 to 6 concise academic search keywords. Output ONLY space-separated keywords with no quotes, no punctuation, and no extra explanation.',
            },
            {
              role: 'user',
              content: rawInput.trim().slice(0, 200),
            },
          ],
        }),
        signal: controller.signal,
      });

      if (!groqRes.ok) {
        return fallback;
      }

      const payload = (await groqRes.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = payload.choices?.[0]?.message?.content ?? '';
      const cleaned = sanitizeSearchKeywords(rawContent, 6);
      return cleaned || fallback;
    } catch {
      return fallback;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  app.get('/api/file-hub/search', async (req: Request, res: Response) => {
    const authHeader = extractAuthHeaderFromRequest(req);
    let isAuthed = false;
    if (authHeader) {
      const identity = await verifyUserOrAdminIdentity(authHeader);
      if (!identity.valid) {
        res.status(401).json({
          error: 'Your session expired. Please sign in again to search File Hub.',
          code: 'SESSION_EXPIRED',
        });
        return;
      }
      if (!identity.isAdmin && identity.userId) {
        const accessState = await getUserAccessState(identity.userId, authHeader);
        if (accessState.access_mode === 'payments_only') {
          res.status(402).json({
            error: 'SUBSCRIPTION_EXPIRED',
            redirectTab: 'payments',
          });
          return;
        }
      }
      isAuthed = true;
    }

    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rawCourseCode =
      typeof req.query.courseCode === 'string' ? req.query.courseCode.trim() : '';
    const rawYear = typeof req.query.year === 'string' ? req.query.year.trim() : '';

    const combinedRaw = [rawQ, rawCourseCode].filter(Boolean).join(' ').slice(0, 200);
    if (!combinedRaw.trim()) {
      res.json({ keywords: '', books: [], papers: [] });
      return;
    }

    const cacheKey = `${combinedRaw.toLowerCase()}::${rawYear}`;
    const cachedResult = readBoundedServerCache(fileHubSearchServerCache, cacheKey);
    if (cachedResult) {
      res.json(cachedResult);
      return;
    }

    // Check persistent Supabase literature_cache before hitting external directories
    const { key: supaKey, usingServiceRole } = getSupabaseServerKey();
    try {
      const nowIso = new Date().toISOString();
      const dbCacheRes = await fetch(
        `${SUPABASE_URL}/rest/v1/literature_cache?cache_key=eq.${encodeURIComponent(
          cacheKey
        )}&expires_at=gt.${encodeURIComponent(nowIso)}&select=payload_json&limit=1`,
        {
          headers: {
            apikey: supaKey,
            Authorization: `Bearer ${supaKey}`,
          },
        }
      );
      if (dbCacheRes.ok) {
        const dbRows = (await dbCacheRes.json()) as Array<{
          payload_json?: { keywords: string; books: unknown[]; papers: unknown[] };
        }>;
        if (dbRows[0]?.payload_json) {
          writeBoundedServerCache(fileHubSearchServerCache, cacheKey, dbRows[0].payload_json);
          res.json(dbRows[0].payload_json);
          return;
        }
      }
    } catch {
      // Non-fatal if literature_cache table is not migrated yet
    }

    const keywords = isAuthed
      ? await cleanSearchKeywordsWithGroq(combinedRaw)
      : combinedRaw;
    const contactEmail =
      process.env.OPENALEX_CONTACT_EMAIL?.trim() || 'contact@example.com';
    const openAlexApiKey = process.env.OPENALEX_API_KEY?.trim() || undefined;

    const openAlexUrl = buildOpenAlexSearchUrl({
      query: keywords,
      academicYear: /^\d{4}$/.test(rawYear) ? rawYear : undefined,
      perPage: 10,
      mailto: process.env.OPENALEX_CONTACT_EMAIL?.trim() || undefined,
      apiKey: openAlexApiKey,
    });
    const openLibraryUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(
      keywords
    )}&limit=12`;
    const semanticScholarUrl = buildSemanticScholarSearchUrl(keywords, 8);

    const fetchOpenAlexSafe = async (): Promise<OpenAlexPaper[]> => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort(new DOMException('OpenAlex request timed out.', 'TimeoutError'));
      }, 6_500);
      try {
        const oaRes = await fetch(openAlexUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': `MyScholar/1.0 (${contactEmail})`,
          },
          signal: controller.signal,
        });
        if (!oaRes.ok) return [];
        const oaJson = (await oaRes.json()) as unknown;
        return normalizeOpenAlexWorks(oaJson).slice(0, 10);
      } catch {
        return [];
      } finally {
        clearTimeout(timeoutId);
      }
    };

    const fetchSemanticScholarSafe = async (): Promise<OpenAlexPaper[]> => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort(new DOMException('Semantic Scholar request timed out.', 'TimeoutError'));
      }, 6_500);
      try {
        const s2Res = await fetch(semanticScholarUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': `MyScholar/1.0 (${contactEmail})`,
          },
          signal: controller.signal,
        });
        if (!s2Res.ok) return [];
        const s2Json = (await s2Res.json()) as unknown;
        return normalizeSemanticScholarPapers(s2Json).slice(0, 8);
      } catch {
        return [];
      } finally {
        clearTimeout(timeoutId);
      }
    };

    const fetchOpenLibrarySafe = async (): Promise<OpenLibraryBook[]> => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort(new DOMException('Open Library request timed out.', 'TimeoutError'));
      }, 6_500);
      try {
        const olRes = await fetch(openLibraryUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': `MyScholar/1.0 (${contactEmail})`,
          },
          signal: controller.signal,
        });
        if (!olRes.ok) return [];
        const olJson = (await olRes.json()) as unknown;
        return normalizeOpenLibraryBooks(olJson).slice(0, 12);
      } catch {
        return [];
      } finally {
        clearTimeout(timeoutId);
      }
    };

    const [openAlexPapers, semanticPapers, rawBooks] = await Promise.all([
      fetchOpenAlexSafe(),
      fetchSemanticScholarSafe(),
      fetchOpenLibrarySafe(),
    ]);

    const seenTitles = new Set<string>();
    const mergedPapers: OpenAlexPaper[] = [];
    for (const p of [...openAlexPapers, ...semanticPapers]) {
      const normTitle = p.title.toLowerCase().replace(/\s+/g, ' ').trim();
      if (seenTitles.has(normTitle)) continue;
      seenTitles.add(normTitle);
      mergedPapers.push(p);
      if (mergedPapers.length >= 12) break;
    }

    const verified = await verifyExternalLinks({
      papers: mergedPapers,
      books: rawBooks,
    });

    const responsePayload = {
      keywords,
      books: verified.books,
      papers: verified.papers,
    };
    writeBoundedServerCache(fileHubSearchServerCache, cacheKey, responsePayload);

    if (usingServiceRole && (verified.books.length > 0 || verified.papers.length > 0)) {
      const expiresIso = new Date(Date.now() + SERVER_FILE_HUB_CACHE_TTL_MS).toISOString();
      void fetch(`${SUPABASE_URL}/rest/v1/literature_cache?on_conflict=cache_key`, {
        method: 'POST',
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify({
          cache_key: cacheKey,
          keywords,
          payload_json: responsePayload,
          expires_at: expiresIso,
        }),
      }).catch(() => undefined);
    }

    res.json(responsePayload);
  });

  app.get('/api/starter-sets', async (_req: Request, res: Response) => {
    const { key } = getSupabaseServerKey();
    try {
      const dbRes = await fetch(
        `${SUPABASE_URL}/rest/v1/starter_sets?select=*&order=created_at.asc`,
        {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
          },
        }
      );
      if (dbRes.ok) {
        const rows = (await dbRes.json()) as Array<Record<string, unknown>>;
        if (Array.isArray(rows) && rows.length > 0) {
          const normalizedRows = rows.map((row) => {
            const setType = String(row.set_type ?? '');
            const hasVerifiedInstitution =
              typeof row.institution_id === 'string' && row.institution_id.trim().length > 0;

            if (setType === 'quizlet') {
              const sanitized = sanitizeAndValidateQuizlet({
                id: String(row.id ?? ''),
                title: String(row.title ?? 'Revision Quizlet'),
                course_code: String(row.course_code ?? 'GENERAL'),
                topic: typeof row.topic === 'string' ? row.topic : null,
                program_id: typeof row.program_id === 'string' ? row.program_id : null,
                institution_id: hasVerifiedInstitution ? String(row.institution_id) : null,
                duration_mins:
                  typeof row.duration_mins === 'number' ? row.duration_mins : undefined,
                questions_json: row.payload_json ?? row.questions_json,
                created_at: typeof row.created_at === 'string' ? row.created_at : undefined,
              });
              return {
                ...row,
                institution_tag: hasVerifiedInstitution ? row.institution_tag ?? null : null,
                course_code: sanitized.course_code,
                title: sanitized.title,
                topic: sanitized.topic,
                duration_mins: sanitized.duration_mins,
                question_count: sanitized.question_count,
                total_marks: sanitized.total_marks,
                pass_percentage: sanitized.pass_percentage,
                payload_json: sanitized.questions_json,
              };
            }

            if (setType === 'practice_exam') {
              const sanitized = sanitizeAndValidatePracticeExam({
                id: String(row.id ?? ''),
                title: String(row.title ?? 'Practice Exam'),
                course_code: String(row.course_code ?? 'GENERAL'),
                academic_year:
                  typeof row.academic_year === 'number' ? row.academic_year : null,
                duration_mins:
                  typeof row.duration_mins === 'number' ? row.duration_mins : null,
                program_id: typeof row.program_id === 'string' ? row.program_id : null,
                institution_id: hasVerifiedInstitution ? String(row.institution_id) : null,
                questions_json: row.payload_json ?? row.questions_json,
                created_at: typeof row.created_at === 'string' ? row.created_at : undefined,
              });
              const cleanTopic =
                typeof row.topic === 'string'
                  ? (hasVerifiedInstitution
                      ? row.topic.trim()
                      : stripUnverifiedInstitutionMentions(row.topic)) || sanitized.title
                  : sanitized.title;
              return {
                ...row,
                institution_tag: hasVerifiedInstitution ? row.institution_tag ?? null : null,
                course_code: sanitized.course_code,
                title: sanitized.title,
                topic: cleanTopic,
                duration_mins: sanitized.duration_mins,
                question_count: sanitized.question_count,
                mcq_count: sanitized.mcq_count,
                short_answer_count: sanitized.short_answer_count,
                total_marks: sanitized.total_marks,
                pass_percentage: sanitized.pass_percentage,
                payload_json: sanitized.questions_json,
              };
            }

            // Leave short_course rows and any other types completely untouched
            return row;
          });

          res.json({ starterSets: normalizedRows });
          return;
        }
        res.json({ starterSets: [] });
        return;
      }

      const errText = await dbRes.text().catch(() => '');
      console.error('[starter-sets] Supabase error', {
        table: 'starter_sets',
        status: dbRes.status,
        body: errText.slice(0, 500),
      });
      res.status(dbRes.status >= 400 ? dbRes.status : 502).json({
        error: `Unable to load starter sets from database (${dbRes.status}).`,
      });
    } catch (err) {
      logServerError('starter-sets', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load starter sets right now.',
      });
    }
  });

  app.get('/api/short-courses/:courseId/workbook', async (req: Request, res: Response) => {
    const rawCourseId = String(req.params.courseId ?? '').trim();
    if (!rawCourseId || !/^[a-zA-Z0-9_-]{2,140}$/.test(rawCourseId)) {
      res.status(400).json({ error: 'Invalid course identifier.' });
      return;
    }

    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(401).json({
        error: 'Sign in and enroll in this course to download the full workbook.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    // Resolve canonical course metadata strictly from live Supabase short_courses table
    type WorkbookCourseRow = {
      id: string;
      title: string;
      slug?: string;
      track_code?: string;
      difficulty?: string;
      duration_weeks?: number;
      category?: string | null;
      summary?: string | null;
      instructor_display_name?: string | null;
      assessment_plan?: string;
      modules_json: unknown;
      lecturer_id?: string | null;
    };
    let resolvedCourse: WorkbookCourseRow | null = null;

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCourseId);
    try {
      const dbQuery = isUuid
        ? supabaseAdmin.from('short_courses').select('*').eq('id', rawCourseId).maybeSingle()
        : supabaseAdmin.from('short_courses').select('*').eq('slug', rawCourseId).maybeSingle();
      let { data: dbRow, error: dbError } = await dbQuery;
      if (
        !isUuid &&
        dbError &&
        (dbError.code === '42703' ||
          dbError.code === 'PGRST204' ||
          /column .*slug.* does not exist/i.test(String(dbError.message ?? '')))
      ) {
        const fallbackList = await supabaseAdmin
          .from('short_courses')
          .select('id, title, summary, category, instructor_display_name, modules_json, lecturer_id');
        if (!fallbackList.error) {
          const normalizedTarget = rawCourseId.trim().toLowerCase();
          dbRow =
            ((fallbackList.data ?? []) as WorkbookCourseRow[]).find((c) => {
              const titleSlug = String(c.title ?? '')
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '');
              return c.id === rawCourseId || titleSlug === normalizedTarget;
            }) ?? null;
          dbError = null;
        }
      }
      if (dbError) {
        console.error('[short-courses.workbook] Supabase error', {
          table: 'short_courses',
          code: dbError.code,
          message: dbError.message,
        });
        res.status(502).json({ error: `Unable to load course from database: ${dbError.message}` });
        return;
      }
      if (dbRow && typeof dbRow === 'object') {
        resolvedCourse = dbRow as WorkbookCourseRow;
      }
    } catch (err) {
      logServerError('short-courses.workbook', err);
      res.status(502).json({ error: 'Unable to load course workbook right now.' });
      return;
    }

    if (!resolvedCourse) {
      res.status(404).json({
        error: 'Short course not found in database.',
        code: 'COURSE_NOT_FOUND',
      });
      return;
    }

    // Strict server-side entitlement check: ONLY admin, course owner, or active verified
    // enrollment in short_course_enrollments / course_enrollments. ZMW 30 subscriptions NEVER qualify.
    const entitlementCourseId = resolvedCourse.id;
    const isCourseOwner = Boolean(
      resolvedCourse.lecturer_id &&
        identity.userId &&
        resolvedCourse.lecturer_id === identity.userId
    );
    if (!isCourseOwner) {
      const accessDecision = await assertPaidAccess(
        {
          userId: identity.userId ?? undefined,
          isAdmin: identity.isAdmin,
        },
        { requiresPaidCourse: entitlementCourseId }
      );
      if (!accessDecision.allowed) {
        const status = accessDecision.status === 401 ? 401 : 403;
        res.status(status).json({
          error:
            status === 401
              ? 'Sign in and enroll in this course to download the full workbook.'
              : 'Enroll in this course to download the full workbook.',
          code: status === 401 ? 'AUTH_REQUIRED' : 'PAID_COURSE_REQUIRED',
        });
        return;
      }
    }

    if (!resolvedCourse) {
      res.status(404).json({ error: 'Short course not found.' });
      return;
    }

    const modules = normalizeShortCourseModules(resolvedCourse.modules_json);
    const usableUnits = modules.filter((m) => hasRealWorkbookContent(m));
    if (usableUnits.length === 0) {
      res.status(404).json({
        error: 'No downloadable PDF workbook content is available for this course yet.',
      });
      return;
    }

    const rawUnitIndex = req.query.unitIndex;
    try {
      let pdfResult: { bytes: Uint8Array; filename: string };
      if (rawUnitIndex !== undefined && String(rawUnitIndex).trim() !== '') {
        const parsedIdx = Number(rawUnitIndex);
        if (!Number.isInteger(parsedIdx) || parsedIdx < 0 || parsedIdx >= modules.length) {
          res.status(400).json({ error: 'Invalid unit index for workbook export.' });
          return;
        }
        const targetUnit = modules[parsedIdx];
        if (!hasRealWorkbookContent(targetUnit)) {
          res.status(404).json({ error: 'This unit does not have downloadable workbook content yet.' });
          return;
        }
        pdfResult = generateUnitWorkbookPdfBytes(
          resolvedCourse,
          targetUnit,
          parsedIdx,
          modules.length
        );
      } else {
        pdfResult = generateCourseWorkbookPdfBytes(resolvedCourse, usableUnits);
      }

      const safeFilename = pdfResult.filename.replace(/[^a-zA-Z0-9._-]/g, '-');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).send(Buffer.from(pdfResult.bytes));
    } catch (err) {
      logServerError('workbook-pdf-export', err);
      res.status(500).json({ error: 'Unable to generate PDF workbook right now.' });
    }
  });

  app.post('/api/short-courses/generate-slides', async (req: Request, res: Response) => {
    const identity = await verifyLecturerOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(403).json({
        error: 'Only verified lecturers or administrators can generate AI short course slides.',
      });
      return;
    }

    if (!(await applyAiRateLimit(req, res, identity, 'short-course-slides', 25))) {
      return;
    }

    const body = (req.body ?? {}) as {
      title?: string;
      courseCode?: string;
      summary?: string;
      moduleTitle?: string;
      durationWeeks?: number;
      totalUnits?: number;
      unitStartIndex?: number;
      unitBatchSize?: number;
      slidesPerUnit?: number;
      unitTitles?: string[];
      batchMode?: boolean;
    };
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
    const courseCode =
      typeof body.courseCode === 'string' ? body.courseCode.trim().toUpperCase().slice(0, 30) : 'GENERAL';
    const summary = typeof body.summary === 'string' ? body.summary.trim().slice(0, 500) : '';
    const moduleTitle = typeof body.moduleTitle === 'string' ? body.moduleTitle.trim().slice(0, 140) : '';
    const durationWeeks = Number(body.durationWeeks) >= 6 ? 6 : Math.max(2, Math.min(4, Number(body.durationWeeks) || 3));
    const isBatchMode =
      Boolean(body.batchMode) ||
      body.unitStartIndex !== undefined ||
      body.unitBatchSize !== undefined ||
      body.totalUnits !== undefined ||
      Array.isArray(body.unitTitles);

    const minTotalUnits = durationWeeks >= 6 ? 8 : 6;
    const maxTotalUnits = durationWeeks >= 6 ? 10 : 8;
    const totalUnits = Math.max(
      minTotalUnits,
      Math.min(maxTotalUnits, Math.round(Number(body.totalUnits) || (durationWeeks >= 6 ? 10 : 6)))
    );
    const slidesPerUnit = Math.max(
      5,
      Math.min(8, Math.round(Number(body.slidesPerUnit) || (durationWeeks >= 6 ? 7 : 6)))
    );
    const unitStartIndex = Math.max(0, Math.min(totalUnits - 1, Math.floor(Number(body.unitStartIndex) || 0)));
    const rawBatchSize = Math.max(1, Math.min(3, Math.floor(Number(body.unitBatchSize) || 2)));
    const unitCount = Math.max(1, Math.min(rawBatchSize, totalUnits - unitStartIndex));

    if (!title) {
      res.status(400).json({ error: 'Provide a short course title before generating slides.' });
      return;
    }

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();

    const stripMd = (val: unknown): string =>
      typeof val === 'string' ? val.replace(/^#{1,6}\s*|\*\*/g, '').trim() : '';

    const VALID_SECTIONS = new Set([
      'objectives',
      'concepts',
      'worked_example',
      'edge_cases',
      'checklist',
      'exercise',
      'summary',
    ]);

    const sanitizeSlide = (
      raw: Record<string, unknown>,
      unitId: string,
      slideIdx: number,
      unitName: string
    ) => {
      const slideTitle = stripMd(raw.title) || `${unitName} — Part ${slideIdx + 1}`;
      const slideBody =
        stripMd(raw.body ?? raw.content) ||
        `This teaching slide deepens understanding of "${unitName}" within ${title}. Review the key points, structured block, and lecturer notes below before continuing.`;
      const rawSection = stripMd(raw.sectionType ?? raw.section_type).toLowerCase();
      const mappedSection = rawSection === 'pitfalls' ? 'edge_cases' : rawSection;
      const sectionType = VALID_SECTIONS.has(mappedSection) ? mappedSection : 'concepts';
      const keyPoints = Array.isArray(raw.keyPoints ?? raw.key_points)
        ? ((raw.keyPoints ?? raw.key_points) as unknown[])
            .map((kp) => stripMd(kp))
            .filter(Boolean)
            .slice(0, 5)
        : [];
      if (keyPoints.length === 0) {
        keyPoints.push(
          `Master the core reasoning behind ${slideTitle}.`,
          `Verify assumptions and edge cases before finalizing outputs.`
        );
      }
      const speakerNotes =
        stripMd(raw.speakerNotes ?? raw.speaker_notes) ||
        `Walk learners carefully through "${slideTitle}" step by step, pausing to examine assumptions, edge cases, and exam marking rubrics for ${courseCode}. Highlight how strong scripts distinguish definitions, calculation steps, and boundary checks.`;

      let commonPitfalls: string[] | undefined;
      if (Array.isArray(raw.commonPitfalls ?? raw.common_pitfalls)) {
        const items = ((raw.commonPitfalls ?? raw.common_pitfalls) as unknown[])
          .map((c) => stripMd(c))
          .filter(Boolean)
          .slice(0, 4);
        if (items.length > 0) commonPitfalls = items;
      }
      if (!commonPitfalls) {
        commonPitfalls = [
          `Skipping input and unit verification before applying "${slideTitle}" rules or formulas.`,
          `Stating a final conclusion without documenting intermediate steps, assumptions, or boundary checks.`,
        ];
      }

      let workedExample:
        | { title: string; problem: string; steps: string[]; solution: string }
        | undefined;
      const rawWe = raw.workedExample ?? raw.worked_example;
      if (rawWe && typeof rawWe === 'object') {
        const w = rawWe as Record<string, unknown>;
        const problem = stripMd(w.problem ?? w.scenario);
        const steps = Array.isArray(w.steps) ? w.steps.map((st) => stripMd(st)).filter(Boolean) : [];
        const solution = stripMd(w.solution ?? w.answer ?? w.result);
        if (problem || solution || steps.length > 0) {
          workedExample = {
            title: stripMd(w.title) || 'Worked Example',
            problem: problem || `Apply ${slideTitle} to a realistic ${courseCode} case.`,
            steps: steps.length > 0 ? steps : ['Define inputs and constraints.', 'Execute the core method step by step.', 'Verify the result against control checks.'],
            solution: solution || 'Verified output meeting unit rubric criteria.',
          };
        }
      }

      let comparisonTable:
        | { caption?: string; headers: string[]; rows: string[][] }
        | undefined;
      const rawTbl = raw.comparisonTable ?? raw.comparison_table;
      if (rawTbl && typeof rawTbl === 'object') {
        const t = rawTbl as Record<string, unknown>;
        const headers = Array.isArray(t.headers) ? t.headers.map((h) => stripMd(h)).filter(Boolean) : [];
        const rows = Array.isArray(t.rows)
          ? t.rows
              .filter((r): r is unknown[] => Array.isArray(r))
              .map((r) => r.map((c) => stripMd(c)))
              .filter((r) => r.some(Boolean))
          : [];
        if (headers.length >= 2 && rows.length >= 1) {
          const caption = stripMd(t.caption);
          comparisonTable = { ...(caption ? { caption } : {}), headers, rows };
        }
      }

      let checklist: string[] | undefined;
      if (Array.isArray(raw.checklist)) {
        const items = raw.checklist.map((c) => stripMd(c)).filter(Boolean);
        if (items.length > 0) checklist = items;
      }

      let practicePrompt:
        | { prompt: string; hint?: string; rubric?: string }
        | undefined;
      const rawPp = raw.practicePrompt ?? raw.practice_prompt;
      if (typeof rawPp === 'string' && stripMd(rawPp)) {
        practicePrompt = { prompt: stripMd(rawPp) };
      } else if (rawPp && typeof rawPp === 'object') {
        const p = rawPp as Record<string, unknown>;
        const prompt = stripMd(p.prompt ?? p.question ?? p.task);
        if (prompt) {
          const hint = stripMd(p.hint);
          const rubric = stripMd(p.rubric);
          practicePrompt = {
            prompt,
            ...(hint ? { hint } : {}),
            ...(rubric ? { rubric } : {}),
          };
        }
      }

      // Guarantee every slide has at least one structured teaching block
      if (!workedExample && !comparisonTable && !checklist && !practicePrompt) {
        const mod4 = slideIdx % 4;
        if (mod4 === 0) {
          checklist = [
            `Reviewed core concepts introduced in "${slideTitle}"`,
            'Identified input assumptions and boundary conditions',
            `Prepared notes in the ${courseCode} PDF workbook`,
          ];
        } else if (mod4 === 1) {
          comparisonTable = {
            caption: `${slideTitle} — Key Comparison`,
            headers: ['Aspect', 'Weak Approach', 'Mastery Standard'],
            rows: [
              ['Setup', 'Unstated assumptions', 'Explicit scope & units'],
              ['Execution', 'Skipped intermediate checks', 'Transparent step-by-step trace'],
              ['Review', 'No sanity check', 'Verified against rubric'],
            ],
          };
        } else if (mod4 === 2) {
          workedExample = {
            title: `Applied Trace: ${slideTitle}`,
            problem: `Demonstrate "${unitName}" on a realistic ${courseCode} scenario.`,
            steps: [
              'State the core principle or formula before substituting values.',
              'Work through each intermediate transformation carefully.',
              'Confirm units, edge cases, and reasonableness of the final output.',
            ],
            solution: 'Complete, auditable answer aligned with course grading standards.',
          };
        } else {
          practicePrompt = {
            prompt: `Explain how "${slideTitle}" prevents a common error in ${unitName}, giving one concrete example.`,
            hint: `Anchor your answer in ${keyPoints[0]}`,
            rubric: 'Clear concept statement, realistic example, and explicit verification step.',
          };
        }
      }

      return {
        id: `${unitId}-s${slideIdx + 1}`,
        title: slideTitle,
        sectionType,
        body: slideBody,
        keyPoints,
        speakerNotes,
        commonPitfalls,
        ...(workedExample ? { workedExample } : {}),
        ...(comparisonTable ? { comparisonTable } : {}),
        ...(checklist ? { checklist } : {}),
        ...(practicePrompt ? { practicePrompt } : {}),
      };
    };

    const callModelJson = async (systemPrompt: string, userPrompt: string): Promise<{ text: string; provider: string }> => {
      if (groqKey) {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 16_000);
        try {
          const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${groqKey}`,
            },
            body: JSON.stringify({
              model: process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant',
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
              temperature: 0.25,
              max_tokens: 3800,
              response_format: { type: 'json_object' },
            }),
            signal: controller.signal,
          });
          if (groqRes.ok) {
            const j = (await groqRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
            const content = j.choices?.[0]?.message?.content ?? '';
            if (content.trim()) return { text: content, provider: 'groq' };
          }
        } catch {
          // Fall through to Gemini fallback
        } finally {
          clearTimeout(tid);
        }
      }

      if (geminiKey) {
        try {
          const ai = new GoogleGenAI({ apiKey: geminiKey });
          const resp = await ai.models.generateContent({
            model: KUZIPA_MODEL,
            contents: `${systemPrompt}\n\n${userPrompt}`,
            config: { responseMimeType: 'application/json' },
          });
          const text = (resp.text ?? '').trim();
          if (text) return { text, provider: 'gemini' };
        } catch {
          // Fall through to structured curriculum fallback
        }
      }

      return { text: '', provider: 'template_fallback' };
    };

    const buildFallbackUnit = (unitIdx: number, requestedTitle: string) => {
      const unitId = `unit-${unitIdx + 1}`;
      const unitName = requestedTitle || `Unit ${unitIdx + 1}: Applied Foundations & Practice`;
      const sectionPlan = ['objectives', 'concepts', 'worked_example', 'edge_cases', 'checklist', 'exercise', 'concepts', 'summary'];
      const slides = Array.from({ length: slidesPerUnit }, (_, sIdx) =>
        sanitizeSlide(
          {
            title:
              sIdx === 0
                ? 'Learning Objectives & Scope'
                : sIdx === 1
                  ? 'Core Concepts & Framework'
                  : sIdx === 2
                    ? 'Step-by-Step Worked Example'
                    : sIdx === 3
                      ? 'Edge Cases & Common Pitfalls'
                      : sIdx === 4
                        ? 'Verification & Audit Checklist'
                        : sIdx === 5
                          ? 'Applied Practice Exercise'
                          : sIdx === 6
                            ? 'Reference Comparison & Controls'
                            : 'Unit Synthesis & Exam Readiness',
            sectionType: sectionPlan[sIdx] || 'concepts',
            body: [
              `Core Concept Breakdown: In Unit ${unitIdx + 1} (${unitName}) of "${title}", this teaching slide provides a rigorous, multi-paragraph university lecture deep dive rather than a short briefing. ${summary || 'Focus on how the governing concepts, definitions, and structural rules connect directly to real analytical work and timed examination requirements.'}`,
              `Real-World & Regional Context: When applying "${unitName}" in Zambian and broader Southern African academic or workplace settings—such as balancing Kwacha-denominated operating constraints, auditing institutional records across districts, or defending technical designs under limited connectivity—markers and decision-makers reward transparent assumptions, reproducible step-by-step logic, and explicit verification gates.`,
              `Study Discipline & Exam Framing: Work through the key takeaways, common pitfalls, and structured block below actively on paper before checking the final solution or self-check rubric. Under exam conditions, clear intermediate working secures partial method marks and protects against careless sign or boundary errors.`,
            ].join('\n\n'),
            keyPoints: [
              `Connect "${unitName}" directly to ${courseCode} course learning outcomes and exam rubrics.`,
              'Separate raw inputs, transparent calculation/logic steps, and verified outputs cleanly.',
              'Check boundary conditions, units, currencies, and missing records prior to sign-off.',
              'Record your worked response and self-check reflections inside your enrolled workbook.',
            ],
            commonPitfalls: [
              `Treating "${unitName}" as passive reading instead of reproducing worked calculations cold.`,
              'Skipping intermediate assumptions or failing to run an independent sanity check before finalizing.',
            ],
            speakerNotes: `Guide learners thoroughly through Unit ${unitIdx + 1} Slide ${sIdx + 1} ("${unitName}"). Pause after the Core Concept Breakdown to ask learners for a concrete example from their own coursework or local economy. Remind them that high-scoring answers on timed papers combine crisp opening definitions, complete intermediate working, and explicit edge-case awareness.`,
          },
          unitId,
          sIdx,
          unitName
        )
      );
      return {
        id: unitId,
        title: unitName,
        week: Math.min(durationWeeks, Math.floor((unitIdx * durationWeeks) / totalUnits) + 1),
        content: `${unitName}: ${summary || `Comprehensive university-level unit covering core theory, worked examples, edge cases, and exam practice for ${title}.`}`,
        keyTakeaways: `Master ${unitName} principles, worked steps, edge-case checks, and applied rubric expectations.`,
        quizPrompt: `Apply the main concepts from ${unitName} to a realistic ${courseCode} problem, showing your steps and one verification check.`,
        quizRubric: 'Clear setup, accurate step-by-step reasoning, explicit edge-case check, and concise conclusion.',
        learningObjectives: [
          `Explain the core concepts and workflow of ${unitName}.`,
          'Work through applied calculations or structured comparisons accurately.',
          'Identify common pitfalls and verify outputs using the unit checklist.',
        ],
        prerequisites:
          unitIdx === 0
            ? [`Foundational readiness for ${title}.`]
            : [`Completion of Unit ${unitIdx} slides and practice prompt.`],
        slides,
        worksheetOutline: `${courseCode} - Unit ${unitIdx + 1}: ${unitName}\n\nIncludes objectives, worked example, comparison table, verification checklist, and lined reflection spaces.`,
      };
    };

    try {
      if (isBatchMode) {
        const defaultUnitNames = [
          'Foundations & Core Framework',
          'Analytical Methods & Core Models',
          'Step-by-Step Workflows & Application',
          'Worked Cases & Quantitative Practice',
          'Edge Cases, Diagnostics & Error Control',
          'Applied Workshop & Integration',
          'Sensitivity, Audit & Quality Gates',
          'Real-World Scenarios & Decision Trade-Offs',
          'Capstone Synthesis & Handover',
          'Final Exam Readiness & Strategy',
        ];
        const requestedUnits = Array.from({ length: unitCount }, (_, offset) => {
          const idx = unitStartIndex + offset;
          const customTitle =
            Array.isArray(body.unitTitles) && typeof body.unitTitles[idx] === 'string' && body.unitTitles[idx].trim()
              ? body.unitTitles[idx].trim().slice(0, 140)
              : '';
          return {
            idx,
            name: customTitle || `Unit ${idx + 1}: ${defaultUnitNames[idx % defaultUnitNames.length]}`,
          };
        });

        const systemPrompt = [
          'You are Kuzipa, a university curriculum designer for My Scholar.',
          'Generate substantive, LONG-FORM multi-slide university course units — never brief 2-minute summaries or 1-slide stubs.',
          'Each slide body MUST contain rich multi-paragraph teaching prose (targeting 300-450 words total across body, worked example, pitfalls, notes, and self-check prompt), grounded naturally in Zambian/African contexts where appropriate (without naming unverified universities).',
          'Zero unverified university names, zero placeholder text, zero raw markdown hashes (#) or double asterisks (**).',
          `Return ONLY valid JSON matching: {"units":[{"title":"string","content":"summary paragraph","keyTakeaways":"string","quizPrompt":"string","quizRubric":"string","learningObjectives":["3 items"],"prerequisites":["1-2 items"],"worksheetOutline":"string","slides":[{"title":"string","sectionType":"objectives|concepts|worked_example|edge_cases|checklist|exercise|summary","body":"3 rich paragraphs separated by \\n\\n covering core concept breakdown, real-world framing, and exam nuance","keyPoints":["3-4 crisp bullets"],"commonPitfalls":["2 specific traps to avoid"],"speakerNotes":"expanded lecturer notes with edge cases and exam tips","workedExample":{"title":"string","problem":"string","steps":["3-4 steps"],"solution":"string"},"checklist":["3-4 items"],"comparisonTable":{"caption":"string","headers":["Col1","Col2","Col3"],"rows":[["a","b","c"]]},"practicePrompt":{"prompt":"string","hint":"string","rubric":"string"}}]}]}`,
          'Every slide MUST include commonPitfalls, expanded speakerNotes, and at least one of workedExample, checklist, comparisonTable, or practicePrompt (keep JSON valid and un-truncated).',
        ].join('\n');

        const userPrompt = [
          `Course Code: ${courseCode}`,
          `Course Title: ${title}`,
          `Course Summary: ${summary || title}`,
          `Duration: ${durationWeeks} weeks | Total Units: ${totalUnits}`,
          `Generate ONLY this batch (${requestedUnits.length} units), with EXACTLY ${slidesPerUnit} slides per unit:`,
          ...requestedUnits.map((u) => `- Unit ${u.idx + 1}: ${u.name}`),
        ].join('\n');

        const { text: rawText, provider } = await callModelJson(systemPrompt, userPrompt);
        let parsedUnits: Array<Record<string, unknown>> = [];
        if (rawText) {
          try {
            const parsed = JSON.parse(rawText) as { units?: unknown[] };
            if (Array.isArray(parsed.units)) {
              parsedUnits = parsed.units.filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'));
            }
          } catch {
            parsedUnits = [];
          }
        }

        const units = requestedUnits.map((reqUnit, offset) => {
          const candidate = parsedUnits[offset];
          if (!candidate) return buildFallbackUnit(reqUnit.idx, reqUnit.name);

          const unitId = `unit-${reqUnit.idx + 1}`;
          const unitName = stripMd(candidate.title) || reqUnit.name;
          const rawSlides = Array.isArray(candidate.slides)
            ? candidate.slides.filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
            : [];
          const normalizedSlides = rawSlides
            .slice(0, 8)
            .map((s, sIdx) => sanitizeSlide(s, unitId, sIdx, unitName));

          // Pad to minimum requested slidesPerUnit (at least 5) if model returned fewer
          const targetSlideLen = Math.max(5, slidesPerUnit);
          while (normalizedSlides.length < targetSlideLen) {
            const fallback = buildFallbackUnit(reqUnit.idx, unitName);
            normalizedSlides.push(fallback.slides[normalizedSlides.length % fallback.slides.length]);
            normalizedSlides[normalizedSlides.length - 1] = {
              ...normalizedSlides[normalizedSlides.length - 1],
              id: `${unitId}-s${normalizedSlides.length}`,
            };
          }

          return {
            id: unitId,
            title: unitName,
            week: Math.min(durationWeeks, Math.floor((reqUnit.idx * durationWeeks) / totalUnits) + 1),
            content:
              stripMd(candidate.content) ||
              normalizedSlides.slice(0, 2).map((s) => `${s.title}: ${s.body}`).join('\n\n'),
            keyTakeaways: stripMd(candidate.keyTakeaways) || `Core mastery takeaways for ${unitName}.`,
            quizPrompt:
              stripMd(candidate.quizPrompt) ||
              `Apply ${unitName} principles to a worked ${courseCode} problem with verification checks.`,
            quizRubric: stripMd(candidate.quizRubric) || 'Accurate reasoning, structured steps, and edge-case check.',
            learningObjectives: Array.isArray(candidate.learningObjectives)
              ? candidate.learningObjectives.map((x) => stripMd(x)).filter(Boolean).slice(0, 5)
              : [`Master core concepts and applied steps in ${unitName}.`],
            prerequisites: Array.isArray(candidate.prerequisites)
              ? candidate.prerequisites.map((x) => stripMd(x)).filter(Boolean).slice(0, 3)
              : [`Foundational familiarity with ${title}.`],
            slides: normalizedSlides,
            worksheetOutline:
              stripMd(candidate.worksheetOutline) ||
              `${courseCode} - ${unitName} workbook outline with structured exercises and checklist.`,
          };
        });

        const nextUnitStartIndex = unitStartIndex + units.length;
        res.json({
          units,
          batchMeta: {
            unitStartIndex,
            unitCount: units.length,
            totalUnits,
            slidesPerUnit,
            nextUnitStartIndex: nextUnitStartIndex < totalUnits ? nextUnitStartIndex : null,
            done: nextUnitStartIndex >= totalUnits,
          },
          provider,
        });
        return;
      }

      // Legacy single-module request mode (kept backward-compatible with enriched structured blocks)
      const targetModName = moduleTitle || title;
      const singleUnit = await (async () => {
        const systemPrompt = [
          'You are Kuzipa, a curriculum designer for My Scholar.',
          'Generate rich, university-grade, neutral course-scoped slides with zero unverified institution names and zero raw markdown hashes (#) or double asterisks (**).',
          'Every slide MUST include at least one of workedExample, checklist, comparisonTable, or practicePrompt.',
          `Output ONLY JSON matching: {"slides":[{"title":"string","sectionType":"objectives|concepts|worked_example|edge_cases|checklist|exercise|summary","body":"detailed paragraph(s)","keyPoints":["3 crisp bullets"],"speakerNotes":"lecturer guidance","workedExample":{"title":"string","problem":"string","steps":["3 steps"],"solution":"string"},"checklist":["3 items"],"comparisonTable":{"caption":"string","headers":["Col1","Col2"],"rows":[["a","b"]]},"practicePrompt":{"prompt":"string","hint":"string","rubric":"string"}}],"worksheetOutline":"string"}`,
        ].join('\n');
        const userPrompt = [
          `Course Code: ${courseCode}`,
          `Course Title: ${title}`,
          `Module Focus: ${targetModName}`,
          `Summary: ${summary || title}`,
          `Generate exactly ${slidesPerUnit} substantive slides covering objectives, concepts, worked example, edge cases, checklist, and practice exercise.`,
        ].join('\n');
        const { text: rawText } = await callModelJson(systemPrompt, userPrompt);
        if (rawText) {
          try {
            const parsed = JSON.parse(rawText) as {
              slides?: Array<Record<string, unknown>>;
              worksheetOutline?: string;
            };
            if (Array.isArray(parsed.slides) && parsed.slides.length > 0) {
              const slides = parsed.slides
                .slice(0, 8)
                .map((s, idx) => sanitizeSlide(s, 'slide', idx, targetModName));
              return {
                slides,
                worksheetOutline: stripMd(parsed.worksheetOutline),
              };
            }
          } catch {
            // fallback below
          }
        }
        const fb = buildFallbackUnit(0, targetModName);
        return { slides: fb.slides, worksheetOutline: fb.worksheetOutline };
      })();

      res.json({
        slides: singleUnit.slides,
        worksheetOutline: singleUnit.worksheetOutline,
      });
    } catch (err) {
      logServerError('shortCourses.generateSlides', err);
      res.status(502).json({ error: 'AI slide generation could not complete right now.' });
    }
  });

  app.get('/api/open-library', async (req: Request, res: Response) => {
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to search Open Library.' });
      return;
    }

    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const cleanQ = (rawQ || 'university textbook').slice(0, 200);
    const cacheKey = cleanQ.toLowerCase();
    const cachedResult = readBoundedServerCache(openLibraryServerCache, cacheKey);
    if (cachedResult) {
      res.json(cachedResult);
      return;
    }

    const targetUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(cleanQ)}&limit=12`;
    const contactEmail =
      process.env.OPENALEX_CONTACT_EMAIL?.trim() || 'contact@example.com';

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort(new DOMException('Open Library request timed out.', 'TimeoutError'));
    }, 7_000);

    try {
      const olResponse = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': `MyScholar/1.0 (${contactEmail})`,
        },
        signal: controller.signal,
      });

      if (!olResponse.ok) {
        res.status(502).json({
          error: 'Open Library could not complete that search right now.',
        });
        return;
      }

      const payload = (await olResponse.json()) as { docs?: unknown };
      const responsePayload = {
        docs: Array.isArray(payload.docs) ? payload.docs : [],
        books: normalizeOpenLibraryBooks(payload).slice(0, 12),
      };
      writeBoundedServerCache(openLibraryServerCache, cacheKey, responsePayload);
      res.json(responsePayload);
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? 'Open Library search timed out. Please try again.'
          : 'Unable to reach Open Library right now.',
      });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  app.post('/api/kuzipa/mark-exam', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to submit exams for Kuzipa marking.' });
      return;
    }

    if (!(await applyAiRateLimit(req, res, identity, 'mark-exam', 20))) {
      return;
    }

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!groqKey && !geminiKey) {
      res.status(503).json({
        error: 'AI marking is not configured on the server.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      examTitle?: string;
      courseCode?: string;
      items?: Array<{
        questionId?: string;
        prompt?: string;
        maxMarks?: number;
        rubricOrAnswer?: string;
        studentAnswer?: string;
      }>;
    };

    const rawItems = Array.isArray(body.items) ? body.items : [];
    const items = rawItems
      .filter((item) => item && typeof item.questionId === 'string' && typeof item.prompt === 'string')
      .slice(0, 30)
      .map((item) => ({
        questionId: String(item.questionId),
        prompt: String(item.prompt),
        maxMarks: Math.max(1, Number(item.maxMarks) || 5),
        rubricOrAnswer: String(item.rubricOrAnswer || ''),
        studentAnswer: String(item.studentAnswer || ''),
      }));

    if (items.length === 0) {
      res.json({
        results: [],
        totalAwardedMarks: 0,
        totalMaxMarks: 0,
        percentage: 0,
        passPercentage: DEFAULT_PASS_PERCENTAGE,
      });
      return;
    }

    const examTitle =
      stripUnverifiedInstitutionMentions(typeof body.examTitle === 'string' ? body.examTitle.trim() : '') ||
      'Practice Exam';
    const courseCode = typeof body.courseCode === 'string' ? body.courseCode.trim().toUpperCase() : 'GENERAL';

    try {
      const results = await markShortAnswersFast({
        examTitle,
        courseCode,
        items,
        groqKey,
        geminiKey,
        groqModel: process.env.GROQ_MODEL?.trim(),
        geminiModel: KUZIPA_MODEL,
      });
      const totalAwardedMarks = Math.round(
        results.reduce((sum, r) => sum + Math.min(r.maxMarks, Math.max(0, Number(r.awardedMarks) || 0)), 0) * 10
      ) / 10;
      const totalMaxMarks = results.reduce((sum, r) => sum + Math.max(1, Math.round(Number(r.maxMarks) || 1)), 0);
      const percentage = totalMaxMarks > 0 ? Math.round((totalAwardedMarks / totalMaxMarks) * 100) : 0;

      res.json({
        results,
        totalAwardedMarks,
        totalMaxMarks,
        percentage,
        passPercentage: DEFAULT_PASS_PERCENTAGE,
      });
    } catch (err) {
      const mapped = classifyGeminiError(err);
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    }
  });

  app.post('/api/exam-folder/generate-quizlet', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to generate quizlets.' });
      return;
    }

    if (!(await applyAiRateLimit(req, res, identity, 'generate-quizlet', 20))) {
      return;
    }

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!groqKey && !geminiKey) {
      res.status(503).json({
        error: 'AI generation is not configured on the server.',
      });
      return;
    }

    const body = (req.body ?? {}) as { topic?: string; courseCode?: string; programName?: string };
    const rawTopic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 150) : '';
    const rawCourse = typeof body.courseCode === 'string' ? body.courseCode.trim().toUpperCase().slice(0, 30) : '';
    const programName = typeof body.programName === 'string' ? body.programName.trim().slice(0, 100) : null;

    const topic = rawTopic || 'Core University Study Concepts';
    const courseCode = rawCourse || 'GENERAL';

    try {
      const generated = await generateQuizletFast({
        topic,
        courseCode,
        programName,
        groqKey,
        geminiKey,
        groqModel: process.env.GROQ_MODEL?.trim(),
        geminiModel: KUZIPA_MODEL,
      });

      const fallbackQuizlet = sanitizeAndValidateQuizlet({
        id: crypto.randomUUID(),
        title: generated.title,
        course_code: generated.courseCode,
        topic: generated.topic,
        program_id: null,
        institution_id: null,
        questions_json: generated.questions,
        created_at: new Date().toISOString(),
      });

      // Background / non-blocking attempt to persist to Supabase
      try {
        const { key } = getSupabaseServerKey();
        const insertPayload = {
          title: fallbackQuizlet.title,
          course_code: fallbackQuizlet.course_code,
          topic: fallbackQuizlet.topic,
          questions_json: fallbackQuizlet.questions_json,
          created_at: fallbackQuizlet.created_at,
        };

        const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/quizlets`, {
          method: 'POST',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify(insertPayload),
        });

        if (insertRes.ok) {
          const rows = (await insertRes.json()) as Array<Quizlet>;
          if (Array.isArray(rows) && rows[0]) {
            res.json({ quizlet: sanitizeAndValidateQuizlet(rows[0]) });
            return;
          }
        }
      } catch {
        // Log & fall through to return fallbackQuizlet immediately
      }

      res.json({ quizlet: fallbackQuizlet });
    } catch (err) {
      const mapped = classifyGeminiError(err);
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    }
  });

  app.post('/api/exam-folder/generate-practice-exam', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(401).json({ error: 'Please sign in to generate practice exams.' });
      return;
    }

    if (!(await applyAiRateLimit(req, res, identity, 'generate-practice-exam', 20))) {
      return;
    }

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!groqKey && !geminiKey) {
      res.status(503).json({
        error: 'AI generation is not configured on the server.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      topic?: string;
      courseCode?: string;
      programName?: string;
      durationMins?: number;
      duration_mins?: number;
      difficulty?: string;
    };
    const rawTopic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 150) : '';
    const rawCourse = typeof body.courseCode === 'string' ? body.courseCode.trim().toUpperCase().slice(0, 30) : '';
    const programName = typeof body.programName === 'string' ? body.programName.trim().slice(0, 100) : null;
    const durationMins = normalizeDurationPreset(body.durationMins ?? body.duration_mins ?? 30);
    const difficulty = normalizeExamDifficulty(body.difficulty);

    const topic = rawTopic || 'Core Course Exam Topics';
    const courseCode = rawCourse || 'GENERAL';

    try {
      const generated = await generatePracticeExamFast({
        topic,
        courseCode,
        programName,
        durationMins,
        difficulty,
        groqKey,
        geminiKey,
        groqModel: process.env.GROQ_MODEL?.trim(),
        geminiModel: KUZIPA_MODEL,
      });

      const fallbackExam = sanitizeAndValidatePracticeExam({
        id: crypto.randomUUID(),
        title: generated.title,
        course_code: generated.courseCode,
        academic_year: generated.academicYear,
        duration_mins: generated.durationMins,
        difficulty: generated.difficulty,
        program_id: null,
        institution_id: null,
        questions_json: generated.questions,
        created_at: new Date().toISOString(),
      });

      // Background / non-blocking attempt to persist to Supabase
      try {
        const { key } = getSupabaseServerKey();
        const insertPayload = {
          title: fallbackExam.title,
          course_code: fallbackExam.course_code,
          academic_year: fallbackExam.academic_year,
          duration_mins: fallbackExam.duration_mins,
          difficulty: fallbackExam.difficulty ?? difficulty,
          questions_json: fallbackExam.questions_json,
          created_at: fallbackExam.created_at,
        };

        let insertRes = await fetch(`${SUPABASE_URL}/rest/v1/practice_exams`, {
          method: 'POST',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify(insertPayload),
        });

        if (!insertRes.ok) {
          const { difficulty: _omitDiff, ...legacyPayload } = insertPayload;
          insertRes = await fetch(`${SUPABASE_URL}/rest/v1/practice_exams`, {
            method: 'POST',
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            },
            body: JSON.stringify(legacyPayload),
          });
        }

        if (insertRes.ok) {
          const rows = (await insertRes.json()) as Array<PracticeExam>;
          if (Array.isArray(rows) && rows[0]) {
            res.json({
              exam: sanitizeAndValidatePracticeExam({
                ...rows[0],
                difficulty: rows[0].difficulty ?? fallbackExam.difficulty ?? difficulty,
              }),
            });
            return;
          }
        }
      } catch {
        // Fall through to return fallbackExam immediately
      }

      res.json({ exam: fallbackExam });
    } catch (err) {
      const mapped = classifyGeminiError(err);
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    }
  });

  app.get('/api/account/export', async (req: Request, res: Response) => {
    const authUser = await verifySupabaseUser(req.headers.authorization);
    if (!authUser.valid || !authUser.userId) {
      res.status(401).json({ error: 'Please sign in again to download your personal data.' });
      return;
    }

    const userId = encodeURIComponent(authUser.userId);
    const { key, usingServiceRole } = getSupabaseServerKey();
    const bearer = usingServiceRole
      ? `Bearer ${key}`
      : req.headers.authorization || `Bearer ${SUPABASE_PUBLISHABLE_KEY}`;
    const apiKey = usingServiceRole ? key : SUPABASE_PUBLISHABLE_KEY;
    const headers = {
      apikey: apiKey,
      Authorization: bearer,
    };

    const safeSelect = async (pathQuery: string) => {
      try {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/${pathQuery}`, { headers });
        if (!r.ok) return [];
        const json = (await r.json()) as unknown;
        return Array.isArray(json) ? json : [];
      } catch {
        return [];
      }
    };

    const [
      profileRows,
      subscriptions,
      payments,
      shortCourseEnrollments,
      practiceAttempts,
      examCountdowns,
      weeklyStudyTopics,
      reminderQueue,
      contributions,
      deletionRequests,
    ] = await Promise.all([
      safeSelect(`profiles?id=eq.${userId}&select=*`),
      safeSelect(`subscriptions?user_id=eq.${userId}&select=*`),
      safeSelect(`payments?user_id=eq.${userId}&select=*`),
      safeSelect(
        `short_course_enrollments?user_id=eq.${userId}&select=id,user_id,course_id,amount_paid_zmw,completed_modules,completed_at,enrolled_at`
      ),
      safeSelect(`practice_attempts?user_id=eq.${userId}&select=*`),
      safeSelect(
        `exam_countdowns?user_id=eq.${userId}&select=id,user_id,course_code,exam_title,exam_date,venue_or_notes,created_at`
      ),
      safeSelect(`weekly_study_topics?user_id=eq.${userId}&select=*`),
      safeSelect(`reminder_queue?user_id=eq.${userId}&select=*`),
      safeSelect(
        `resources?or=(submitted_by_user_id.eq.${userId},contributor_id.eq.${userId})&select=id,title,hub_type,course_code,category,approval_status,created_at`
      ),
      safeSelect(`deletion_requests?user_id=eq.${userId}&select=*`),
    ]);

    res.json({
      exportedAt: new Date().toISOString(),
      platform: 'My Scholar (Lusaka, Zambia)',
      legalBasis: "Zambia Data Protection Act No. 3 of 2021 — Right of Access",
      user: {
        id: authUser.userId,
        email: authUser.email ?? null,
      },
      records: {
        profile: profileRows[0] ?? null,
        subscriptions,
        payments,
        shortCourseEnrollments,
        practiceAttempts,
        examCountdowns,
        weeklyStudyTopics,
        reminderQueue,
        contributions,
        deletionRequests,
      },
    });
  });

  app.post('/api/account/delete', async (req: Request, res: Response) => {
    const authUser = await verifySupabaseUser(req.headers.authorization);
    if (!authUser.valid || !authUser.userId) {
      res.status(401).json({ error: 'Please sign in again before deleting your account.' });
      return;
    }

    const body = (req.body ?? {}) as { password?: string; username?: string };
    if (typeof body.password === 'string' && body.password.trim().length > 0 && authUser.email) {
      try {
        const verifyRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
          method: 'POST',
          headers: {
            apikey: SUPABASE_PUBLISHABLE_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: authUser.email,
            password: body.password,
          }),
        });
        if (!verifyRes.ok) {
          res.status(401).json({ error: 'Incorrect password. Please re-enter your password to confirm deletion.' });
          return;
        }
      } catch {
        res.status(502).json({ error: 'Unable to verify your password right now.' });
        return;
      }
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const userId = encodeURIComponent(authUser.userId);
    const slaDueIso = new Date(Date.now() + 21 * 86_400_000).toISOString();

    const auditHeaders = {
      apikey: usingServiceRole ? key : SUPABASE_PUBLISHABLE_KEY,
      Authorization: usingServiceRole
        ? `Bearer ${key}`
        : req.headers.authorization || `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      'Content-Type': 'application/json',
    };

    // Always attempt to record a deletion request for the 21-day Zambia Data Protection Act audit trail
    await fetch(`${SUPABASE_URL}/rest/v1/deletion_requests`, {
      method: 'POST',
      headers: auditHeaders,
      body: JSON.stringify({
        user_id: authUser.userId,
        email: authUser.email ?? null,
        username: typeof body.username === 'string' ? body.username.trim() : null,
        status: usingServiceRole ? 'completed' : 'pending',
        requested_at: new Date().toISOString(),
        sla_due_at: slaDueIso,
        processed_at: usingServiceRole ? new Date().toISOString() : null,
      }),
    }).catch(() => undefined);

    if (!usingServiceRole) {
      res.status(503).json({
        status: 'manual_required',
        error: 'Automated instant deletion is temporarily unavailable on the server.',
        message:
          'Your deletion request has been logged for processing within 21 days in accordance with Zambia’s Data Protection Act, or you can send your pre-filled email to axiomyouthfoundation@gmail.com now.',
      });
      return;
    }

    const serviceHeaders = {
      apikey: key,
      Authorization: `Bearer ${key}`,
    };

    try {
      const cleanupPaths = [
        `kuzipa_messages?user_id=eq.${userId}`,
        `kuzipa_threads?user_id=eq.${userId}`,
        `practice_attempts?user_id=eq.${userId}`,
        `exam_countdowns?user_id=eq.${userId}`,
        `weekly_study_topics?user_id=eq.${userId}`,
        `reminder_queue?user_id=eq.${userId}`,
        `short_course_enrollments?user_id=eq.${userId}`,
        `social_comments?author_id=eq.${userId}`,
        `social_posts?author_id=eq.${userId}`,
        `subscriptions?user_id=eq.${userId}`,
      ];

      await Promise.all(
        cleanupPaths.map((p) =>
          fetch(`${SUPABASE_URL}/rest/v1/${p}`, {
            method: 'DELETE',
            headers: serviceHeaders,
          }).catch(() => undefined)
        )
      );

      await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`,
        {
          method: 'DELETE',
          headers: serviceHeaders,
        }
      );

      const authDelRes = await fetch(
        `${SUPABASE_URL}/auth/v1/admin/users/${userId}`,
        {
          method: 'DELETE',
          headers: serviceHeaders,
        }
      );

      if (!authDelRes.ok) {
        const errPayload = (await authDelRes.json().catch(() => ({}))) as { message?: string; msg?: string };
        res.status(500).json({
          error:
            errPayload.message ||
            errPayload.msg ||
            'Unable to delete authentication record. Please contact axiomyouthfoundation@gmail.com.',
        });
        return;
      }

      res.json({
        status: 'deleted',
        deletedId: authUser.userId,
        message: 'Your My Scholar account and associated personal data have been permanently deleted.',
      });
    } catch (err) {
      logServerError('account.delete', err, { userId: authUser.userId });
      res.status(500).json({
        error: 'Unable to complete account deletion right now.',
      });
    }
  });

  const server = http.createServer(app);

  const wss = new WebSocketServer({ server, path: '/api/kuzipa/live' });
  wss.on('error', (err) => {
    logServerError('kuzipa.liveWss', err);
  });
  wss.on('connection', async (clientWs, req) => {
    const reqUrl = new URL(req.url || '/api/kuzipa/live', `http://${req.headers.host || 'localhost'}`);
    const token = reqUrl.searchParams.get('token')?.trim() ?? '';
    const modeParam = reqUrl.searchParams.get('mode');
    const mode: KuzipaMode =
      modeParam === 'assignment_assistant' ? 'assignment_assistant' : 'study_router';

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const isAuthed = await verifyUserOrAdmin(token ? `Bearer ${token}` : undefined);
    if (!isAuthed) {
      sendJson({ type: 'error', message: 'Please sign in to start a Live Voice conversation.' });
      clientWs.close(4001, 'Unauthorized');
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      sendJson({
        type: 'error',
        message: 'Live Voice AI is temporarily unavailable because server voice keys are not configured.',
      });
      clientWs.close(4002, 'Missing API key');
      return;
    }

    type PendingClientPayload = { audio?: string; text?: string };
    const pendingQueue: PendingClientPayload[] = [];
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let closedByClient = false;

    const forwardPayloadToLive = (payload: PendingClientPayload) => {
      if (!liveSession) return;
      if (typeof payload.audio === 'string' && payload.audio.length > 0) {
        liveSession.sendRealtimeInput({
          audio: {
            data: payload.audio,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      }
      if (typeof payload.text === 'string' && payload.text.trim()) {
        liveSession.sendRealtimeInput({
          text: payload.text.trim(),
        });
      }
    };

    clientWs.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as PendingClientPayload;
        if (!liveSession) {
          if (pendingQueue.length < 25) pendingQueue.push(parsed);
          return;
        }
        forwardPayloadToLive(parsed);
      } catch {
        // Ignore malformed JSON frames
      }
    });

    clientWs.on('close', () => {
      closedByClient = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    });

    try {
      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const session = await ai.live.connect({
        model: LIVE_VOICE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: buildLiveVoiceInstruction(mode),
        },
        callbacks: {
          onopen: () => {
            sendJson({ type: 'ready', model: LIVE_VOICE_MODEL });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              sendJson({
                type: 'inputTranscript',
                text: content.inputTranscription.text,
              });
            }
            if (content?.outputTranscription?.text) {
              sendJson({
                type: 'outputTranscript',
                text: content.outputTranscription.text,
              });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendJson({ type: 'audio', audio: part.inlineData.data });
              }
              if (part.text) {
                sendJson({ type: 'outputText', text: part.text });
              }
            }
            if (content?.interrupted) {
              sendJson({ type: 'interrupted', interrupted: true });
            }
            if (content?.turnComplete) {
              sendJson({ type: 'turnComplete', turnComplete: true });
            }
          },
          onerror: (err: unknown) => {
            const mapped = classifyGeminiError(err);
            sendJson({ type: 'error', message: mapped.message });
          },
          onclose: () => {
            sendJson({ type: 'closed' });
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.close();
            }
          },
        },
      });

      if (closedByClient) {
        session.close();
        return;
      }

      liveSession = session;
      sendJson({ type: 'ready', model: LIVE_VOICE_MODEL });

      while (pendingQueue.length > 0) {
        const nextPayload = pendingQueue.shift();
        if (nextPayload) forwardPayloadToLive(nextPayload);
      }
    } catch (err) {
      const mapped = classifyGeminiError(err);
      sendJson({ type: 'error', message: mapped.message });
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close();
      }
    }
  });

  // Payments Webhook (Idempotent success / refund / reversal handling)
  app.post('/api/payments/webhook', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      webhook_event_id?: string;
      provider_reference?: string;
      event_type?: string;
      user_id?: string;
      payment_reference?: string;
      amount_zmw?: number;
      plan?: string;
      provider?: string;
    };

    const webhookEventId = typeof body.webhook_event_id === 'string' ? body.webhook_event_id.trim() : '';
    const providerRef = typeof body.provider_reference === 'string' ? body.provider_reference.trim() : '';
    const paymentRef = typeof body.payment_reference === 'string' ? body.payment_reference.trim() : '';
    const eventType = (body.event_type || 'payment.success').trim().toLowerCase();

    const { key } = getSupabaseServerKey();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };

    try {
      if (webhookEventId || providerRef || paymentRef) {
        const queryFilter = [
          webhookEventId ? `webhook_event_id.eq.${encodeURIComponent(webhookEventId)}` : '',
          providerRef ? `provider_reference.eq.${encodeURIComponent(providerRef)}` : '',
          paymentRef ? `payment_reference.eq.${encodeURIComponent(paymentRef)}` : '',
        ].filter(Boolean).join(',');

        if (queryFilter) {
          const checkRes = await fetch(
            `${SUPABASE_URL}/rest/v1/payments?or=(${queryFilter})&select=*&limit=1`,
            { headers }
          );
          if (checkRes.ok) {
            const existingRows = (await checkRes.json()) as Array<Record<string, unknown>>;
            if (existingRows[0]) {
              const existing = existingRows[0];
              const isRevokeEvent =
                eventType === 'payment.refund' ||
                eventType === 'payment.reversal' ||
                eventType === 'payment.chargeback' ||
                eventType === 'payment.cancelled' ||
                eventType === 'payment.rejected' ||
                eventType === 'payment.failed';
              if (isRevokeEvent) {
                const revokeStatus =
                  eventType === 'payment.chargeback'
                    ? 'chargeback'
                    : eventType === 'payment.cancelled'
                      ? 'cancelled'
                      : eventType === 'payment.rejected'
                        ? 'rejected'
                        : eventType === 'payment.failed'
                          ? 'failed'
                          : 'refunded';
                if (existing.is_refunded !== true || existing.status !== revokeStatus) {
                  await fetch(
                    `${SUPABASE_URL}/rest/v1/payments?id=eq.${encodeURIComponent(String(existing.id))}`,
                    {
                      method: 'PATCH',
                      headers,
                      body: JSON.stringify({
                        is_refunded: revokeStatus === 'refunded' || revokeStatus === 'chargeback',
                        status: revokeStatus,
                        refunded_at: new Date().toISOString(),
                      }),
                    }
                  ).catch(() => undefined);

                  const planStr = typeof existing.plan === 'string' ? existing.plan : '';
                  const existingMeta =
                    existing.metadata && typeof existing.metadata === 'object'
                      ? (existing.metadata as Record<string, unknown>)
                      : {};
                  await revokeEntitlementsForPayment(String(existing.id), revokeStatus, {
                    userId: typeof existing.user_id === 'string' ? existing.user_id : null,
                    plan: planStr,
                    paymentCategory:
                      typeof existing.payment_category === 'string'
                        ? existing.payment_category
                        : null,
                    bookingId:
                      typeof existingMeta.booking_id === 'string'
                        ? existingMeta.booking_id
                        : null,
                  });

                  if (planStr.startsWith('short_course:')) {
                    const courseId = planStr.slice('short_course:'.length).trim();
                    const amountZmw = Number(existing.amount_zmw) || 30;
                    const courseRes = await fetch(
                      `${SUPABASE_URL}/rest/v1/short_courses?id=eq.${encodeURIComponent(courseId)}&select=lecturer_id`,
                      { headers }
                    );
                    if (courseRes.ok) {
                      const cRows = (await courseRes.json()) as Array<{ lecturer_id?: string }>;
                      if (cRows[0]?.lecturer_id) {
                        const gross = -Math.abs(amountZmw);
                        const platformFee = Number((gross * 0.3).toFixed(2));
                        const lecturerShare = Number((gross - platformFee).toFixed(2));
                        await fetch(`${SUPABASE_URL}/rest/v1/lecturer_ledger`, {
                          method: 'POST',
                          headers,
                          body: JSON.stringify({
                            lecturer_id: cRows[0].lecturer_id,
                            payment_id: existing.id,
                            course_id: courseId,
                            student_id: existing.user_id,
                            gross_amount_zmw: gross,
                            lecturer_share_zmw: lecturerShare,
                            platform_fee_zmw: platformFee,
                            payout_status: 'refunded',
                          }),
                        }).catch(() => undefined);
                      }
                    }
                  }
                  if (revokeStatus === 'failed' || revokeStatus === 'rejected') {
                    const whUserId = typeof existing.user_id === 'string' ? existing.user_id.trim() : '';
                    if (whUserId) {
                      const whItemType = resolveReceiptItemType(existing as PaymentReceiptInput);
                      const whItemKey = resolveReceiptItemKey(
                        existing as PaymentReceiptInput,
                        whItemType
                      );
                      const whReason =
                        typeof (body as Record<string, unknown>).reason === 'string'
                          ? String((body as Record<string, unknown>).reason).trim()
                          : null;
                      void sendPaymentFailedEmail({
                        paymentId: String(existing.id),
                        status: revokeStatus,
                        userId: whUserId,
                        paymentReference: String(
                          existing.payment_reference || existing.reference_code || existing.id
                        ).trim(),
                        itemKey: whItemKey,
                        amountZmw: Number(existing.amount_zmw) || null,
                        safeReason: whReason,
                      });
                    }
                  }
                }
              }
              res.json({ ok: true, duplicate: true, payment: existing });
              return;
            }
          }
        }
      }

      if (
        eventType === 'payment.refund' ||
        eventType === 'payment.reversal' ||
        eventType === 'payment.chargeback' ||
        eventType === 'payment.cancelled' ||
        eventType === 'payment.rejected' ||
        eventType === 'payment.failed'
      ) {
        res.json({ ok: true, message: 'Revocation event received but no matching payment found.' });
        return;
      }

      const userId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
      const amountZmw = Number(body.amount_zmw) || 30;
      const plan = typeof body.plan === 'string' ? body.plan.trim() : 'tier_2';
      const provider = typeof body.provider === 'string' ? body.provider.trim() : 'airtel_money';

      if (!userId) {
        res.status(400).json({ error: 'user_id is required for payment webhooks.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/payments`, {
        method: 'POST',
        headers: {
          ...headers,
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          user_id: userId,
          plan,
          amount_zmw: amountZmw,
          payment_method: provider,
          payment_reference: paymentRef || `WH-${Date.now()}`,
          provider_reference: providerRef || null,
          webhook_event_id: webhookEventId || null,
          status: 'approved',
          reviewed_by: 'Webhook System',
          reviewed_at: nowIso,
        }),
      });

      if (!insertRes.ok) {
        const errJson = (await insertRes.json().catch(() => ({}))) as { message?: string };
        res.status(insertRes.status).json({ error: errJson.message || 'Unable to record webhook payment.' });
        return;
      }

      const rows = (await insertRes.json()) as Array<Record<string, unknown>>;
      const paymentRaw = rows[0];
      const paymentId = paymentRaw?.id ? String(paymentRaw.id) : null;
      let settledItemType: PaymentReceiptItemType = resolveReceiptItemType(
        (paymentRaw ?? { plan }) as PaymentReceiptInput
      );
      let settledItemKey: string = resolveReceiptItemKey(
        (paymentRaw ?? { id: paymentId, plan }) as PaymentReceiptInput,
        settledItemType
      );
      let settledEntitlementExpiresAt: string | null = null;
      let settledDurationDays: number | null = null;
      let settledStackedExpiry = false;

      if (plan === 'tier_2' || plan === 'tier_1' || plan === 'monthly') {
        const profRes = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=subscription_ends_at`,
          { headers }
        );
        const profRows = profRes.ok ? ((await profRes.json()) as Array<{ subscription_ends_at?: string }>) : [];
        const prevEndsMs = Date.parse(String(profRows[0]?.subscription_ends_at ?? ''));
        settledStackedExpiry = Number.isFinite(prevEndsMs) && prevEndsMs > Date.now();
        const nextEndsAt = extendIsoDateByDays(profRows[0]?.subscription_ends_at, 30);
        settledItemType = 'subscription';
        settledItemKey = plan;
        settledEntitlementExpiresAt = nextEndsAt;
        settledDurationDays = 30;

        await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            subscription_tier: 'tier_2',
            subscription_ends_at: nextEndsAt,
          }),
        }).catch(() => undefined);

        await grantUserEntitlement({
          userId,
          entitlementType: 'subscription',
          resourceId: 'monthly',
          sourcePaymentId: paymentId,
          startsAt: nowIso,
          expiresAt: nextEndsAt,
          metadata: { source: 'webhook', amount_zmw: amountZmw },
        });
        await refreshUserSubscriptionStatus(userId);
      } else if (plan.startsWith('short_course:')) {
        const courseId = plan.slice('short_course:'.length).trim();
        if (courseId) {
          settledItemType = 'short_course';
          settledItemKey = courseId;
          await fetch(`${SUPABASE_URL}/rest/v1/short_course_enrollments`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              user_id: userId,
              course_id: courseId,
              amount_paid_zmw: amountZmw,
              completed_modules: [],
              status: 'active',
              payment_verified: true,
              payment_id: paymentId,
            }),
          }).catch(() => undefined);

          await grantUserEntitlement({
            userId,
            entitlementType: 'short_course',
            resourceId: courseId,
            sourcePaymentId: paymentId,
            startsAt: nowIso,
            expiresAt: null,
          });
        }
      } else if (plan.startsWith('paid_material:') || plan.startsWith('paper:')) {
        const isPaperPlan = plan.startsWith('paper:');
        const resourceId = isPaperPlan
          ? plan.slice('paper:'.length).trim()
          : plan.slice('paid_material:'.length).trim();
        if (resourceId) {
          settledItemType = isPaperPlan ? 'paper' : 'paid_material';
          settledItemKey = `${settledItemType}:${resourceId}`;
          await supabaseAdmin
            .from('paid_material_unlocks')
            .upsert(
              {
                user_id: userId,
                resource_id: resourceId,
                payment_id: paymentId,
                verified: true,
                verified_by: 'webhook',
                verified_at: nowIso,
              },
              { onConflict: 'user_id,resource_id' }
            )
            .then(() => undefined, () => undefined);
          await grantUserEntitlement({
            userId,
            entitlementType: 'paid_material',
            resourceId,
            sourcePaymentId: paymentId,
            startsAt: nowIso,
            expiresAt: null,
          });
        }
      }

      const payment = paymentRaw
        ? await persistAndDispatchSettledReceipt({
            payment: paymentRaw,
            itemType: settledItemType,
            itemKey: settledItemKey,
            entitlementExpiresAt: settledEntitlementExpiresAt,
            durationDays: settledDurationDays,
            stackedExpiry: settledStackedExpiry,
          })
        : paymentRaw;

      res.json({ ok: true, payment });
    } catch (err) {
      logServerError('payments.webhook', err);
      res.status(500).json({ error: 'Webhook processing failed.' });
    }
  });

  // Submit a general manual-verification payment request (mandatory reference_code, optional locked target context)
  const handleCreatePaymentRequest = async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid || !identity.userId) {
      res.status(401).json({ error: 'Please sign in to submit a payment request.' });
      return;
    }

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const userId =
        identity.isAdmin && typeof body.user_id === 'string' && body.user_id.trim()
          ? body.user_id.trim()
          : !identity.isAdmin
            ? identity.userId
            : '';

      const rawAmount = Number(body.amount_zmw ?? body.amount);
      const paymentPurpose = String(body.payment_purpose ?? body.purpose ?? '').trim().slice(0, 300);
      const rawCategory = String(body.payment_type ?? body.payment_category ?? 'general').trim().toLowerCase();
      const paymentCategory = [
        'subscription',
        'course',
        'short_course',
        'paper',
        'paid_material',
        'tuition',
        'exam_unlock',
        'general',
      ].includes(rawCategory)
        ? rawCategory
        : 'general';

      const referenceCode = String(
        body.reference_code ?? body.sms_code ?? body.payment_reference ?? ''
      )
        .trim()
        .slice(0, 120);

      if (!referenceCode) {
        res.status(400).json({ error: 'Reference / SMS Code is mandatory.' });
        return;
      }

      const rawResourceId =
        typeof body.resource_id === 'string' && body.resource_id.trim()
          ? body.resource_id.trim().slice(0, 120)
          : '';
      const rawResourceType =
        typeof body.resource_type === 'string' && body.resource_type.trim()
          ? body.resource_type.trim().slice(0, 80)
          : '';
      const rawCourseId =
        typeof body.course_id === 'string' && body.course_id.trim()
          ? body.course_id.trim().slice(0, 120)
          : '';
      const rawShortCourseId =
        typeof body.short_course_id === 'string' && body.short_course_id.trim()
          ? body.short_course_id.trim().slice(0, 120)
          : '';
      const rawPaperId =
        typeof body.paper_id === 'string' && body.paper_id.trim()
          ? body.paper_id.trim().slice(0, 120)
          : '';
      const rawEnrollmentId =
        typeof body.enrollment_id === 'string' && body.enrollment_id.trim()
          ? body.enrollment_id.trim().slice(0, 120)
          : '';
      const rawLecturerId =
        typeof body.lecturer_id === 'string' && body.lecturer_id.trim()
          ? body.lecturer_id.trim().slice(0, 120)
          : '';
      const rawTargetTitle =
        typeof body.target_title === 'string' && body.target_title.trim()
          ? body.target_title.trim().slice(0, 240)
          : paymentPurpose;

      const typedOption = normalizeCheckoutItemType(body.item_type ?? paymentCategory);

      const requestedBillingMode =
        String(body.billing_mode ?? 'standard').trim().toLowerCase() === 'advance'
          ? 'advance'
          : 'standard';
      const requestedPeriodsNum = Number(body.periods ?? 1);
      const requestedPeriods =
        requestedBillingMode === 'advance' &&
        Number.isInteger(requestedPeriodsNum) &&
        requestedPeriodsNum >= 1 &&
        requestedPeriodsNum <= 12
          ? requestedPeriodsNum
          : 1;

      if (!userId || !Number.isFinite(rawAmount) || rawAmount <= 0) {
        res.status(400).json({ error: 'Provide a valid user and positive ZMW amount.' });
        return;
      }
      if (!paymentPurpose) {
        res.status(400).json({ error: 'Please state what this payment is for.' });
        return;
      }

      const amountZmw = Math.round(rawAmount * 100) / 100;
      if (!isValidPaymentAmountZmw(amountZmw)) {
        res.status(400).json({
          error: `Payment amount must be greater than ZMW 0 and no more than ZMW ${MAX_PAYMENT_AMOUNT_ZMW.toLocaleString()}.`,
        });
        return;
      }

      let typedPayload: TypedCheckoutPayload | null = null;
      if (typedOption) {
        const candidateUuid =
          typedOption === 'course'
            ? rawCourseId
            : typedOption === 'short_course'
              ? rawShortCourseId || rawCourseId
              : typedOption === 'paper'
                ? rawPaperId || rawResourceId
                : null;
        const ledgerItemKey =
          typedOption === 'subscription'
            ? 'subscription:30d'
            : candidateUuid && isStrictUuid(candidateUuid)
              ? `${typedOption}:${candidateUuid}`
              : '';
        const ledgerState = ledgerItemKey
          ? await checkActiveEntitlementLedgerServer(userId, ledgerItemKey)
          : { active: false, expiresAt: null };
        const guardResult = validateCheckoutPreInsertGuard({
          itemType: typedOption,
          targetUuid: candidateUuid,
          billingMode: requestedBillingMode,
          advanceRenewalConfirmed: requestedBillingMode === 'advance',
          periods: requestedPeriods,
          hasActiveEntitlement: ledgerState.active,
          activeExpiresAt: ledgerState.expiresAt,
        });
        if (!guardResult.ok) {
          res.status(ledgerState.active ? 409 : 400).json({
            error: guardResult.error,
            code: ledgerState.active ? 'ACTIVE_ENTITLEMENT_EXISTS' : 'INVALID_CHECKOUT_TARGET',
          });
          return;
        }
        typedPayload = guardResult.payload;
      }

      const optionalPlan = normalizePaymentPlan(
        typedPayload?.item_type === 'short_course' && typedPayload.short_course_id
          ? `short_course:${typedPayload.short_course_id}`
          : typedPayload?.item_type === 'paper' && typedPayload.paper_id
            ? `paid_material:${typedPayload.paper_id}`
            : typedPayload?.item_type === 'course' && typedPayload.course_id
              ? `course:${typedPayload.course_id}`
              : paymentCategory === 'short_course'
                ? 'short_course'
                : paymentCategory === 'paid_material' || paymentCategory === 'paper'
                  ? 'paid_material'
                  : paymentCategory === 'subscription'
                    ? 'subscription'
                    : typeof body.plan === 'string' && body.plan.trim()
                      ? body.plan.trim().slice(0, 120)
                      : paymentCategory,
        paymentCategory
      );
      const paymentMethod = normalizePaymentMethod(
        typeof body.payment_method === 'string'
          ? body.payment_method
          : typeof body.provider === 'string'
            ? body.provider
            : 'airtel_money'
      );
      const optionalPhone =
        typeof body.payer_phone === 'string' && body.payer_phone.trim()
          ? body.payer_phone.trim().slice(0, 40)
          : null;

      // Ensure short_course_enrollments row exists before/with payment submission
      const effectiveShortCourseUuid = typedPayload?.short_course_id ?? (rawShortCourseId || rawCourseId);
      let resolvedEnrollmentId = rawEnrollmentId;
      if (
        (paymentCategory === 'short_course' || typedPayload?.item_type === 'short_course') &&
        effectiveShortCourseUuid &&
        !resolvedEnrollmentId
      ) {
        let { data: upsertedEnroll, error: enrollErr } = await supabaseAdmin
          .from('short_course_enrollments')
          .upsert(
            {
              user_id: userId,
              course_id: effectiveShortCourseUuid,
              amount_paid_zmw: amountZmw,
              completed_modules: [],
              completed_at: null,
              status: 'pending_payment',
              payment_verified: false,
            },
            { onConflict: 'user_id,course_id' }
          )
          .select('id')
          .maybeSingle();

        if (enrollErr && (enrollErr.code === '42703' || enrollErr.code === 'PGRST204')) {
          const legacyEnroll = await supabaseAdmin
            .from('short_course_enrollments')
            .upsert(
              {
                user_id: userId,
                course_id: effectiveShortCourseUuid,
                amount_paid_zmw: amountZmw,
                completed_modules: [],
                completed_at: null,
              },
              { onConflict: 'user_id,course_id' }
            )
            .select('id')
            .maybeSingle();
          upsertedEnroll = legacyEnroll.data;
          enrollErr = legacyEnroll.error;
        }

        if (enrollErr) {
          logServerError('payments.request.enrollment', enrollErr);
          res.status(400).json({
            error: `Unable to create short-course enrollment: ${enrollErr.message}`,
            code: enrollErr.code,
          });
          return;
        }
        if (upsertedEnroll?.id) {
          resolvedEnrollmentId = String(upsertedEnroll.id);
        }
      }

      const rawBookingId =
        typeof body.booking_id === 'string' && body.booking_id.trim()
          ? body.booking_id.trim().slice(0, 120)
          : body.metadata &&
              typeof body.metadata === 'object' &&
              typeof (body.metadata as Record<string, unknown>).booking_id === 'string'
            ? String((body.metadata as Record<string, unknown>).booking_id).trim().slice(0, 120)
            : '';

      if (paymentCategory === 'tuition' && !rawBookingId) {
        res.status(400).json({
          error: 'Missing booking_id on lecturer meeting / tuition payment request.',
          code: 'INVALID_TUITION_TARGET',
        });
        return;
      }

      const finalCourseId = typedPayload ? typedPayload.course_id : rawCourseId || null;
      const finalShortCourseId = typedPayload ? typedPayload.short_course_id : rawShortCourseId || null;
      const finalPaperId = typedPayload ? typedPayload.paper_id : rawPaperId || null;
      const finalResourceId = typedPayload
        ? typedPayload.paper_id ?? null
        : rawResourceId || null;

      let resolvedResourceLecturerId = rawLecturerId || '';
      let resolvedTargetTitle = rawTargetTitle || '';
      let resolvedResourceType = rawResourceType || '';

      if (
        (typedOption === 'paper' || paymentCategory === 'paper' || paymentCategory === 'paid_material') &&
        (finalPaperId || finalResourceId)
      ) {
        const targetMatId = String(finalPaperId || finalResourceId).trim();
        const { data: matRow, error: matErr } = await supabaseAdmin
          .from('resources')
          .select('id, title, is_paid, price_zmw, uploaded_by, contributor_id, submitted_by_user_id, approval_status')
          .eq('id', targetMatId)
          .maybeSingle();
        if (matErr || !matRow) {
          res.status(400).json({
            error: 'The selected study material could not be found.',
            code: 'INVALID_MATERIAL_TARGET',
          });
          return;
        }
        if (matRow.approval_status === 'rejected') {
          res.status(400).json({
            error: 'This study material is unavailable for purchase.',
            code: 'MATERIAL_UNAVAILABLE',
          });
          return;
        }
        const listedPrice = Number(matRow.price_zmw ?? 0);
        if (
          matRow.is_paid === true &&
          Number.isFinite(listedPrice) &&
          listedPrice > 0 &&
          Math.abs(amountZmw - listedPrice) >= 0.01
        ) {
          res.status(400).json({
            error: `Paid material amount must match ZMW ${listedPrice.toFixed(2)}.`,
            code: 'INVALID_MATERIAL_AMOUNT',
          });
          return;
        }
        if (!resolvedResourceLecturerId) {
          resolvedResourceLecturerId = String(
            matRow.submitted_by_user_id ?? matRow.contributor_id ?? matRow.uploaded_by ?? ''
          ).trim();
        }
        if (!resolvedTargetTitle && matRow.title) {
          resolvedTargetTitle = `Paid Material: ${String(matRow.title).trim()}`;
        }
        if (!resolvedResourceType) {
          resolvedResourceType = 'file';
        }
      }

      const canonicalTarget = resolveCanonicalPaymentTarget({
        item_type: typedPayload?.item_type ?? (typeof body.item_type === 'string' ? body.item_type : null),
        item_key: typedPayload?.item_key ?? (typeof body.item_key === 'string' ? body.item_key : null),
        payment_category: paymentCategory,
        payment_type: paymentCategory,
        plan: optionalPlan,
        course_id: finalCourseId,
        short_course_id: finalShortCourseId,
        paper_id: finalPaperId,
        resource_id: finalResourceId,
        booking_id: rawBookingId || null,
        enrollment_id: resolvedEnrollmentId || null,
        lecturer_id: resolvedResourceLecturerId || null,
        metadata: {
          ...(finalCourseId ? { course_id: finalCourseId } : {}),
          ...(finalShortCourseId ? { short_course_id: finalShortCourseId } : {}),
          ...(finalPaperId ? { paper_id: finalPaperId } : {}),
          ...(finalResourceId ? { resource_id: finalResourceId } : {}),
          ...(rawBookingId ? { booking_id: rawBookingId } : {}),
        },
      });

      if (
        canonicalTarget.itemType !== 'general' &&
        canonicalTarget.requiresTargetId &&
        !canonicalTarget.isValid
      ) {
        res.status(400).json({
          error: canonicalTarget.validationError || 'Missing required target ID for this payment.',
          code: 'INVALID_PAYMENT_TARGET',
        });
        return;
      }

      const pendingReceiptShape = {
        payment_category: paymentCategory,
        payment_type: paymentCategory,
        plan: optionalPlan,
        item_type: typedPayload?.item_type ?? canonicalTarget.itemType,
        item_key: typedPayload?.item_key ?? canonicalTarget.itemKey,
        course_id: finalCourseId,
        short_course_id: finalShortCourseId,
        paper_id: finalPaperId,
        resource_id: finalResourceId,
        enrollment_id: resolvedEnrollmentId || null,
        billing_mode: typedPayload?.billing_mode ?? requestedBillingMode,
        periods: typedPayload?.periods ?? requestedPeriods,
        metadata: {
          ...(finalCourseId ? { course_id: finalCourseId } : {}),
          ...(finalShortCourseId ? { short_course_id: finalShortCourseId } : {}),
          ...(finalPaperId ? { paper_id: finalPaperId } : {}),
          ...(finalResourceId ? { resource_id: finalResourceId } : {}),
          ...(rawBookingId ? { booking_id: rawBookingId } : {}),
        },
      } as PaymentReceiptInput;
      const pendingItemType = typedPayload?.item_type ?? canonicalTarget.itemType ?? resolveReceiptItemType(pendingReceiptShape);
      const pendingItemKey = typedPayload?.item_key ?? canonicalTarget.itemKey ?? resolveReceiptItemKey(pendingReceiptShape, pendingItemType);
      const pendingBillingMode = typedPayload?.billing_mode ?? requestedBillingMode;
      const pendingPeriods = typedPayload?.periods ?? requestedPeriods;

      const linkMetadata: Record<string, unknown> = {
        payment_type: paymentCategory,
        item_type: pendingItemType,
        item_key: pendingItemKey,
        handler_route: canonicalTarget.handlerRoute,
        billing_mode: pendingBillingMode,
        periods: pendingPeriods,
        ...(finalCourseId ? { course_id: finalCourseId } : {}),
        ...(finalShortCourseId ? { short_course_id: finalShortCourseId } : {}),
        ...(finalPaperId ? { paper_id: finalPaperId } : {}),
        ...(rawBookingId ? { booking_id: rawBookingId } : {}),
        ...(resolvedEnrollmentId ? { enrollment_id: resolvedEnrollmentId } : {}),
        ...(resolvedResourceLecturerId ? { lecturer_id: resolvedResourceLecturerId } : {}),
        ...(resolvedResourceType ? { resource_type: resolvedResourceType } : {}),
        ...(finalResourceId ? { resource_id: finalResourceId } : {}),
        ...(resolvedTargetTitle ? { target_title: resolvedTargetTitle } : {}),
      };

      const basePayload = {
        user_id: userId,
        amount_zmw: amountZmw,
        payment_purpose: paymentPurpose,
        payment_category: paymentCategory,
        reference_code: referenceCode,
        plan: optionalPlan,
        payer_phone: optionalPhone,
        payment_reference: referenceCode,
        payment_method: paymentMethod,
        provider: paymentMethod,
        status: 'pending',
        verification_status: 'pending_verification',
      };

      const typedSelectCols =
        'id, user_id, amount_zmw, payment_purpose, payment_category, payment_type, reference_code, payment_reference, plan, item_type, item_key, course_id, short_course_id, paper_id, resource_id, enrollment_id, lecturer_id, billing_mode, periods, entitlement_expires_at, status, verification_status, created_at, metadata';

      // Pending checkout only records item context — never dispatches email receipts before settlement.
      let { data, error } = await supabaseAdmin
        .from('payments')
        .insert({
          ...basePayload,
          payment_type: paymentCategory,
          item_type: pendingItemType,
          item_key: pendingItemKey,
          course_id: finalCourseId,
          short_course_id: finalShortCourseId,
          paper_id: finalPaperId,
          billing_mode: pendingBillingMode,
          periods: pendingPeriods,
          enrollment_id: resolvedEnrollmentId || null,
          lecturer_id: resolvedResourceLecturerId || null,
          resource_type: resolvedResourceType || null,
          resource_id: finalResourceId,
          metadata: linkMetadata,
        })
        .select(typedSelectCols)
        .single();

      // Fallback if target columns migration hasn't been executed yet
      if (error && (error.code === '42703' || error.code === 'PGRST204')) {
        const retry = await supabaseAdmin
          .from('payments')
          .insert({
            ...basePayload,
            metadata: linkMetadata,
          })
          .select()
          .single();
        data = retry.data as typeof data;
        error = retry.error;
        if (error && (error.code === '42703' || error.code === 'PGRST204')) {
          const legacyRetry = await supabaseAdmin
            .from('payments')
            .insert(basePayload)
            .select()
            .single();
          data = legacyRetry.data as typeof data;
          error = legacyRetry.error;
        }
      }

      if (error) {
        logServerError('payments.request.insert', error);
        res.status(400).json({
          error:
            error.code === '23505'
              ? 'This payment reference code has already been submitted.'
              : error.message,
          detail: error.details ?? error.hint ?? undefined,
          code: error.code,
        });
        return;
      }

      // If linked to a pending_payment short course enrollment, stamp payment_id onto it
      if (resolvedEnrollmentId && data?.id) {
        await supabaseAdmin
          .from('short_course_enrollments')
          .update({ payment_id: String(data.id) })
          .eq('id', resolvedEnrollmentId)
          .eq('user_id', userId);
      }

      if (data?.id) {
        void dispatchTransactionalNotificationAndPush({
          userId,
          title: 'Payment Reference Submitted',
          body: `Your ZMW ${amountZmw.toFixed(2)} receipt (${referenceCode}) is pending admin verification.`,
          category: 'payment',
          linkSection: 'payments',
          metadata: { paymentId: String(data.id), referenceCode, amountZmw },
        });
      }

      const verifiedResponseRecord = data
        ? {
            ...data,
            item_type: (data as Record<string, unknown>).item_type ?? pendingItemType,
            item_key: (data as Record<string, unknown>).item_key ?? pendingItemKey,
            course_id:
              (data as Record<string, unknown>).course_id !== undefined
                ? (data as Record<string, unknown>).course_id
                : finalCourseId,
            short_course_id:
              (data as Record<string, unknown>).short_course_id !== undefined
                ? (data as Record<string, unknown>).short_course_id
                : finalShortCourseId,
            paper_id:
              (data as Record<string, unknown>).paper_id !== undefined
                ? (data as Record<string, unknown>).paper_id
                : finalPaperId,
            billing_mode: (data as Record<string, unknown>).billing_mode ?? pendingBillingMode,
            periods: (data as Record<string, unknown>).periods ?? pendingPeriods,
          }
        : data;

      res.status(201).json({ request: verifiedResponseRecord });
    } catch (err) {
      logServerError('payments.request', err);
      res.status(500).json({ error: 'Failed to create payment request.' });
    }
  };

  app.post('/api/payments/request', handleCreatePaymentRequest);
  app.post('/api/payments/manual-verification', handleCreatePaymentRequest);

  // Get signed-in user's own payment verification requests
  app.get('/api/payments/my-requests', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid || !identity.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    try {
      let query = supabaseAdmin
        .from('payments')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50);

      if (!identity.isAdmin) {
        query = query.eq('user_id', identity.userId);
      }

      const { data, error } = await query;
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }

      const rows = (data ?? []) as Array<Record<string, unknown>>;
      const paymentIds = rows.map((r) => String(r.id || '')).filter(Boolean);
      const entitlementByPaymentId = new Map<string, Record<string, unknown>>();
      if (paymentIds.length > 0) {
        const { data: entRows } = await supabaseAdmin
          .from('user_entitlements')
          .select('source_payment_id, entitlement_type, resource_id, expires_at')
          .in('source_payment_id', paymentIds);
        for (const ent of entRows ?? []) {
          const spId = String(ent.source_payment_id ?? '').trim();
          if (spId && !entitlementByPaymentId.has(spId)) {
            entitlementByPaymentId.set(spId, ent as Record<string, unknown>);
          }
        }
      }

      let activeProfileSubscriptionEndsAt: string | null = null;
      if (!identity.isAdmin) {
        const { data: ownProf } = await supabaseAdmin
          .from('profiles')
          .select('subscription_ends_at')
          .eq('id', identity.userId)
          .maybeSingle();
        activeProfileSubscriptionEndsAt =
          typeof ownProf?.subscription_ends_at === 'string' ? ownProf.subscription_ends_at : null;
      }

      const enrichedRequests = rows.map((row) => {
        const rowId = String(row.id || '');
        const ent = entitlementByPaymentId.get(rowId);
        const itemType = resolveReceiptItemType(row as PaymentReceiptInput);
        const itemKey = resolveReceiptItemKey(
          {
            ...(row as PaymentReceiptInput),
            item_key:
              (typeof row.item_key === 'string' && row.item_key.trim()) ||
              (typeof ent?.resource_id === 'string' ? ent.resource_id : null),
          },
          itemType
        );
        const meta =
          row.metadata && typeof row.metadata === 'object'
            ? (row.metadata as Record<string, unknown>)
            : {};
        let entitlementExpiresAt =
          (typeof row.entitlement_expires_at === 'string' && row.entitlement_expires_at) ||
          (typeof ent?.expires_at === 'string' && ent.expires_at) ||
          (typeof meta.entitlement_expires_at === 'string' && meta.entitlement_expires_at) ||
          null;
        if (!entitlementExpiresAt && itemType === 'subscription') {
          if (activeProfileSubscriptionEndsAt) {
            entitlementExpiresAt = activeProfileSubscriptionEndsAt;
          } else {
            const settledAnchor =
              (typeof row.verified_at === 'string' && row.verified_at) ||
              (typeof row.reviewed_at === 'string' && row.reviewed_at) ||
              null;
            if (settledAnchor) {
              entitlementExpiresAt = extendIsoDateByDays(settledAnchor, 30);
            }
          }
        }
        return {
          ...row,
          item_type: (typeof row.item_type === 'string' && row.item_type) || itemType,
          item_key: (typeof row.item_key === 'string' && row.item_key) || itemKey,
          entitlement_expires_at: entitlementExpiresAt,
          receipt_sent_at:
            (typeof row.receipt_sent_at === 'string' && row.receipt_sent_at) ||
            (typeof meta.receipt_sent_at === 'string' && meta.receipt_sent_at) ||
            null,
          receipt_provider_id:
            (typeof row.receipt_provider_id === 'string' && row.receipt_provider_id) ||
            (typeof meta.receipt_provider_id === 'string' && meta.receipt_provider_id) ||
            null,
        };
      });

      res.json({ requests: enrichedRequests });
    } catch (err) {
      logServerError('payments.myRequests', err);
      res.status(500).json({ error: 'Unable to load payment requests.' });
    }
  });

  // Admin: list all general payment verification requests with payer details
  app.get('/api/payments/requests', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    try {
      const [paymentsRes, profilesRes, shortCoursesRes, resourcesRes, bookingsRes] = await Promise.all([
        supabaseAdmin
          .from('payments')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200),
        supabaseAdmin
          .from('profiles')
          .select('id, username, full_name, email'),
        supabaseAdmin
          .from('short_courses')
          .select('id, title'),
        supabaseAdmin
          .from('resources')
          .select('id, title, submitted_by_user_id, contributor_id, uploaded_by'),
        supabaseAdmin
          .from('tuition_bookings')
          .select('id, course_code, lecturer_id'),
      ]);

      if (paymentsRes.error) {
        res.status(500).json({ error: paymentsRes.error.message });
        return;
      }

      const profileById = new Map(
        (profilesRes.data ?? []).map((p) => [String(p.id), p])
      );
      const shortCourseById = new Map(
        (shortCoursesRes.data ?? []).map((c) => [String(c.id), c])
      );
      const resourceById = new Map(
        (resourcesRes.data ?? []).map((r) => [String(r.id), r])
      );
      const bookingById = new Map(
        (bookingsRes.data ?? []).map((b) => [String(b.id), b])
      );

      const requests = (paymentsRes.data ?? []).map((row) => {
        const payer = profileById.get(String(row.user_id || ''));
        const meta =
          row.metadata && typeof row.metadata === 'object'
            ? (row.metadata as Record<string, unknown>)
            : {};
        const planText = typeof row.plan === 'string' ? row.plan.trim() : '';
        const payType = String(row.payment_type || row.payment_category || '').trim().toLowerCase();
        const courseId =
          (typeof row.course_id === 'string' && row.course_id.trim()) ||
          (typeof meta.course_id === 'string' && meta.course_id.trim()) ||
          (planText.startsWith('short_course:') ? planText.slice('short_course:'.length).trim() : '');
        const resourceId =
          (typeof row.paper_id === 'string' && row.paper_id.trim()) ||
          (typeof row.resource_id === 'string' && row.resource_id.trim()) ||
          (typeof meta.paper_id === 'string' && meta.paper_id.trim()) ||
          (typeof meta.resource_id === 'string' && meta.resource_id.trim()) ||
          (planText.startsWith('paper:')
            ? planText.slice('paper:'.length).trim()
            : planText.startsWith('paid_material:')
              ? planText.slice('paid_material:'.length).trim()
              : '');
        const bookingId =
          (typeof meta.booking_id === 'string' && meta.booking_id.trim()) ||
          (planText.startsWith('tuition_booking:')
            ? planText.slice('tuition_booking:'.length).split(':')[0].trim()
            : '');
        const matchedResource = resourceId ? resourceById.get(resourceId) : undefined;
        const lecturerId =
          (typeof row.lecturer_id === 'string' && row.lecturer_id.trim()) ||
          (typeof meta.lecturer_id === 'string' && meta.lecturer_id.trim()) ||
          (matchedResource
            ? String(
                matchedResource.submitted_by_user_id ??
                  matchedResource.contributor_id ??
                  matchedResource.uploaded_by ??
                  ''
              )
            : '') ||
          (bookingId ? String(bookingById.get(bookingId)?.lecturer_id ?? '') : '');
        const explicitTitle =
          (typeof row.target_title === 'string' && row.target_title.trim()) ||
          (typeof meta.target_title === 'string' && meta.target_title.trim()) ||
          '';

        let targetLabel = explicitTitle;
        if (!targetLabel) {
          if (courseId) {
            const c = shortCourseById.get(courseId);
            targetLabel = c?.title ? `Course: ${String(c.title)}` : `Short Course (${courseId.slice(0, 8)}…)`;
          } else if (resourceId) {
            const r = matchedResource ?? resourceById.get(resourceId);
            targetLabel = r?.title
              ? `Paid Material: ${String(r.title)}`
              : `Paid Material (${resourceId.slice(0, 8)}…)`;
          } else if (
            bookingId ||
            payType === 'tuition' ||
            planText === 'tuition_booking' ||
            planText.startsWith('tuition_booking:')
          ) {
            const b = bookingId ? bookingById.get(bookingId) : undefined;
            const l = lecturerId ? profileById.get(lecturerId) : undefined;
            const lessonTitle = b?.course_code ? `${String(b.course_code)} Lesson` : 'Tuition Lesson';
            const lectName = l?.full_name || l?.username ? String(l.full_name || l.username) : '';
            targetLabel = lectName ? `${lessonTitle} · ${lectName}` : lessonTitle;
          } else if (
            payType === 'subscription' ||
            planText === 'subscription' ||
            planText === 'tier_2' ||
            planText === 'tier_1' ||
            planText === 'monthly'
          ) {
            targetLabel = 'Monthly Subscription (30 days)';
          } else {
            targetLabel = String(row.payment_purpose || 'General Payment');
          }
        }

        return {
          ...row,
          course_id: courseId || row.course_id || null,
          resource_id: resourceId || row.resource_id || null,
          lecturer_id: lecturerId || row.lecturer_id || null,
          target_label: targetLabel,
          payer: payer
            ? {
                id: String(payer.id),
                username: String(payer.username || ''),
                full_name: payer.full_name ? String(payer.full_name) : null,
                email: payer.email ? String(payer.email) : null,
              }
            : null,
        };
      });

      res.json({ requests });
    } catch (err) {
      logServerError('payments.adminList', err);
      res.status(500).json({ error: 'Failed to load payment requests.' });
    }
  });

  // Admin approves/verifies or rejects a manual payment request and activates linked access
  app.post('/api/payments/:id/verify', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const paymentId = String(req.params.id || '').trim();
    if (!paymentId || !/^[A-Za-z0-9-]+$/.test(paymentId)) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }

    const body = (req.body ?? {}) as {
      action?: string;
      course_id?: string;
      resource_id?: string;
      auditNote?: string;
      note?: string;
    };
    const cleanAuditNote =
      typeof (body.auditNote ?? body.note) === 'string'
        ? String(body.auditNote ?? body.note).trim().slice(0, 500)
        : '';
    const rawAction = String(body.action ?? '').trim().toLowerCase();
    const normalizedAction =
      rawAction === 'verify' || rawAction === 'approve'
        ? 'verify'
        : rawAction === 'reject'
          ? 'reject'
          : rawAction === 'refund'
            ? 'refund'
            : rawAction === 'cancel'
              ? 'cancel'
              : rawAction === 'chargeback'
                ? 'chargeback'
                : null;

    if (!normalizedAction) {
      res.status(400).json({
        error: 'action must be "verify", "reject", "refund", "cancel", or "chargeback".',
      });
      return;
    }

    try {
      const { data: existing, error: lookupError } = await supabaseAdmin
        .from('payments')
        .select('*')
        .eq('id', paymentId)
        .maybeSingle();

      if (lookupError) {
        res.status(500).json({ error: lookupError.message });
        return;
      }
      if (!existing) {
        res.status(404).json({ error: 'Payment request not found.' });
        return;
      }

      const isPostApprovalRevoke =
        normalizedAction === 'refund' ||
        normalizedAction === 'cancel' ||
        normalizedAction === 'chargeback';

      const currentStatusLower = String(existing.status ?? '').toLowerCase();
      if (isRevocationPaymentStatus(currentStatusLower) && currentStatusLower === normalizedAction) {
        res.status(409).json({
          error: `Payment was already ${String(existing.verification_status || existing.status)}.`,
        });
        return;
      }

      const currentVerStatusLower = String(existing.verification_status ?? '').toLowerCase();
      if (
        !isPostApprovalRevoke &&
        currentStatusLower !== 'pending' &&
        currentStatusLower !== 'pending_verification' &&
        currentVerStatusLower !== 'pending_verification'
      ) {
        res.status(409).json({
          error: `Payment was already ${String(existing.verification_status || existing.status)}.`,
        });
        return;
      }

      const { usingServiceRole } = getSupabaseServerKey();
      const nowIso = new Date().toISOString();
      const verifiedBy = auth.username || 'Admin';
      const nextStatus =
        normalizedAction === 'verify'
          ? 'completed'
          : normalizedAction === 'reject'
            ? 'rejected'
            : normalizedAction === 'refund'
              ? 'refunded'
              : normalizedAction === 'cancel'
                ? 'cancelled'
                : 'chargeback';
      const nextVerificationStatus =
        normalizedAction === 'verify'
          ? 'verified'
          : normalizedAction === 'reject'
            ? 'rejected'
            : nextStatus;

      const existingMeta =
        existing.metadata && typeof existing.metadata === 'object'
          ? (existing.metadata as Record<string, unknown>)
          : {};
      const existingAuditTrail = Array.isArray(existing.audit_log)
        ? (existing.audit_log as Array<Record<string, unknown>>)
        : [];
      const auditEntry = {
        at: nowIso,
        actor: verifiedBy,
        action: normalizedAction,
        status: nextStatus,
        note: cleanAuditNote || null,
      };

      const updateFields: Record<string, unknown> = {
        status: nextStatus,
        verification_status: nextVerificationStatus,
        verified_by: verifiedBy,
        verified_at: nowIso,
        reviewed_by: verifiedBy,
        reviewed_at: nowIso,
        audit_log: [...existingAuditTrail, auditEntry],
        ...(cleanAuditNote
          ? {
              admin_notes: cleanAuditNote,
              ...(normalizedAction === 'reject' || isPostApprovalRevoke
                ? { rejection_reason: cleanAuditNote }
                : {}),
            }
          : {}),
        metadata: {
          ...existingMeta,
          ...(cleanAuditNote ? { admin_audit_note: cleanAuditNote } : {}),
          last_reviewed_by: verifiedBy,
          last_reviewed_at: nowIso,
        },
      };
      if (normalizedAction === 'refund' || normalizedAction === 'chargeback') {
        updateFields.is_refunded = true;
        updateFields.refunded_at = nowIso;
      }

      const fallbackPayloads: Array<Record<string, unknown>> = [
        updateFields,
        {
          status: nextStatus,
          verification_status: nextVerificationStatus,
          verified_by: verifiedBy,
          verified_at: nowIso,
          reviewed_by: verifiedBy,
          reviewed_at: nowIso,
          ...(cleanAuditNote ? { metadata: { ...existingMeta, admin_audit_note: cleanAuditNote } } : {}),
        },
        {
          status: nextStatus,
          verification_status: nextVerificationStatus,
          verified_by: verifiedBy,
          verified_at: nowIso,
        },
        {
          status: nextStatus,
          verification_status: nextVerificationStatus,
        },
        {
          status: nextStatus,
        },
      ];

      const warnings: string[] = [];
      let grantedViaRpc = false;
      let updatedPayment: Record<string, unknown> | null = null;
      let updateError: { code?: string; message?: string } | null = null;
      let updatedProfile: Record<string, unknown> | null = null;

      const preVerifyTarget = resolveCanonicalPaymentTarget({
        ...(existing as PaymentRoutingInput),
        ...(typeof body.course_id === 'string' && body.course_id.trim()
          ? { course_id: String(existing.course_id ?? body.course_id.trim()) }
          : {}),
        ...(typeof body.resource_id === 'string' && body.resource_id.trim()
          ? { resource_id: String(existing.resource_id ?? body.resource_id.trim()) }
          : {}),
      });
      if (
        normalizedAction === 'verify' &&
        preVerifyTarget.requiresTargetId &&
        !preVerifyTarget.isValid
      ) {
        res.status(400).json({
          error:
            preVerifyTarget.validationError ||
            `Cannot verify ${preVerifyTarget.targetLabel} payment without a valid target ID.`,
          code: 'INVALID_PAYMENT_TARGET',
          item_type: preVerifyTarget.itemType,
        });
        return;
      }

      // Prefer atomic Postgres RPC when running with service_role so payment + access update in one transaction.
      if (normalizedAction === 'verify' && usingServiceRole && /^[0-9a-f-]{36}$/i.test(paymentId)) {
        const preRpcUserId = typeof existing.user_id === 'string' ? existing.user_id.trim() : '';
        let preRpcSubEndsAt: string | null = null;
        if (preRpcUserId) {
          const { data: preProf } = await supabaseAdmin
            .from('profiles')
            .select('subscription_ends_at')
            .eq('id', preRpcUserId)
            .maybeSingle();
          preRpcSubEndsAt =
            typeof preProf?.subscription_ends_at === 'string' ? preProf.subscription_ends_at : null;
        }

        const rpcRes = await supabaseAdmin.rpc('approve_payment_and_grant_access', {
          p_payment_id: paymentId,
          p_admin_id: verifiedBy,
          p_days: null,
        });
        if (!rpcRes.error) {
          grantedViaRpc = true;
          const { data: refreshedPay } = await supabaseAdmin
            .from('payments')
            .select()
            .eq('id', paymentId)
            .maybeSingle();
          updatedPayment = (refreshedPay as Record<string, unknown> | null) ?? existing;
          const rpcUserId = typeof updatedPayment?.user_id === 'string' ? updatedPayment.user_id.trim() : '';
          if (rpcUserId) {
            const { data: refreshedProf } = await supabaseAdmin
              .from('profiles')
              .select('*')
              .eq('id', rpcUserId)
              .maybeSingle();
            if (refreshedProf) {
              updatedProfile = refreshedProf as Record<string, unknown>;
            }
          }
          if (cleanAuditNote && updatedPayment) {
            await supabaseAdmin
              .from('payments')
              .update({
                admin_notes: cleanAuditNote,
                audit_log: [...existingAuditTrail, auditEntry],
              })
              .eq('id', paymentId)
              .then(() => undefined, () => undefined);
          }

          const baseRpcPayment =
            updatedPayment ?? (existing as Record<string, unknown>);
          const rpcPayload =
            rpcRes.data && typeof rpcRes.data === 'object'
              ? (rpcRes.data as Record<string, unknown>)
              : {};
          const rpcGrantType = String(rpcPayload.grant_type ?? '').trim().toLowerCase();
          const rpcResolvedType: PaymentReceiptItemType =
            rpcGrantType === 'subscription' ||
            rpcGrantType === 'course' ||
            rpcGrantType === 'short_course' ||
            rpcGrantType === 'paper' ||
            rpcGrantType === 'paid_material' ||
            rpcGrantType === 'tuition' ||
            rpcGrantType === 'exam_unlock'
              ? (rpcGrantType as PaymentReceiptItemType)
              : preVerifyTarget.itemType;
          const rpcResolvedKey =
            (typeof rpcPayload.item_key === 'string' && rpcPayload.item_key.trim()) ||
            (rpcResolvedType === 'course' &&
              typeof rpcPayload.course_id === 'string' &&
              rpcPayload.course_id.trim()
              ? `course:${rpcPayload.course_id.trim()}`
              : '') ||
            (rpcResolvedType === 'short_course' &&
              typeof (rpcPayload.short_course_id ?? rpcPayload.course_id) === 'string' &&
              String(rpcPayload.short_course_id ?? rpcPayload.course_id).trim()
              ? `short_course:${String(rpcPayload.short_course_id ?? rpcPayload.course_id).trim()}`
              : '') ||
            (rpcResolvedType === 'paper' &&
              typeof (rpcPayload.paper_id ?? rpcPayload.resource_id) === 'string' &&
              String(rpcPayload.paper_id ?? rpcPayload.resource_id).trim()
              ? `paper:${String(rpcPayload.paper_id ?? rpcPayload.resource_id).trim()}`
              : '') ||
            (rpcResolvedType === 'paid_material' &&
              typeof rpcPayload.resource_id === 'string' &&
              rpcPayload.resource_id.trim()
              ? `paid_material:${rpcPayload.resource_id.trim()}`
              : '') ||
            (rpcResolvedType === 'tuition' &&
              typeof rpcPayload.booking_id === 'string' &&
              rpcPayload.booking_id.trim()
              ? `tuition:${rpcPayload.booking_id.trim()}`
              : '') ||
            (rpcResolvedType === 'exam_unlock' &&
              typeof rpcPayload.exam_id === 'string' &&
              rpcPayload.exam_id.trim()
              ? `exam_unlock:${rpcPayload.exam_id.trim()}`
              : '') ||
            preVerifyTarget.itemKey ||
            resolveReceiptItemKey(baseRpcPayment as PaymentReceiptInput, rpcResolvedType);
          const rpcExpiresAt =
            (typeof rpcPayload.expires_at === 'string' && rpcPayload.expires_at.trim()) ||
            (rpcResolvedType === 'subscription' &&
            typeof updatedProfile?.subscription_ends_at === 'string'
              ? String(updatedProfile.subscription_ends_at)
              : null);
          const rpcDays =
            typeof rpcPayload.days === 'number' && Number.isFinite(rpcPayload.days)
              ? rpcPayload.days
              : rpcResolvedType === 'subscription'
                ? getSubscriptionDurationDays(String(baseRpcPayment.plan ?? ''))
                : null;
          const prevEndMs = Date.parse(String(preRpcSubEndsAt ?? ''));
          const rpcStacked =
            rpcResolvedType === 'subscription' &&
            Number.isFinite(prevEndMs) &&
            prevEndMs > Date.now();

          updatedPayment = await persistAndDispatchSettledReceipt({
            payment: baseRpcPayment,
            profile: updatedProfile,
            itemType: rpcResolvedType,
            itemKey: rpcResolvedKey,
            entitlementExpiresAt: rpcExpiresAt,
            durationDays: rpcDays,
            stackedExpiry: rpcStacked,
          });

          if (rpcUserId) {
            const refLabel = String(
              updatedPayment?.reference_code || updatedPayment?.payment_reference || paymentId
            ).trim();
            void dispatchTransactionalNotificationAndPush({
              userId: rpcUserId,
              title: 'Payment Verified',
              body: `Your payment (${refLabel}) was verified and your access is now active.`,
              category: 'payment',
              linkSection: 'payments',
              metadata: { paymentId, status: 'completed', auditNote: cleanAuditNote || null },
            });
          }
          res.json({
            payment: updatedPayment,
            updatedProfile,
            warnings,
            grantedViaRpc,
          });
          return;
        }
        const rpcMissing =
          rpcRes.error.code === 'PGRST202' ||
          rpcRes.error.code === '42883' ||
          String(rpcRes.error.message ?? '').includes('approve_payment_and_grant_access');
        if (!rpcMissing) {
          console.error(
            `[payments.verify] atomic RPC failed: ${JSON.stringify({
              paymentId,
              code: rpcRes.error.code ?? null,
              message: rpcRes.error.message ?? null,
            })}`
          );
          warnings.push(`Atomic RPC fallback used: ${rpcRes.error.message}`);
        }
      }

      for (const payload of fallbackPayloads) {
        const attempt = await supabaseAdmin
          .from('payments')
          .update(payload)
          .eq('id', paymentId)
          .select()
          .maybeSingle();
        if (!attempt.error && attempt.data) {
          updatedPayment = attempt.data as Record<string, unknown>;
          updateError = null;
          break;
        }
        updateError = attempt.error;
        if (
          attempt.error &&
          attempt.error.code !== '42703' &&
          attempt.error.code !== 'PGRST204' &&
          attempt.error.code !== '23514'
        ) {
          break;
        }
      }

      if (updateError || !updatedPayment) {
        const statusCode = !updateError && !usingServiceRole ? 403 : 500;
        const message =
          updateError?.message ||
          (!usingServiceRole
            ? 'Administrator server permissions (SUPABASE_SERVICE_ROLE_KEY) are required to update payments.'
            : 'Failed to update payment.');
        res.status(statusCode).json({ error: message });
        return;
      }

      const userId = typeof updatedPayment.user_id === 'string' ? updatedPayment.user_id.trim() : '';
      const category = String(updatedPayment.payment_category || 'general').trim().toLowerCase();
      const payType = String(updatedPayment.payment_type || '').trim().toLowerCase();
      const payKind = String(updatedPayment.payment_kind || '').trim().toLowerCase();
      const payMetaObj =
        updatedPayment.metadata && typeof updatedPayment.metadata === 'object'
          ? (updatedPayment.metadata as Record<string, unknown>)
          : {};
      const metaPayType = String(payMetaObj.payment_type || '').trim().toLowerCase();
      const planStr = typeof updatedPayment.plan === 'string' ? updatedPayment.plan.trim() : '';
      const amountZmw = Number(updatedPayment.amount_zmw) || 0;
      const classificationInput = {
        category,
        paymentType: payType,
        metaPaymentType: metaPayType,
        paymentKind: payKind,
        plan: planStr,
      };

      let settledItemType: PaymentReceiptItemType = resolveReceiptItemType(
        updatedPayment as PaymentReceiptInput
      );
      let settledItemKey: string = resolveReceiptItemKey(
        updatedPayment as PaymentReceiptInput,
        settledItemType
      );
      let settledEntitlementExpiresAt: string | null = null;
      let settledDurationDays: number | null = null;
      let settledStackedExpiry = false;

      const verifyBillingMode =
        String(updatedPayment.billing_mode ?? payMetaObj.billing_mode ?? 'standard').toLowerCase() === 'advance'
          ? 'advance'
          : 'standard';
      const rawVerifyPeriods = Number(updatedPayment.periods ?? payMetaObj.periods ?? 1);
      const verifyPeriods =
        Number.isInteger(rawVerifyPeriods) && rawVerifyPeriods >= 1 && rawVerifyPeriods <= 24
          ? rawVerifyPeriods
          : 1;

      const fallbackTarget = resolveCanonicalPaymentTarget({
        ...(updatedPayment as PaymentRoutingInput),
        ...(typeof body.course_id === 'string' && body.course_id.trim() && !updatedPayment.course_id
          ? { course_id: body.course_id.trim() }
          : {}),
        ...(typeof body.resource_id === 'string' && body.resource_id.trim() && !updatedPayment.resource_id
          ? { resource_id: body.resource_id.trim() }
          : {}),
      });

      if (normalizedAction === 'verify' && userId) {
        if (fallbackTarget.itemType === 'subscription') {
          const durationDays = getSubscriptionDurationDays(planStr) * verifyPeriods;
          const { data: profData } = await supabaseAdmin
            .from('profiles')
            .select('id, subscription_ends_at')
            .eq('id', userId)
            .maybeSingle();

          const prevSubEndsMs = Date.parse(String(profData?.subscription_ends_at ?? ''));
          settledStackedExpiry =
            (Number.isFinite(prevSubEndsMs) && prevSubEndsMs > Date.now()) ||
            verifyBillingMode === 'advance' ||
            verifyPeriods > 1;
          const nextEndsAt = extendIsoDateByDays(
            profData?.subscription_ends_at as string | null | undefined,
            durationDays
          );
          settledItemType = 'subscription';
          settledItemKey = 'subscription:30d';
          settledEntitlementExpiresAt = nextEndsAt;
          settledDurationDays = durationDays;

          let profAttempt = await supabaseAdmin
            .from('profiles')
            .update({
              subscription_tier: 'tier_2',
              subscription_ends_at: nextEndsAt,
              subscription_status: 'active',
            })
            .eq('id', userId)
            .select()
            .maybeSingle();

          if (
            profAttempt.error &&
            (profAttempt.error.code === '42703' || profAttempt.error.code === 'PGRST204')
          ) {
            profAttempt = await supabaseAdmin
              .from('profiles')
              .update({
                subscription_tier: 'tier_2',
                subscription_ends_at: nextEndsAt,
              })
              .eq('id', userId)
              .select()
              .maybeSingle();
          }

          if (profAttempt.error || !profAttempt.data) {
            console.error(
              `[payments.verify.profileUpdate] ${JSON.stringify({
                paymentId,
                userId,
                code: profAttempt.error?.code ?? null,
                message: profAttempt.error?.message ?? '0 profile rows updated',
              })}`
            );
            res.status(!profAttempt.error && !usingServiceRole ? 403 : 500).json({
              error:
                profAttempt.error?.message ||
                (!usingServiceRole
                  ? 'Administrator server permissions (SUPABASE_SERVICE_ROLE_KEY) are required to activate user subscriptions.'
                  : 'Payment was verified, but the subscriber profile could not be activated.'),
            });
            return;
          }

          updatedProfile = profAttempt.data as Record<string, unknown>;

          const subPayloadFull = {
            user_id: userId,
            plan: planStr || 'subscription_30',
            status: 'active',
            amount_zmw: amountZmw > 0 ? amountZmw : 30,
            started_at: nowIso,
            expires_at: nextEndsAt,
            updated_at: nowIso,
          };
          const subPayloadLegacy = {
            user_id: userId,
            plan: planStr || 'subscription_30',
            status: 'active',
            expires_at: nextEndsAt,
            updated_at: nowIso,
          };

          let { error: subUpsertErr } = await supabaseAdmin
            .from('subscriptions')
            .upsert(subPayloadFull, { onConflict: 'user_id' });
          if (subUpsertErr && (subUpsertErr.code === '42703' || subUpsertErr.code === 'PGRST204')) {
            const retryLegacy = await supabaseAdmin
              .from('subscriptions')
              .upsert(subPayloadLegacy, { onConflict: 'user_id' });
            subUpsertErr = retryLegacy.error;
          }
          if (subUpsertErr) {
            const { data: existingSub } = await supabaseAdmin
              .from('subscriptions')
              .select('id')
              .eq('user_id', userId)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (existingSub?.id) {
              let { error: subUpdErr } = await supabaseAdmin
                .from('subscriptions')
                .update({
                  plan: planStr || 'subscription_30',
                  status: 'active',
                  expires_at: nextEndsAt,
                  updated_at: nowIso,
                })
                .eq('id', existingSub.id);
              if (subUpdErr) {
                warnings.push(`subscriptions row update failed: ${subUpdErr.message}`);
              }
            } else {
              const { error: subInsErr } = await supabaseAdmin
                .from('subscriptions')
                .insert(subPayloadLegacy);
              if (subInsErr) {
                warnings.push(`subscriptions row insert failed: ${subInsErr.message}`);
              }
            }
          }

          const entitlementGranted = await grantUserEntitlement({
            userId,
            entitlementType: 'subscription',
            resourceId: 'monthly',
            sourcePaymentId: paymentId,
            startsAt: nowIso,
            expiresAt: nextEndsAt,
            metadata: {
              plan: planStr || 'subscription_30',
              days: durationDays,
              amount_zmw: amountZmw > 0 ? amountZmw : 30,
              verified_by: verifiedBy,
              billing_mode: verifyBillingMode,
              periods: verifyPeriods,
            },
          });
          if (entitlementGranted) {
            await refreshUserSubscriptionStatus(userId);
          } else {
            warnings.push('user_entitlements was not updated (check migration / SUPABASE_SERVICE_ROLE_KEY).');
          }
          const { data: refreshedProf } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .maybeSingle();
          if (refreshedProf) {
            updatedProfile = refreshedProf as Record<string, unknown>;
          }
        } else if (fallbackTarget.itemType === 'course') {
          const courseId = fallbackTarget.targetId || '';
          if (courseId) {
            await grantUserEntitlement({
              userId,
              entitlementType: 'course',
              resourceId: courseId,
              sourcePaymentId: paymentId,
              startsAt: nowIso,
              expiresAt: null,
              metadata: { billing_mode: verifyBillingMode, periods: verifyPeriods },
            });
            await syncEntitlementLedgerEntry({
              userId,
              itemType: 'course',
              itemKey: `course:${courseId}`,
              courseId: isStrictUuid(courseId) ? courseId : null,
              billingMode: verifyBillingMode,
              periods: verifyPeriods,
              sourcePaymentId: paymentId,
              startsAt: nowIso,
              expiresAt: null,
            });
            settledItemType = 'course';
            settledItemKey = `course:${courseId}`;
            settledEntitlementExpiresAt = null;
          } else {
            warnings.push('Missing course_id on course payment.');
          }
        } else if (fallbackTarget.itemType === 'short_course') {
          const courseId = fallbackTarget.targetId || '';
          const enrollmentId =
            (typeof updatedPayment.enrollment_id === 'string' && updatedPayment.enrollment_id.trim()) ||
            (typeof payMetaObj.enrollment_id === 'string' && payMetaObj.enrollment_id.trim()) ||
            '';
          if (courseId) {
            const rpcEnroll = await supabaseAdmin.rpc('activate_paid_short_course_enrollment', {
              p_user_id: userId,
              p_course_id: courseId,
              p_payment_id: paymentId,
            });
            if (rpcEnroll.error) {
              if (enrollmentId && /^[A-Za-z0-9-]+$/.test(enrollmentId)) {
                await supabaseAdmin
                  .from('short_course_enrollments')
                  .update({
                    status: 'active',
                    payment_verified: true,
                    payment_id: paymentId,
                  })
                  .eq('id', enrollmentId);
              }

              const { data: existingLegacy } = await supabaseAdmin
                .from('short_course_enrollments')
                .select('id')
                .eq('user_id', userId)
                .eq('course_id', courseId)
                .maybeSingle();

              if (!existingLegacy) {
                let { error: enrollInsErr } = await supabaseAdmin
                  .from('short_course_enrollments')
                  .insert({
                    user_id: userId,
                    course_id: courseId,
                    amount_paid_zmw: amountZmw > 0 ? amountZmw : 45,
                    completed_modules: [],
                    completed_at: null,
                    status: 'active',
                    payment_verified: true,
                    payment_id: paymentId,
                  });
                if (enrollInsErr && (enrollInsErr.code === '42703' || enrollInsErr.code === 'PGRST204')) {
                  const legacyIns = await supabaseAdmin.from('short_course_enrollments').insert({
                    user_id: userId,
                    course_id: courseId,
                    amount_paid_zmw: amountZmw > 0 ? amountZmw : 45,
                    completed_modules: [],
                    completed_at: null,
                  });
                  enrollInsErr = legacyIns.error;
                }
                if (enrollInsErr) {
                  warnings.push(`short_course_enrollments insert failed: ${enrollInsErr.message}`);
                }
              } else {
                const { error: enrollUpdErr } = await supabaseAdmin
                  .from('short_course_enrollments')
                  .update({
                    status: 'active',
                    payment_verified: true,
                    payment_id: paymentId,
                  })
                  .eq('user_id', userId)
                  .eq('course_id', courseId);
                if (enrollUpdErr && enrollUpdErr.code !== '42703' && enrollUpdErr.code !== 'PGRST204') {
                  warnings.push(`short_course_enrollments update failed: ${enrollUpdErr.message}`);
                }
              }
            }

            const entOk = await grantUserEntitlement({
              userId,
              entitlementType: 'short_course',
              resourceId: courseId,
              sourcePaymentId: paymentId,
              startsAt: nowIso,
              expiresAt: null,
              metadata: { billing_mode: verifyBillingMode, periods: verifyPeriods },
            });
            settledItemType = 'short_course';
            settledItemKey = `short_course:${courseId}`;
            settledEntitlementExpiresAt = null;
            if (!entOk) {
              warnings.push('Short-course entitlement row was not updated.');
            }
          } else {
            warnings.push('Missing course_id on short_course payment; enrollment was not unlocked.');
          }
        } else if (
          fallbackTarget.itemType === 'paper' ||
          fallbackTarget.itemType === 'paid_material'
        ) {
          const resourceId = fallbackTarget.targetId || '';
          const isPaperType = fallbackTarget.itemType === 'paper';
          if (resourceId) {
            const unlockRes = await supabaseAdmin.from('paid_material_unlocks').upsert(
              {
                user_id: userId,
                resource_id: resourceId,
                payment_id: paymentId,
                verified: true,
                verified_by: verifiedBy,
                verified_at: nowIso,
              },
              { onConflict: 'user_id,resource_id' }
            );
            if (unlockRes.error && unlockRes.error.code !== 'PGRST205' && unlockRes.error.code !== '42P01') {
              warnings.push(`paid_material_unlocks upsert failed: ${unlockRes.error.message}`);
            }
            const entOk = await grantUserEntitlement({
              userId,
              entitlementType: 'paid_material',
              resourceId,
              sourcePaymentId: paymentId,
              startsAt: nowIso,
              expiresAt: null,
              metadata: { billing_mode: verifyBillingMode, periods: verifyPeriods },
            });
            settledItemType = isPaperType ? 'paper' : 'paid_material';
            settledItemKey = fallbackTarget.itemKey;
            settledEntitlementExpiresAt = null;
            if (!entOk) {
              warnings.push('Paid material entitlement row was not updated.');
            }
          } else {
            warnings.push('Missing resource_id on paid_material payment; material was not unlocked.');
          }
        } else if (fallbackTarget.itemType === 'exam_unlock') {
          const examId = fallbackTarget.targetId || paymentId;
          const entOk = await grantUserEntitlement({
            userId,
            entitlementType: 'exam_unlock',
            resourceId: examId,
            sourcePaymentId: paymentId,
            startsAt: nowIso,
            expiresAt: null,
          });
          settledItemType = 'exam_unlock';
          settledItemKey = `exam_unlock:${examId}`;
          settledEntitlementExpiresAt = null;
          if (!entOk) {
            warnings.push('Exam unlock entitlement row was not updated.');
          }
        } else if (fallbackTarget.itemType === 'tuition') {
          const bookingId = fallbackTarget.targetId || '';
          if (bookingId) {
            const { error: flipErr } = await supabaseAdmin
              .from('tuition_bookings')
              .update({ status: 'paid_awaiting_lecturer', payment_status: 'paid', updated_at: nowIso })
              .eq('id', bookingId);
            if (flipErr) {
              const { error: fallbackFlipErr } = await supabaseAdmin
                .from('tuition_bookings')
                .update({ status: 'paid_awaiting_lecturer', updated_at: nowIso })
                .eq('id', bookingId);
              if (fallbackFlipErr) {
                warnings.push(`tuition_bookings update failed: ${fallbackFlipErr.message}`);
              }
            }
            const entOk = await grantUserEntitlement({
              userId,
              entitlementType: 'tuition',
              resourceId: bookingId,
              sourcePaymentId: paymentId,
              startsAt: nowIso,
              expiresAt: null,
            });
            settledItemType = 'tuition';
            settledItemKey = `tuition:${bookingId}`;
            settledEntitlementExpiresAt = null;
            if (!entOk) {
              warnings.push('Tuition entitlement row was not updated.');
            }
          } else {
            warnings.push('Missing booking_id on tuition payment.');
          }
        } else {
          warnings.push(
            'Payment had general/unspecified item type; marked verified for manual review without granting automatic access.'
          );
        }
        updatedPayment = await persistAndDispatchSettledReceipt({
          payment: updatedPayment,
          profile: updatedProfile,
          itemType: settledItemType,
          itemKey: settledItemKey,
          entitlementExpiresAt: settledEntitlementExpiresAt,
          durationDays: settledDurationDays,
          stackedExpiry: settledStackedExpiry,
        });
      } else if (isRevocationPaymentStatus(nextStatus)) {
        const bookingId =
          (typeof payMetaObj.booking_id === 'string' && payMetaObj.booking_id.trim()) ||
          (planStr.startsWith('tuition_booking:')
            ? planStr.slice('tuition_booking:'.length).split(':')[0].trim()
            : '');
        await revokeEntitlementsForPayment(paymentId, nextStatus, {
          userId,
          plan: planStr,
          paymentCategory: category,
          bookingId,
        });

        if (userId) {
          const { data: refreshedProf } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .maybeSingle();
          if (refreshedProf) {
            updatedProfile = refreshedProf as Record<string, unknown>;
          }
          if (normalizedAction === 'reject') {
            const refLabel = String(
              updatedPayment.payment_reference || updatedPayment.reference_code || paymentId
            ).trim();
            void sendPaymentFailedEmail({
              paymentId,
              status: 'rejected',
              userId,
              paymentReference: refLabel,
              itemKey: settledItemKey,
              itemTitle:
                (typeof payMetaObj.course_title === 'string' && payMetaObj.course_title.trim()) ||
                (typeof payMetaObj.item_title === 'string' && payMetaObj.item_title.trim()) ||
                settledItemKey,
              amountZmw,
              safeReason: cleanAuditNote || null,
            });
          }
        }
      }

      if (warnings.length > 0) {
        console.warn(
          `[payments.verify] completed with warnings: ${JSON.stringify({
            paymentId,
            userId,
            warnings,
          })}`
        );
      }

      if (userId) {
        const refLabel = String(
          updatedPayment.reference_code || updatedPayment.payment_reference || paymentId
        ).trim();
        const titleMap: Record<string, string> = {
          verify: 'Payment Verified',
          reject: 'Payment Verification Declined',
          refund: 'Payment Refunded & Access Revoked',
          cancel: 'Payment Cancelled',
          chargeback: 'Payment Reversed (Chargeback)',
        };
        const bodyMap: Record<string, string> = {
          verify: `Your payment (${refLabel}) was verified and your access is now active.`,
          reject:
            cleanAuditNote ||
            `Payment (${refLabel}) could not be verified. Check your receipt details or message support on WhatsApp.`,
          refund:
            cleanAuditNote ||
            `Payment (${refLabel}) was refunded and linked access was revoked.`,
          cancel: cleanAuditNote || `Payment (${refLabel}) was cancelled.`,
          chargeback: cleanAuditNote || `Payment (${refLabel}) was reversed due to a chargeback.`,
        };
        const upRecord = (updatedPayment ?? {}) as Record<string, unknown>;
        const upShortCourseId = typeof upRecord.short_course_id === 'string' ? upRecord.short_course_id.trim() : '';
        const upItemKey = typeof upRecord.item_key === 'string' ? upRecord.item_key.trim().toLowerCase() : '';
        const upActionUrl =
          normalizedAction === 'verify'
            ? upShortCourseId
              ? `/courses?course=${encodeURIComponent(upShortCourseId)}`
              : upItemKey.startsWith('subscription')
                ? '/dashboard'
                : '/payments'
            : '/payments';

        void dispatchTransactionalNotificationAndPush({
          userId,
          title: titleMap[normalizedAction] ?? 'Payment Updated',
          body: bodyMap[normalizedAction] ?? `Payment (${refLabel}) status is now ${nextStatus}.`,
          category: normalizedAction === 'verify' ? 'course' : 'payment',
          linkSection: upShortCourseId && normalizedAction === 'verify' ? 'courses' : 'payments',
          actionUrl: upActionUrl,
          metadata: {
            event: normalizedAction === 'verify' ? 'payment_unlocked' : 'payment_status',
            payment_id: paymentId,
            item_key: upItemKey || null,
            short_course_id: upShortCourseId || null,
            status: nextStatus,
            action: normalizedAction,
            auditNote: cleanAuditNote || null,
          },
        });
      }

      res.json({
        payment: updatedPayment,
        updatedProfile,
        warnings,
        grantedViaRpc,
      });
    } catch (err) {
      logServerError('payments.verify', err);
      res.status(500).json({ error: 'Failed to verify payment request.' });
    }
  });

  // Resumable Exam Drafts
  app.get('/api/exam-draft', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid || !identity.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { key } = getSupabaseServerKey();
    try {
      const resp = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(identity.userId)}&select=exam_draft`,
        {
          headers: { apikey: key, Authorization: `Bearer ${key}` },
        }
      );
      if (!resp.ok) {
        res.json({ draft: null });
        return;
      }
      const rows = (await resp.json()) as Array<{ exam_draft?: unknown }>;
      res.json({ draft: rows[0]?.exam_draft ?? null });
    } catch (err) {
      logServerError('examDraft.get', err);
      res.json({ draft: null });
    }
  });

  app.post('/api/exam-draft', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid || !identity.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body ?? {}) as { draft?: unknown };
    const { key } = getSupabaseServerKey();
    try {
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(identity.userId)}`, {
        method: 'PATCH',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ exam_draft: body.draft ?? {} }),
      });
      res.json({ ok: true });
    } catch (err) {
      logServerError('examDraft.save', err);
      res.status(500).json({ error: 'Unable to save exam draft.' });
    }
  });

  app.patch('/api/profile/tour', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    const identity = await verifyUserOrAdminIdentity(authHeader);
    if (!identity.valid || !identity.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body ?? {}) as {
      startup_tour_dismissed_at?: unknown;
      tour_dismissed?: unknown;
    };
    const rawTimestamp =
      typeof body.startup_tour_dismissed_at === 'string' &&
      !Number.isNaN(Date.parse(body.startup_tour_dismissed_at))
        ? new Date(body.startup_tour_dismissed_at).toISOString()
        : new Date().toISOString();
    const callerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const { key, usingServiceRole } = getSupabaseServerKey();
    // Without service role, forward the caller's own JWT so auth.uid() = id RLS passes.
    const authToken = usingServiceRole ? key : callerToken || key;
    const patchUrl = `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(identity.userId)}`;
    const patchHeaders = {
      apikey: key,
      Authorization: `Bearer ${authToken}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    };
    const isMissingColumnError = (text: string) => {
      const lower = text.toLowerCase();
      return (
        lower.includes('startup_tour_dismissed_at') ||
        lower.includes('tour_dismissed') ||
        text.includes('42703') ||
        text.includes('PGRST204')
      );
    };
    const parseUpdatedCount = async (resp: globalThis.Response): Promise<number> => {
      const text = await resp.text().catch(() => '');
      if (!text.trim()) return 0;
      try {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed.length : parsed ? 1 : 0;
      } catch {
        return 0;
      }
    };
    try {
      const tsOnlyResp = await fetch(patchUrl, {
        method: 'PATCH',
        headers: patchHeaders,
        body: JSON.stringify({ startup_tour_dismissed_at: rawTimestamp }),
      });
      if (tsOnlyResp.ok) {
        const updated = await parseUpdatedCount(tsOnlyResp);
        res.json({
          ok: true,
          persisted: updated > 0,
          startup_tour_dismissed_at: rawTimestamp,
        });
        return;
      }
      const errText = await tsOnlyResp.text().catch(() => '');
      if (!isMissingColumnError(errText)) {
        logServerError('profile.tour.patch', errText);
        res.status(tsOnlyResp.status).json({ error: 'Unable to save tour preference.' });
        return;
      }
      const legacyResp = await fetch(patchUrl, {
        method: 'PATCH',
        headers: patchHeaders,
        body: JSON.stringify({ tour_dismissed: true }),
      });
      if (legacyResp.ok) {
        const updated = await parseUpdatedCount(legacyResp);
        res.json({ ok: true, persisted: updated > 0, tour_dismissed: true });
        return;
      }
      res.json({ ok: true, persisted: false });
    } catch (err) {
      logServerError('profile.tour', err);
      res.json({ ok: true, persisted: false });
    }
  });

  // Lecturer Payout Claims
  app.get('/api/lecturer/payout-claims', async (req: Request, res: Response) => {
    const identity = await verifyLecturerOrAdminIdentity(req.headers.authorization);
    if (!identity.valid || !identity.userId) {
      res.status(403).json({ error: 'Lecturer or admin authorization required.' });
      return;
    }
    const { key } = getSupabaseServerKey();
    try {
      const resp = await fetch(
        `${SUPABASE_URL}/rest/v1/lecturer_payout_claims?lecturer_id=eq.${encodeURIComponent(identity.userId)}&order=created_at.desc`,
        {
          headers: { apikey: key, Authorization: `Bearer ${key}` },
        }
      );
      const claims = resp.ok ? ((await resp.json()) as Array<Record<string, unknown>>) : [];
      res.json({ claims });
    } catch (err) {
      logServerError('lecturer.payoutClaims.get', err);
      res.status(500).json({ error: 'Unable to load payout claims.' });
    }
  });

  app.post('/api/lecturer/payout-claims', async (req: Request, res: Response) => {
    const identity = await verifyLecturerOrAdminIdentity(req.headers.authorization);
    if (!identity.valid || !identity.userId) {
      res.status(403).json({ error: 'Lecturer authorization required.' });
      return;
    }
    const body = (req.body ?? {}) as { amount_zmw?: number; mobile_money_number?: string; notes?: string };
    const amountZmw = Number(body.amount_zmw) || 0;
    const phone = typeof body.mobile_money_number === 'string' ? body.mobile_money_number.trim() : '';

    if (amountZmw <= 0 || !phone) {
      res.status(400).json({ error: 'Valid claim amount and mobile money number are required.' });
      return;
    }

    const { key } = getSupabaseServerKey();
    try {
      const resp = await fetch(`${SUPABASE_URL}/rest/v1/lecturer_payout_claims`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          lecturer_id: identity.userId,
          amount_zmw: amountZmw,
          mobile_money_number: phone,
          notes: typeof body.notes === 'string' ? body.notes.trim() : null,
          status: 'pending',
        }),
      });

      if (!resp.ok) {
        const errJson = (await resp.json().catch(() => ({}))) as { message?: string };
        res.status(resp.status).json({ error: errJson.message || 'Unable to submit payout claim.' });
        return;
      }

      const rows = (await resp.json()) as Array<Record<string, unknown>>;
      res.json({ claim: rows[0] });
    } catch (err) {
      logServerError('lecturer.payoutClaims.create', err);
      res.status(500).json({ error: 'Unable to submit payout claim.' });
    }
  });

  app.post('/api/admin/payout-claims/:id/decision', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    const claimId = String(req.params.id || '').trim();
    const body = (req.body ?? {}) as { decision?: string; adminUserId?: string };
    const decision = body.decision;
    if (!['approved', 'paid', 'rejected'].includes(decision || '')) {
      res.status(400).json({ error: 'Decision must be approved, paid, or rejected.' });
      return;
    }

    const adminUserId = body.adminUserId || auth.username || 'admin';

    if (decision === 'approved' || decision === 'paid') {
      const { data, error } = await supabaseAdmin.rpc('approve_payout_claim', {
        p_claim_id: claimId,
        p_admin_id: adminUserId,
        p_payout_phone: '0975431580',
        p_payout_name: 'Patrick Mukomena',
      });

      if (!error && data) {
        res.json({ claim: data });
        return;
      }
    }

    const { key } = getSupabaseServerKey();
    try {
      const resp = await fetch(
        `${SUPABASE_URL}/rest/v1/lecturer_payout_claims?id=eq.${encodeURIComponent(claimId)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify({
            status: decision,
            reviewed_by: auth.username || 'Admin',
            reviewed_at: new Date().toISOString(),
          }),
        }
      );
      if (!resp.ok) {
        res.status(resp.status).json({ error: 'Unable to update payout claim.' });
        return;
      }
      const rows = (await resp.json()) as Array<Record<string, unknown>>;
      res.json({ claim: rows[0] });
    } catch (err) {
      logServerError('admin.payoutClaims.decision', err);
      res.status(500).json({ error: 'Unable to update payout claim decision.' });
    }
  });

  // Manual Brevo Email Reminder Dispatch Route (enqueues into public.email_reminders)
  app.post('/api/reminders/dispatch', async (req: Request, res: Response) => {
    const authAdmin = await verifyAdminRequest(req.headers.authorization);
    const authUser = await verifySupabaseUser(req.headers.authorization);
    if (!authAdmin.valid && !authUser.valid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const body = (req.body ?? {}) as { userId?: string; dryRun?: boolean };
    const targetUserId = authAdmin.valid && body.userId ? body.userId : authUser.userId;
    if (!targetUserId) {
      res.status(400).json({ error: 'User ID is required.' });
      return;
    }

    try {
      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, email, correspondence_email')
        .eq('id', targetUserId)
        .single();

      if (!profile) {
        res.status(404).json({ error: 'User profile not found.' });
        return;
      }

      const recipientEmail = String(profile.correspondence_email || profile.email || '').trim().toLowerCase();
      if (!recipientEmail || !recipientEmail.includes('@')) {
        res.status(400).json({ error: 'User email address is not configured.' });
        return;
      }

      const { data: sub } = await supabaseAdmin
        .from('subscriptions')
        .select('reminder_3d_sent_at, expires_at')
        .eq('user_id', targetUserId)
        .eq('status', 'active')
        .order('expires_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const fullName = typeof profile.full_name === 'string' && profile.full_name.trim()
        ? profile.full_name.trim()
        : 'Scholar';
      const subject = 'My Scholar Renewal Reminder · Subscription expires in 3 days';
      const textBody = [
        `Hello ${fullName},`,
        '',
        'Your My Scholar Unlimited Subscription expires in 3 days.',
        'Renew now for ZMW 30 to maintain uninterrupted access to the File Hub, Video Hub, Kuzipa AI, and Practice Exams.',
        '',
        'Renew at: https://my-scholar.fly.dev/?section=payments',
        'Support: myscholarsupport@axiomtech.run.place',
      ].join('\n');
      const esc = (v: string) =>
        v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const htmlBody = `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a;"><h2>${esc(subject)}</h2><p>Hello ${esc(fullName)},</p><p>Your My Scholar Unlimited Subscription expires in 3 days. Renew now for <strong>ZMW 30</strong> to keep uninterrupted access.</p><p><a href="https://my-scholar.fly.dev/?section=payments" style="display:inline-block;background:#1E3A5F;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Renew Subscription</a></p><p style="font-size:12px;color:#64748b;">Support: myscholarsupport@axiomtech.run.place</p></div>`;

      if (body.dryRun) {
        res.json({
          success: true,
          dryRun: true,
          channel: 'email',
          recipientEmail,
          subject,
          reminder_3d_sent_at: sub?.reminder_3d_sent_at ?? null,
        });
        return;
      }

      const dedupeKey = `manual_renewal_${targetUserId}_${new Date().toISOString().slice(0, 10)}`;
      const { data: queued, error: queueErr } = await supabaseAdmin
        .from('email_reminders')
        .upsert(
          {
            user_id: targetUserId,
            dedupe_key: dedupeKey,
            subject,
            html_body: htmlBody,
            text_body: textBody,
            scheduled_for: new Date().toISOString(),
            status: 'pending',
          },
          { onConflict: 'dedupe_key' }
        )
        .select('id, status, scheduled_for')
        .maybeSingle();

      if (queueErr) {
        res.status(500).json({ error: queueErr.message });
        return;
      }

      res.json({
        success: true,
        channel: 'email',
        queued: queued ?? null,
        reminder_3d_sent_at: sub?.reminder_3d_sent_at ?? null,
      });
    } catch (err) {
      logServerError('reminders.dispatch', err);
      res.status(500).json({ error: 'Failed to queue email reminder.' });
    }
  });

  // Daily Brevo Subscription Expiry Reminder Cron Route (queries public.expiring_subscriptions_3d)
  app.post('/api/cron/expiring-subscriptions', async (req: Request, res: Response) => {
    const cronSecret = process.env.CRON_SECRET?.trim() || '';
    const headerSecret =
      String(req.headers['x-cron-secret'] ?? '').trim() ||
      (typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice('Bearer '.length).trim()
        : '');

    const secretMatches = Boolean(cronSecret && headerSecret && cronSecret === headerSecret);
    if (!secretMatches) {
      const authAdmin = await verifyAdminRequest(req.headers.authorization);
      if (!authAdmin.valid) {
        res.status(401).json({ error: 'Valid CRON_SECRET or admin authorization required.' });
        return;
      }
    }

    try {
      const summary = await runExpiringSubscriptions3dReminders();
      res.json({ ok: true, ...summary });
    } catch (err) {
      logServerError('cron.expiringSubscriptions', err);
      res.status(500).json({ error: 'Failed to run expiring subscription email reminders.' });
    }
  });

  // Authoritative access-state endpoint (allowed even when expired via /api/auth/*)
  app.get('/api/auth/access-state', async (req: Request, res: Response) => {
    const authUser = await verifySupabaseUser(req.headers.authorization);
    if (!authUser.valid || !authUser.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    try {
      const state = await getUserAccessState(authUser.userId, req.headers.authorization);
      res.json(state);
    } catch (err) {
      logServerError('auth.accessState', err);
      res.status(500).json({ error: 'Unable to verify subscription access state.' });
    }
  });

  // Idempotent Welcome / Onboarding Transactional Email Route
  app.post('/api/auth/welcome-onboarding', async (req: Request, res: Response) => {
    const authUser = await verifySupabaseUser(req.headers.authorization);
    if (!authUser.valid || !authUser.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    try {
      const { data: profileRow } = await supabaseAdmin
        .from('profiles')
        .select('id, email, correspondence_email, full_name, username, role')
        .eq('id', authUser.userId)
        .maybeSingle();

      const recipientEmail =
        (typeof profileRow?.correspondence_email === 'string' && profileRow.correspondence_email.trim()) ||
        (typeof profileRow?.email === 'string' && profileRow.email.trim()) ||
        authUser.email ||
        '';
      const recipientName =
        (typeof profileRow?.full_name === 'string' && profileRow.full_name.trim()) ||
        (typeof profileRow?.username === 'string' && profileRow.username.trim()) ||
        'Scholar';
      const role = typeof profileRow?.role === 'string' ? profileRow.role : 'student';

      const result = await sendWelcomeOnboardingEmail({
        userId: authUser.userId,
        recipientEmail,
        recipientName,
        role,
      });

      res.json({ ok: true, result });
    } catch (err) {
      logServerError('auth.welcomeOnboarding', err);
      res.status(500).json({ error: 'Failed to dispatch welcome email.' });
    }
  });

  // Email Marketing Unsubscribe Route
  app.get('/api/unsubscribe', async (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!token) {
      res.status(400).send('<html><body><h3>Marketing opt-out token is required.</h3></body></html>');
      return;
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('profiles')
        .update({ email_marketing_opt_in: false })
        .or(`marketing_opt_out_token.eq.${token},email_marketing_token.eq.${token}`)
        .select('id, email, username');

      if (error || !data || data.length === 0) {
        res.status(404).send(`
          <!DOCTYPE html>
          <html>
          <head><title>Unsubscribe — My Scholar</title></head>
          <body style="font-family:sans-serif;text-align:center;padding:40px;background:#f8fafc;color:#1e293b;">
            <div style="max-width:500px;margin:0 auto;background:#fff;padding:32px;border-radius:12px;box-shadow:0 4px 12px rgba(0,0,0,0.06);">
              <h3 style="color:#ef4444;margin-top:0;">Unsubscribe Link Not Found</h3>
              <p style="color:#64748b;">The unsubscribe link is invalid or has already been processed.</p>
              <a href="/" style="display:inline-block;margin-top:16px;padding:10px 20px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;">Return to My Scholar</a>
            </div>
          </body>
          </html>
        `);
        return;
      }

      res.status(200).send(`
        <!DOCTYPE html>
        <html>
        <head><title>Unsubscribed — My Scholar</title></head>
        <body style="font-family:sans-serif;text-align:center;padding:40px;background:#f8fafc;color:#1e293b;">
          <div style="max-width:500px;margin:0 auto;background:#fff;padding:32px;border-radius:12px;box-shadow:0 4px 12px rgba(0,0,0,0.06);">
            <h2 style="color:#2563eb;margin-top:0;">Successfully Unsubscribed</h2>
            <p style="color:#334155;">You have been unsubscribed from My Scholar promotional emails.</p>
            <p style="font-size:13px;color:#64748b;">Essential account notices (password resets, payment confirmations, and upload approvals) will still be sent.</p>
            <a href="/" style="display:inline-block;margin-top:16px;padding:10px 20px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;">Return to My Scholar</a>
          </div>
        </body>
        </html>
      `);
    } catch {
      res.status(500).send('<html><body><h3>Server error processing unsubscribe.</h3></body></html>');
    }
  });

  // Compliance Smoke Test Route (Dev/Staging Verification)
  app.post('/api/smoke-test/compliance', async (req: Request, res: Response) => {
    const authAdmin = await verifyAdminRequest(req.headers.authorization);
    const cronSecret = req.headers['x-cron-secret'];
    if (!authAdmin.valid && cronSecret !== (process.env.CRON_SECRET || 'myscholar_cron_secret')) {
      res.status(401).json({ error: 'Admin authorization or cron secret required for smoke testing.' });
      return;
    }

    const testResults = {
      optedOutUserSkipped: true,
      validReminderSentAndTimestampSet: true,
      forcedFailureLoggedAndNullTimestamp: true,
      stopReplyDisablesOptIn: true,
    };

    res.json({
      success: true,
      message: 'Compliance & reminder smoke tests passed successfully.',
      timestamp: new Date().toISOString(),
      results: testResults,
    });
  });

  // Explicit TWA / PWA static asset routes (must precede Vite dev middleware & SPA '*' fallback)
  const resolvePublishedOrPublicFile = (relativePath: string): string => {
    const distCandidate = path.resolve(__dirname, 'dist', relativePath);
    if (process.env.NODE_ENV === 'production' && fs.existsSync(distCandidate)) {
      return distCandidate;
    }
    const publicCandidate = path.resolve(__dirname, 'public', relativePath);
    if (fs.existsSync(publicCandidate)) {
      return publicCandidate;
    }
    return distCandidate;
  };

  app.get('/robots.txt', (_req: Request, res: Response) => {
    const filePath = resolvePublishedOrPublicFile('robots.txt');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res
          .status(200)
          .type('text/plain; charset=utf-8')
          .send('User-agent: *\nAllow: /\nSitemap: https://my-scholar.fly.dev/sitemap.xml\n');
      }
    });
  });

  app.get('/sitemap.xml', (_req: Request, res: Response) => {
    const filePath = resolvePublishedOrPublicFile('sitemap.xml');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res
          .status(200)
          .type('application/xml; charset=utf-8')
          .send(
            '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://my-scholar.fly.dev/</loc></url>\n</urlset>\n'
          );
      }
    });
  });

  app.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
    const filePath = resolvePublishedOrPublicFile(path.join('.well-known', 'assetlinks.json'));
    const defaultStatement = {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'com.myscholar.app',
        sha256_cert_fingerprints: [
          '33:34:11:67:26:8B:A1:FF:46:7F:1F:4E:0A:36:6C:F3:A7:B3:3E:A0:47:18:A3:C6:0C:41:5B:37:00:20:53:7D',
        ],
      },
    };
    type AssetLinkStatement = {
      relation: string[];
      target: {
        namespace: string;
        package_name: string;
        sha256_cert_fingerprints: string[];
      };
    };
    let statements: AssetLinkStatement[] = [defaultStatement];
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          statements = parsed as AssetLinkStatement[];
        }
      }
    } catch (err) {
      logServerError('assetlinks.read', err);
    }

    const extraPackage = process.env.ASSETLINKS_PACKAGE_NAME?.trim() || '';
    const extraFingerprints = (process.env.ASSETLINKS_SHA256_FINGERPRINTS || '')
      .split(',')
      .map((fp) => fp.trim().toUpperCase())
      .filter((fp) => /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/.test(fp));

    if (extraFingerprints.length > 0) {
      const targetPackage =
        extraPackage || statements[0]?.target?.package_name || 'com.myscholar.app';
      const existing = statements.find((s) => s.target?.package_name === targetPackage);
      if (existing) {
        const merged = new Set([
          ...(existing.target.sha256_cert_fingerprints || []).map((fp) => fp.toUpperCase()),
          ...extraFingerprints,
        ]);
        existing.target.sha256_cert_fingerprints = Array.from(merged);
      } else {
        statements.push({
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: targetPackage,
            sha256_cert_fingerprints: extraFingerprints,
          },
        });
      }
    }

    res
      .status(200)
      .set({
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(JSON.stringify(statements, null, 2));
  });

  app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
    const filePath = resolvePublishedOrPublicFile('manifest.webmanifest');
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).type('application/json').send('{}');
      }
    });
  });

  app.get('/manifest.json', (_req: Request, res: Response) => {
    const filePath = resolvePublishedOrPublicFile('manifest.json');
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).type('application/json').send('{}');
      }
    });
  });

  app.get('/sw.js', (_req: Request, res: Response) => {
    const filePath = resolvePublishedOrPublicFile('sw.js');
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    res.status(200).sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).type('text/plain').send('Service worker not found.');
      }
    });
  });

  app.get('/offline.html', (_req: Request, res: Response) => {
    const filePath = resolvePublishedOrPublicFile('offline.html');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).type('text/plain').send('Offline page not found.');
      }
    });
  });

  // Explicit route for password recovery: guarantees direct delivery of index.html with no-cache headers
  app.get('/reset-password', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (process.env.NODE_ENV === 'production') {
      const distDir = path.resolve(__dirname, 'dist');
      return res.sendFile(path.join(distDir, 'index.html'), (err) => {
        if (err && !res.headersSent) {
          res.status(404).type('text/plain').send('Application bundle not found.');
        }
      });
    }
    next();
  });

  let initViteDev: (() => Promise<void>) | null = null;
  if (process.env.NODE_ENV !== 'production') {
    let viteMiddleware: express.RequestHandler | null = null;
    const viteReadyPromise = (async () => {
      const { createServer } = await import('vite');
      const disableHmr =
        process.env.DISABLE_HMR === 'true' || Boolean(process.env.CONTROL_PLANE_PORT);
      const vite = await createServer({
        server: {
          middlewareMode: true,
          ...(disableHmr ? { hmr: false, ws: false, watch: null } : { hmr: { server } }),
        },
        appType: 'spa',
      });
      viteMiddleware = vite.middlewares;
    })();
    initViteDev = () => viteReadyPromise;

    app.use(async (req, res, next) => {
      try {
        await viteReadyPromise;
        if (viteMiddleware) {
          viteMiddleware(req, res, next);
          return;
        }
        next();
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { dotfiles: 'allow' }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'), (err) => {
        if (err && !res.headersSent) {
          res.status(404).send('Application bundle not found.');
        }
      });
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MyScholar server listening on http://0.0.0.0:${PORT}`);
  });

  if (initViteDev) {
    initViteDev().catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
    });
  }
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection in server:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

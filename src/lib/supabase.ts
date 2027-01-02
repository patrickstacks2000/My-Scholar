import { createClient } from '@supabase/supabase-js';
import {
  buildLecturerCredentialPath,
  buildScholarStoragePath,
  MAX_VIDEO_FILE_SIZE_BYTES,
  normalizeCourseEntries,
  normalizeUsername,
  toSyntheticEmail,
  type ApprovalStatus,
  type HubType,
  type Institution,
  type OriginScope,
  type Profile,
  type ProfileCourseEntry,
  type Program,
  type Resource,
  type ResourceAttachment,
  type ResourceSourceType,
  type UserRole,
} from '../utils/academic';
import { enrichWithCatalogMetadata } from '../utils/shortCourseCatalog25.ts';
import {
  getPlanOption,
  type GeneralPaymentRequest,
  type PaymentCategory,
  type PaymentMethodId,
  type SubscriptionPlanId,
} from '../utils/subscription';
import {
  isStrictUuid,
  type CheckoutBillingMode,
  type TypedCheckoutItemType,
} from '../utils/paymentCheckout';
import {
  getSubscriptionDurationDays,
  isSubscriptionPaymentRecord,
  isValidPaymentAmountZmw,
  MAX_PAYMENT_AMOUNT_ZMW,
  normalizePaymentMethod,
  normalizePaymentPlan,
} from '../utils/paymentConstraints';
import {
  deriveUserAccessState,
  getActiveEntitlements,
  isPaidSubscriptionTier,
  normalizeUserAccessState,
  type UserAccessState,
  type UserEntitlement,
} from '../utils/entitlements';
import {
  buildAccountDeletionMailtoUrl,
  setStoredMarketingOptIn,
} from '../utils/legalDocs';
import {
  derivePeerRelationshipStatus,
  formatStorageUploadError,
  isNonAdminDirectoryProfile,
  isRlsStorageError,
  isVideoUploadFile,
  normalizeStorageObjectPath,
  resolveBucketForUpload,
  resolveUploadContentType,
  type PeerRelationshipStatus,
  type StorageBucketName,
} from '../utils/fileTypes';
import type {
  CommissionLedgerEntry,
  LecturerCourse,
  SessionMode,
  TuitionBooking,
} from '../utils/tuition';
import type {
  AdminCommissionLedgerRow,
  RawAdminFinancialTransaction,
} from '../utils/adminFinance';
import {
  sanitizeAndValidatePracticeExam,
  sanitizeAndValidateQuizlet,
  type ExamDifficulty,
  type PracticeAttempt,
  type PracticeExam,
  type Quizlet,
  type ShortAnswerAiFeedback,
} from '../utils/examFolder';
import {
  buildEmailReminderHtml,
  buildEmailReminderSubject,
  type ExamCountdown,
  type ReminderChannel,
  type ReminderQueueItem,
  type ReminderType,
  type WeeklyStudyTopic,
} from '../utils/studyCalendar';
import type {
  ShortCourse,
  ShortCourseEnrollment,
  ShortCourseInstructorType,
  ShortCourseModule,
  ShortCourseSlide,
} from '../utils/shortCourses';
import type {
  SocialComment,
  SocialPost,
  StudyGroup,
  StudyGroupMember,
  PostType,
} from '../utils/social';
import {
  AiServiceError,
  KUZIPA_TIMEOUT_MS,
  sanitizeStudentFacingAiError,
  type GeminiErrorCode,
} from '../utils/geminiRetry';
import type { GoogleSearchHubContext, GroundingSource } from '../utils/grounding';
import { findDuplicateUploadMatch } from '../utils/uploadDedupe';
import { exportStoredThreadsForUser } from '../utils/kuzipaThreads';
import {
  isNetworkFetchError,
  resilientFetch,
  sanitizeHttpErrorMessage,
  toFriendlyFetchError,
} from '../utils/resilientFetch';
import {
  cachedAsync,
  invalidateClientCache,
} from '../utils/clientCache';

import {
  getAuthRedirectUrl,
  mapAuthErrorToUserMessage,
  NON_ENUMERATING_SIGNUP_COLLISION_MESSAGE,
  normalizeEmail,
  normalizePhoneToE164,
} from '../utils/credentialNormalization';

const ENV_SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL?.trim() || '';
const ENV_SUPABASE_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  '';

const SUPABASE_URL = ENV_SUPABASE_URL || 'https://vppnkktmckbnjehzpnbq.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  ENV_SUPABASE_KEY || 'sb_publishable_H6276gzvVlT9h9usoyk4sA_iv4weIPd';

if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
  console.warn('[Supabase Config] Missing Supabase URL or public key.');
}

export function logSupabaseError(
  table: string,
  action: string,
  error:
    | { status?: number | null; message?: string; code?: string; details?: string; hint?: string }
    | null
    | undefined
): void {
  console.error('[Supabase Error]', {
    table,
    action,
    status: error?.status ?? null,
    code: error?.code ?? null,
    message: error?.message ?? 'Unknown error',
    details: error?.details ?? null,
    hint: error?.hint ?? null,
  });
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYNTHETIC_ADMIN_PROFILE_ID = '00000000-0000-4000-8000-000000000001';

export function isValidUuid(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return UUID_PATTERN.test(trimmed);
}

export function isQueryableUserUuid(value: unknown): value is string {
  if (!isValidUuid(value)) return false;
  return value.trim().toLowerCase() !== SYNTHETIC_ADMIN_PROFILE_ID;
}

export function sanitizeFilterIds(
  values: ReadonlyArray<unknown>,
  options?: { uuidOnly?: boolean }
): string[] {
  const seen = new Set<string>();
  const uuidOnly = options?.uuidOnly === true;
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'undefined' || trimmed === 'null') continue;
    if (uuidOnly && !isValidUuid(trimmed)) continue;
    seen.add(trimmed);
  }
  return Array.from(seen);
}

let cachedAccessToken: string | null = null;
let cachedAccessTokenExpiresAtMs = 0;

export function syncCachedSessionToken(
  session: { access_token?: string | null; expires_at?: number | null } | null | undefined
): void {
  if (!session?.access_token) {
    cachedAccessToken = null;
    cachedAccessTokenExpiresAtMs = 0;
    return;
  }
  cachedAccessToken = session.access_token;
  cachedAccessTokenExpiresAtMs =
    typeof session.expires_at === 'number' && Number.isFinite(session.expires_at)
      ? session.expires_at * 1000
      : Date.now() + 50 * 60_000;
}

function sessionHasOversizedMetadata(session: {
  access_token?: string | null;
  user?: { user_metadata?: Record<string, unknown> | null } | null;
} | null | undefined): boolean {
  if (!session?.access_token) return false;
  if (session.access_token.length > 6000) return true;
  const meta = session.user?.user_metadata;
  if (!meta || typeof meta !== 'object') return false;
  try {
    const serialized = JSON.stringify(meta);
    if (serialized.length > 2200) return true;
    const lect = meta.lecturer_verification;
    if (lect && typeof lect === 'object') {
      return Object.values(lect as Record<string, unknown>).some(
        (v) => typeof v === 'string' && v.trim().startsWith('data:')
      );
    }
  } catch {
    return true;
  }
  return false;
}

const inflightSessionCompactions = new Map<string, Promise<unknown>>();

/**
 * Heals any session whose Supabase JWT grew large due to legacy user_metadata
 * (e.g. inline base64 avatar) before subsequent requests hit Cloud Run header limits (HTTP 413).
 */
export async function ensureCompactSession<
  T extends {
    access_token: string;
    refresh_token?: string;
    expires_at?: number;
    user?: { id?: string; email?: string | null; user_metadata?: Record<string, unknown> | null } | null;
  },
>(session: T | null | undefined): Promise<T | null> {
  if (!session) return null;
  if (!sessionHasOversizedMetadata(session)) {
    syncCachedSessionToken(session);
    return session;
  }

  const dedupeKey = `${session.user?.id || 'anon'}:${session.access_token.length}`;
  const existingPromise = inflightSessionCompactions.get(dedupeKey) as Promise<T | null> | undefined;
  if (existingPromise) {
    return existingPromise;
  }

  const task = (async (): Promise<T | null> => {
    try {
      const res = await resilientFetch(
        '/api/auth/compact-metadata',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accessToken: session.access_token,
            refreshToken: session.refresh_token || '',
          }),
        },
        { retries: 1, timeoutMs: 12_000 }
      );
      if (res.ok) {
        const payload = (await res.json()) as {
          session?: {
            access_token?: string;
            refresh_token?: string;
            expires_at?: number;
            user?: T['user'];
          } | null;
        };
        if (payload.session?.access_token && payload.session?.refresh_token) {
          await supabase.auth
            .setSession({
              access_token: payload.session.access_token,
              refresh_token: payload.session.refresh_token,
            })
            .catch(() => undefined);
          const nextSession = {
            ...session,
            ...payload.session,
          } as T;
          syncCachedSessionToken(nextSession);
          return nextSession;
        }
      }
    } catch {
      // Fall through cleanly
    }

    syncCachedSessionToken(session);
    return session;
  })();

  inflightSessionCompactions.set(dedupeKey, task);
  try {
    return await task;
  } finally {
    inflightSessionCompactions.delete(dedupeKey);
  }
}

async function resilientSupabaseFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const urlStr =
    typeof input === 'string'
      ? input
      : input instanceof Request
        ? input.url
        : input.toString();

  const isStorageUpload =
    urlStr.includes('/storage/v1/object') &&
    String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase() !== 'GET';
  const directTimeoutMs = isStorageUpload ? 45_000 : 7_000;
  const proxyTimeoutMs = isStorageUpload ? 45_000 : 15_000;

  try {
    return await resilientFetch(input, init, {
      retries: 0,
      timeoutMs: directTimeoutMs,
    });
  } catch (err) {
    if (
      typeof window !== 'undefined' &&
      isNetworkFetchError(err) &&
      urlStr.startsWith(SUPABASE_URL)
    ) {
      const proxyPath = `/api/sb${urlStr.slice(SUPABASE_URL.length)}`;
      if (input instanceof Request) {
        const method = input.method || 'GET';
        const hasBody = method !== 'GET' && method !== 'HEAD';
        const bodyBuf = hasBody ? await input.clone().arrayBuffer() : undefined;
        return await resilientFetch(
          proxyPath,
          {
            method,
            headers: input.headers,
            body: bodyBuf && bodyBuf.byteLength > 0 ? bodyBuf : undefined,
          },
          { retries: 1, retryDelayMs: 250, timeoutMs: proxyTimeoutMs }
        );
      }
      return await resilientFetch(proxyPath, init, {
        retries: 1,
        retryDelayMs: 250,
        timeoutMs: proxyTimeoutMs,
      });
    }
    throw err;
  }
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  global: {
    fetch: resilientSupabaseFetch,
  },
});

export async function lookupEmailByUsername(username: string): Promise<string | null> {
  const cleanUsername = normalizeUsername(username);
  if (!cleanUsername) return null;

  let rpcErrorMessage: string | null = null;
  try {
    const { data, error } = await supabase.rpc('get_email_by_username', {
      p_username: cleanUsername,
    });

    if (!error) {
      return typeof data === 'string' && data.trim() ? data.trim().toLowerCase() : null;
    }
    rpcErrorMessage = error.message || '';
  } catch (err) {
    rpcErrorMessage = err instanceof Error ? err.message : String(err);
  }

  // Same-origin fallback if direct RPC failed due to missing grant (401/403) or network/ISP issues
  try {
    const fallbackRes = await resilientFetch('/api/auth/resolve-username', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: cleanUsername }),
    });
    if (fallbackRes.ok) {
      const payload = (await fallbackRes.json()) as { email?: string | null };
      return typeof payload.email === 'string' && payload.email.trim()
        ? payload.email.trim().toLowerCase()
        : null;
    }
  } catch (fallbackErr) {
    if (isNetworkFetchError(fallbackErr) || (rpcErrorMessage && /failed to fetch/i.test(rpcErrorMessage))) {
      throw new Error(
        'Connection error while verifying your username. Please check your internet connection and try again.'
      );
    }
  }

  if (rpcErrorMessage && /failed to fetch|network/i.test(rpcErrorMessage)) {
    throw new Error(
      'Connection error while verifying your username. Please check your internet connection and try again.'
    );
  }

  if (rpcErrorMessage && /permission denied|unauthorized|jwt|401|403/i.test(rpcErrorMessage)) {
    return null;
  }

  throw new Error(`Unable to verify username: ${rpcErrorMessage || 'Unknown error'}`);
}

export type SignUpAccountResult =
  | { status: 'authenticated'; userId: string; profile: Profile }
  | { status: 'confirmation_required'; userId: string; email: string };

export async function signUpWithAccount(params: {
  username: string;
  email: string;
  fullName: string;
  institutionId?: string | null;
  institutionName: string;
  isSelfEmployed: boolean;
  password: string;
  role: UserRole;
  degreeLevel?: string | null;
  enrolledCourses?: ProfileCourseEntry[];
  teachableCourses?: ProfileCourseEntry[];
  marketingOptIn?: boolean;
  captchaToken?: string;
}): Promise<SignUpAccountResult> {
  const cleanUsername = normalizeUsername(params.username);
  const cleanEmail = normalizeEmail(params.email);
  const cleanFullName = params.fullName.trim();
  const cleanInstitutionName = params.isSelfEmployed
    ? 'Self-Employed'
    : params.institutionName.trim();
  const marketingOptIn = Boolean(params.marketingOptIn);
  const cleanDegreeLevel = params.degreeLevel?.trim() || null;
  const cleanEnrolledCourses = normalizeCourseEntries(params.enrolledCourses ?? []);
  const cleanTeachableCourses = normalizeCourseEntries(params.teachableCourses ?? []);

  if (cleanUsername === 'admin') {
    throw new Error('The username "Admin" is reserved. Please choose another username.');
  }

  // Ensure username is unique before calling Supabase Auth signUp
  const existingEmailForUsername = await lookupEmailByUsername(cleanUsername);
  if (existingEmailForUsername) {
    throw new Error(
      `The username "${cleanUsername}" is already taken. Please choose another username or sign in.`
    );
  }

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password: params.password,
    options: {
      emailRedirectTo: getAuthRedirectUrl('/auth/callback'),
      ...(params.captchaToken ? { captchaToken: params.captchaToken } : {}),
      data: {
        role: params.role,
        username: cleanUsername,
        full_name: cleanFullName,
        institution_name: cleanInstitutionName,
        marketing_opt_in: marketingOptIn,
        ...(cleanDegreeLevel ? { degree_level: cleanDegreeLevel } : {}),
        ...(params.role === 'lecturer'
          ? { teachable_courses: cleanTeachableCourses }
          : { enrolled_courses: cleanEnrolledCourses }),
      },
    },
  });

  if (error) {
    throw new Error(mapAuthErrorToUserMessage(error.message, 'signup'));
  }

  const user = data.user;
  if (!user) {
    throw new Error('Account creation succeeded, but no user record was returned.');
  }

  // Supabase returns an empty identities array when email already exists and confirmation is enabled
  if (Array.isArray(user.identities) && user.identities.length === 0) {
    throw new Error(NON_ENUMERATING_SIGNUP_COLLISION_MESSAGE);
  }

  setStoredMarketingOptIn(user.id, marketingOptIn);
  setStoredMarketingOptIn(cleanEmail, marketingOptIn);

  // When "Confirm email" is enabled in Supabase Auth, signUp returns no active session.
  // Do NOT call signInWithPassword here (single-use Turnstile tokens cannot be reused).
  if (!data.session) {
    return {
      status: 'confirmation_required',
      userId: user.id,
      email: cleanEmail,
    };
  }

  const verificationStatus = params.role === 'lecturer' ? 'pending' : 'approved';
  const baseProfilePayload = {
    id: user.id,
    username: cleanUsername,
    email: cleanEmail,
    correspondence_email: cleanEmail,
    full_name: cleanFullName,
    institution_id: params.isSelfEmployed ? null : params.institutionId || null,
    institution_name: cleanInstitutionName || null,
    is_self_employed: Boolean(params.isSelfEmployed),
    role: params.role,
    onboarding_completed: false,
    lecturer_verified: false,
    verification_status: verificationStatus,
    is_suspended: false,
  };

  let { data: insertedProfile, error: insertError } = await supabase
    .from('profiles')
    .insert(baseProfilePayload)
    .select('*')
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      const existingById = await fetchProfile(user.id);
      if (existingById) {
        const baseUpdate = {
          username: cleanUsername,
          email: cleanEmail,
          correspondence_email: existingById.correspondence_email || cleanEmail,
          full_name: existingById.full_name || cleanFullName,
          institution_id:
            existingById.institution_id ?? (params.isSelfEmployed ? null : params.institutionId || null),
          institution_name: existingById.institution_name || cleanInstitutionName || null,
          is_self_employed: existingById.is_self_employed ?? Boolean(params.isSelfEmployed),
          role: params.role,
          verification_status: verificationStatus,
        };
        const { data: updatedProfile, error: updateError } = await supabase
          .from('profiles')
          .update(baseUpdate)
          .eq('id', user.id)
          .select('*')
          .single();

        if (updateError || !updatedProfile) {
          throw new Error(updateError?.message || insertError.message);
        }
        return {
          status: 'authenticated',
          userId: user.id,
          profile: {
            ...(updatedProfile as Profile),
            marketing_opt_in:
              (updatedProfile as Profile).marketing_opt_in ?? marketingOptIn,
            degree_level: (updatedProfile as Profile).degree_level ?? cleanDegreeLevel,
            enrolled_courses:
              (updatedProfile as Profile).enrolled_courses ?? cleanEnrolledCourses,
            teachable_courses:
              (updatedProfile as Profile).teachable_courses ?? cleanTeachableCourses,
          },
        };
      }
      throw new Error(
        `The username "${cleanUsername}" is already taken. Please choose another username.`
      );
    }
    throw new Error(insertError.message);
  }

  return {
    status: 'authenticated',
    userId: user.id,
    profile: {
      ...(insertedProfile as Profile),
      marketing_opt_in:
        (insertedProfile as Profile).marketing_opt_in ?? marketingOptIn,
      degree_level: (insertedProfile as Profile).degree_level ?? cleanDegreeLevel,
      enrolled_courses:
        (insertedProfile as Profile).enrolled_courses ?? cleanEnrolledCourses,
      teachable_courses:
        (insertedProfile as Profile).teachable_courses ?? cleanTeachableCourses,
    },
  };
}

export type SignInIdentifierResult =
  | { kind: 'user'; userId: string; profile: Profile }
  | { kind: 'admin'; token: string; username: string };

export async function signInWithIdentifier(params: {
  identifier: string;
  password: string;
  captchaToken?: string;
}): Promise<SignInIdentifierResult> {
  const cleanIdentifier = params.identifier.trim();
  if (!cleanIdentifier) {
    throw new Error('Enter your username or email address.');
  }

  // Hardcoded Admin shortcut verified server-side via /api/admin/login
  if (cleanIdentifier.toLowerCase() === 'admin') {
    const adminRes = await adminLoginRequest(cleanIdentifier, params.password);
    return {
      kind: 'admin',
      token: adminRes.token,
      username: adminRes.admin.username,
    };
  }

  let emailToUse: string;
  let fallbackUsername: string;

  if (cleanIdentifier.includes('@')) {
    emailToUse = normalizeEmail(cleanIdentifier);
    fallbackUsername = normalizeUsername(emailToUse.split('@')[0] || 'scholar');
  } else {
    fallbackUsername = normalizeUsername(cleanIdentifier);
    const resolvedEmail = await lookupEmailByUsername(fallbackUsername);
    if (!resolvedEmail) {
      throw new Error(
        'No account found with that username. Check your spelling or sign in with your registered email address.'
      );
    }
    emailToUse = resolvedEmail;
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: emailToUse,
    password: params.password,
    ...(params.captchaToken ? { options: { captchaToken: params.captchaToken } } : {}),
  });

  if (error) {
    throw new Error(mapAuthErrorToUserMessage(error.message, 'signin'));
  }

  if (!data.user) {
    throw new Error('Sign in failed: user record missing.');
  }

  const activeSession = await ensureCompactSession(data.session);
  const activeUserMeta =
    activeSession?.user?.user_metadata ?? data.user.user_metadata;

  const profile = await fetchOrCreateProfile(data.user.id, fallbackUsername, {
    email: data.user.email || emailToUse,
    userMetadata: activeUserMeta,
  });

  return { kind: 'user', userId: data.user.id, profile };
}

export async function resendEmailVerification(email: string): Promise<string> {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Enter a valid email address to resend the verification link.');
  }
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: cleanEmail,
    options: {
      emailRedirectTo: getAuthRedirectUrl('/auth/callback'),
    },
  });
  if (error) {
    throw new Error(mapAuthErrorToUserMessage(error.message, 'reset'));
  }
  return cleanEmail;
}

export async function verifyEmailSignupOtp(email: string, token: string): Promise<void> {
  const cleanEmail = normalizeEmail(email);
  const cleanToken = String(token ?? '').replace(/\s+/g, '');
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Enter a valid email address.');
  }
  if (!/^\d{6,8}$/.test(cleanToken)) {
    throw new Error('Enter the 6-digit verification code from your email.');
  }
  const { error } = await supabase.auth.verifyOtp({
    email: cleanEmail,
    token: cleanToken,
    type: 'signup',
  });
  if (error) {
    throw new Error(mapAuthErrorToUserMessage(error.message, 'signin'));
  }
}

export async function sendPasswordRecoveryEmail(
  identifier: string,
  captchaToken?: string
): Promise<{ email: string }> {
  const cleanIdentifier = identifier.trim();
  if (!cleanIdentifier) {
    throw new Error('Enter your registered email address or username.');
  }

  let targetEmail: string;
  if (cleanIdentifier.includes('@')) {
    targetEmail = normalizeEmail(cleanIdentifier);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      throw new Error('Enter a valid email address.');
    }
    if (targetEmail.endsWith('@myscholar.local')) {
      throw new Error('This legacy address cannot receive recovery emails. Enter your real email address.');
    }
  } else {
    const resolvedEmail = await lookupEmailByUsername(cleanIdentifier);
    if (!resolvedEmail) {
      throw new Error('No account found with that username.');
    }
    if (resolvedEmail.endsWith('@myscholar.local')) {
      throw new Error(
        'This account does not have a real recovery email address registered.'
      );
    }
    targetEmail = normalizeEmail(resolvedEmail);
  }

  const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
    redirectTo: getAuthRedirectUrl('/reset-password'),
    ...(captchaToken ? { captchaToken } : {}),
  });

  if (error) {
    throw new Error(mapAuthErrorToUserMessage(error.message, 'reset'));
  }

  return { email: targetEmail };
}

export async function updateUserPassword(newPassword: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({
    password: newPassword,
  });
  if (error) {
    throw new Error(error.message);
  }
}

export async function fetchProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    logSupabaseError('profiles', 'select', error);
    throw new Error(sanitizeHttpErrorMessage(error.message, 'Unable to load user profile.'));
  }

  return (data as Profile | null) ?? null;
}

function mergeLecturerFallbackFromAuthMeta(
  profileRow: Profile,
  userMetadata?: Record<string, unknown> | null
): Profile {
  const fallback =
    userMetadata &&
    typeof userMetadata === 'object' &&
    userMetadata.lecturer_verification &&
    typeof userMetadata.lecturer_verification === 'object'
      ? (userMetadata.lecturer_verification as Record<string, unknown>)
      : null;

  let merged: Profile = profileRow;
  if (fallback) {
    merged = {
      ...profileRow,
      is_verified_lecturer:
        profileRow.is_verified_lecturer ??
        (typeof fallback.is_verified_lecturer === 'boolean'
          ? fallback.is_verified_lecturer
          : undefined),
      lecturer_status:
        profileRow.lecturer_status ??
        (typeof fallback.lecturer_status === 'string'
          ? (fallback.lecturer_status as Profile['lecturer_status'])
          : undefined),
      department:
        profileRow.department ??
        (typeof fallback.department === 'string' ? fallback.department : undefined),
      program_name:
        profileRow.program_name ??
        (typeof fallback.program_name === 'string' ? fallback.program_name : undefined),
      courses_taught:
        profileRow.courses_taught ??
        (Array.isArray(fallback.courses_taught)
          ? (fallback.courses_taught as string[])
          : undefined),
      specialization:
        profileRow.specialization ??
        (typeof fallback.specialization === 'string' ? fallback.specialization : undefined),
      teaching_experience_summary:
        profileRow.teaching_experience_summary ??
        (typeof fallback.teaching_experience_summary === 'string'
          ? fallback.teaching_experience_summary
          : undefined),
      bio: profileRow.bio ?? (typeof fallback.bio === 'string' ? fallback.bio : undefined),
      teaching_mode:
        profileRow.teaching_mode ??
        (typeof fallback.teaching_mode === 'string'
          ? (fallback.teaching_mode as Profile['teaching_mode'])
          : undefined),
      availability:
        profileRow.availability ??
        (typeof fallback.availability === 'string' ? fallback.availability : undefined),
      session_rate_zmw:
        profileRow.session_rate_zmw ??
        (typeof fallback.session_rate_zmw === 'number' ? fallback.session_rate_zmw : undefined),
      qualifications:
        profileRow.qualifications ??
        (typeof fallback.qualifications === 'string' ? fallback.qualifications : null),
    };
  }

  // Ensure an admin-verified lecturer with profile identity details is never bounced back into OnboardingWizard
  if (
    merged.role === 'lecturer' &&
    !merged.onboarding_completed &&
    (merged.is_verified_lecturer === true || merged.lecturer_verified === true) &&
    String(merged.lecturer_status || merged.verification_status || '').toLowerCase() === 'approved' &&
    Boolean(merged.full_name?.trim())
  ) {
    merged = { ...merged, onboarding_completed: true };
  }

  if (
    !merged.startup_tour_dismissed_at &&
    userMetadata &&
    typeof userMetadata === 'object' &&
    typeof userMetadata.startup_tour_dismissed_at === 'string' &&
    userMetadata.startup_tour_dismissed_at.trim()
  ) {
    merged = {
      ...merged,
      startup_tour_dismissed_at: userMetadata.startup_tour_dismissed_at.trim(),
    };
  }

  return merged;
}

export async function fetchOrCreateProfile(
  userId: string,
  fallbackUsername?: string,
  options?: {
    email?: string | null;
    userMetadata?: Record<string, unknown> | null;
  }
): Promise<Profile> {
  const existing = await fetchProfile(userId);
  const authEmail =
    typeof options?.email === 'string' && options.email.trim()
      ? options.email.trim().toLowerCase()
      : null;

  if (existing) {
    const hydrated = mergeLecturerFallbackFromAuthMeta(existing, options?.userMetadata);
    if (!hydrated.email && authEmail && !authEmail.endsWith('@myscholar.local')) {
      try {
        const { data: synced } = await supabase
          .from('profiles')
          .update({
            email: authEmail,
            correspondence_email: hydrated.correspondence_email || authEmail,
          })
          .eq('id', userId)
          .select('*')
          .maybeSingle();
        if (synced) {
          return mergeLecturerFallbackFromAuthMeta(synced as Profile, options?.userMetadata);
        }
      } catch {
        // Ignore non-fatal email backfill failure so login never blocks
      }
    }
    return hydrated;
  }

  const meta = options?.userMetadata ?? {};
  const metaUsername =
    typeof meta.username === 'string' && meta.username.trim()
      ? normalizeUsername(meta.username)
      : '';
  const username =
    metaUsername || (fallbackUsername ? normalizeUsername(fallbackUsername) : 'scholar');
  const metaRole: UserRole = meta.role === 'lecturer' ? 'lecturer' : 'student';
  const metaFullName =
    typeof meta.full_name === 'string' && meta.full_name.trim() ? meta.full_name.trim() : null;
  const metaInstitution =
    typeof meta.institution_name === 'string' && meta.institution_name.trim()
      ? meta.institution_name.trim()
      : null;
  const isSelfEmployed = metaInstitution?.toLowerCase() === 'self-employed';

  const { data, error } = await supabase
    .from('profiles')
    .insert({
      id: userId,
      username,
      email: authEmail,
      correspondence_email: authEmail && !authEmail.endsWith('@myscholar.local') ? authEmail : null,
      full_name: metaFullName,
      institution_name: metaInstitution,
      is_self_employed: isSelfEmployed,
      role: metaRole,
      onboarding_completed: false,
      lecturer_verified: false,
      verification_status: metaRole === 'lecturer' ? 'pending' : 'approved',
      is_suspended: false,
    })
    .select('*')
    .single();

  if (error || !data) {
    logSupabaseError('profiles', 'insert', error);
    throw new Error(error?.message || 'Unable to load user profile.');
  }
  return mergeLecturerFallbackFromAuthMeta(data as Profile, options?.userMetadata);
}

export async function fetchInstitutionsAndPrograms(options?: {
  forceRefresh?: boolean;
}): Promise<{
  institutions: Institution[];
  programs: Program[];
}> {
  return cachedAsync(
    'catalog:institutions_and_programs',
    10 * 60_000,
    async () => {
      const [instResult, progResult] = await Promise.all([
        supabase.from('institutions').select('id, name, short_code').order('name', { ascending: true }),
        supabase.from('programs').select('id, institution_id, name').order('name', { ascending: true }),
      ]);

      if (instResult.error) {
        logSupabaseError('institutions', 'select', instResult.error);
        throw new Error(`Failed to load universities: ${instResult.error.message}`);
      }
      if (progResult.error) {
        logSupabaseError('programs', 'select', progResult.error);
        throw new Error(`Failed to load programs: ${progResult.error.message}`);
      }

      return {
        institutions: (instResult.data ?? []) as Institution[],
        programs: (progResult.data ?? []) as Program[],
      };
    },
    options
  );
}

export async function uploadObjectWithRlsFallback(params: {
  bucket: StorageBucketName;
  storagePath: string;
  file: File | Blob;
  contentType: string;
  upsert?: boolean;
}): Promise<{ publicUrl: string; bucket: StorageBucketName; contentType: string; storagePath: string }> {
  const { file, upsert = false } = params;
  const storagePath = normalizeStorageObjectPath(params.storagePath);
  const fileName = file instanceof File ? file.name : storagePath;
  const normalizedContentType = resolveUploadContentType({
    name: fileName,
    type: params.contentType || (file instanceof File ? file.type : ''),
  });
  // Hard-route video files away from scholar-files so they never hit 415 InvalidMimeType.
  const bucket: StorageBucketName =
    params.bucket === 'scholar-files' &&
    isVideoUploadFile({ name: fileName, type: normalizedContentType })
      ? 'social-hub-files'
      : params.bucket;
  let projectHost = SUPABASE_URL;
  try {
    projectHost = new URL(SUPABASE_URL).host;
  } catch {
    // keep raw SUPABASE_URL
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const adminToken = getEffectiveAdminSessionToken();
  const uploadBearerToken = session?.access_token || adminToken;
  if (!uploadBearerToken) {
    throw new Error('Your session expired. Please sign in again before uploading.');
  }

  let uploadError: {
    statusCode?: string | number;
    status?: number;
    error?: string;
    name?: string;
    message: string;
  } | null = null;

  if (session?.access_token) {
    const directRes = await supabase.storage
      .from(bucket)
      .upload(storagePath, file, {
        contentType: normalizedContentType,
        upsert,
        cacheControl: '3600',
      });
    uploadError = directRes.error;
    if (!uploadError) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(storagePath);
      if (!data?.publicUrl) {
        throw new Error(`Uploaded file to "${bucket}", but could not generate public URL.`);
      }
      return { publicUrl: data.publicUrl, bucket, contentType: normalizedContentType, storagePath };
    }

    const isMimeRejected =
      normalizedContentType !== 'application/octet-stream' &&
      (String(uploadError.statusCode ?? uploadError.status ?? '') === '415' ||
        /invalidmimetype|mime type .* is not supported/i.test(
          `${uploadError.error ?? ''} ${uploadError.message ?? ''}`
        ));
    if (isMimeRejected) {
      const octetRetry = await supabase.storage
        .from(bucket)
        .upload(storagePath, file, {
          contentType: 'application/octet-stream',
          upsert,
          cacheControl: '3600',
        });
      if (!octetRetry.error) {
        const { data } = supabase.storage.from(bucket).getPublicUrl(storagePath);
        if (data?.publicUrl) {
          return {
            publicUrl: data.publicUrl,
            bucket,
            contentType: 'application/octet-stream',
            storagePath,
          };
        }
      } else {
        uploadError = octetRetry.error;
      }
    }
  }

  const rawErrMeta = uploadError ?? {
    statusCode: 403,
    error: 'AdminPortalProxyUpload',
    message: 'Direct Supabase storage upload requires server proxy for Admin Portal session.',
  };
  let finalStatusCode: string | number | null =
    rawErrMeta.statusCode ?? rawErrMeta.status ?? null;
  let finalErrorName: string | null = rawErrMeta.error ?? rawErrMeta.name ?? null;
  let finalErrorMessage = rawErrMeta.message;

  const shouldUseServerProxy =
    !session?.access_token ||
    isRlsStorageError(rawErrMeta.message) ||
    (Boolean(adminToken) && /jwt|expired|unauthorized|signature|session/i.test(rawErrMeta.message));

  if (shouldUseServerProxy) {
    try {
      const proxyToken = adminToken && (!session?.access_token || /jwt|expired|unauthorized|signature|session/i.test(rawErrMeta.message))
        ? adminToken
        : uploadBearerToken;
      const url = `/api/storage/upload?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(storagePath)}&upsert=${upsert ? 'true' : 'false'}`;
      const resp = await fetch(url, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${proxyToken}`,
          'Content-Type': normalizedContentType,
        },
        body: file,
      });
      if (resp.ok) {
        const payload = (await resp.json().catch(() => ({}))) as { publicUrl?: string };
        if (payload.publicUrl) {
          return { publicUrl: payload.publicUrl, bucket, contentType: normalizedContentType, storagePath };
        }
        const { data } = supabase.storage.from(bucket).getPublicUrl(storagePath);
        if (data?.publicUrl) {
          return { publicUrl: data.publicUrl, bucket, contentType: normalizedContentType, storagePath };
        }
      } else {
        const payload = (await resp.json().catch(() => ({}))) as {
          error?: string;
          message?: string;
          statusCode?: number | string;
        };
        finalStatusCode = payload.statusCode ?? resp.status;
        finalErrorName = payload.error ?? finalErrorName;
        finalErrorMessage = payload.message || payload.error || rawErrMeta.message;
        console.error('[storage.upload.fallback] failed', {
          bucket,
          project: projectHost,
          path: storagePath,
          contentType: normalizedContentType,
          statusCode: finalStatusCode,
          error: finalErrorName,
          message: finalErrorMessage,
        });
      }
    } catch (fallbackErr) {
      console.error('[storage.upload.fallback] network error', {
        bucket,
        project: projectHost,
        path: storagePath,
        contentType: normalizedContentType,
        statusCode: finalStatusCode,
        error: fallbackErr instanceof Error ? fallbackErr.name : 'NetworkError',
        message: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
      });
    }
  }

  console.error('[storage.upload] failed', {
    bucket,
    project: projectHost,
    path: storagePath,
    contentType: normalizedContentType,
    statusCode: finalStatusCode,
    error: finalErrorName,
    message: finalErrorMessage,
  });
  throw new Error(
    formatStorageUploadError(bucket, finalErrorMessage, {
      project: projectHost,
      path: storagePath,
      contentType: normalizedContentType,
      statusCode: finalStatusCode,
      error: finalErrorName,
    })
  );
}

export async function uploadLecturerCredentialDoc(params: {
  userId: string;
  file: File;
}): Promise<{ docUrl: string; docName: string }> {
  const { compressImageFileForUpload, resolveImageUploadContentType } = await import(
    '../utils/imageUpload'
  );
  const preparedFile = await compressImageFileForUpload(params.file, {
    maxDimension: 2048,
    maxBytes: 2.5 * 1024 * 1024,
    initialQuality: 0.85,
    outputMime: 'image/jpeg',
  });
  const storagePath = buildLecturerCredentialPath(params.userId, preparedFile.name);
  const contentType =
    resolveImageUploadContentType(preparedFile) || resolveUploadContentType(preparedFile);
  const { publicUrl } = await uploadObjectWithRlsFallback({
    bucket: 'lecturer-credentials',
    storagePath,
    file: preparedFile,
    contentType,
    upsert: true,
  });

  return {
    docUrl: publicUrl || storagePath,
    docName: params.file.name,
  };
}

export async function saveOnboardingProfile(params: {
  userId: string;
  role: UserRole;
  fullName: string;
  correspondenceEmail: string;
  phoneNumber: string;
  institutionId: string | null;
  institutionName: string;
  isSelfEmployed: boolean;
  programId: string | null;
  programName?: string | null;
  yearOfStudy: number;
  degreeLevel?: string | null;
  enrolledCourses?: ProfileCourseEntry[];
  teachableCourses?: ProfileCourseEntry[];
  qualifications?: string;
  yearsOfExperience?: number | null;
  qualificationDocUrl?: string | null;
  qualificationDocName?: string | null;
  marketingOptIn?: boolean;
  emailRemindersOptIn?: boolean;
}): Promise<Profile> {
  const cleanEmail = normalizeEmail(params.correspondenceEmail);
  const normalizedPhone = normalizePhoneToE164(params.phoneNumber) || params.phoneNumber.trim();
  const basePayload: Record<string, unknown> = {
    full_name: params.fullName.trim(),
    correspondence_email: cleanEmail,
    phone_number: normalizedPhone,
    institution_id: params.isSelfEmployed ? null : params.institutionId || null,
    institution_name: params.isSelfEmployed
      ? 'Self-Employed'
      : params.institutionName.trim() || null,
    is_self_employed: params.isSelfEmployed,
    program_id: params.isSelfEmployed ? null : params.programId || null,
    program_name: params.programName?.trim() || null,
    year_of_study: params.yearOfStudy,
    onboarding_completed: true,
  };

  if (params.role === 'lecturer') {
    basePayload.qualifications = (params.qualifications ?? '').trim();
    basePayload.years_of_experience =
      params.yearsOfExperience !== undefined && params.yearsOfExperience !== null
        ? params.yearsOfExperience
        : null;
    if (params.qualificationDocUrl) {
      basePayload.qualification_doc_url = params.qualificationDocUrl;
      basePayload.qualification_doc_name = params.qualificationDocName ?? null;
    }
  }

  // Keep optional fields absent from the live profiles schema in auth user_metadata so PATCH avoids 400s
  const metaUpdates: Record<string, unknown> = {};
  if (params.degreeLevel !== undefined) {
    metaUpdates.degree_level = params.degreeLevel?.trim() || null;
  }
  if (params.enrolledCourses !== undefined) {
    metaUpdates.enrolled_courses = normalizeCourseEntries(params.enrolledCourses);
  }
  if (params.teachableCourses !== undefined) {
    metaUpdates.teachable_courses = normalizeCourseEntries(params.teachableCourses);
  }
  if (typeof params.marketingOptIn === 'boolean') {
    metaUpdates.marketing_opt_in = params.marketingOptIn;
    setStoredMarketingOptIn(params.userId, params.marketingOptIn);
    if (cleanEmail) {
      setStoredMarketingOptIn(cleanEmail, params.marketingOptIn);
    }
  }
  if (typeof params.emailRemindersOptIn === 'boolean') {
    metaUpdates.email_reminders_opt_in = params.emailRemindersOptIn;
  }
  if (Object.keys(metaUpdates).length > 0) {
    try {
      await supabase.auth.updateUser({ data: metaUpdates });
    } catch {
      // Non-fatal metadata update
    }
  }

  if (params.userId === ADMIN_SESSION_PROFILE_ID) {
    return {
      ...createAdminSessionProfile(),
      full_name: params.fullName.trim() || 'MyScholar Administrator',
      correspondence_email: cleanEmail || 'admin@myscholar.zm',
      phone_number: normalizedPhone || null,
      institution_id: params.isSelfEmployed ? null : params.institutionId || null,
      institution_name: params.isSelfEmployed
        ? 'Self-Employed'
        : params.institutionName.trim() || 'MyScholar Platform',
      is_self_employed: params.isSelfEmployed,
      program_id: params.isSelfEmployed ? null : params.programId || null,
      program_name: params.programName?.trim() || null,
      year_of_study: params.yearOfStudy,
      onboarding_completed: true,
      degree_level: params.degreeLevel?.trim() || null,
      enrolled_courses:
        params.enrolledCourses !== undefined ? normalizeCourseEntries(params.enrolledCourses) : undefined,
      teachable_courses:
        params.teachableCourses !== undefined ? normalizeCourseEntries(params.teachableCourses) : undefined,
      marketing_opt_in:
        typeof params.marketingOptIn === 'boolean' ? params.marketingOptIn : undefined,
      email_reminders_opt_in:
        typeof params.emailRemindersOptIn === 'boolean' ? params.emailRemindersOptIn : undefined,
    };
  }

  const { data, error } = await supabase
    .from('profiles')
    .update(basePayload)
    .eq('id', params.userId)
    .select('*')
    .maybeSingle();

  if (error || !data) {
    throw new Error(error?.message || 'Failed to save onboarding details.');
  }

  const updated = data as Profile;
  if (typeof params.marketingOptIn === 'boolean') {
    updated.marketing_opt_in = params.marketingOptIn;
  }
  if (typeof params.emailRemindersOptIn === 'boolean') {
    updated.email_reminders_opt_in = params.emailRemindersOptIn;
  }
  if (params.degreeLevel !== undefined) {
    updated.degree_level = params.degreeLevel?.trim() || null;
  }
  if (params.enrolledCourses !== undefined) {
    updated.enrolled_courses = normalizeCourseEntries(params.enrolledCourses);
  }
  if (params.teachableCourses !== undefined) {
    updated.teachable_courses = normalizeCourseEntries(params.teachableCourses);
  }
  return updated;
}

export async function updateCourseProfileFields(params: {
  userId: string;
  role: UserRole;
  degreeLevel?: string | null;
  enrolledCourses?: ProfileCourseEntry[];
  teachableCourses?: ProfileCourseEntry[];
}): Promise<Profile> {
  const payload: Record<string, unknown> = {};
  if (params.degreeLevel !== undefined) {
    payload.degree_level = params.degreeLevel?.trim() || null;
  }
  if (params.role === 'lecturer') {
    payload.teachable_courses = normalizeCourseEntries(params.teachableCourses ?? []);
  } else {
    payload.enrolled_courses = normalizeCourseEntries(params.enrolledCourses ?? []);
  }

  if (params.userId === ADMIN_SESSION_PROFILE_ID) {
    return {
      ...createAdminSessionProfile(),
      degree_level: params.degreeLevel !== undefined ? params.degreeLevel?.trim() || null : null,
      enrolled_courses: normalizeCourseEntries(params.enrolledCourses ?? []),
      teachable_courses: normalizeCourseEntries(params.teachableCourses ?? []),
    };
  }

  const { data, error } = await supabase
    .from('profiles')
    .update(payload)
    .eq('id', params.userId)
    .select('*')
    .maybeSingle();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to update course profile.');
  }
  return data as Profile;
}

const syncedTourKeysThisSession = new Set<string>();

export async function persistTourDismissed(
  userId: string,
  dismissedAt: string = new Date().toISOString()
): Promise<void> {
  if (!userId || userId === ADMIN_SESSION_PROFILE_ID) return;
  const sessionKey = `${userId}:dismissed`;
  if (syncedTourKeysThisSession.has(sessionKey)) return;
  syncedTourKeysThisSession.add(sessionKey);

  let persistedToProfile = false;
  try {
    // 1. Primary: update directly with the user's own authenticated session (passes auth.uid() = id RLS).
    const { data: updatedRow, error: updateErr } = await supabase
      .from('profiles')
      .update({ startup_tour_dismissed_at: dismissedAt })
      .eq('id', userId)
      .select('id')
      .maybeSingle();

    if (!updateErr && updatedRow?.id) {
      persistedToProfile = true;
    }

    // 2. Fallback: server PATCH endpoint (handles legacy schemas & service-role setups).
    if (!persistedToProfile) {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (token) {
        const resp = await fetch('/api/profile/tour', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            startup_tour_dismissed_at: dismissedAt,
          }),
        });
        if (resp.ok) {
          const payload = (await resp.json().catch(() => ({}))) as { persisted?: boolean };
          persistedToProfile = payload.persisted === true;
        }
      }
    }

    // 3. Belt-and-suspenders: store in auth user_metadata if the profile row wasn't confirmed.
    if (!persistedToProfile) {
      await supabase.auth.updateUser({
        data: { startup_tour_dismissed_at: dismissedAt },
      });
    }
  } catch {
    // Best-effort profile sync; localStorage persists client state
    syncedTourKeysThisSession.delete(sessionKey);
  }
}

const RESOURCE_SELECT_MINIMAL =
  'id, hub_type, category, institution_id, program_id, course_code, academic_year, title, media_url, duration_seconds, external_url, attachments_json, approval_status, created_at';

const RESOURCE_SELECT_LEGACY =
  'id, hub_type, category, institution_id, program_id, course_code, academic_year, title, media_url, thumbnail_url, duration_seconds, extracted_text, created_at, attachments_json, external_url, uploaded_by, is_demo, origin_scope, approval_status, contributor_id, video_url, playlist_items_json, institution_tag, external_pdf_url, is_paid, price_zmw';

const RESOURCE_SELECT_FULL =
  'id, hub_type, category, institution_id, program_id, course_code, academic_year, title, media_url, thumbnail_url, duration_seconds, extracted_text, created_at, attachments_json, external_url, uploaded_by, is_demo, origin_scope, approval_status, contributor_id, video_url, playlist_items_json, institution_tag, external_pdf_url, submitted_by_user_id, submitted_by_role, reward_granted, file_sha256, upload_mode, bundle_id, file_count, reward_days_granted, is_paid, price_zmw';

const RESOURCE_SELECT_DASHBOARD_LEGACY =
  'id, hub_type, category, institution_id, program_id, course_code, academic_year, title, media_url, video_url, external_url, attachments_json, duration_seconds, origin_scope, approval_status, created_at';

function isMissingResourceTrackingColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = (err.message ?? '').toLowerCase();
  return (
    msg.includes('column') ||
    msg.includes('submitted_by_user_id') ||
    msg.includes('submitted_by_role') ||
    msg.includes('reward_granted') ||
    msg.includes('upload_mode') ||
    msg.includes('bundle_id') ||
    msg.includes('file_count') ||
    msg.includes('file_sha256') ||
    msg.includes('source_type') ||
    msg.includes('file_size_bytes') ||
    msg.includes('is_paid') ||
    msg.includes('price_zmw') ||
    msg.includes('institution_tag') ||
    msg.includes('is_demo') ||
    msg.includes('schema cache')
  );
}

// Memoized schema tiers so PostgREST never repeats 400s for absent optional columns
const readStoredSchemaTier = (key: string): 0 | 1 | 2 => {
  try {
    const raw = typeof window !== 'undefined' ? window.sessionStorage.getItem(key) : null;
    if (raw === '1') return 1;
    if (raw === '2') return 2;
  } catch {
    // ignore storage errors
  }
  return 0;
};
const writeStoredSchemaTier = (key: string, tier: 0 | 1 | 2): void => {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(key, String(tier));
    }
  } catch {
    // ignore storage errors
  }
};

let resourceFullSchemaTier: 0 | 1 | 2 = readStoredSchemaTier('myscholar:res_tier_full');
let resourceDashboardSchemaTier: 0 | 1 | 2 = readStoredSchemaTier('myscholar:res_tier_dash');

async function runResourceSelectQuery(params: {
  hubType?: HubType;
  dashboard?: boolean;
  limit?: number;
}): Promise<Resource[]> {
  const isDash = Boolean(params.dashboard);
  const currentTier = isDash ? resourceDashboardSchemaTier : resourceFullSchemaTier;

  const tiers: Array<{ tier: 0 | 1 | 2; select: string; filterIsDemo: boolean }> = isDash
    ? [
        { tier: 0, select: RESOURCE_SELECT_DASHBOARD_LEGACY, filterIsDemo: false },
        { tier: 1, select: RESOURCE_SELECT_DASHBOARD_LEGACY, filterIsDemo: false },
        { tier: 2, select: RESOURCE_SELECT_MINIMAL, filterIsDemo: false },
      ]
    : [
        { tier: 0, select: RESOURCE_SELECT_FULL, filterIsDemo: true },
        { tier: 1, select: RESOURCE_SELECT_LEGACY, filterIsDemo: true },
        { tier: 2, select: RESOURCE_SELECT_MINIMAL, filterIsDemo: false },
      ];

  let lastData: unknown[] | null = null;
  let lastError: { code?: string; message?: string } | null = null;

  for (const candidate of tiers) {
    if (candidate.tier < currentTier) continue;
    let query = supabase.from('resources').select(candidate.select);
    if (params.hubType) {
      query = query.eq('hub_type', params.hubType);
    }
    if (candidate.filterIsDemo) {
      query = query.or('is_demo.is.null,is_demo.eq.false');
    }
    query = query.order('created_at', { ascending: false });
    if (typeof params.limit === 'number') {
      query = query.limit(params.limit);
    }

    const res = await query;
    if (!res.error) {
      if (isDash) {
        resourceDashboardSchemaTier = candidate.tier;
        writeStoredSchemaTier('myscholar:res_tier_dash', candidate.tier);
      } else {
        resourceFullSchemaTier = candidate.tier;
        writeStoredSchemaTier('myscholar:res_tier_full', candidate.tier);
      }
      lastData = (res.data ?? []) as unknown[];
      lastError = null;
      break;
    }

    lastError = res.error;
    if (!isMissingResourceTrackingColumnError(res.error)) {
      break;
    }
  }

  if (lastError) {
    logSupabaseError(
      'resources',
      params.hubType ? `select_${params.hubType}` : isDash ? 'select_dashboard' : 'select_all',
      lastError
    );
    throw new Error(lastError.message || 'Unable to load study resources.');
  }

  return ((lastData ?? []) as unknown as Resource[]).filter(
    (r) =>
      r.is_demo !== true &&
      r.approval_status !== 'pending' &&
      r.approval_status !== 'rejected'
  );
}

export async function fetchHubResources(hubType: HubType): Promise<Resource[]> {
  return runResourceSelectQuery({ hubType });
}

export async function fetchDashboardResources(options?: {
  forceRefresh?: boolean;
}): Promise<Resource[]> {
  return cachedAsync(
    'resources:dashboard',
    2 * 60_000,
    async () => runResourceSelectQuery({ dashboard: true, limit: 250 }),
    options
  );
}

export async function fetchAllAccessibleResources(options?: {
  forceRefresh?: boolean;
}): Promise<Resource[]> {
  return cachedAsync(
    'resources:all_accessible',
    2 * 60_000,
    async () => runResourceSelectQuery({}),
    options
  );
}

export async function fetchMyContributedResources(
  userId: string,
  hubType?: HubType
): Promise<Resource[]> {
  if (!isQueryableUserUuid(userId)) {
    return [];
  }
  const cleanUserId = userId.trim();
  const buildQuery = (selectCols: string, includeSubmittedBy: boolean) => {
    const orFilter = includeSubmittedBy
      ? `submitted_by_user_id.eq.${cleanUserId},contributor_id.eq.${cleanUserId},uploaded_by.eq.${cleanUserId}`
      : `contributor_id.eq.${cleanUserId},uploaded_by.eq.${cleanUserId}`;
    let q = supabase
      .from('resources')
      .select(selectCols)
      .or(orFilter)
      .order('created_at', { ascending: false });
    if (hubType) {
      q = q.eq('hub_type', hubType);
    }
    return q;
  };

  const startCols = resourceFullSchemaTier >= 2 ? RESOURCE_SELECT_MINIMAL : RESOURCE_SELECT_FULL;
  const startIncludeSubmitted = resourceFullSchemaTier < 2;
  let { data, error } = await buildQuery(startCols, startIncludeSubmitted);
  if (error && startCols !== RESOURCE_SELECT_MINIMAL && isMissingResourceTrackingColumnError(error)) {
    const fallback = await buildQuery(RESOURCE_SELECT_MINIMAL, false);
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    logSupabaseError('resources', 'select_mine', error);
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as Resource[]).filter((r) => r.is_demo !== true);
}

export async function checkDuplicateStudySubmission(params: {
  userId: string;
  courseCode: string;
  fileNames?: string[];
  urls?: string[];
  fileSha256?: string | null;
}): Promise<{ isDuplicate: boolean; reason: string | null }> {
  const [accessibleRes, myRes] = await Promise.all([
    fetchAllAccessibleResources().catch(() => [] as Resource[]),
    fetchMyContributedResources(params.userId).catch(() => [] as Resource[]),
  ]);

  const byId = new Map<string, Resource>();
  for (const r of [...accessibleRes, ...myRes]) {
    if (r && r.id && r.approval_status !== 'rejected') {
      byId.set(r.id, r);
    }
  }

  const dup = findDuplicateUploadMatch(
    {
      courseCode: params.courseCode,
      fileNames: params.fileNames,
      urls: params.urls,
      fileSha256: params.fileSha256 ?? null,
    },
    Array.from(byId.values())
  );
  return {
    isDuplicate: Boolean(dup),
    reason: dup?.detail ?? null,
  };
}

export interface FlaggedVideoReport {
  resourceId: string;
  title: string;
  courseCode: string | null;
  mediaUrl: string | null;
  reason: string;
  reportedBy: string;
  reportedAt: string;
}

const FLAGGED_VIDEOS_STORAGE_KEY = 'myscholar_flagged_videos';

export function getFlaggedVideoReports(): FlaggedVideoReport[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FLAGGED_VIDEOS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FlaggedVideoReport[]) : [];
  } catch {
    return [];
  }
}

export async function reportBrokenVideo(report: {
  resourceId: string;
  title: string;
  courseCode: string | null;
  mediaUrl: string | null;
  reason?: string;
  reportedBy: string;
}): Promise<FlaggedVideoReport> {
  const entry: FlaggedVideoReport = {
    resourceId: report.resourceId,
    title: report.title,
    courseCode: report.courseCode,
    mediaUrl: report.mediaUrl,
    reason: report.reason?.trim() || 'Video unavailable, deleted, or embed-blocked',
    reportedBy: report.reportedBy,
    reportedAt: new Date().toISOString(),
  };

  if (typeof window !== 'undefined') {
    const existing = getFlaggedVideoReports().filter(
      (item) => item.resourceId !== entry.resourceId
    );
    window.localStorage.setItem(
      FLAGGED_VIDEOS_STORAGE_KEY,
      JSON.stringify([entry, ...existing])
    );
  }

  return entry;
}

export function clearFlaggedVideoReport(resourceId: string): FlaggedVideoReport[] {
  if (typeof window === 'undefined') return [];
  const next = getFlaggedVideoReports().filter((item) => item.resourceId !== resourceId);
  window.localStorage.setItem(FLAGGED_VIDEOS_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export async function uploadFileToScholarFiles(params: {
  file: File;
  institutionShortCode: string | null | undefined;
  courseCode: string;
}): Promise<ResourceAttachment> {
  const bucket = resolveBucketForUpload('file', params.file);
  const storagePath = normalizeStorageObjectPath(
    buildScholarStoragePath(
      params.institutionShortCode,
      params.courseCode,
      params.file.name
    )
  );

  const contentType = resolveUploadContentType(params.file);
  const { publicUrl, storagePath: finalPath } = await uploadObjectWithRlsFallback({
    bucket,
    storagePath,
    file: params.file,
    contentType,
    upsert: false,
  });

  return {
    name: params.file.name,
    url: publicUrl,
    storage_path: finalPath,
    type: contentType,
    size_bytes: params.file.size,
  };
}

export async function uploadVideoToSocialHubFiles(params: {
  file: File;
  institutionShortCode: string | null | undefined;
  courseCode: string;
}): Promise<ResourceAttachment> {
  if (params.file.size > MAX_VIDEO_FILE_SIZE_BYTES) {
    throw new Error(
      `"${params.file.name}" exceeds the 50 MB direct upload limit. Use the Large-File External Link tab instead.`
    );
  }

  const bucket: StorageBucketName = 'social-hub-files';
  const storagePath = normalizeStorageObjectPath(
    `videos/${buildScholarStoragePath(
      params.institutionShortCode,
      params.courseCode,
      params.file.name
    )}`
  );

  const contentType = resolveUploadContentType(params.file);
  const { publicUrl, storagePath: finalPath } = await uploadObjectWithRlsFallback({
    bucket,
    storagePath,
    file: params.file,
    contentType,
    upsert: false,
  });

  return {
    name: params.file.name,
    url: publicUrl,
    storage_path: finalPath,
    type: contentType,
    size_bytes: params.file.size,
  };
}

export async function uploadPdfToScholarFiles(params: {
  file: File;
  institutionShortCode: string | null | undefined;
  courseCode: string;
}): Promise<string> {
  const uploaded = await uploadFileToScholarFiles(params);
  return uploaded.url;
}

export interface CreateStudyResourceInput {
  title: string;
  hubType: HubType;
  category?: string | null;
  institutionId: string | null;
  programId: string | null;
  courseCode?: string | null;
  academicYear?: number | null;
  mediaUrl: string;
  videoUrl?: string | null;
  playlistItemsJson?: ResourceAttachment[];
  thumbnailUrl?: string | null;
  durationSeconds?: number | null;
  extractedText?: string | null;
  attachmentsJson?: ResourceAttachment[];
  externalUrl?: string | null;
  fileUrl?: string | null;
  storagePath?: string | null;
  sourceType?: ResourceSourceType | null;
  fileSizeBytes?: number | null;
  storageBucket?: StorageBucketName | null;
  mimeType?: string | null;
  isPaid?: boolean;
  priceZmw?: number | null;
  uploadedBy?: string | null;
  contributorId?: string | null;
  submittedByUserId?: string | null;
  submittedByRole?: UserRole | null;
  rewardGranted?: boolean;
  rewardDays?: number | null;
  originScope?: OriginScope;
  approvalStatus?: ApprovalStatus;
  uploadMode?: 'separate' | 'bundle';
  bundleId?: string | null;
  fileCount?: number;
  fileSha256?: string | null;
}

function buildResourcePayloads(params: CreateStudyResourceInput) {
  const safeUserId =
    params.uploadedBy && params.uploadedBy !== ADMIN_SESSION_PROFILE_ID
      ? params.uploadedBy
      : null;
  const safeContributorId =
    params.contributorId && params.contributorId !== ADMIN_SESSION_PROFILE_ID
      ? params.contributorId
      : safeUserId;
  const safeSubmittedByUserId =
    params.submittedByUserId && params.submittedByUserId !== ADMIN_SESSION_PROFILE_ID
      ? params.submittedByUserId
      : safeContributorId;
  const safeSubmittedByRole =
    params.submittedByRole ?? (params.approvalStatus === 'pending' ? 'student' : null);

  const rawHash = (params.fileSha256 ?? '').trim().toLowerCase();
  const cleanFileSha256 = /^[a-f0-9]{64}$/.test(rawHash) ? rawHash : null;

  const resolvedMediaUrl =
    params.mediaUrl?.trim() ||
    params.videoUrl?.trim() ||
    params.externalUrl?.trim() ||
    params.attachmentsJson?.find((item) => item?.url?.trim())?.url?.trim() ||
    params.playlistItemsJson?.find((item) => item?.url?.trim())?.url?.trim() ||
    'https://myscholar.app';

  const normalizedPlaylistItems =
    params.hubType === 'video' ? [] : params.playlistItemsJson ?? [];
  const normalizedSizeBytes =
    typeof params.fileSizeBytes === 'number' && Number.isFinite(params.fileSizeBytes) && params.fileSizeBytes >= 0
      ? Math.round(params.fileSizeBytes)
      : null;
  const normalizedIsPaid = Boolean(params.isPaid);
  const normalizedPriceZmw =
    normalizedIsPaid && typeof params.priceZmw === 'number' && Number.isFinite(params.priceZmw) && params.priceZmw > 0
      ? Math.round(params.priceZmw * 100) / 100
      : null;
  const normalizedUploadMode: 'separate' | 'bundle' =
    params.uploadMode === 'bundle' ? 'bundle' : 'separate';
  const normalizedBundleId =
    normalizedUploadMode === 'bundle' && params.bundleId?.trim() ? params.bundleId.trim() : null;
  const safeAttachmentsJson =
    normalizedUploadMode === 'separate' ? [] : params.attachmentsJson ?? [];
  const safePlaylistItemsJson =
    normalizedUploadMode === 'separate' || params.hubType === 'video'
      ? []
      : normalizedPlaylistItems;
  const normalizedFileCount =
    normalizedUploadMode === 'separate'
      ? 1
      : Math.max(1, Math.round(params.fileCount ?? (safeAttachmentsJson.length || 1)));
  const normalizedRewardDays =
    typeof params.rewardDays === 'number' && Number.isFinite(params.rewardDays) && params.rewardDays >= 0
      ? Math.round(params.rewardDays)
      : 2;
  const resolvedFileUrl =
    params.fileUrl?.trim() ||
    safeAttachmentsJson[0]?.url?.trim() ||
    resolvedMediaUrl;
  const resolvedStoragePath =
    params.storagePath?.trim()
      ? normalizeStorageObjectPath(params.storagePath)
      : safeAttachmentsJson[0]?.storage_path?.trim()
        ? normalizeStorageObjectPath(safeAttachmentsJson[0].storage_path)
        : null;

  const basePayload: Record<string, unknown> = {
    title: params.title.trim(),
    hub_type: params.hubType,
    category:
      params.category?.trim() ||
      (params.hubType === 'video' ? 'lecture_recording' : 'past_paper'),
    institution_id: params.institutionId || null,
    program_id: params.programId || null,
    course_code: (params.courseCode ?? '').trim().toUpperCase(),
    academic_year:
      params.academicYear && Number.isFinite(params.academicYear)
        ? params.academicYear
        : new Date().getFullYear(),
    media_url: resolvedMediaUrl,
    video_url: params.videoUrl?.trim() || null,
    playlist_items_json: safePlaylistItemsJson,
    thumbnail_url: params.thumbnailUrl?.trim() || null,
    duration_seconds: params.durationSeconds ?? null,
    extracted_text: params.extractedText?.trim() || null,
    attachments_json: safeAttachmentsJson,
    external_url: params.externalUrl?.trim() || null,
    uploaded_by: safeUserId,
    contributor_id: safeContributorId,
    origin_scope: params.originScope ?? 'local',
    approval_status: params.approvalStatus ?? 'approved',
    is_demo: false,
  };

  const resolvedStorageBucket =
    params.storageBucket ??
    (params.sourceType === 'external_link'
      ? null
      : params.hubType === 'video'
        ? 'social-hub-files'
        : 'scholar-files');
  const resolvedMimeType =
    params.mimeType?.trim() || safeAttachmentsJson[0]?.type || null;

  const fullPayload: Record<string, unknown> = {
    ...basePayload,
    hub: params.hubType === 'video' ? 'video_hub' : 'file_hub',
    submitted_by_user_id: safeSubmittedByUserId,
    submitted_by_role: safeSubmittedByRole,
    reward_granted: params.rewardGranted === true ? true : false,
    reward_days: normalizedRewardDays,
    file_url: resolvedFileUrl,
    ...(resolvedStoragePath ? { storage_path: resolvedStoragePath } : {}),
    upload_mode: normalizedUploadMode,
    bundle_id: normalizedBundleId,
    file_count: normalizedFileCount,
    ...(resolvedStorageBucket ? { storage_bucket: resolvedStorageBucket } : {}),
    ...(resolvedMimeType ? { mime_type: resolvedMimeType } : {}),
    ...(params.sourceType ? { source_type: params.sourceType } : {}),
    ...(normalizedSizeBytes !== null ? { file_size_bytes: normalizedSizeBytes } : {}),
    ...(normalizedIsPaid ? { is_paid: true, price_zmw: normalizedPriceZmw } : { is_paid: false }),
    ...(cleanFileSha256 ? { file_sha256: cleanFileSha256 } : {}),
  };

  return {
    basePayload,
    fullPayload,
    safeSubmittedByUserId,
    safeSubmittedByRole,
    cleanFileSha256,
    normalizedSizeBytes,
    normalizedIsPaid,
    normalizedPriceZmw,
    normalizedUploadMode,
    normalizedBundleId,
    normalizedFileCount,
    normalizedRewardDays,
    resolvedFileUrl,
    resolvedStoragePath,
  };
}

function hydrateCreatedResource(
  raw: Record<string, unknown>,
  params: CreateStudyResourceInput,
  meta: ReturnType<typeof buildResourcePayloads>
): Resource {
  const row = raw as unknown as Resource;
  return {
    ...row,
    file_url: row.file_url ?? meta.resolvedFileUrl,
    storage_path: row.storage_path ?? meta.resolvedStoragePath,
    submitted_by_user_id: row.submitted_by_user_id ?? meta.safeSubmittedByUserId,
    submitted_by_role: row.submitted_by_role ?? meta.safeSubmittedByRole,
    file_sha256: row.file_sha256 ?? meta.cleanFileSha256,
    source_type: row.source_type ?? params.sourceType ?? null,
    file_size_bytes: row.file_size_bytes ?? meta.normalizedSizeBytes,
    is_paid: row.is_paid ?? meta.normalizedIsPaid,
    price_zmw: row.price_zmw ?? meta.normalizedPriceZmw,
    upload_mode: row.upload_mode ?? meta.normalizedUploadMode,
    bundle_id: row.bundle_id !== undefined ? row.bundle_id : meta.normalizedBundleId,
    file_count: row.file_count ?? meta.normalizedFileCount,
    reward_days: row.reward_days ?? meta.normalizedRewardDays,
    reward_granted:
      typeof row.reward_granted === 'boolean'
        ? row.reward_granted
        : params.rewardGranted === true,
  };
}

export async function createStudyResource(params: CreateStudyResourceInput): Promise<Resource> {
  const meta = buildResourcePayloads(params);

  let data: Record<string, unknown> | null = null;
  let error: { code?: string; message?: string } | null = null;

  try {
    const adminToken =
      params.uploadedBy === ADMIN_SESSION_PROFILE_ID ? getEffectiveAdminSessionToken() : null;
    const token = adminToken || (await getSupabaseAccessToken());
    const serverRes = await fetch('/api/resources', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(meta.fullPayload),
    });

    const resJson = (await serverRes.json().catch(() => ({}))) as {
      resource?: Resource;
      error?: string;
      code?: string;
    };

    if (serverRes.ok && resJson.resource) {
      data = resJson.resource as unknown as Record<string, unknown>;
    } else {
      throw new Error(
        resJson.error || `Failed to save study resource (HTTP ${serverRes.status}).`
      );
    }
  } catch (apiErr) {
    // Only fall back to direct Supabase insert if the API server itself is unreachable.
    const isNetworkError =
      apiErr instanceof TypeError &&
      /fetch|network/i.test(apiErr.message || '');
    if (!isNetworkError) {
      throw apiErr instanceof Error ? apiErr : new Error('Failed to save study resource.');
    }

    let fallbackRes = await supabase
      .from('resources')
      .insert(meta.basePayload)
      .select(RESOURCE_SELECT_MINIMAL)
      .single();
    if (fallbackRes.error && isMissingResourceTrackingColumnError(fallbackRes.error)) {
      const minimalDirect: Record<string, unknown> = {
        title: meta.basePayload.title,
        hub_type: meta.basePayload.hub_type,
        category: meta.basePayload.category,
        institution_id: isValidUuid(meta.basePayload.institution_id)
          ? meta.basePayload.institution_id
          : null,
        program_id: isValidUuid(meta.basePayload.program_id) ? meta.basePayload.program_id : null,
        course_code: meta.basePayload.course_code,
        academic_year: meta.basePayload.academic_year,
        media_url: meta.basePayload.media_url,
        external_url: meta.basePayload.external_url,
        attachments_json: meta.basePayload.attachments_json,
        approval_status: meta.basePayload.approval_status,
        uploaded_by: meta.basePayload.uploaded_by,
      };
      fallbackRes = await supabase
        .from('resources')
        .insert(minimalDirect)
        .select(RESOURCE_SELECT_MINIMAL)
        .single();
    }
    data = (fallbackRes.data as unknown as Record<string, unknown> | null) ?? null;
    error = fallbackRes.error;
  }

  if (
    error &&
    (error.code === '23505' || (error.message ?? '').toLowerCase().includes('duplicate'))
  ) {
    throw new Error(
      'This exact file has already been submitted to My Scholar. Duplicate uploads cannot earn +2 free days.'
    );
  }

  if (error || !data) {
    throw new Error(error?.message || 'Failed to save study resource.');
  }

  invalidateClientCache('resources:');
  const created = hydrateCreatedResource(data, params, meta);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('myscholar:resources-updated', {
        detail: {
          resource: created,
          resources: [created],
          hubType: created.hub_type ?? params.hubType,
        },
      })
    );
  }

  return created;
}

export async function createStudyResourcesBatch(params: {
  uploadMode: 'separate' | 'bundle';
  bundleId?: string | null;
  items: CreateStudyResourceInput[];
}): Promise<Resource[]> {
  if (!params.items.length) {
    throw new Error('At least one file or link is required.');
  }

  const built = params.items.map((item) => ({
    item,
    meta: buildResourcePayloads({
      ...item,
      uploadMode: params.uploadMode,
      bundleId: params.uploadMode === 'bundle' ? (params.bundleId ?? item.bundleId ?? null) : null,
    }),
  }));

  let rawRows: Array<Record<string, unknown>> = [];

  try {
    const isAdminSession = params.items.some((item) => item.uploadedBy === ADMIN_SESSION_PROFILE_ID);
    const adminToken = isAdminSession ? getEffectiveAdminSessionToken() : null;
    const token = adminToken || (await getSupabaseAccessToken());
    const serverRes = await fetch('/api/resources', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        upload_mode: params.uploadMode,
        bundle_id: params.uploadMode === 'bundle' ? (params.bundleId ?? null) : null,
        items: built.map((entry) => entry.meta.fullPayload),
      }),
    });

    const resJson = (await serverRes.json().catch(() => ({}))) as {
      resources?: Resource[];
      resource?: Resource;
      error?: string;
    };

    if (serverRes.ok && Array.isArray(resJson.resources) && resJson.resources.length > 0) {
      rawRows = resJson.resources as unknown as Array<Record<string, unknown>>;
    } else if (serverRes.ok && resJson.resource) {
      rawRows = [resJson.resource as unknown as Record<string, unknown>];
    } else {
      throw new Error(
        resJson.error || `Failed to save study resources (HTTP ${serverRes.status}).`
      );
    }
  } catch (apiErr) {
    const isNetworkError =
      apiErr instanceof TypeError &&
      /fetch|network/i.test(apiErr.message || '');
    if (!isNetworkError) {
      throw apiErr instanceof Error ? apiErr : new Error('Failed to save study resources.');
    }

    const fallbackRes = await supabase
      .from('resources')
      .insert(built.map((entry) => entry.meta.basePayload))
      .select(RESOURCE_SELECT_MINIMAL);

    if (fallbackRes.error || !Array.isArray(fallbackRes.data)) {
      throw new Error(fallbackRes.error?.message || 'Failed to save study resources.');
    }
    rawRows = fallbackRes.data as unknown as Array<Record<string, unknown>>;
  }

  invalidateClientCache('resources:');
  const createdList = rawRows.map((row, idx) => {
    const source = built[idx] ?? built[0];
    return hydrateCreatedResource(row, source.item, source.meta);
  });

  if (typeof window !== 'undefined' && createdList[0]) {
    window.dispatchEvent(
      new CustomEvent('myscholar:resources-updated', {
        detail: {
          resource: createdList[0],
          resources: createdList,
          hubType: createdList[0].hub_type ?? params.items[0].hubType,
        },
      })
    );
  }

  return createdList;
}

export interface SignedResourceAccessResponse {
  signedUrl: string;
  sourceType: ResourceSourceType;
  isExternal: boolean;
  isPaid: boolean;
}

export class ResourceEntitlementError extends Error {
  code?: string;
  status: number;
  priceZmw?: number | null;
  constructor(message: string, status: number, code?: string, priceZmw?: number | null) {
    super(message);
    this.status = status;
    this.code = code;
    this.priceZmw = priceZmw;
  }
}

export async function fetchVideoPlaybackUrl(
  resourceId: string
): Promise<SignedResourceAccessResponse> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new ResourceEntitlementError('Please sign in to play this video.', 401, 'AUTH_REQUIRED');
  }
  const res = await fetch(`/api/video-hub/playback/${encodeURIComponent(resourceId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = (await res.json().catch(() => ({}))) as {
    playbackUrl?: string;
    sourceType?: ResourceSourceType;
    isExternal?: boolean;
    isPaid?: boolean;
    error?: string;
    code?: string;
    priceZmw?: number | null;
  };
  if (!res.ok || !payload.playbackUrl) {
    throw new ResourceEntitlementError(
      payload.error || 'Unable to resolve video playback URL.',
      res.status,
      payload.code,
      payload.priceZmw
    );
  }
  return {
    signedUrl: payload.playbackUrl,
    sourceType: payload.sourceType ?? (payload.isExternal ? 'external_link' : 'uploaded_file'),
    isExternal: Boolean(payload.isExternal),
    isPaid: Boolean(payload.isPaid),
  };
}

export async function fetchResourceSignedAccess(
  resourceId: string
): Promise<SignedResourceAccessResponse> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new ResourceEntitlementError('Please sign in to access this study material.', 401, 'AUTH_REQUIRED');
  }
  const res = await fetch(`/api/resources/${encodeURIComponent(resourceId)}/access`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = (await res.json().catch(() => ({}))) as {
    signedUrl?: string;
    sourceType?: ResourceSourceType;
    isExternal?: boolean;
    isPaid?: boolean;
    error?: string;
    code?: string;
    priceZmw?: number | null;
  };
  if (!res.ok || !payload.signedUrl) {
    throw new ResourceEntitlementError(
      payload.error || 'Unable to access this study material.',
      res.status,
      payload.code,
      payload.priceZmw
    );
  }
  return {
    signedUrl: payload.signedUrl,
    sourceType: payload.sourceType ?? (payload.isExternal ? 'external_link' : 'uploaded_file'),
    isExternal: Boolean(payload.isExternal),
    isPaid: Boolean(payload.isPaid),
  };
}

export interface KuzipaStatusResponse {
  configured: boolean;
  liveVoiceConfigured?: boolean;
  providers?: {
    gemini: boolean;
    groq: boolean;
    openai: boolean;
    openrouter: boolean;
  };
}

export async function checkKuzipaStatus(): Promise<KuzipaStatusResponse> {
  const token = await getSupabaseAccessToken().catch(() => null);
  if (!token) {
    return { configured: true };
  }
  const response = await fetch('/api/kuzipa/status', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    return { configured: true };
  }
  const data = (await response.json()) as Partial<KuzipaStatusResponse>;
  return {
    configured: Boolean(data.configured),
    liveVoiceConfigured: data.liveVoiceConfigured,
    providers: data.providers,
  };
}

export interface KuzipaResponse {
  reply: string;
  provider?: string;
  model?: string;
  providerLabel?: string;
  fallbackUsed?: boolean;
  groundingSources: GroundingSource[];
  webSearchQueries: string[];
}

export interface GoogleSearchResponse {
  answer: string;
  sources: GroundingSource[];
  searchQueries: string[];
}

export const ADMIN_SESSION_PROFILE_ID = '00000000-0000-4000-8000-000000000001';

let activeAdminSessionToken: string | null = null;

export function setActiveAdminToken(token: string | null): void {
  activeAdminSessionToken = token;
}

export function getEffectiveAdminSessionToken(): string | null {
  if (activeAdminSessionToken) return activeAdminSessionToken;
  if (typeof window !== 'undefined') {
    try {
      const stored = window.sessionStorage.getItem('myscholar_admin_token');
      if (stored && stored.trim()) {
        activeAdminSessionToken = stored.trim();
        return activeAdminSessionToken;
      }
    } catch {
      // Ignore storage access errors
    }
  }
  return null;
}

export function createAdminSessionProfile(username: string = 'Admin'): Profile {
  return {
    id: ADMIN_SESSION_PROFILE_ID,
    username,
    email: 'admin@myscholar.zm',
    role: 'admin',
    onboarding_completed: true,
    full_name: 'MyScholar Administrator',
    correspondence_email: 'admin@myscholar.zm',
    phone_number: null,
    institution_id: null,
    institution_name: 'MyScholar Platform',
    is_self_employed: false,
    program_id: null,
    year_of_study: null,
    subscription_tier: 'tier_2',
    trial_ends_at: null,
    subscription_ends_at: null,
    qualifications: 'Platform Administrator',
    years_of_experience: null,
    qualification_doc_url: null,
    qualification_doc_name: null,
    lecturer_verified: true,
    verification_status: 'approved',
    is_suspended: false,
    session_duration_mins: null,
    session_rate_zmw: null,
    created_at: new Date().toISOString(),
  };
}

export function isSyntheticAdminToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const adminTok = getEffectiveAdminSessionToken();
  return Boolean(adminTok && token.trim() === adminTok.trim());
}

/**
 * Returns ONLY a real Supabase Auth user JWT (never falls back to the
 * synthetic Admin Portal HMAC token). Use this for user-scoped API endpoints
 * like Direct Inbox, Notification Preferences, Push Devices, and Student Tuition Bookings.
 */
export async function getSupabaseUserAccessToken(): Promise<string | null> {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAtMs - 30_000) {
    if (!isSyntheticAdminToken(cachedAccessToken)) {
      return cachedAccessToken;
    }
  }
  try {
    const sessionResult = await Promise.race([
      supabase.auth.getSession(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
    ]);
    const session = sessionResult?.data?.session ?? null;
    if (session?.access_token) {
      syncCachedSessionToken(session);
      return session.access_token;
    }
  } catch {
    // No active Supabase Auth user session
  }
  if (cachedAccessToken && !isSyntheticAdminToken(cachedAccessToken)) {
    return cachedAccessToken;
  }
  return null;
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  const userToken = await getSupabaseUserAccessToken();
  if (userToken) return userToken;
  return getEffectiveAdminSessionToken() ?? null;
}

export async function askKuzipa(params: {
  mode: 'study_router' | 'assignment_assistant';
  message: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  matchedResources: Array<{
    id: string;
    title: string;
    course_code: string | null;
    academic_year: number | null;
    category: string | null;
    excerpt: string | null;
    extracted_text?: string | null;
  }>;
  attachment?: {
    name: string;
    mimeType: string;
    kind: 'image' | 'pdf' | 'text';
    extractedText?: string;
    isLikelyScannedPdf?: boolean;
    base64Data?: string;
  } | null;
  useGoogleSearch?: boolean;
}): Promise<KuzipaResponse> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const controller = new AbortController();
  const timeoutMs = Math.max(KUZIPA_TIMEOUT_MS, 45_000);
  const timeoutId = setTimeout(() => {
    controller.abort(new DOMException('Kuzipa AI timed out. Please try again.', 'AbortError'));
  }, timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetch('/api/kuzipa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(params),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new AiServiceError(
          'Kuzipa AI timed out. Please try again with a shorter prompt or click Retry.',
          {
            status: 504,
            code: 'TIMEOUT',
            retryable: true,
          }
        );
      }
      throw new AiServiceError(
        err instanceof Error ? err.message : 'Network error while reaching Kuzipa AI.',
        { status: 500, code: 'INTERNAL_ERROR', retryable: true }
      );
    }

    let data: {
      reply?: string;
      provider?: string;
      model?: string;
      providerLabel?: string;
      fallbackUsed?: boolean;
      groundingSources?: GroundingSource[];
      webSearchQueries?: string[];
      error?: unknown;
      code?: GeminiErrorCode;
      retryable?: boolean;
    } = {};
    const rawText = await response.text();
    try {
      data = (rawText ? JSON.parse(rawText) : {}) as typeof data;
    } catch {
      throw new AiServiceError(
        sanitizeStudentFacingAiError(rawText || response.statusText, response.status),
        {
          status: response.status,
          code: response.status === 503 ? 'AI_BUSY' : 'INTERNAL_ERROR',
          retryable: response.status === 503 || response.status === 429,
        }
      );
    }

    if (!response.ok) {
      const cleanMsg = sanitizeStudentFacingAiError(data.error ?? data, response.status);
      throw new AiServiceError(cleanMsg, {
        status: response.status,
        code:
          data.code ??
          (response.status === 503
            ? 'AI_BUSY'
            : response.status === 429
              ? 'RATE_LIMITED'
              : response.status === 504
                ? 'TIMEOUT'
                : 'INTERNAL_ERROR'),
        retryable:
          data.retryable ??
          (response.status === 503 || response.status === 429 || response.status === 504),
      });
    }

    if (!data.reply) {
      throw new Error('Kuzipa returned an empty response.');
    }

    return {
      reply: data.reply,
      provider: data.provider,
      model: data.model,
      providerLabel: data.providerLabel,
      fallbackUsed: Boolean(data.fallbackUsed),
      groundingSources: Array.isArray(data.groundingSources) ? data.groundingSources : [],
      webSearchQueries: Array.isArray(data.webSearchQueries) ? data.webSearchQueries : [],
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function searchWithGoogleGrounding(params: {
  query: string;
  context: GoogleSearchHubContext;
  courseCode?: string;
}): Promise<GoogleSearchResponse> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new DOMException('Google Search timed out after 25 seconds.', 'AbortError'));
  }, KUZIPA_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch('/api/google-search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(params),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new AiServiceError(
          'Google Search timed out after 25 seconds. Please try again with a shorter query.',
          {
            status: 504,
            code: 'TIMEOUT',
            retryable: true,
          }
        );
      }
      throw new AiServiceError(
        err instanceof Error ? err.message : 'Network error while reaching Google Search.',
        { status: 500, code: 'INTERNAL_ERROR', retryable: true }
      );
    }

    let data: {
      answer?: string;
      sources?: GroundingSource[];
      searchQueries?: string[];
      error?: unknown;
      code?: GeminiErrorCode;
      retryable?: boolean;
    } = {};
    const rawText = await response.text();
    try {
      data = (rawText ? JSON.parse(rawText) : {}) as typeof data;
    } catch {
      throw new AiServiceError(
        sanitizeStudentFacingAiError(rawText || response.statusText, response.status),
        {
          status: response.status,
          code: response.status === 503 ? 'AI_BUSY' : 'INTERNAL_ERROR',
          retryable: response.status === 503 || response.status === 429,
        }
      );
    }

    if (!response.ok) {
      const cleanMsg = sanitizeStudentFacingAiError(data.error ?? data, response.status);
      throw new AiServiceError(cleanMsg, {
        status: response.status,
        code:
          data.code ??
          (response.status === 503
            ? 'AI_BUSY'
            : response.status === 429
              ? 'RATE_LIMITED'
              : response.status === 504
                ? 'TIMEOUT'
                : 'INTERNAL_ERROR'),
        retryable:
          data.retryable ??
          (response.status === 503 || response.status === 429 || response.status === 504),
      });
    }

    return {
      answer: data.answer || '',
      sources: Array.isArray(data.sources) ? data.sources : [],
      searchQueries: Array.isArray(data.searchQueries) ? data.searchQueries : [],
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function isMissingProviderColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = (err.message ?? '').toLowerCase();
  return msg.includes('provider') || msg.includes('schema cache');
}

export async function submitManualCheckoutPayment(params: {
  userId: string;
  plan: string;
  amountZmw: number;
  paymentMethod: PaymentMethodId;
  payerPhone: string;
  paymentReference: string;
}): Promise<{ paymentId: string; paymentReference: string }> {
  const cleanPhone = params.payerPhone.trim();
  const cleanRef = params.paymentReference.trim();
  const roundedAmount = Math.round(Number(params.amountZmw) * 100) / 100;

  if (!cleanRef) {
    throw new Error('Transaction Reference / SMS ID is required.');
  }
  if (!isValidPaymentAmountZmw(roundedAmount)) {
    throw new Error(
      `Payment amount must be greater than ZMW 0 and no more than ZMW ${MAX_PAYMENT_AMOUNT_ZMW.toLocaleString()}.`
    );
  }

  const normalizedPlan = normalizePaymentPlan(params.plan, 'subscription');
  const normalizedMethod = normalizePaymentMethod(params.paymentMethod);

  // Soft uniqueness check before insert when RLS allows reading own/matching references
  const { data: existingRef } = await supabase
    .from('payments')
    .select('id')
    .ilike('payment_reference', cleanRef)
    .limit(1)
    .maybeSingle();

  if (existingRef?.id) {
    throw new Error(
      `Transaction Reference "${cleanRef}" has already been submitted. Please check your SMS or contact WhatsApp +260975431580.`
    );
  }

  const basePayload = {
    user_id: params.userId,
    plan: normalizedPlan,
    amount_zmw: roundedAmount,
    payment_method: normalizedMethod,
    payer_phone: cleanPhone,
    payment_reference: cleanRef,
    reference_code: cleanRef,
    status: 'pending',
  };

  let { data: insertedPayment, error: insertError } = await supabase
    .from('payments')
    .insert({
      ...basePayload,
      provider: normalizedMethod,
    })
    .select('id')
    .single();

  if (insertError && isMissingProviderColumnError(insertError)) {
    const retry = await supabase
      .from('payments')
      .insert(basePayload)
      .select('id')
      .single();
    insertedPayment = retry.data;
    insertError = retry.error;
  }

  if (insertError || !insertedPayment) {
    if (insertError?.code === '23505') {
      throw new Error(
        `Transaction Reference "${cleanRef}" has already been submitted. Please check your SMS or contact WhatsApp +260975431580.`
      );
    }
    throw new Error(
      insertError?.message || 'Unable to record payment request. Please try again.'
    );
  }

  return {
    paymentId: insertedPayment.id,
    paymentReference: cleanRef,
  };
}

export async function upgradeSubscriptionViaPayment(params: {
  userId: string;
  plan: SubscriptionPlanId;
  paymentMethod: PaymentMethodId;
  payerPhone: string;
  paymentReference: string;
}): Promise<{ paymentId: string; paymentReference: string; status: 'pending' }> {
  const planOption = getPlanOption(params.plan);
  const submitted = await submitManualCheckoutPayment({
    userId: params.userId,
    plan: planOption.id,
    amountZmw: planOption.priceZmw,
    paymentMethod: params.paymentMethod,
    payerPhone: params.payerPhone,
    paymentReference: params.paymentReference,
  });

  return {
    paymentId: submitted.paymentId,
    paymentReference: submitted.paymentReference,
    status: 'pending',
  };
}

export interface TypedCheckoutTargetItem {
  id: string;
  title: string;
  subtitle: string | null;
  priceZmw: number;
  uploaderId?: string | null;
}

export interface TypedCheckoutCatalog {
  courses: TypedCheckoutTargetItem[];
  shortCourses: TypedCheckoutTargetItem[];
  papers: TypedCheckoutTargetItem[];
}

export async function fetchTypedCheckoutTargets(): Promise<TypedCheckoutCatalog> {
  const [lecturerCoursesRes, shortCoursesRes, paidResourcesPrimaryRes] = await Promise.all([
    supabase
      .from('lecturer_courses')
      .select('id, course_code, course_title')
      .order('course_code', { ascending: true })
      .limit(100),
    supabase
      .from('short_courses')
      .select('id, title, slug, price_zmw, is_published')
      .eq('is_published', true)
      .order('title', { ascending: true })
      .limit(100),
    supabase
      .from('resources')
      .select(
        'id, title, course_code, category, is_paid, price_zmw, uploaded_by, contributor_id, submitted_by_user_id'
      )
      .eq('is_paid', true)
      .gt('price_zmw', 0)
      .neq('approval_status', 'rejected')
      .order('created_at', { ascending: false })
      .limit(120),
  ]);

  let resourcesData = paidResourcesPrimaryRes.data as Array<{
    id?: string;
    title?: string | null;
    course_code?: string | null;
    category?: string | null;
    is_paid?: boolean | null;
    price_zmw?: number | null;
    uploaded_by?: string | null;
    contributor_id?: string | null;
    submitted_by_user_id?: string | null;
  }> | null;
  let resourcesError = paidResourcesPrimaryRes.error;

  if (resourcesError && isMissingResourceTrackingColumnError(resourcesError)) {
    const legacyPaidRes = await supabase
      .from('resources')
      .select('id, title, course_code, category, is_paid, price_zmw, uploaded_by, contributor_id')
      .eq('is_paid', true)
      .neq('approval_status', 'rejected')
      .order('created_at', { ascending: false })
      .limit(120);
    resourcesData = legacyPaidRes.data as typeof resourcesData;
    resourcesError = legacyPaidRes.error;
  }

  const coursesMap = new Map<string, TypedCheckoutTargetItem>();
  if (!lecturerCoursesRes.error && Array.isArray(lecturerCoursesRes.data)) {
    for (const row of lecturerCoursesRes.data as Array<{
      id?: string;
      course_code?: string | null;
      course_title?: string | null;
    }>) {
      if (row.id && isStrictUuid(row.id) && !coursesMap.has(row.id)) {
        coursesMap.set(row.id, {
          id: row.id,
          title: (row.course_title || row.course_code || 'Lecturer Course').trim(),
          subtitle: row.course_code ? String(row.course_code).trim() : null,
          priceZmw: 30,
        });
      }
    }
  }

  const shortCourses: TypedCheckoutTargetItem[] = [];
  if (!shortCoursesRes.error && Array.isArray(shortCoursesRes.data)) {
    for (const row of shortCoursesRes.data as Array<{
      id?: string;
      title?: string | null;
      slug?: string | null;
      price_zmw?: number | null;
      is_published?: boolean | null;
    }>) {
      if (row.id && isStrictUuid(row.id) && row.is_published === true) {
        shortCourses.push({
          id: row.id,
          title: (row.title || 'Short Course').trim(),
          subtitle: row.slug ? String(row.slug).trim() : null,
          priceZmw: Number(row.price_zmw) > 0 ? Number(row.price_zmw) : 45,
        });
      }
    }
  }

  const papers: TypedCheckoutTargetItem[] = [];
  if (!resourcesError && Array.isArray(resourcesData)) {
    for (const row of resourcesData) {
      if (row.id && isStrictUuid(row.id) && row.is_paid === true) {
        const listedPrice = Number(row.price_zmw ?? 0);
        if (!Number.isFinite(listedPrice) || listedPrice <= 0) continue;
        papers.push({
          id: row.id,
          title: (row.title || 'Paid Study Material').trim(),
          subtitle:
            [row.course_code, row.category].filter(Boolean).join(' · ') || null,
          priceZmw: Math.round(listedPrice * 100) / 100,
          uploaderId:
            row.submitted_by_user_id ?? row.contributor_id ?? row.uploaded_by ?? null,
        });
      }
    }
  }

  return {
    courses: Array.from(coursesMap.values()),
    shortCourses,
    papers,
  };
}

export async function checkActiveEntitlementLedger(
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
  const { data: ledgerRows, error: ledgerErr } = await supabase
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

  // Fallback when entitlement_ledger migration has not been applied yet: inspect user_entitlements / profiles
  const entType =
    keyType === 'paper' ? 'paid_material' : keyType;
  const entResource =
    keyType === 'subscription' ? 'monthly' : keyTarget;

  const activeEnts = await fetchActiveUserEntitlements(cleanUserId);
  if (Array.isArray(activeEnts)) {
    const match = activeEnts.find((e) => {
      const t = String(e.entitlement_type ?? '').trim().toLowerCase();
      const rid = String(e.resource_id ?? '').trim();
      if (keyType === 'subscription') {
        return t === 'subscription';
      }
      return t === entType && rid === entResource;
    });
    if (match) {
      return {
        active: true,
        expiresAt: match.expires_at ? String(match.expires_at) : null,
      };
    }
  }

  if (keyType === 'subscription') {
    const prof = await fetchProfile(cleanUserId);
    const subMs = prof?.subscription_ends_at ? Date.parse(String(prof.subscription_ends_at)) : NaN;
    if (
      prof &&
      prof.subscription_status !== 'revoked' &&
      isPaidSubscriptionTier(prof.subscription_tier) &&
      Number.isFinite(subMs) &&
      subMs > nowMs
    ) {
      return { active: true, expiresAt: prof.subscription_ends_at ?? null };
    }
  }

  return { active: false, expiresAt: null };
}

export async function submitGeneralPaymentRequest(params: {
  amountZmw: number;
  paymentPurpose: string;
  paymentCategory?: PaymentCategory;
  paymentType?: PaymentCategory;
  itemType?: TypedCheckoutItemType;
  itemKey?: string;
  billingMode?: CheckoutBillingMode;
  periods?: number;
  referenceCode?: string;
  plan?: string;
  payerPhone?: string;
  resourceId?: string | null;
  resourceType?: string | null;
  courseId?: string | null;
  shortCourseId?: string | null;
  paperId?: string | null;
  enrollmentId?: string | null;
  lecturerId?: string | null;
  targetTitle?: string | null;
}): Promise<GeneralPaymentRequest> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const cleanRef = params.referenceCode?.trim() || '';
  if (!cleanRef) {
    throw new Error('Reference / SMS Code is mandatory.');
  }

  const resolvedCategory = params.paymentType ?? params.paymentCategory ?? 'general';
  const resolvedPlan = normalizePaymentPlan(
    resolvedCategory === 'short_course'
      ? 'short_course'
      : resolvedCategory === 'paid_material' || resolvedCategory === 'paper'
        ? 'paid_material'
        : params.plan?.trim() ||
          (resolvedCategory === 'subscription' ? 'subscription' : resolvedCategory),
    resolvedCategory
  );

  const res = await fetch('/api/payments/request', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      amount_zmw: Number(params.amountZmw),
      payment_purpose: params.paymentPurpose.trim(),
      payment_category: resolvedCategory,
      payment_type: resolvedCategory,
      item_type: params.itemType,
      item_key: params.itemKey?.trim() || undefined,
      billing_mode: params.billingMode ?? 'standard',
      periods: params.periods ?? 1,
      reference_code: cleanRef,
      plan: resolvedPlan,
      payer_phone: params.payerPhone?.trim() || undefined,
      resource_type: params.resourceType?.trim() || undefined,
      resource_id: params.resourceId?.trim() || undefined,
      course_id: params.courseId ? params.courseId.trim() : params.courseId === null ? null : undefined,
      short_course_id: params.shortCourseId
        ? params.shortCourseId.trim()
        : params.shortCourseId === null
          ? null
          : undefined,
      paper_id: params.paperId ? params.paperId.trim() : params.paperId === null ? null : undefined,
      enrollment_id: params.enrollmentId?.trim() || undefined,
      lecturer_id: params.lecturerId?.trim() || undefined,
      target_title: params.targetTitle?.trim() || undefined,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    request?: GeneralPaymentRequest;
    error?: string;
    detail?: string;
    code?: string;
  };
  if (!res.ok || !data.request) {
    const detail = data.error || data.detail || `Unable to submit payment request (HTTP ${res.status}).`;
    throw new Error(detail);
  }
  return data.request;
}

export async function fetchMyPaymentRequests(): Promise<GeneralPaymentRequest[]> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    return [];
  }
  const res = await fetch('/api/payments/my-requests', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const data = (await res.json().catch(() => ({}))) as {
    requests?: GeneralPaymentRequest[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load your payment requests.');
  }
  return Array.isArray(data.requests) ? data.requests : [];
}

export async function fetchLecturerDirectoryData(): Promise<{
  lecturers: Profile[];
  courses: LecturerCourse[];
}> {
  const [lectResult, courseResult] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        'id, username, role, onboarding_completed, full_name, correspondence_email, phone_number, institution_id, institution_name, is_self_employed, program_id, year_of_study, subscription_tier, trial_ends_at, subscription_ends_at, qualifications, years_of_experience, qualification_doc_url, qualification_doc_name, lecturer_verified, verification_status, is_suspended, session_duration_mins, session_rate_zmw, created_at'
      )
      .eq('role', 'lecturer')
      .eq('lecturer_verified', true)
      .eq('verification_status', 'approved')
      .neq('is_suspended', true)
      .order('full_name', { ascending: true }),
    supabase
      .from('lecturer_courses')
      .select('id, lecturer_id, course_code, course_title, program_id, institution_id, created_at')
      .order('course_code', { ascending: true }),
  ]);

  if (lectResult.error) {
    const isPermissionDenied =
      lectResult.error.code === '42501' ||
      /permission denied for function is_admin/i.test(String(lectResult.error.message ?? ''));
    if (isPermissionDenied) {
      try {
        const token = await getSupabaseAccessToken().catch(() => null);
        if (!token) throw new Error('Sign in to load verified lecturers.');
        const res = await fetch('/api/tuition/lecturers', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const payload = (await res.json()) as { lecturers?: Array<Record<string, unknown>> };
          const mappedLecturers = (payload.lecturers ?? []).map(
            (row) =>
              ({
                ...row,
                id: String(row.id ?? ''),
                username: String(row.username ?? ''),
                role: 'lecturer',
                onboarding_completed: true,
                full_name: (row.full_name as string | null) ?? null,
                correspondence_email: null,
                phone_number: null,
                institution_id: (row.institution_id as string | null) ?? null,
                institution_name: (row.institution_name as string | null) ?? null,
                is_self_employed: Boolean(row.is_self_employed),
                program_id: (row.program_id as string | null) ?? null,
                year_of_study: (row.year_of_study as number | null) ?? null,
                subscription_tier: (row.subscription_tier as Profile['subscription_tier']) ?? 'tier_2',
                lecturer_verified: true,
                verification_status: 'approved',
                is_suspended: false,
                session_duration_mins: Number(row.session_duration_mins ?? 60) || 60,
                session_rate_zmw:
                  row.session_rate_zmw !== null && row.session_rate_zmw !== undefined
                    ? Number(row.session_rate_zmw)
                    : null,
              }) as Profile
          );
          return {
            lecturers: mappedLecturers,
            courses: courseResult.error ? [] : ((courseResult.data ?? []) as LecturerCourse[]),
          };
        }
      } catch {
        // Fall through and log original error below
      }
    }
    logSupabaseError('profiles', 'select_verified_lecturers', lectResult.error);
    throw new Error(`Failed to load lecturers: ${lectResult.error.message}`);
  }
  if (courseResult.error) {
    logSupabaseError('lecturer_courses', 'select', courseResult.error);
    throw new Error(`Failed to load eligible courses: ${courseResult.error.message}`);
  }

  return {
    lecturers: (lectResult.data ?? []) as Profile[],
    courses: (courseResult.data ?? []) as LecturerCourse[],
  };
}

const TUITION_BOOKING_SELECT =
  'id, student_id, lecturer_id, course_code, session_date, duration_mins, gross_amount_zmw, status, session_mode, meeting_link_or_location, created_at';

export async function fetchStudentBookings(studentId: string): Promise<TuitionBooking[]> {
  const { data, error } = await supabase
    .from('tuition_bookings')
    .select(TUITION_BOOKING_SELECT)
    .eq('student_id', studentId)
    .order('session_date', { ascending: false });

  if (error) {
    logSupabaseError('tuition_bookings', 'select_student', error);
    throw new Error(`Failed to load your tuition bookings: ${error.message}`);
  }

  const rows = (data ?? []) as TuitionBooking[];
  const lecturerIds = sanitizeFilterIds(
    rows.map((r) => r.lecturer_id),
    { uuidOnly: true }
  );
  if (lecturerIds.length === 0) return rows;

  const { data: lectProfiles } = await supabase
    .from('profiles')
    .select('id, full_name, username')
    .in('id', lecturerIds);

  const map = new Map(
    ((lectProfiles ?? []) as Array<{ id: string; full_name: string | null; username: string }>).map(
      (p) => [p.id, p]
    )
  );

  return rows.map((row) => ({
    ...row,
    lecturer: map.get(row.lecturer_id) ?? null,
  }));
}

export async function createTuitionBooking(params: {
  studentId: string;
  lecturerId: string;
  courseCode: string;
  sessionDateIso: string;
  durationMins: number;
  grossAmountZmw: number;
  sessionMode?: SessionMode;
}): Promise<TuitionBooking> {
  const { data, error } = await supabase
    .from('tuition_bookings')
    .insert({
      student_id: params.studentId,
      lecturer_id: params.lecturerId,
      course_code: params.courseCode.trim().toUpperCase(),
      session_date: params.sessionDateIso,
      duration_mins: params.durationMins,
      gross_amount_zmw: params.grossAmountZmw,
      session_mode: params.sessionMode ?? 'online',
      status: 'pending',
    })
    .select(TUITION_BOOKING_SELECT)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to create tuition booking.');
  }

  return data as TuitionBooking;
}

export async function fetchLecturerWorkspaceData(
  lecturerId: string,
  options?: { includeBookings?: boolean }
): Promise<{
  courses: LecturerCourse[];
  bookings: TuitionBooking[];
  ledger: CommissionLedgerEntry[];
}> {
  const includeBookings = options?.includeBookings !== false;

  const [courseResult, bookingResult, ledgerResult] = await Promise.all([
    supabase
      .from('lecturer_courses')
      .select('id, lecturer_id, course_code, course_title, program_id, institution_id, created_at')
      .eq('lecturer_id', lecturerId)
      .order('created_at', { ascending: false }),
    includeBookings
      ? supabase
          .from('tuition_bookings')
          .select(TUITION_BOOKING_SELECT)
          .eq('lecturer_id', lecturerId)
          .order('session_date', { ascending: true })
      : Promise.resolve({ data: [] as TuitionBooking[], error: null }),
    supabase
      .from('commission_ledger')
      .select(
        'id, booking_id, lecturer_id, gross_amount_zmw, platform_commission_zmw, tax_deducted_zmw, lecturer_net_zmw, payout_status, paid_out_at, created_at'
      )
      .eq('lecturer_id', lecturerId)
      .order('created_at', { ascending: false }),
  ]);

  if (courseResult.error) {
    logSupabaseError('lecturer_courses', 'select_workspace', courseResult.error);
    throw new Error(`Failed to load eligible courses: ${courseResult.error.message}`);
  }
  if (bookingResult.error) {
    logSupabaseError('tuition_bookings', 'select_lecturer', bookingResult.error);
    throw new Error(`Failed to load tuition bookings: ${bookingResult.error.message}`);
  }
  if (ledgerResult.error) {
    logSupabaseError('commission_ledger', 'select_lecturer', ledgerResult.error);
    throw new Error(`Failed to load commission ledger: ${ledgerResult.error.message}`);
  }

  const bookingRows = (bookingResult.data ?? []) as TuitionBooking[];
  const studentIds = includeBookings
    ? sanitizeFilterIds(
        bookingRows.map((b) => b.student_id),
        { uuidOnly: true }
      )
    : [];

  let studentMap = new Map<
    string,
    { id: string; full_name: string | null; username: string; correspondence_email?: string | null }
  >();

  if (studentIds.length > 0) {
    const { data: studentProfiles } = await supabase
      .from('profiles')
      .select('id, full_name, username, correspondence_email')
      .in('id', studentIds);
    if (studentProfiles) {
      studentMap = new Map(
        (
          studentProfiles as Array<{
            id: string;
            full_name: string | null;
            username: string;
            correspondence_email?: string | null;
          }>
        ).map((s) => [s.id, s])
      );
    }
  }

  return {
    courses: (courseResult.data ?? []) as LecturerCourse[],
    bookings: includeBookings
      ? bookingRows.map((b) => ({
          ...b,
          student: studentMap.get(b.student_id) ?? null,
        }))
      : [],
    ledger: (ledgerResult.data ?? []) as CommissionLedgerEntry[],
  };
}

export async function updateLecturerProfileSettings(params: {
  lecturerId: string;
  qualifications: string;
  sessionDurationMins: number;
  sessionRateZmw: number;
}): Promise<Profile> {
  if (params.lecturerId === ADMIN_SESSION_PROFILE_ID) {
    return {
      ...createAdminSessionProfile(),
      qualifications: params.qualifications.trim(),
      session_duration_mins: params.sessionDurationMins,
      session_rate_zmw: params.sessionRateZmw,
    };
  }

  const { data, error } = await supabase
    .from('profiles')
    .update({
      qualifications: params.qualifications.trim(),
      session_duration_mins: params.sessionDurationMins,
      session_rate_zmw: params.sessionRateZmw,
    })
    .eq('id', params.lecturerId)
    .select('*')
    .maybeSingle();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to save lecturer rate and profile settings.');
  }

  return data as Profile;
}

export async function addLecturerCourse(params: {
  lecturerId: string;
  courseCode: string;
  courseTitle: string;
  institutionId: string | null;
  programId: string | null;
}): Promise<LecturerCourse> {
  const { data, error } = await supabase
    .from('lecturer_courses')
    .insert({
      lecturer_id: params.lecturerId,
      course_code: params.courseCode.trim().toUpperCase(),
      course_title: params.courseTitle.trim(),
      institution_id: params.institutionId,
      program_id: params.programId,
    })
    .select('id, lecturer_id, course_code, course_title, program_id, institution_id, created_at')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to add eligible course.');
  }

  return data as LecturerCourse;
}

export async function deleteLecturerCourse(courseId: string): Promise<void> {
  const { error } = await supabase.from('lecturer_courses').delete().eq('id', courseId);
  if (error) {
    throw new Error(error.message);
  }
}

export async function confirmTuitionBooking(params: {
  bookingId: string;
  sessionMode?: SessionMode;
  meetingLinkOrLocation?: string | null;
}): Promise<TuitionBooking> {
  const updatePayload: Record<string, unknown> = {
    status: 'confirmed',
  };
  if (params.sessionMode) {
    updatePayload.session_mode = params.sessionMode;
  }
  if (params.meetingLinkOrLocation !== undefined) {
    updatePayload.meeting_link_or_location = params.meetingLinkOrLocation?.trim() || null;
  }

  const { data, error } = await supabase
    .from('tuition_bookings')
    .update(updatePayload)
    .eq('id', params.bookingId)
    .select(TUITION_BOOKING_SELECT)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to confirm booking.');
  }

  return data as TuitionBooking;
}

export async function updateTuitionBookingMeetingDetails(params: {
  bookingId: string;
  sessionMode?: SessionMode;
  meetingLinkOrLocation: string | null;
}): Promise<TuitionBooking> {
  const updatePayload: Record<string, unknown> = {
    meeting_link_or_location: params.meetingLinkOrLocation?.trim() || null,
  };
  if (params.sessionMode) {
    updatePayload.session_mode = params.sessionMode;
  }

  const { data, error } = await supabase
    .from('tuition_bookings')
    .update(updatePayload)
    .eq('id', params.bookingId)
    .select(TUITION_BOOKING_SELECT)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to update session link or location.');
  }

  return data as TuitionBooking;
}

export async function cancelTuitionBooking(bookingId: string): Promise<TuitionBooking> {
  const { data, error } = await supabase
    .from('tuition_bookings')
    .update({ status: 'cancelled' })
    .eq('id', bookingId)
    .select(TUITION_BOOKING_SELECT)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to cancel booking.');
  }

  return data as TuitionBooking;
}

export async function completeTuitionBookingAndRecordCommission(
  bookingId: string
): Promise<void> {
  const { error } = await supabase.rpc('complete_tuition_booking', {
    p_booking_id: bookingId,
  });

  if (error) {
    throw new Error(error.message || 'Unable to mark session completed and record commission.');
  }
}

export async function fetchQuizlets(): Promise<Quizlet[]> {
  const { data, error } = await supabase
    .from('quizlets')
    .select('id, title, course_code, topic, program_id, institution_id, questions_json, created_at')
    .order('created_at', { ascending: false });

  if (error) {
    logSupabaseError('quizlets', 'select', error);
    throw new Error(`Failed to load quizlets: ${error.message}`);
  }

  return ((data ?? []) as Quizlet[]).map((row) => sanitizeAndValidateQuizlet(row));
}

export async function generateQuizlet(params: {
  topic: string;
  courseCode: string;
  programName?: string | null;
}): Promise<Quizlet> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const response = await fetch('/api/exam-folder/generate-quizlet', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  let data: {
    quizlet?: Quizlet;
    error?: unknown;
    code?: GeminiErrorCode;
    retryable?: boolean;
  } = {};
  const rawText = await response.text();
  try {
    data = (rawText ? JSON.parse(rawText) : {}) as typeof data;
  } catch {
    throw new AiServiceError(
      sanitizeStudentFacingAiError(rawText || response.statusText, response.status),
      {
        status: response.status,
        code: response.status === 503 ? 'AI_BUSY' : 'INTERNAL_ERROR',
        retryable: response.status === 503 || response.status === 429,
      }
    );
  }

  if (!response.ok) {
    const cleanMsg = sanitizeStudentFacingAiError(data.error ?? data, response.status);
    throw new AiServiceError(cleanMsg, {
      status: response.status,
      code:
        data.code ??
        (response.status === 503
          ? 'AI_BUSY'
          : response.status === 429
            ? 'RATE_LIMITED'
            : 'INTERNAL_ERROR'),
      retryable: data.retryable ?? (response.status === 503 || response.status === 429),
    });
  }

  if (!data.quizlet) {
    throw new Error('Failed to generate quizlet.');
  }

  return sanitizeAndValidateQuizlet(data.quizlet);
}

export async function generatePracticeExam(params: {
  topic: string;
  courseCode: string;
  programName?: string | null;
  durationMins?: number;
  difficulty?: ExamDifficulty;
}): Promise<PracticeExam> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const response = await fetch('/api/exam-folder/generate-practice-exam', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  let data: {
    exam?: PracticeExam;
    error?: unknown;
    code?: GeminiErrorCode;
    retryable?: boolean;
  } = {};
  const rawText = await response.text();
  try {
    data = (rawText ? JSON.parse(rawText) : {}) as typeof data;
  } catch {
    throw new AiServiceError(
      sanitizeStudentFacingAiError(rawText || response.statusText, response.status),
      {
        status: response.status,
        code: response.status === 503 ? 'AI_BUSY' : 'INTERNAL_ERROR',
        retryable: response.status === 503 || response.status === 429,
      }
    );
  }

  if (!response.ok) {
    const cleanMsg = sanitizeStudentFacingAiError(data.error ?? data, response.status);
    throw new AiServiceError(cleanMsg, {
      status: response.status,
      code:
        data.code ??
        (response.status === 503
          ? 'AI_BUSY'
          : response.status === 429
            ? 'RATE_LIMITED'
            : 'INTERNAL_ERROR'),
      retryable: data.retryable ?? (response.status === 503 || response.status === 429),
    });
  }

  if (!data.exam) {
    throw new Error('Failed to generate practice exam.');
  }

  return sanitizeAndValidatePracticeExam(data.exam);
}

const PRACTICE_EXAM_SELECT =
  'id, institution_id, program_id, course_code, academic_year, title, duration_mins, questions_json, created_at';

export async function fetchPracticeExams(): Promise<PracticeExam[]> {
  const { data, error } = await supabase
    .from('practice_exams')
    .select(PRACTICE_EXAM_SELECT)
    .order('created_at', { ascending: false });

  if (error) {
    logSupabaseError('practice_exams', 'select', error);
    throw new Error(`Failed to load practice exams: ${error.message}`);
  }
  return (data ?? []).map((row) => sanitizeAndValidatePracticeExam(row as unknown as PracticeExam));
}

export async function fetchPracticeAttempts(userId: string): Promise<PracticeAttempt[]> {
  if (!isQueryableUserUuid(userId)) {
    return [];
  }
  const { data, error } = await supabase
    .from('practice_attempts')
    .select(
      'id, user_id, attempt_type, reference_id, course_code, score_awarded, max_score, answers_json, ai_feedback_json, completed_at'
    )
    .eq('user_id', userId.trim())
    .order('completed_at', { ascending: false });

  if (error) {
    logSupabaseError('practice_attempts', 'select', error);
    throw new Error(`Failed to load past attempts: ${error.message}`);
  }
  return (data ?? []) as PracticeAttempt[];
}

export async function savePracticeAttempt(params: {
  userId: string;
  attemptType: 'quizlet' | 'practice_exam';
  referenceId: string | null;
  courseCode: string | null;
  scoreAwarded: number;
  maxScore: number;
  answersJson: unknown;
  aiFeedbackJson: unknown;
}): Promise<PracticeAttempt> {
  const { data, error } = await supabase
    .from('practice_attempts')
    .insert({
      user_id: params.userId,
      attempt_type: params.attemptType,
      reference_id: params.referenceId,
      course_code: params.courseCode ? params.courseCode.trim().toUpperCase() : null,
      score_awarded: params.scoreAwarded,
      max_score: params.maxScore,
      answers_json: params.answersJson,
      ai_feedback_json: params.aiFeedbackJson,
      completed_at: new Date().toISOString(),
    })
    .select(
      'id, user_id, attempt_type, reference_id, course_code, score_awarded, max_score, answers_json, ai_feedback_json, completed_at'
    )
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to save practice attempt.');
  }
  return data as PracticeAttempt;
}

export async function markPracticeExamShortAnswers(params: {
  examTitle: string;
  courseCode: string;
  items: Array<{
    questionId: string;
    prompt: string;
    maxMarks: number;
    rubricOrAnswer: string;
    studentAnswer: string;
  }>;
}): Promise<ShortAnswerAiFeedback[]> {
  if (params.items.length === 0) return [];

  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const response = await fetch('/api/kuzipa/mark-exam', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  let data: {
    results?: ShortAnswerAiFeedback[];
    error?: unknown;
    code?: GeminiErrorCode;
    retryable?: boolean;
  } = {};
  const rawText = await response.text();
  try {
    data = (rawText ? JSON.parse(rawText) : {}) as typeof data;
  } catch {
    throw new AiServiceError(
      sanitizeStudentFacingAiError(rawText || response.statusText, response.status),
      {
        status: response.status,
        code: response.status === 503 ? 'AI_BUSY' : 'INTERNAL_ERROR',
        retryable: response.status === 503 || response.status === 429,
      }
    );
  }

  if (!response.ok) {
    const cleanMsg = sanitizeStudentFacingAiError(data.error ?? data, response.status);
    throw new AiServiceError(cleanMsg, {
      status: response.status,
      code:
        data.code ??
        (response.status === 503
          ? 'AI_BUSY'
          : response.status === 429
            ? 'RATE_LIMITED'
            : 'INTERNAL_ERROR'),
      retryable: data.retryable ?? (response.status === 503 || response.status === 429),
    });
  }

  return Array.isArray(data.results) ? data.results : [];
}

export async function fetchExamCountdowns(userId: string): Promise<ExamCountdown[]> {
  if (!isQueryableUserUuid(userId)) {
    return [];
  }
  const cleanUserId = userId.trim();
  const { data, error } = await supabase
    .from('exam_countdowns')
    .select('id, user_id, course_code, exam_title, exam_date, venue_or_notes, created_at')
    .eq('user_id', cleanUserId)
    .order('exam_date', { ascending: true });

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return [];
    }
    logSupabaseError('exam_countdowns', 'select', error);
    throw new Error(`Failed to load exam countdowns: ${error.message}`);
  }
  return (data ?? []) as ExamCountdown[];
}

export async function createExamCountdown(params: {
  userId: string;
  courseCode: string;
  examTitle: string;
  examDateIso: string;
  venueOrNotes: string;
}): Promise<ExamCountdown> {
  if (!isQueryableUserUuid(params.userId)) {
    throw new Error('Sign in with a standard scholar account to save exam countdowns.');
  }
  const { data, error } = await supabase
    .from('exam_countdowns')
    .insert({
      user_id: params.userId.trim(),
      course_code: params.courseCode.trim().toUpperCase(),
      exam_title: params.examTitle.trim(),
      exam_date: params.examDateIso,
      venue_or_notes: params.venueOrNotes.trim() || null,
    })
    .select('id, user_id, course_code, exam_title, exam_date, venue_or_notes, created_at')
    .single();

  if (error || !data) {
    logSupabaseError('exam_countdowns', 'insert', error);
    throw new Error(error?.message || 'Unable to add exam countdown.');
  }
  return data as ExamCountdown;
}

export async function updateExamCountdown(params: {
  id: string;
  courseCode: string;
  examTitle: string;
  examDateIso: string;
  venueOrNotes: string;
}): Promise<ExamCountdown> {
  if (!isValidUuid(params.id)) {
    throw new Error('Invalid exam countdown identifier.');
  }
  const { data, error } = await supabase
    .from('exam_countdowns')
    .update({
      course_code: params.courseCode.trim().toUpperCase(),
      exam_title: params.examTitle.trim(),
      exam_date: params.examDateIso,
      venue_or_notes: params.venueOrNotes.trim() || null,
    })
    .eq('id', params.id.trim())
    .select('id, user_id, course_code, exam_title, exam_date, venue_or_notes, created_at')
    .single();

  if (error || !data) {
    logSupabaseError('exam_countdowns', 'update', error);
    throw new Error(error?.message || 'Unable to update exam countdown.');
  }
  return data as ExamCountdown;
}

export async function deleteExamCountdown(id: string): Promise<void> {
  if (!isValidUuid(id)) {
    throw new Error('Invalid exam countdown identifier.');
  }
  const { error } = await supabase.from('exam_countdowns').delete().eq('id', id.trim());
  if (error) {
    logSupabaseError('exam_countdowns', 'delete', error);
    throw new Error(error.message);
  }
}

export async function fetchWeeklyStudyTopics(
  userId: string,
  weekStartDate: string
): Promise<WeeklyStudyTopic[]> {
  const cleanWeek = String(weekStartDate ?? '').trim();
  if (!isQueryableUserUuid(userId) || !cleanWeek) {
    return [];
  }
  const { data, error } = await supabase
    .from('weekly_study_topics')
    .select(
      'id, user_id, course_code, topic_title, week_start_date, target_sessions, completed_sessions, is_completed, created_at'
    )
    .eq('user_id', userId.trim())
    .eq('week_start_date', cleanWeek)
    .order('created_at', { ascending: true });

  if (error) {
    logSupabaseError('weekly_study_topics', 'select', error);
    throw new Error(`Failed to load weekly study topics: ${error.message}`);
  }
  return (data ?? []) as WeeklyStudyTopic[];
}

export async function createWeeklyStudyTopic(params: {
  userId: string;
  courseCode: string;
  topicTitle: string;
  weekStartDate: string;
  targetSessions: number;
}): Promise<WeeklyStudyTopic> {
  const { data, error } = await supabase
    .from('weekly_study_topics')
    .insert({
      user_id: params.userId,
      course_code: params.courseCode.trim().toUpperCase(),
      topic_title: params.topicTitle.trim(),
      week_start_date: params.weekStartDate,
      target_sessions: params.targetSessions,
      completed_sessions: 0,
      is_completed: false,
    })
    .select(
      'id, user_id, course_code, topic_title, week_start_date, target_sessions, completed_sessions, is_completed, created_at'
    )
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to add weekly study topic.');
  }
  return data as WeeklyStudyTopic;
}

export async function updateWeeklyStudyTopic(params: {
  id: string;
  completedSessions: number;
  isCompleted: boolean;
}): Promise<WeeklyStudyTopic> {
  const { data, error } = await supabase
    .from('weekly_study_topics')
    .update({
      completed_sessions: params.completedSessions,
      is_completed: params.isCompleted,
    })
    .eq('id', params.id)
    .select(
      'id, user_id, course_code, topic_title, week_start_date, target_sessions, completed_sessions, is_completed, created_at'
    )
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to update weekly study topic.');
  }
  return data as WeeklyStudyTopic;
}

export async function deleteWeeklyStudyTopic(id: string): Promise<void> {
  const { error } = await supabase.from('weekly_study_topics').delete().eq('id', id);
  if (error) {
    throw new Error(error.message);
  }
}

function parseReminderMetaFromDedupeKey(dedupeKey: string): {
  channel: ReminderChannel;
  reminderType: ReminderType | string;
} {
  if (dedupeKey.startsWith('renewal_3d_') || dedupeKey.startsWith('manual_renewal_')) {
    return { channel: 'both', reminderType: 'renewal_reminder_3d' };
  }
  if (dedupeKey.startsWith('grace_period_')) {
    return { channel: 'both', reminderType: 'grace_period' };
  }
  const match = dedupeKey.match(/^study_(email|in_app|both)_(exam_countdown|weekly_topic|custom)_/);
  if (match) {
    return {
      channel: match[1] as ReminderChannel,
      reminderType: match[2],
    };
  }
  if (dedupeKey.includes('exam_countdown')) {
    return { channel: 'email', reminderType: 'exam_countdown' };
  }
  if (dedupeKey.includes('weekly_topic')) {
    return { channel: 'email', reminderType: 'weekly_topic' };
  }
  return { channel: 'email', reminderType: 'custom' };
}

function mapEmailReminderRow(row: Record<string, unknown>): ReminderQueueItem {
  const dedupeKey = typeof row.dedupe_key === 'string' ? row.dedupe_key : '';
  const inferred = parseReminderMetaFromDedupeKey(dedupeKey);
  return {
    id: String(row.id ?? ''),
    user_id: String(row.user_id ?? ''),
    dedupe_key: dedupeKey || undefined,
    subject: typeof row.subject === 'string' ? row.subject : undefined,
    reminder_type:
      typeof row.reminder_type === 'string' ? row.reminder_type : inferred.reminderType,
    channel: typeof row.channel === 'string' ? row.channel : inferred.channel,
    scheduled_for: String(row.scheduled_for ?? new Date().toISOString()),
    message_body: String(row.text_body ?? row.subject ?? ''),
    delivery_status: typeof row.status === 'string' ? row.status : 'pending',
    recipient_email: typeof row.recipient_email === 'string' ? row.recipient_email : null,
    attempts: typeof row.attempts === 'number' ? row.attempts : 0,
    last_error: typeof row.last_error === 'string' ? row.last_error : null,
    sent_at: typeof row.sent_at === 'string' ? row.sent_at : null,
    created_at: typeof row.created_at === 'string' ? row.created_at : undefined,
  };
}

const CORE_EMAIL_REMINDERS_SELECT =
  'id, user_id, dedupe_key, subject, text_body, scheduled_for, status, attempts, last_error, sent_at, created_at';

export async function fetchReminderQueue(userId: string): Promise<ReminderQueueItem[]> {
  const { data, error } = await supabase
    .from('email_reminders')
    .select(CORE_EMAIL_REMINDERS_SELECT)
    .eq('user_id', userId)
    .order('scheduled_for', { ascending: true });

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return [];
    }
    logSupabaseError('email_reminders', 'select', error);
    throw new Error(`Failed to load email reminders: ${error.message}`);
  }
  return ((data ?? []) as Array<Record<string, unknown>>).map(mapEmailReminderRow);
}

export async function createReminderQueueItem(params: {
  userId: string;
  reminderType: ReminderType;
  channel: ReminderChannel;
  scheduledForIso: string;
  messageBody: string;
  recipientEmail: string | null;
  recipientName?: string | null;
}): Promise<ReminderQueueItem> {
  const cleanBody = params.messageBody.trim();
  let cleanEmail = params.recipientEmail ? normalizeEmail(params.recipientEmail) : null;
  let authUser: { email?: string | null; email_confirmed_at?: string | null } | null = null;
  try {
    authUser = (await supabase.auth.getUser()).data.user;
  } catch {
    authUser = null;
  }
  if (
    (params.channel === 'email' || params.channel === 'both') &&
    authUser &&
    authUser.email &&
    !authUser.email_confirmed_at
  ) {
    throw new Error(
      'Please verify your email address before scheduling email study reminders.'
    );
  }
  if (!cleanEmail) {
    cleanEmail = normalizeEmail(authUser?.email);
  }
  if (!cleanEmail) {
    // Deterministic safe fallback for in-app-only alerts and phone-only accounts
    cleanEmail = `${params.userId}@inapp.myscholar.app`;
  }
  const subject = buildEmailReminderSubject(params.reminderType, cleanBody);
  const htmlBody = buildEmailReminderHtml({
    subject,
    messageBody: cleanBody,
    recipientName: params.recipientName,
  });
  const uniqueSuffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const dedupeKey = `study_${params.channel}_${params.reminderType}_${params.userId}_${uniqueSuffix}`;

  const payload: Record<string, unknown> = {
    user_id: params.userId,
    dedupe_key: dedupeKey,
    recipient_email: cleanEmail,
    reminder_type: params.reminderType,
    channel: params.channel,
    subject,
    html_body: htmlBody,
    text_body: cleanBody,
    scheduled_for: params.scheduledForIso,
    status: 'pending',
    attempts: 0,
    sent_at: null,
  };

  let data: Record<string, unknown> | null = null;
  let error: { code?: string; message?: string; details?: string } | null = null;
  const maxAttempts = 6;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const res = await supabase
      .from('email_reminders')
      .insert(payload)
      .select(CORE_EMAIL_REMINDERS_SELECT)
      .single();
    if (!res.error && res.data) {
      data = res.data as Record<string, unknown>;
      error = null;
      break;
    }
    error = res.error;
    const msg = `${error?.message ?? ''} ${error?.details ?? ''}`;
    const missingMatch =
      msg.match(/Could not find the '([^']+)' column/i) ||
      msg.match(/column "([^"]+)" of relation "email_reminders" does not exist/i);
    if (missingMatch?.[1] && Object.prototype.hasOwnProperty.call(payload, missingMatch[1])) {
      delete payload[missingMatch[1]];
      continue;
    }
    if (
      /recipient_email/i.test(msg) &&
      /null|constraint/i.test(msg) &&
      !payload.recipient_email
    ) {
      payload.recipient_email = `${params.userId}@inapp.myscholar.app`;
      continue;
    }
    if (/reminder_type_check|violates check constraint/i.test(msg) && 'reminder_type' in payload) {
      payload.reminder_type = 'custom';
      continue;
    }
    break;
  }

  if (error || !data) {
    throw new Error(
      error?.code === '42P01' || error?.code === 'PGRST205'
        ? 'Email reminders table is not yet installed in Supabase. Run migration 20261231050000_email_reminders_brevo.sql first.'
        : error?.message || 'Unable to schedule email reminder.'
    );
  }
  const mapped = mapEmailReminderRow(data);
  return {
    ...mapped,
    channel: params.channel,
    reminder_type: params.reminderType,
    recipient_email: cleanEmail,
  };
}

export async function deleteReminderQueueItem(id: string): Promise<void> {
  const { error } = await supabase.from('email_reminders').delete().eq('id', id);
  if (error) {
    throw new Error(error.message);
  }
}

export async function updateProfilePhoneNumber(
  userId: string,
  phoneNumber: string
): Promise<Profile> {
  const normalizedPhone = normalizePhoneToE164(phoneNumber) || phoneNumber.trim();
  if (userId === ADMIN_SESSION_PROFILE_ID) {
    return {
      ...createAdminSessionProfile(),
      phone_number: normalizedPhone,
    };
  }
  const { data, error } = await supabase
    .from('profiles')
    .update({
      phone_number: normalizedPhone,
    })
    .eq('id', userId)
    .select('*')
    .maybeSingle();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to update phone number.');
  }
  return data as Profile;
}

// Live short_courses select columns matching live public schema
const SHORT_COURSE_SELECT =
  'id, slug, title, category, instructor_type, instructor_display_name, price_zmw, summary, modules_json, institution_code, preview_slide_limit, is_published';

const SHORT_ENROLLMENT_SELECT =
  'id, user_id, course_id, amount_paid_zmw, completed_modules, completed_at, enrolled_at';

export async function fetchShortCourses(options?: {
  forceRefresh?: boolean;
}): Promise<ShortCourse[] & { count: number }> {
  return cachedAsync(
    'short_courses:catalog',
    20_000,
    async () => {
      let dbCourses: ShortCourse[] = [];
      let exactCount = 0;

      // Primary live query with count: 'exact' and is_published = true
      const { data, count, error } = await supabase
        .from('short_courses')
        .select(SHORT_COURSE_SELECT, { count: 'exact' })
        .eq('is_published', true)
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        dbCourses = data.map((row) =>
          enrichWithCatalogMetadata(row as unknown as ShortCourse)
        );
        exactCount = typeof count === 'number' ? count : dbCourses.length;
      } else if (error) {
        // Fallback if created_at order is not supported on some view/column variation
        const retryRes = await supabase
          .from('short_courses')
          .select(SHORT_COURSE_SELECT, { count: 'exact' })
          .eq('is_published', true);

        if (!retryRes.error && Array.isArray(retryRes.data)) {
          dbCourses = retryRes.data.map((row) =>
            enrichWithCatalogMetadata(row as unknown as ShortCourse)
          );
          exactCount = typeof retryRes.count === 'number' ? retryRes.count : dbCourses.length;
        } else {
          // If direct client query failed (e.g. RLS), fall back to server proxy
          try {
            const rawToken = await getSupabaseAccessToken().catch(() => null);
            const jwt = rawToken && rawToken.split('.').length === 3 ? rawToken : null;
            if (jwt) {
              const res = await fetch('/api/short-courses', {
                headers: { Authorization: `Bearer ${jwt}` },
              });
              if (res.ok) {
                const payload = (await res.json()) as { courses?: ShortCourse[]; count?: number };
                if (Array.isArray(payload.courses)) {
                  dbCourses = payload.courses.map((row) =>
                    enrichWithCatalogMetadata(row as unknown as ShortCourse)
                  );
                  exactCount = typeof payload.count === 'number' ? payload.count : dbCourses.length;
                }
              }
            }
          } catch {
            // ignore
          }

          if (dbCourses.length === 0 && error) {
            logSupabaseError('short_courses', 'select', error);
            throw new Error(`Failed to load short courses: ${error.message}`);
          }
        }
      }

      // Filter out any unbacked/invalid items: must have valid UUID and is_published === true
      const validCourses = dbCourses.filter(
        (c) => isStrictUuid(c.id) && c.is_published === true
      );

      const result = Object.assign(validCourses, {
        count: Math.max(exactCount, validCourses.length),
      });

      return result;
    },
    options
  );
}

export interface ShortCoursesCatalogStats {
  published_count: number;
  draft_count: number;
  total_count: number;
  latest_check_marker: string | null;
}

function buildShortCourseStatsSignature(stats: ShortCoursesCatalogStats): string {
  return `${stats.published_count}:${stats.draft_count}:${stats.total_count}:${stats.latest_check_marker ?? ''}`;
}

/**
 * Subscribe to live changes on public.short_courses (insert, update, delete, publish toggle)
 * using Supabase Realtime plus lightweight stats drift detection on focus, visibility restore,
 * and a 30s interval while the tab is visible.
 */
export function subscribeToShortCourses(
  onChanged: () => void
): () => void {
  let active = true;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastStatsSignature: string | null = null;
  let checkingStats = false;

  const notifyChanged = () => {
    if (!active) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!active) return;
      invalidateClientCache('short_courses:catalog');
      onChanged();
    }, 250);
  };

  const checkForCatalogDrift = async (triggerOnFirstDiff: boolean) => {
    if (!active || checkingStats) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    checkingStats = true;
    try {
      const stats = await fetchShortCoursesCatalogStats();
      if (!active || !stats) return;
      const nextSig = buildShortCourseStatsSignature(stats);
      if (lastStatsSignature === null) {
        lastStatsSignature = nextSig;
        if (triggerOnFirstDiff) return;
      } else if (nextSig !== lastStatsSignature) {
        lastStatsSignature = nextSig;
        notifyChanged();
      }
    } finally {
      checkingStats = false;
    }
  };

  // Seed baseline signature without firing an extra fetch on initial mount
  void checkForCatalogDrift(true);

  const channel = supabase
    .channel(`realtime:public:short_courses:${Math.random().toString(36).slice(2, 10)}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'short_courses',
      },
      () => {
        void checkForCatalogDrift(false);
        notifyChanged();
      }
    )
    .subscribe();

  const onWindowFocus = () => {
    void checkForCatalogDrift(false);
  };
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void checkForCatalogDrift(false);
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onWindowFocus);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const pollTimer = setInterval(() => {
    void checkForCatalogDrift(false);
  }, 30_000);

  return () => {
    active = false;
    clearInterval(pollTimer);
    if (debounceTimer) clearTimeout(debounceTimer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onWindowFocus);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    void supabase.removeChannel(channel);
  };
}

/**
 * Fetch live aggregate stats from short_courses_catalog_stats (or short_courses_meta fallback)
 * to track additions, removals, and publish/unpublish changes without hardcoded counts.
 */
export async function fetchShortCoursesCatalogStats(): Promise<ShortCoursesCatalogStats | null> {
  try {
    const { data: statsData, error: statsErr } = await supabase
      .from('short_courses_catalog_stats')
      .select('published_count, draft_count, total_count, latest_check_marker')
      .maybeSingle();

    if (!statsErr && statsData) {
      const row = statsData as Record<string, unknown>;
      return {
        published_count: Number(row.published_count ?? row.published_courses ?? row.total_published ?? 0),
        draft_count: Number(row.draft_count ?? 0),
        total_count: Number(row.total_count ?? row.total_courses ?? row.count ?? 0),
        latest_check_marker: row.latest_check_marker ? String(row.latest_check_marker) : null,
      };
    }

    const { data: metaData, error: metaErr } = await supabase
      .from('short_courses_meta')
      .select('*')
      .maybeSingle();

    if (!metaErr && metaData) {
      const row = metaData as Record<string, unknown>;
      return {
        published_count: Number(row.published_count ?? row.published_courses ?? row.total_published ?? 0),
        draft_count: Number(row.draft_count ?? 0),
        total_count: Number(row.total_count ?? row.total_courses ?? row.count ?? 0),
        latest_check_marker: row.latest_check_marker ? String(row.latest_check_marker) : null,
      };
    }
  } catch {
    // Non-fatal if views not defined
  }
  return null;
}

export async function fetchMyShortCourseEnrollments(
  userId: string
): Promise<ShortCourseEnrollment[]> {
  if (!isQueryableUserUuid(userId)) {
    return [];
  }
  const cleanUserId = userId.trim();
  const { data, error } = await supabase
    .from('short_course_enrollments')
    .select(SHORT_ENROLLMENT_SELECT)
    .eq('user_id', cleanUserId)
    .order('enrolled_at', { ascending: false });

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return [];
    }
    logSupabaseError('short_course_enrollments', 'select', error);
    throw new Error(`Failed to load short course enrollments: ${error.message}`);
  }

  return (data ?? []) as unknown as ShortCourseEnrollment[];
}

/**
 * Ensures a short_course_enrollments row exists before opening the checkout modal
 * using only live schema columns (id, user_id, course_id, amount_paid_zmw, completed_modules, completed_at, enrolled_at).
 */
export async function ensurePendingShortCourseEnrollment(params: {
  userId: string;
  courseId: string;
  amountZmw: number;
}): Promise<{ id: string; status: string } | null> {
  const cleanUserId = String(params.userId ?? '').trim();
  const cleanCourseId = String(params.courseId ?? '').trim();
  if (!isQueryableUserUuid(cleanUserId) || !isValidUuid(cleanCourseId)) return null;

  // Gate on is_published === true in public.short_courses
  const { data: dbCourse, error: courseCheckErr } = await supabase
    .from('short_courses')
    .select('id, is_published')
    .eq('id', cleanCourseId)
    .maybeSingle();

  if (courseCheckErr || !dbCourse || dbCourse.is_published === false) {
    throw new Error('This short course is not published or available for purchase.');
  }

  const { data: existing, error: existingErr } = await supabase
    .from('short_course_enrollments')
    .select('id')
    .eq('user_id', cleanUserId)
    .eq('course_id', cleanCourseId)
    .maybeSingle();

  if (existingErr) {
    logSupabaseError('short_course_enrollments', 'select_existing', existingErr);
  }

  if (existing?.id) {
    return {
      id: String(existing.id),
      status: 'pending_payment',
    };
  }

  const { data: upserted, error: upsertError } = await supabase
    .from('short_course_enrollments')
    .upsert(
      {
        user_id: cleanUserId,
        course_id: cleanCourseId,
        amount_paid_zmw: Number(params.amountZmw) || 0,
        completed_modules: [],
        completed_at: null,
      },
      { onConflict: 'user_id,course_id' }
    )
    .select('id')
    .maybeSingle();

  if (upsertError) {
    if (upsertError.code === '23505') {
      const { data: retryExisting } = await supabase
        .from('short_course_enrollments')
        .select('id')
        .eq('user_id', cleanUserId)
        .eq('course_id', cleanCourseId)
        .maybeSingle();
      if (retryExisting?.id) {
        return { id: String(retryExisting.id), status: 'pending_payment' };
      }
    }
    logSupabaseError('short_course_enrollments', 'upsert_pending_payment', upsertError);
    throw new Error(
      `Unable to prepare short course enrollment: ${upsertError.message}${upsertError.code ? ` (${upsertError.code})` : ''}`
    );
  }

  return upserted?.id
    ? {
        id: String(upserted.id),
        status: 'pending_payment',
      }
    : null;
}

export async function enrollInShortCourse(params: {
  userId: string;
  courseId: string;
  amountPaidZmw: number;
}): Promise<ShortCourseEnrollment> {
  if (!isQueryableUserUuid(params.userId) || !isValidUuid(params.courseId)) {
    throw new Error('Invalid user or short course identifier.');
  }
  const { data, error } = await supabase
    .from('short_course_enrollments')
    .insert({
      user_id: params.userId.trim(),
      course_id: params.courseId.trim(),
      amount_paid_zmw: params.amountPaidZmw,
      completed_modules: [],
      completed_at: null,
    })
    .select(SHORT_ENROLLMENT_SELECT)
    .single();

  if (error || !data) {
    logSupabaseError('short_course_enrollments', 'insert', error);
    throw new Error(error?.message || 'Unable to complete short course enrollment.');
  }
  return data as ShortCourseEnrollment;
}

export async function updateShortCourseModuleProgress(params: {
  enrollmentId: string;
  completedModules: string[];
  isAllCompleted: boolean;
}): Promise<ShortCourseEnrollment> {
  if (!isValidUuid(params.enrollmentId)) {
    throw new Error('Invalid enrollment identifier.');
  }
  const { data, error } = await supabase
    .from('short_course_enrollments')
    .update({
      completed_modules: params.completedModules,
      completed_at: params.isAllCompleted ? new Date().toISOString() : null,
    })
    .eq('id', params.enrollmentId.trim())
    .select(SHORT_ENROLLMENT_SELECT)
    .single();

  if (error || !data) {
    logSupabaseError('short_course_enrollments', 'update_progress', error);
    throw new Error(error?.message || 'Unable to update module completion progress.');
  }
  return data as ShortCourseEnrollment;
}

export async function createLecturerShortCourse(params: {
  lecturerId: string | null;
  instructorDisplayName: string;
  instructorType: ShortCourseInstructorType;
  title: string;
  summary: string;
  category: string;
  priceZmw: number;
  modules: ShortCourseModule[];
}): Promise<ShortCourse> {
  const safeSlugBase = params.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'short-course';
  const safePrice = Math.max(0, Math.min(500, Math.round(Number(params.priceZmw || 0) * 100) / 100));
  const basePayload = {
    title: params.title.trim(),
    slug: `${safeSlugBase}-${Date.now().toString(36)}`,
    summary: params.summary.trim(),
    category: params.category.trim(),
    instructor_type: params.instructorType,
    instructor_display_name: params.instructorDisplayName.trim(),
    lecturer_id: params.lecturerId,
    price_zmw: safePrice,
    modules_json: params.modules,
    institution_code: 'GEN',
    preview_slide_limit: 2,
    is_published: true,
  };

  const { data, error } = await supabase
    .from('short_courses')
    .insert(basePayload)
    .select(SHORT_COURSE_SELECT)
    .single();

  if (error || !data) {
    logSupabaseError('short_courses', 'insert', error);
    throw new Error(error?.message || 'Unable to publish short course.');
  }
  return data as unknown as ShortCourse;
}

export async function generateShortCourseSlides(params: {
  title: string;
  courseCode?: string;
  summary?: string;
  moduleTitle?: string;
  durationWeeks?: number;
  slidesPerUnit?: number;
}): Promise<{ slides: ShortCourseSlide[]; worksheetOutline: string }> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Sign in as a verified lecturer or administrator to generate slides.');
  }
  const res = await fetch('/api/short-courses/generate-slides', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    slides?: ShortCourseSlide[];
    worksheetOutline?: string;
    error?: string;
  };
  if (!res.ok || !Array.isArray(payload.slides)) {
    throw new Error(payload.error || 'Unable to generate short course slides right now.');
  }
  return {
    slides: payload.slides,
    worksheetOutline: payload.worksheetOutline ?? '',
  };
}

export interface GeneratedUnitsBatchResponse {
  units: ShortCourseModule[];
  batchMeta: {
    unitStartIndex: number;
    unitCount: number;
    totalUnits: number;
    slidesPerUnit: number;
    nextUnitStartIndex: number | null;
    done: boolean;
  };
  provider: string;
}

export async function generateShortCourseUnitsBatch(params: {
  title: string;
  courseCode?: string;
  summary?: string;
  durationWeeks?: number;
  totalUnits: number;
  unitStartIndex: number;
  unitBatchSize?: number;
  slidesPerUnit?: number;
  unitTitles?: string[];
}): Promise<GeneratedUnitsBatchResponse> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Sign in as a verified lecturer or administrator to generate course units.');
  }
  const res = await fetch('/api/short-courses/generate-slides', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      ...params,
      batchMode: true,
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as Partial<GeneratedUnitsBatchResponse> & {
    error?: string;
  };
  if (!res.ok || !Array.isArray(payload.units) || !payload.batchMeta) {
    throw new Error(payload.error || 'Unable to generate course units right now.');
  }
  return {
    units: payload.units,
    batchMeta: payload.batchMeta,
    provider: payload.provider ?? 'ai',
  };
}

export interface AdminResourceRow extends Resource {
  contributor?: {
    id: string;
    username: string;
    full_name: string | null;
    email?: string | null;
    role?: string | null;
    subscription_tier?: string | null;
    trial_ends_at?: string | null;
  } | null;
}

export interface AdminPaymentRecord {
  id: string;
  user_id: string;
  plan?: string | null;
  amount_zmw: number;
  provider?: string | null;
  payment_method?: string | null;
  payer_phone?: string | null;
  payment_reference?: string | null;
  payment_purpose?: string | null;
  payment_category?: string | null;
  payment_type?: string | null;
  course_id?: string | null;
  enrollment_id?: string | null;
  lecturer_id?: string | null;
  paper_id?: string | null;
  resource_type?: string | null;
  resource_id?: string | null;
  target_title?: string | null;
  target_label?: string | null;
  reference_code?: string | null;
  metadata?: Record<string, unknown> | null;
  status: 'pending' | 'approved' | 'completed' | 'rejected' | string;
  verification_status?: 'pending_verification' | 'verified' | 'rejected' | string | null;
  verified_by?: string | null;
  verified_at?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  expires_at?: string | null;
  admin_notes?: string | null;
  rejection_reason?: string | null;
  audit_log?: Array<Record<string, unknown>> | null;
  created_at?: string | null;
  payer?: {
    id: string;
    username: string;
    full_name: string | null;
    email?: string | null;
  } | null;
}

export interface AdminOverviewPayload {
  usingServiceRole: boolean;
  warnings?: string[];
  counts: {
    totalStudents: number;
    totalLecturers: number;
    approvedLecturers: number;
    pendingLecturersCount: number;
    pendingContributionsCount?: number;
    pendingPaymentsCount?: number;
    suspendedUsersCount: number;
    totalBookings: number;
    totalShortCourses: number;
    totalResources: number;
    totalSocialPosts?: number;
    totalStudyRooms?: number;
    totalStudyGroups?: number;
    totalMarketplacePlayers?: number;
    totalPeerConnections?: number;
    pendingPeerRequestsCount?: number;
  };
  profiles: Array<
    Profile & {
      is_marketplace_player?: boolean;
      peer_count?: number;
      pending_peer_requests_count?: number;
    }
  >;
  pendingLecturers: Profile[];
  resources?: AdminResourceRow[];
  socialPosts?: SocialPost[];
  studyRooms?: AdminStudyRoomRow[];
  studyGroups?: AdminStudyGroupRow[];
  payments?: AdminPaymentRecord[];
  finance?: {
    adminTransactions: RawAdminFinancialTransaction[];
    commissionLedger: AdminCommissionLedgerRow[];
    bookings: TuitionBooking[];
    shortCourses: ShortCourse[];
    enrollments: ShortCourseEnrollment[];
  };
}

export interface AdminStudyRoomRow {
  id: string;
  room_name?: string | null;
  title?: string | null;
  topic?: string | null;
  course_code?: string | null;
  host_id?: string | null;
  host_name?: string | null;
  status?: string | null;
  participants_count?: number | null;
  max_participants?: number | null;
  scheduled_time?: string | null;
  room_link?: string | null;
  created_at?: string | null;
}

export interface AdminStudyGroupRow {
  id: string;
  name?: string | null;
  title?: string | null;
  course_code?: string | null;
  description?: string | null;
  created_by?: string | null;
  creator_name?: string | null;
  members_count?: number | null;
  is_private?: boolean | null;
  created_at?: string | null;
}

export async function adminLoginRequest(
  username: string,
  password: string
): Promise<{ token: string; admin: { username: string } }> {
  try {
    const res = await resilientFetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = (await res.json()) as {
      token?: string;
      admin?: { username: string };
      error?: string;
    };
    if (!res.ok || !data.token || !data.admin) {
      throw new Error(data.error || 'Admin authentication failed.');
    }
    return { token: data.token, admin: data.admin };
  } catch (err) {
    throw toFriendlyFetchError(
      err,
      'Unable to reach the Admin authentication server. Please check your connection and try again.'
    );
  }
}

export async function fetchAdminOverview(adminToken: string): Promise<AdminOverviewPayload> {
  try {
    const res = await resilientFetch('/api/admin/overview', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const data = (await res.json()) as AdminOverviewPayload & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to load Admin Portal overview.');
    }
    return data;
  } catch (err) {
    throw toFriendlyFetchError(
      err,
      'Unable to load Admin Portal users and overview. Please check your connection and tap Refresh.'
    );
  }
}

export async function fetchSignedCredentialUrl(
  adminToken: string,
  docUrlOrPath: string,
  bucket?: 'lecturer-credentials' | 'scholar-files' | 'social-hub-files'
): Promise<string> {
  const res = await resilientFetch('/api/admin/signed-doc-url', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ docUrlOrPath, ...(bucket ? { bucket } : {}) }),
  });
  const data = (await res.json()) as { url?: string; error?: string };
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Unable to generate document access link.');
  }
  return data.url;
}

export async function decideLecturerStatus(
  adminToken: string,
  lecturerId: string,
  decision: 'approve' | 'reject'
): Promise<Profile> {
  const res = await fetch(`/api/admin/lecturers/${encodeURIComponent(lecturerId)}/decision`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ decision }),
  });
  const data = (await res.json()) as { profile?: Profile; error?: string };
  if (!res.ok || !data.profile) {
    throw new Error(data.error || 'Unable to update lecturer approval decision.');
  }
  return data.profile;
}

export async function updateUserAccessByAdmin(
  adminToken: string,
  userId: string,
  payload: {
    subscription_tier?: 'trial' | 'tier_2';
    role?: UserRole;
  }
): Promise<Profile> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/access`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { profile?: Profile; error?: string };
  if (!res.ok || !data.profile) {
    throw new Error(data.error || 'Unable to update user tier or role.');
  }
  return data.profile;
}

export async function toggleUserSuspended(
  adminToken: string,
  userId: string,
  suspend: boolean
): Promise<Profile> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/suspend`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ suspend }),
  });
  const data = (await res.json()) as { profile?: Profile; error?: string };
  if (!res.ok || !data.profile) {
    throw new Error(data.error || 'Unable to update user suspension status.');
  }
  return data.profile;
}

export async function removeUserByAdmin(
  adminToken: string,
  userId: string
): Promise<void> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const data = (await res.json()) as { deletedId?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to delete user.');
  }
}

export async function updateResourceByAdmin(
  adminToken: string,
  resourceId: string,
  payload: {
    title?: string;
    course_code?: string;
    category?: string;
    academic_year?: number | null;
    origin_scope?: OriginScope;
    approval_status?: ApprovalStatus;
    is_paid?: boolean;
    price_zmw?: number | null;
  }
): Promise<Resource> {
  const res = await fetch(`/api/admin/resources/${encodeURIComponent(resourceId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { resource?: Resource; error?: string };
  if (!res.ok || !data.resource) {
    throw new Error(data.error || 'Unable to update study resource.');
  }
  return data.resource;
}

export async function decideResourceContribution(
  adminToken: string,
  resourceId: string,
  decision: 'approve' | 'reject'
): Promise<{
  resource: Resource;
  rewardedProfile: Profile | null;
  daysAwarded: number;
  bundleAlreadyRewarded?: boolean;
}> {
  const res = await fetch(`/api/admin/resources/${encodeURIComponent(resourceId)}/decision`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ decision }),
  });
  const data = (await res.json()) as {
    resource?: Resource;
    rewardedProfile?: Profile | null;
    daysAwarded?: number;
    bundleAlreadyRewarded?: boolean;
    error?: string;
  };
  if (!res.ok || !data.resource) {
    throw new Error(data.error || 'Unable to process contribution decision.');
  }
  return {
    resource: data.resource,
    rewardedProfile: data.rewardedProfile ?? null,
    daysAwarded: typeof data.daysAwarded === 'number' ? data.daysAwarded : 0,
    bundleAlreadyRewarded: Boolean(data.bundleAlreadyRewarded),
  };
}

export async function decideResourceBundleContribution(
  adminToken: string,
  bundleId: string,
  decision: 'approve' | 'reject'
): Promise<{
  bundleId: string;
  resources: Resource[];
  rewardedProfile: Profile | null;
  daysAwarded: number;
}> {
  const res = await fetch(
    `/api/admin/resources/bundle/${encodeURIComponent(bundleId)}/decision`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ decision }),
    }
  );
  const data = (await res.json()) as {
    bundleId?: string;
    resources?: Resource[];
    rewardedProfile?: Profile | null;
    daysAwarded?: number;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to process bundle decision.');
  }
  return {
    bundleId: data.bundleId ?? bundleId,
    resources: Array.isArray(data.resources) ? data.resources : [],
    rewardedProfile: data.rewardedProfile ?? null,
    daysAwarded: typeof data.daysAwarded === 'number' ? data.daysAwarded : 0,
  };
}

export async function deleteResourceByAdmin(
  adminToken: string,
  resourceId: string
): Promise<void> {
  const res = await fetch(`/api/admin/resources/${encodeURIComponent(resourceId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const data = (await res.json()) as { deletedId?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to remove study resource.');
  }
}

export async function updateOwnStudyResource(
  resourceId: string,
  payload: {
    title?: string;
    course_code?: string;
    category?: string;
    academic_year?: number | null;
    is_paid?: boolean;
    price_zmw?: number | null;
  },
  options?: { adminToken?: string | null }
): Promise<Resource> {
  const token = options?.adminToken || (await getSupabaseAccessToken().catch(() => null));
  if (!token) {
    throw new Error('Please sign in again to edit this item.');
  }
  const res = await fetch(`/api/resources/${encodeURIComponent(resourceId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { resource?: Resource; error?: string };
  if (!res.ok || !data.resource) {
    throw new Error(data.error || 'Unable to update this item.');
  }
  return data.resource;
}

export async function deleteOwnStudyResource(
  resourceId: string,
  options?: { adminToken?: string | null }
): Promise<void> {
  const token = options?.adminToken || (await getSupabaseAccessToken().catch(() => null));
  if (!token) {
    throw new Error('Please sign in again to delete this item.');
  }
  const res = await fetch(`/api/resources/${encodeURIComponent(resourceId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const data = (await res.json().catch(() => ({}))) as { deletedId?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to delete this item.');
  }
}

export async function updateShortCourseByAdmin(
  adminToken: string,
  courseId: string,
  payload: {
    title?: string;
    summary?: string;
    category?: string;
    price_zmw?: number;
    instructor_display_name?: string;
  }
): Promise<ShortCourse> {
  const res = await fetch(`/api/admin/short-courses/${encodeURIComponent(courseId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { shortCourse?: ShortCourse; error?: string };
  if (!res.ok || !data.shortCourse) {
    throw new Error(data.error || 'Unable to update short course.');
  }
  return data.shortCourse;
}

export async function deleteShortCourseByAdmin(
  adminToken: string,
  courseId: string
): Promise<void> {
  const res = await fetch(`/api/admin/short-courses/${encodeURIComponent(courseId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const data = (await res.json()) as { deletedId?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to remove short course.');
  }
}

export async function deleteSocialPostByAdmin(
  adminToken: string,
  postId: string
): Promise<void> {
  const res = await fetch(`/api/admin/social-posts/${encodeURIComponent(postId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const data = (await res.json()) as { deletedId?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to remove social post.');
  }
}

export async function deleteStudyRoomByAdmin(
  adminToken: string,
  roomId: string
): Promise<void> {
  const res = await fetch(`/api/admin/study-rooms/${encodeURIComponent(roomId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const data = (await res.json()) as { deletedId?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to remove study room.');
  }
}

export async function deleteStudyGroupByAdmin(
  adminToken: string,
  groupId: string
): Promise<void> {
  const res = await fetch(`/api/admin/study-groups/${encodeURIComponent(groupId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const data = (await res.json()) as { deletedId?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to remove study group.');
  }
}

export async function markCommissionPaidOut(
  adminToken: string,
  ledgerId: string,
  status: 'paid_out' | 'ready_for_payout' = 'paid_out'
): Promise<AdminCommissionLedgerRow> {
  const res = await fetch(`/api/admin/commissions/${encodeURIComponent(ledgerId)}/payout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ status }),
  });
  const data = (await res.json()) as { entry?: AdminCommissionLedgerRow; error?: string };
  if (!res.ok || !data.entry) {
    throw new Error(data.error || 'Unable to update commission payout status.');
  }
  return data.entry;
}

export async function decidePaymentByAdmin(
  adminToken: string,
  paymentId: string,
  decision: 'approve' | 'reject' | 'refund' | 'cancel' | 'chargeback',
  auditNote?: string
): Promise<{ payment: AdminPaymentRecord; updatedProfile: Profile | null }> {
  const res = await fetch(`/api/admin/payments/${encodeURIComponent(paymentId)}/decision`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      decision,
      ...(auditNote?.trim() ? { auditNote: auditNote.trim() } : {}),
    }),
  });
  const data = (await res.json()) as {
    payment?: AdminPaymentRecord;
    updatedProfile?: Profile | null;
    error?: string;
  };
  if (!res.ok || !data.payment) {
    throw new Error(data.error || 'Unable to process payment decision.');
  }
  return {
    payment: data.payment,
    updatedProfile: data.updatedProfile ?? null,
  };
}

export async function verifyPaymentRequestByAdmin(
  adminToken: string,
  paymentId: string,
  action: 'verify' | 'reject' | 'refund' | 'cancel' | 'chargeback',
  auditNote?: string
): Promise<{ payment: AdminPaymentRecord; updatedProfile: Profile | null }> {
  const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/verify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      action,
      ...(auditNote?.trim() ? { auditNote: auditNote.trim() } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    payment?: AdminPaymentRecord;
    updatedProfile?: Profile | null;
    error?: string;
  };
  if (!res.ok || !data.payment) {
    throw new Error(data.error || 'Unable to verify payment request.');
  }
  return {
    payment: data.payment,
    updatedProfile: data.updatedProfile ?? null,
  };
}

export async function extendUserSubscriptionByAdmin(
  adminToken: string,
  userId: string,
  days: number
): Promise<{ profile: Profile; daysExtended: number }> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/extend-subscription`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ days }),
  });
  const data = (await res.json()) as {
    profile?: Profile;
    daysExtended?: number;
    error?: string;
  };
  if (!res.ok || !data.profile) {
    throw new Error(data.error || 'Unable to extend user subscription.');
  }
  return {
    profile: data.profile,
    daysExtended: typeof data.daysExtended === 'number' ? data.daysExtended : days,
  };
}

const FEATURED_ITEMS_STORAGE_KEY = 'myscholar_featured_content_ids';

export function getFeaturedContentIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FEATURED_ITEMS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function toggleFeaturedContentId(id: string): string[] {
  const current = getFeaturedContentIds();
  const next = current.includes(id) ? current.filter((item) => item !== id) : [id, ...current];
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(FEATURED_ITEMS_STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

export interface FlaggedSocialPostReport {
  postId: string;
  authorName: string;
  courseCode: string | null;
  excerpt: string;
  reason: string;
  reportedBy: string;
  reportedAt: string;
}

const FLAGGED_SOCIAL_POSTS_STORAGE_KEY = 'myscholar_flagged_social_posts';

export function getFlaggedSocialPosts(): FlaggedSocialPostReport[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FLAGGED_SOCIAL_POSTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FlaggedSocialPostReport[]) : [];
  } catch {
    return [];
  }
}

export function reportFlaggedSocialPost(report: {
  postId: string;
  authorName: string;
  courseCode: string | null;
  excerpt: string;
  reason?: string;
  reportedBy: string;
}): FlaggedSocialPostReport {
  const entry: FlaggedSocialPostReport = {
    postId: report.postId,
    authorName: report.authorName,
    courseCode: report.courseCode,
    excerpt: report.excerpt.slice(0, 180),
    reason: report.reason?.trim() || 'Inappropriate or off-topic academic content',
    reportedBy: report.reportedBy,
    reportedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    const existing = getFlaggedSocialPosts().filter((item) => item.postId !== entry.postId);
    window.localStorage.setItem(
      FLAGGED_SOCIAL_POSTS_STORAGE_KEY,
      JSON.stringify([entry, ...existing])
    );
  }
  return entry;
}

export function clearFlaggedSocialPost(postId: string): FlaggedSocialPostReport[] {
  const next = getFlaggedSocialPosts().filter((item) => item.postId !== postId);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(FLAGGED_SOCIAL_POSTS_STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

function isRlsOrPermissionError(
  err: { code?: string; status?: number; message?: string; details?: string } | null | undefined
): boolean {
  if (!err) return false;
  if (err.code === '42501' || err.status === 401 || err.status === 403) return true;
  const combined = `${err.message ?? ''} ${err.details ?? ''}`.toLowerCase();
  return (
    combined.includes('row-level security') ||
    combined.includes('permission denied') ||
    combined.includes('unauthorized') ||
    combined.includes('jwt')
  );
}

async function shouldPreferSocialServerProxy(userId?: string | null): Promise<boolean> {
  if (userId === ADMIN_SESSION_PROFILE_ID) return true;
  const adminTok = getEffectiveAdminSessionToken();
  if (!adminTok) return false;
  const userTok = await getSupabaseUserAccessToken().catch(() => null);
  return !userTok;
}

async function socialProxyJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Authentication required.');
  }
  const headers = new Headers(init.headers ?? {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, {
    ...init,
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(payload?.error || `Request failed (${res.status}).`);
  }
  return payload;
}

export async function fetchSocialPosts(options?: {
  limit?: number;
  beforeCreatedAt?: string | null;
}): Promise<SocialPost[]> {
  const limit =
    typeof options?.limit === 'number' && Number.isFinite(options.limit)
      ? Math.max(1, Math.min(100, Math.floor(options.limit)))
      : 25;

  if (await shouldPreferSocialServerProxy()) {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (options?.beforeCreatedAt) qs.set('beforeCreatedAt', options.beforeCreatedAt);
    const payload = await socialProxyJson<{ posts?: SocialPost[] }>(`/api/social/posts?${qs.toString()}`);
    if (Array.isArray(payload.posts)) {
      return payload.posts;
    }
  }

  let data: unknown[] | null = null;
  let error: { message?: string; code?: string; status?: number; details?: string; hint?: string } | null = null;

  const selectCandidates = [
    'id, author_id, course_code, group_id, post_type, body, shared_url, contact_handle_or_note, attachment_url, attachment_name, attachment_type, created_at',
    'id, author_id, course_code, post_type, body, shared_url, attachment_url, attachment_name, created_at',
    '*',
  ];

  for (const cols of selectCandidates) {
    let query = supabase
      .from('social_posts')
      .select(cols)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (options?.beforeCreatedAt) {
      query = query.lt('created_at', options.beforeCreatedAt);
    }
    const res = await query;
    if (!res.error) {
      data = (res.data ?? []) as unknown[];
      error = null;
      break;
    }
    error = res.error;
    const msg = `${res.error.message ?? ''} ${res.error.details ?? ''}`;
    if (!/column|schema cache|42703|PGRST204/i.test(msg)) {
      break;
    }
  }

  if ((error && isRlsOrPermissionError(error)) || ((error || !data || data.length === 0) && getEffectiveAdminSessionToken())) {
    try {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (options?.beforeCreatedAt) qs.set('beforeCreatedAt', options.beforeCreatedAt);
      const payload = await socialProxyJson<{ posts?: SocialPost[] }>(`/api/social/posts?${qs.toString()}`);
      if (Array.isArray(payload.posts)) {
        return payload.posts;
      }
    } catch {
      // Fall through to legacy overview or error handling
    }
  }

  if ((error || !data || data.length === 0) && !options?.beforeCreatedAt) {
    const adminTok = getEffectiveAdminSessionToken();
    if (adminTok) {
      try {
        const overview = await fetchAdminOverview(adminTok);
        if (Array.isArray(overview.socialPosts) && overview.socialPosts.length > 0) {
          return overview.socialPosts.slice(0, limit);
        }
      } catch {
        // Fall through to normal error handling
      }
    }
  }

  if (error) {
    logSupabaseError('social_posts', 'select', error);
    throw new Error(`Failed to load social feed: ${error.message ?? 'Unknown error'}`);
  }

  const rawPosts = (data ?? []) as Array<Record<string, unknown>>;
  const posts: SocialPost[] = rawPosts.map((p) => ({
    id: String(p.id),
    user_id: String(p.author_id || p.user_id || ''),
    course_code: p.course_code ? String(p.course_code) : null,
    group_id: p.group_id ? String(p.group_id) : null,
    post_type: String(p.post_type || 'discussion'),
    body: String(p.body || ''),
    shared_url: p.shared_url ? String(p.shared_url) : null,
    contact_handle_or_note: p.contact_handle_or_note ? String(p.contact_handle_or_note) : null,
    attachment_url: p.attachment_url ? String(p.attachment_url) : null,
    attachment_name: p.attachment_name ? String(p.attachment_name) : null,
    attachment_type: p.attachment_type ? String(p.attachment_type) : null,
    created_at: p.created_at ? String(p.created_at) : null,
  }));

  const userIds = sanitizeFilterIds(
    posts.map((p) => p.user_id),
    { uuidOnly: true }
  );
  const postIds = sanitizeFilterIds(
    posts.map((p) => p.id),
    { uuidOnly: true }
  );

  let profileMap = new Map<string, Record<string, unknown>>();
  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, username, full_name, role, institution_name, lecturer_verified, verification_status')
      .in('id', userIds);

    profileMap = new Map(
      ((profiles ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
    );
  }

  const reactionsMap = new Map<string, Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>>();
  if (postIds.length > 0) {
    const { data: reactionRows, error: reactionError } = await supabase
      .from('social_post_reactions')
      .select('id, post_id, user_id, reaction_type')
      .in('post_id', postIds);

    if (reactionError) {
      logSupabaseError('social_post_reactions', 'select', reactionError);
    } else if (reactionRows) {
      for (const r of reactionRows as Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>) {
        const list = reactionsMap.get(r.post_id) ?? [];
        list.push(r);
        reactionsMap.set(r.post_id, list);
      }
    }
  }

  return posts.map((post) => ({
    ...post,
    author: (profileMap.get(post.user_id) as SocialPost['author']) ?? null,
    reactions: reactionsMap.get(post.id) ?? [],
  }));
}

export async function toggleSocialPostReaction(params: {
  postId: string;
  userId: string;
  reactionType: string;
}): Promise<Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>> {
  if (await shouldPreferSocialServerProxy(params.userId)) {
    const payload = await socialProxyJson<{
      reactions: Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>;
    }>('/api/social/reactions/toggle', {
      method: 'POST',
      body: JSON.stringify({ postId: params.postId, reactionType: params.reactionType }),
    });
    return payload.reactions ?? [];
  }

  const { data: existing, error: findError } = await supabase
    .from('social_post_reactions')
    .select('id')
    .eq('post_id', params.postId)
    .eq('user_id', params.userId)
    .eq('reaction_type', params.reactionType)
    .maybeSingle();

  if (findError) {
    if (isRlsOrPermissionError(findError)) {
      const payload = await socialProxyJson<{
        reactions: Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>;
      }>('/api/social/reactions/toggle', {
        method: 'POST',
        body: JSON.stringify({ postId: params.postId, reactionType: params.reactionType }),
      });
      return payload.reactions ?? [];
    }
    logSupabaseError('social_post_reactions', 'select_existing', findError);
    throw new Error(`Unable to update reaction: ${findError.message}`);
  }

  if (existing) {
    const { error: delError } = await supabase
      .from('social_post_reactions')
      .delete()
      .eq('id', existing.id);
    if (delError) {
      if (isRlsOrPermissionError(delError)) {
        const payload = await socialProxyJson<{
          reactions: Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>;
        }>('/api/social/reactions/toggle', {
          method: 'POST',
          body: JSON.stringify({ postId: params.postId, reactionType: params.reactionType }),
        });
        return payload.reactions ?? [];
      }
      logSupabaseError('social_post_reactions', 'delete', delError);
      throw new Error(`Unable to remove reaction: ${delError.message}`);
    }
  } else {
    const { error: insError } = await supabase
      .from('social_post_reactions')
      .insert({
        post_id: params.postId,
        user_id: params.userId,
        reaction_type: params.reactionType,
      });
    if (insError) {
      if (isRlsOrPermissionError(insError)) {
        const payload = await socialProxyJson<{
          reactions: Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>;
        }>('/api/social/reactions/toggle', {
          method: 'POST',
          body: JSON.stringify({ postId: params.postId, reactionType: params.reactionType }),
        });
        return payload.reactions ?? [];
      }
      logSupabaseError('social_post_reactions', 'insert', insError);
      throw new Error(`Unable to add reaction: ${insError.message}`);
    }
  }

  const { data: allReactions, error: fetchError } = await supabase
    .from('social_post_reactions')
    .select('id, post_id, user_id, reaction_type')
    .eq('post_id', params.postId);

  if (fetchError) {
    logSupabaseError('social_post_reactions', 'select_after_toggle', fetchError);
    throw new Error(`Unable to refresh reactions: ${fetchError.message}`);
  }

  return (allReactions ?? []) as Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>;
}

export async function createSocialPost(params: {
  userId: string;
  body: string;
  postType: PostType;
  courseCode?: string | null;
  groupId?: string | null;
  sharedUrl?: string | null;
  contactHandleOrNote?: string | null;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
  attachmentType?: string | null;
}): Promise<SocialPost> {
  if (await shouldPreferSocialServerProxy(params.userId)) {
    const payload = await socialProxyJson<{ post: SocialPost }>('/api/social/posts', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    return payload.post;
  }

  const { data, error } = await supabase
    .from('social_posts')
    .insert({
      author_id: params.userId,
      body: params.body.trim(),
      post_type: params.postType,
      course_code: params.courseCode ? params.courseCode.trim().toUpperCase() : null,
      group_id: params.groupId || null,
      shared_url: params.sharedUrl?.trim() || null,
      contact_handle_or_note: params.contactHandleOrNote?.trim() || null,
      attachment_url: params.attachmentUrl?.trim() || null,
      attachment_name: params.attachmentName?.trim() || null,
      attachment_type: params.attachmentType?.trim() || null,
    })
    .select(
      'id, author_id, course_code, group_id, post_type, body, shared_url, contact_handle_or_note, attachment_url, attachment_name, attachment_type, created_at'
    )
    .single();

  if (error || !data) {
    if (error && isRlsOrPermissionError(error)) {
      const payload = await socialProxyJson<{ post: SocialPost }>('/api/social/posts', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      return payload.post;
    }
    throw new Error(error?.message || 'Unable to publish social post.');
  }

  const raw = data as Record<string, unknown>;
  const post: SocialPost = {
    id: String(raw.id),
    user_id: String(raw.author_id || params.userId),
    course_code: raw.course_code ? String(raw.course_code) : null,
    group_id: raw.group_id ? String(raw.group_id) : null,
    post_type: String(raw.post_type || params.postType),
    body: String(raw.body || params.body),
    shared_url: raw.shared_url ? String(raw.shared_url) : null,
    contact_handle_or_note: raw.contact_handle_or_note ? String(raw.contact_handle_or_note) : null,
    attachment_url: raw.attachment_url ? String(raw.attachment_url) : null,
    attachment_name: raw.attachment_name ? String(raw.attachment_name) : null,
    attachment_type: raw.attachment_type ? String(raw.attachment_type) : null,
    created_at: raw.created_at ? String(raw.created_at) : new Date().toISOString(),
    reactions: [],
  };

  const { data: authorProfile } = await supabase
    .from('profiles')
    .select('id, username, full_name, role, institution_name, lecturer_verified, verification_status')
    .eq('id', params.userId)
    .maybeSingle();

  return {
    ...post,
    author: (authorProfile as SocialPost['author']) ?? null,
  };
}

export async function uploadSocialHubFile(
  file: File,
  userId: string
): Promise<{ url: string; name: string; type: string }> {
  const contentType = resolveUploadContentType(file);
  if (await shouldPreferSocialServerProxy(userId)) {
    const token = await getSupabaseAccessToken();
    if (!token) throw new Error('Authentication required.');
    const res = await fetch('/api/social/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': contentType,
        'x-file-name': file.name,
      },
      body: file,
    });
    const data = (await res.json().catch(() => ({}))) as {
      url?: string;
      name?: string;
      type?: string;
      error?: string;
    };
    if (!res.ok || !data.url) {
      throw new Error(data.error || 'Unable to upload attachment.');
    }
    return {
      url: data.url,
      name: data.name || file.name,
      type: data.type || contentType,
    };
  }

  const bucket = 'social-hub-files';
  const sanitizedName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const storagePath = `${userId}/${Date.now()}_${sanitizedName}`;
  const { publicUrl } = await uploadObjectWithRlsFallback({
    bucket,
    storagePath,
    file,
    contentType,
    upsert: false,
  });

  return {
    url: publicUrl,
    name: file.name,
    type: contentType,
  };
}

// In-memory cache for social comment author profiles to avoid redundant DB round trips
const socialAuthorProfileCache = new Map<
  string,
  { id: string; username: string; full_name?: string; role?: string }
>();

interface CachedSocialCommentsEntry {
  comments: SocialComment[];
  cachedAt: number;
}
const socialCommentsCache = new Map<string, CachedSocialCommentsEntry>();
const SOCIAL_COMMENTS_CACHE_TTL_MS = 30_000;

export async function fetchSocialComments(
  postId: string,
  options?: { forceRefresh?: boolean }
): Promise<SocialComment[]> {
  const cleanPostId = postId.trim();
  if (!cleanPostId) return [];

  if (!options?.forceRefresh) {
    const cached = socialCommentsCache.get(cleanPostId);
    if (cached && Date.now() - cached.cachedAt < SOCIAL_COMMENTS_CACHE_TTL_MS) {
      return cached.comments;
    }
  }

  if (await shouldPreferSocialServerProxy()) {
    const payload = await socialProxyJson<{ comments?: SocialComment[] }>(
      `/api/social/comments?postId=${encodeURIComponent(cleanPostId)}`
    );
    const comments = payload.comments ?? [];
    socialCommentsCache.set(cleanPostId, { comments, cachedAt: Date.now() });
    return comments;
  }

  const { data, error } = await supabase
    .from('social_comments')
    .select('id, post_id, author_id, body, created_at')
    .eq('post_id', cleanPostId)
    .order('created_at', { ascending: true })
    .limit(100);

  if (error) {
    if (isRlsOrPermissionError(error)) {
      const payload = await socialProxyJson<{ comments?: SocialComment[] }>(
        `/api/social/comments?postId=${encodeURIComponent(cleanPostId)}`
      );
      const comments = payload.comments ?? [];
      socialCommentsCache.set(cleanPostId, { comments, cachedAt: Date.now() });
      return comments;
    }
    logSupabaseError('social_comments', 'select', error);
    throw new Error(`Failed to load comments: ${error.message}`);
  }

  const rawComments = (data ?? []) as Array<Record<string, unknown>>;
  const comments: SocialComment[] = rawComments.map((c) => ({
    id: String(c.id),
    post_id: String(c.post_id),
    user_id: String(c.author_id || c.user_id || ''),
    body: String(c.body || ''),
    created_at: c.created_at ? String(c.created_at) : null,
  }));

  const userIds = sanitizeFilterIds(
    comments.map((c) => c.user_id),
    { uuidOnly: true }
  );

  // Identify IDs not yet in author profile cache
  const missingIds = userIds.filter((id) => !socialAuthorProfileCache.has(id));

  if (missingIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, username, full_name, role')
      .in('id', missingIds);

    ((profiles ?? []) as Array<Record<string, unknown>>).forEach((p) => {
      const pid = String(p.id);
      socialAuthorProfileCache.set(pid, {
        id: pid,
        username: String(p.username || 'Scholar'),
        full_name: p.full_name ? String(p.full_name) : undefined,
        role: p.role ? String(p.role) : undefined,
      });
    });
  }

  const enriched = comments.map((comment) => ({
    ...comment,
    author: (socialAuthorProfileCache.get(comment.user_id) as SocialComment['author']) ?? null,
  }));

  socialCommentsCache.set(cleanPostId, {
    comments: enriched,
    cachedAt: Date.now(),
  });

  return enriched;
}

export async function createSocialComment(params: {
  postId: string;
  userId: string;
  body: string;
}): Promise<SocialComment> {
  if (await shouldPreferSocialServerProxy(params.userId)) {
    const payload = await socialProxyJson<{ comment: SocialComment }>('/api/social/comments', {
      method: 'POST',
      body: JSON.stringify({ postId: params.postId, body: params.body }),
    });
    const existingCached = socialCommentsCache.get(params.postId);
    if (existingCached) {
      socialCommentsCache.set(params.postId, {
        comments: [...existingCached.comments, payload.comment],
        cachedAt: Date.now(),
      });
    }
    return payload.comment;
  }

  const { data, error } = await supabase
    .from('social_comments')
    .insert({
      post_id: params.postId,
      author_id: params.userId,
      body: params.body.trim(),
    })
    .select('id, post_id, author_id, body, created_at')
    .single();

  if (error || !data) {
    if (error && isRlsOrPermissionError(error)) {
      const payload = await socialProxyJson<{ comment: SocialComment }>('/api/social/comments', {
        method: 'POST',
        body: JSON.stringify({ postId: params.postId, body: params.body }),
      });
      return payload.comment;
    }
    throw new Error(error?.message || 'Unable to post comment.');
  }

  const raw = data as Record<string, unknown>;
  const comment: SocialComment = {
    id: String(raw.id),
    post_id: String(raw.post_id),
    user_id: String(raw.author_id || params.userId),
    body: String(raw.body || params.body),
    created_at: raw.created_at ? String(raw.created_at) : new Date().toISOString(),
  };

  let authorProfile = socialAuthorProfileCache.get(params.userId);
  if (!authorProfile) {
    const { data: profileRow } = await supabase
      .from('profiles')
      .select('id, username, full_name, role')
      .eq('id', params.userId)
      .maybeSingle();

    if (profileRow) {
      authorProfile = {
        id: String(profileRow.id),
        username: String(profileRow.username || 'Scholar'),
        full_name: profileRow.full_name ? String(profileRow.full_name) : undefined,
        role: profileRow.role ? String(profileRow.role) : undefined,
      };
      socialAuthorProfileCache.set(params.userId, authorProfile);
    }
  }

  const finalizedComment: SocialComment = {
    ...comment,
    author: (authorProfile as SocialComment['author']) ?? null,
  };

  // Invalidate cache for this post so subsequent fetches reflect new comment
  const existingCached = socialCommentsCache.get(params.postId);
  if (existingCached) {
    socialCommentsCache.set(params.postId, {
      comments: [...existingCached.comments, finalizedComment],
      cachedAt: Date.now(),
    });
  }

  return finalizedComment;
}

export async function deleteSocialComment(commentId: string, userId: string): Promise<void> {
  if (await shouldPreferSocialServerProxy(userId)) {
    await socialProxyJson<{ ok: boolean }>(`/api/social/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    });
    socialCommentsCache.clear();
    return;
  }

  const { error } = await supabase
    .from('social_comments')
    .delete()
    .eq('id', commentId)
    .eq('author_id', userId);

  if (error) {
    if (isRlsOrPermissionError(error)) {
      await socialProxyJson<{ ok: boolean }>(`/api/social/comments/${encodeURIComponent(commentId)}`, {
        method: 'DELETE',
      });
      socialCommentsCache.clear();
      return;
    }
    throw new Error(`Failed to delete comment: ${error.message}`);
  }

  // Clear comment cache on deletion to prevent stale ghost comments
  socialCommentsCache.clear();
}

export async function fetchStudyGroups(currentUserId: string): Promise<StudyGroup[]> {
  if (await shouldPreferSocialServerProxy(currentUserId)) {
    const payload = await socialProxyJson<{ groups?: StudyGroup[] }>('/api/social/groups');
    if (Array.isArray(payload.groups)) {
      return payload.groups;
    }
  }

  const isSyntheticAdmin = currentUserId === ADMIN_SESSION_PROFILE_ID;
  const [groupRes, memberRes] = await Promise.all([
    supabase
      .from('study_groups')
      .select('id, name, course_code, description, meeting_link_or_note, created_by, created_at')
      .order('created_at', { ascending: false }),
    isSyntheticAdmin
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from('study_group_members')
          .select('id, group_id, user_id, role_in_group, joined_at')
          .eq('user_id', currentUserId),
  ]);

  if (groupRes.error && isRlsOrPermissionError(groupRes.error)) {
    try {
      const payload = await socialProxyJson<{ groups?: StudyGroup[] }>('/api/social/groups');
      if (Array.isArray(payload.groups)) return payload.groups;
    } catch {
      // Fall through to overview or error handling
    }
  }

  if (groupRes.error || (isSyntheticAdmin && (!groupRes.data || groupRes.data.length === 0))) {
    const adminTok = getEffectiveAdminSessionToken();
    if (adminTok) {
      try {
        const overview = await fetchAdminOverview(adminTok);
        if (Array.isArray(overview.studyGroups)) {
          return overview.studyGroups.map((g) => ({
            id: String(g.id),
            name: String(g.name || g.title || 'Study Group'),
            course_code: g.course_code ? String(g.course_code) : null,
            description: g.description ? String(g.description) : null,
            meeting_link_or_note: null,
            created_by: g.created_by ? String(g.created_by) : '',
            created_at: g.created_at ? String(g.created_at) : null,
            member_count: typeof g.members_count === 'number' ? g.members_count : 1,
            is_member: false,
            my_role: null,
          })) as StudyGroup[];
        }
      } catch {
        // Fall through to normal error handling
      }
    }
  }

  if (groupRes.error) {
    logSupabaseError('study_groups', 'select', groupRes.error);
    throw new Error(`Failed to load study groups: ${groupRes.error.message}`);
  }

  const groups = (groupRes.data ?? []) as StudyGroup[];
  const myMemberships = (memberRes.data ?? []) as StudyGroupMember[];
  const membershipMap = new Map(myMemberships.map((m) => [m.group_id, m]));

  const groupIds = groups.map((g) => g.id);
  const memberCounts = new Map<string, number>();

  if (groupIds.length > 0) {
    const { data: allMembers } = await supabase
      .from('study_group_members')
      .select('group_id');
    if (allMembers) {
      for (const m of allMembers as Array<{ group_id: string }>) {
        const count = memberCounts.get(m.group_id) ?? 0;
        memberCounts.set(m.group_id, count + 1);
      }
    }
  }

  return groups.map((group) => {
    const membership = membershipMap.get(group.id);
    return {
      ...group,
      member_count: memberCounts.get(group.id) ?? 1,
      is_member: Boolean(membership),
      my_role: membership?.role_in_group ?? null,
    };
  });
}

export async function createStudyGroup(params: {
  userId: string;
  name: string;
  courseCode?: string | null;
  subject?: string | null;
  description: string;
  meetingLinkOrNote?: string | null;
}): Promise<StudyGroup> {
  if (await shouldPreferSocialServerProxy(params.userId)) {
    const payload = await socialProxyJson<{ group: StudyGroup }>('/api/social/groups', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    return payload.group;
  }

  const normalizedCourseCode = (
    params.courseCode?.trim() ||
    params.subject?.trim() ||
    'GENERAL'
  )
    .toUpperCase()
    .slice(0, 40);

  const { data: groupData, error: groupError } = await supabase
    .from('study_groups')
    .insert({
      name: params.name.trim(),
      course_code: normalizedCourseCode,
      description: params.description.trim(),
      meeting_link_or_note: params.meetingLinkOrNote?.trim() || null,
      created_by: params.userId,
    })
    .select('id, name, course_code, description, meeting_link_or_note, created_by, created_at')
    .single();

  if (groupError || !groupData) {
    if (groupError && isRlsOrPermissionError(groupError)) {
      const payload = await socialProxyJson<{ group: StudyGroup }>('/api/social/groups', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      return payload.group;
    }
    throw new Error(groupError?.message || 'Unable to create study group.');
  }

  const group = groupData as StudyGroup;

  // Automatically add creator as host in study_group_members (fall back to server if RLS denies)
  const { error: memberError } = await supabase.from('study_group_members').insert({
    group_id: group.id,
    user_id: params.userId,
    role_in_group: 'host',
  });
  if (memberError && memberError.code !== '23505') {
    if (isRlsOrPermissionError(memberError)) {
      await socialProxyJson<{ ok: boolean }>(`/api/social/groups/${encodeURIComponent(group.id)}/join`, {
        method: 'POST',
      }).catch(() => undefined);
    } else {
      throw new Error(memberError.message || 'Unable to join created study group.');
    }
  }

  return {
    ...group,
    member_count: 1,
    is_member: true,
    my_role: 'host',
  };
}

export async function joinStudyGroup(groupId: string, userId: string): Promise<void> {
  if (await shouldPreferSocialServerProxy(userId)) {
    await socialProxyJson<{ ok: boolean }>(`/api/social/groups/${encodeURIComponent(groupId)}/join`, {
      method: 'POST',
    });
    return;
  }

  const { error } = await supabase.from('study_group_members').insert({
    group_id: groupId,
    user_id: userId,
    role_in_group: 'member',
  });
  if (error && error.code !== '23505') {
    if (isRlsOrPermissionError(error)) {
      await socialProxyJson<{ ok: boolean }>(`/api/social/groups/${encodeURIComponent(groupId)}/join`, {
        method: 'POST',
      });
      return;
    }
    throw new Error(error.message);
  }
}

export async function leaveStudyGroup(groupId: string, userId: string): Promise<void> {
  if (await shouldPreferSocialServerProxy(userId)) {
    await socialProxyJson<{ ok: boolean }>(`/api/social/groups/${encodeURIComponent(groupId)}/leave`, {
      method: 'POST',
    });
    return;
  }

  const { error } = await supabase
    .from('study_group_members')
    .delete()
    .eq('group_id', groupId)
    .eq('user_id', userId);
  if (error) {
    if (isRlsOrPermissionError(error)) {
      await socialProxyJson<{ ok: boolean }>(`/api/social/groups/${encodeURIComponent(groupId)}/leave`, {
        method: 'POST',
      });
      return;
    }
    throw new Error(error.message);
  }
}

export async function exportOwnAccountData(profile: Profile): Promise<Record<string, unknown>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const localKuzipaThreads = exportStoredThreadsForUser(profile.id);

  if (session?.access_token) {
    try {
      const res = await fetch('/api/account/export', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      if (res.ok) {
        const serverData = (await res.json()) as {
          records?: Record<string, unknown>;
          [key: string]: unknown;
        };
        return {
          ...serverData,
          records: {
            ...(serverData.records ?? {}),
            kuzipaThreadsLocal: localKuzipaThreads,
          },
        };
      }
    } catch {
      // fall through to direct user-scoped Supabase RLS queries
    }
  }

  const [
    attempts,
    enrollments,
    countdowns,
    contributions,
  ] = await Promise.all([
    fetchPracticeAttempts(profile.id).catch(() => []),
    fetchMyShortCourseEnrollments(profile.id).catch(() => []),
    fetchExamCountdowns(profile.id).catch(() => []),
    fetchMyContributedResources(profile.id).catch(() => []),
  ]);

  return {
    exportedAt: new Date().toISOString(),
    platform: 'My Scholar (Lusaka, Zambia)',
    legalBasis: 'Zambia Data Protection Act No. 3 of 2021 — Right of Access',
    user: {
      id: profile.id,
      username: profile.username,
      email: profile.email || profile.correspondence_email || null,
    },
    records: {
      profile,
      practiceAttempts: attempts,
      shortCourseEnrollments: enrollments,
      examCountdowns: countdowns,
      contributions,
      kuzipaThreadsLocal: localKuzipaThreads,
    },
  };
}

export async function requestOwnAccountDeletion(params: {
  userId: string;
  username?: string | null;
  email?: string | null;
  fullName?: string | null;
  password?: string;
}): Promise<{
  deletedImmediately: boolean;
  message: string;
  mailtoUrl: string;
}> {
  const mailtoUrl = buildAccountDeletionMailtoUrl({
    userId: params.userId,
    username: params.username,
    email: params.email,
    fullName: params.fullName,
  });

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    return {
      deletedImmediately: false,
      message:
        'Automated instant deletion is unavailable for this session. Send your pre-filled deletion request to myscholarsupport@axiomtech.run.place and it will be processed within 21 days.',
      mailtoUrl,
    };
  }

  const res = await fetch('/api/account/delete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({
      password: params.password?.trim() ? params.password : undefined,
      username: params.username ?? undefined,
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    status?: string;
    message?: string;
    error?: string;
  };

  if (res.status === 503 || payload.status === 'manual_required') {
    return {
      deletedImmediately: false,
      message:
        payload.message ||
        payload.error ||
        'Automated instant deletion is unavailable right now. Send your pre-filled deletion request to myscholarsupport@axiomtech.run.place and it will be processed within 21 days.',
      mailtoUrl,
    };
  }

  if (!res.ok) {
    throw new Error(payload.error || 'Unable to process account deletion request.');
  }

  if (payload.status === 'deleted') {
    await signOutUser();
    return {
      deletedImmediately: true,
      message:
        payload.message ||
        'Your My Scholar account and personal data have been permanently deleted.',
      mailtoUrl,
    };
  }

  return {
    deletedImmediately: false,
    message:
      payload.message ||
      'Your account deletion request is ready to send to myscholarsupport@axiomtech.run.place. Requests are processed within 21 days under Zambia’s Data Protection Act.',
    mailtoUrl,
  };
}

export async function signOutUser(): Promise<void> {
  syncCachedSessionToken(null);
  invalidateClientCache();
  try {
    const { error } = await supabase.auth.signOut();
    if (error) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    }
  } catch {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
}

export async function fetchExamDraft(): Promise<unknown> {
  const token = await getSupabaseAccessToken();
  if (!token) return null;
  try {
    const res = await resilientFetch('/api/exam-draft', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { draft?: unknown };
    return data.draft ?? null;
  } catch {
    return null;
  }
}

export async function saveExamDraft(draft: unknown): Promise<void> {
  const token = await getSupabaseAccessToken();
  if (!token) return;
  try {
    await resilientFetch('/api/exam-draft', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ draft }),
    });
  } catch {
    // Non-fatal background save
  }
}

export async function fetchLecturerPayoutClaims(): Promise<Array<Record<string, unknown>>> {
  const token = await getSupabaseAccessToken();
  if (!token) return [];
  try {
    const res = await resilientFetch('/api/lecturer/payout-claims', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { claims?: Array<Record<string, unknown>> };
    return Array.isArray(data.claims) ? data.claims : [];
  } catch {
    return [];
  }
}

export async function fetchLecturerCourseCredits(): Promise<number> {
  const token = await getSupabaseAccessToken();
  if (!token) throw new Error('Authentication required.');
  const res = await resilientFetch('/api/lecturer/course-credit', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json().catch(() => ({}))) as { lecturer_credit_zmw?: number; error?: string };
  if (!res.ok) throw new Error(data.error || 'Unable to load short-course credits.');
  return Number(data.lecturer_credit_zmw) || 0;
}

export async function submitLecturerPayoutClaim(params: {
  amountZmw: number;
  mobileMoneyNumber: string;
  notes?: string;
}): Promise<Record<string, unknown>> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Authentication required.');
  }
  const res = await fetch('/api/lecturer/payout-claims', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as { claim?: Record<string, unknown>; error?: string };
  if (!res.ok || !data.claim) {
    throw new Error(data.error || 'Unable to submit payout claim.');
  }
  return data.claim;
}

export async function decidePayoutClaimByAdmin(
  adminToken: string,
  claimId: string,
  decision: 'approved' | 'paid' | 'rejected'
): Promise<Record<string, unknown>> {
  const res = await fetch(`/api/admin/payout-claims/${encodeURIComponent(claimId)}/decision`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ decision }),
  });
  const data = (await res.json().catch(() => ({}))) as { claim?: Record<string, unknown>; error?: string };
  if (!res.ok || !data.claim) {
    throw new Error(data.error || 'Unable to update payout claim decision.');
  }
  return data.claim;
}

export interface DmPeerProfile {
  id: string;
  username: string;
  full_name: string | null;
  role: string;
  program_id?: string | null;
  year_of_study?: number | null;
  institution_name?: string | null;
  lecturer_verified?: boolean;
}

export interface DmThread {
  id: string;
  user_a: string;
  user_b: string;
  peer: DmPeerProfile;
  last_message_text: string | null;
  last_message_at: string | null;
  unread_count: number;
  is_blocked: boolean;
  updated_at: string;
}

export interface DmMessage {
  id: string;
  thread_id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

export async function fetchDmThreads(): Promise<DmThread[]> {
  const token = await getSupabaseAccessToken();
  if (!token) return [];
  try {
    const res = await fetch('/api/dm/threads', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { threads?: DmThread[] };
    return Array.isArray(data.threads) ? data.threads : [];
  } catch {
    return [];
  }
}

export async function createOrOpenDmThread(targetUserId: string): Promise<DmThread> {
  const token = await getSupabaseAccessToken();
  if (!token) throw new Error('Authentication required.');
  const res = await fetch('/api/dm/threads', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ targetUserId }),
  });
  const data = (await res.json().catch(() => ({}))) as { thread?: DmThread; error?: string };
  if (!res.ok || !data.thread) {
    throw new Error(data.error || 'Unable to open direct message thread.');
  }
  return data.thread;
}

export async function fetchDmMessages(threadId: string): Promise<DmMessage[]> {
  const token = await getSupabaseAccessToken();
  if (!token) return [];
  try {
    const res = await fetch(`/api/dm/threads/${encodeURIComponent(threadId)}/messages`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { messages?: DmMessage[] };
    return Array.isArray(data.messages) ? data.messages : [];
  } catch {
    return [];
  }
}

export async function sendDmMessage(threadId: string, body: string): Promise<DmMessage> {
  const token = await getSupabaseAccessToken();
  if (!token) throw new Error('Authentication required.');
  const res = await fetch(`/api/dm/threads/${encodeURIComponent(threadId)}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ body }),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: DmMessage; error?: string; retryAfterSeconds?: number };
  if (!res.ok || !data.message) {
    throw new Error(data.error || 'Failed to send message.');
  }
  return data.message;
}

export async function markDmThreadRead(threadId: string): Promise<void> {
  const token = await getSupabaseAccessToken();
  if (!token) return;
  try {
    await fetch(`/api/dm/threads/${encodeURIComponent(threadId)}/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Non-blocking
  }
}

export async function blockDmUser(targetUserId: string, reason?: string): Promise<void> {
  const token = await getSupabaseAccessToken();
  if (!token) throw new Error('Authentication required.');
  const res = await fetch('/api/dm/blocks', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ targetUserId, reason }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Failed to block user.');
  }
}

export async function unblockDmUser(targetUserId: string): Promise<void> {
  const token = await getSupabaseAccessToken();
  if (!token) throw new Error('Authentication required.');
  const res = await fetch(`/api/dm/blocks/${encodeURIComponent(targetUserId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Failed to unblock user.');
  }
}

/**
 * Fetch the signed-in user's active entitlements from public.active_user_entitlements
 * (falling back to public.user_entitlements with status='active' and expiry filtering).
 * Returns null ONLY if the user_entitlements migration has not been applied yet.
 */
export async function fetchActiveUserEntitlements(
  userId: string
): Promise<UserEntitlement[] | null> {
  const cleanUserId = String(userId ?? '').trim();
  if (!cleanUserId) return [];

  const viewRes = await supabase
    .from('active_user_entitlements')
    .select(
      'id, user_id, entitlement_type, resource_id, source_payment_id, status, starts_at, expires_at, revoked_at, revoked_reason, metadata, created_at, updated_at'
    )
    .eq('user_id', cleanUserId);

  if (!viewRes.error) {
    return getActiveEntitlements((viewRes.data ?? []) as UserEntitlement[]);
  }

  const isMissingTable =
    viewRes.error.code === '42P01' ||
    viewRes.error.code === 'PGRST205' ||
    String(viewRes.error.message ?? '').toLowerCase().includes('does not exist');

  if (!isMissingTable) {
    logSupabaseError('active_user_entitlements', 'select', viewRes.error);
  }

  const tableRes = await supabase
    .from('user_entitlements')
    .select(
      'id, user_id, entitlement_type, resource_id, source_payment_id, status, starts_at, expires_at, revoked_at, revoked_reason, metadata, created_at, updated_at'
    )
    .eq('user_id', cleanUserId)
    .eq('status', 'active');

  if (tableRes.error) {
    const tableMissing =
      tableRes.error.code === '42P01' ||
      tableRes.error.code === 'PGRST205' ||
      String(tableRes.error.message ?? '').toLowerCase().includes('does not exist');
    if (tableMissing) {
      return null;
    }
    logSupabaseError('user_entitlements', 'select', tableRes.error);
    return [];
  }

  return getActiveEntitlements((tableRes.data ?? []) as UserEntitlement[]);
}

/**
 * Subscribe to Realtime changes on public.user_entitlements for a user
 * so payment approvals, renewals, and refund revocations apply immediately.
 */
export function subscribeToUserEntitlements(
  userId: string,
  onChange: () => void
): () => void {
  const cleanUserId = String(userId ?? '').trim();
  if (!cleanUserId) return () => undefined;

  const channel = supabase
    .channel(`user-entitlements-${cleanUserId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'user_entitlements',
        filter: `user_id=eq.${cleanUserId}`,
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * Call the authoritative Supabase RPC get_user_access_state for the signed-in user.
 * Falls back cleanly to active_user_entitlements + strict profile timestamp check
 * if the RPC migration has not been executed yet.
 */
async function resolveActiveProfileOrSubscriptionFallback(
  cleanUserId: string,
  profile: Pick<
    Profile,
    'id' | 'role' | 'subscription_tier' | 'subscription_ends_at' | 'trial_ends_at'
  > & { subscription_status?: Profile['subscription_status'] },
  baseState: UserAccessState
): Promise<UserAccessState> {
  if (baseState.access_mode === 'full') {
    return baseState;
  }

  const nowMs = Date.now();
  let latestRevokedMs = -Infinity;
  const revokedPaymentIds = new Set<string>();
  let hasSubEntitlementRow = false;
  let hasTrialEntitlementRow = false;
  let activeTrialExpiresAt: string | null = null;

  // 1. Inspect user_entitlements for subscription/trial rows (checking active grants BEFORE revocations)
  try {
    const subRowsRes = await supabase
      .from('user_entitlements')
      .select('entitlement_type, status, expires_at, revoked_at, updated_at, source_payment_id')
      .eq('user_id', cleanUserId)
      .in('entitlement_type', ['subscription', 'trial']);

    if (!subRowsRes.error && Array.isArray(subRowsRes.data) && subRowsRes.data.length > 0) {
      let bestActiveSubIso: string | null = null;
      let bestActiveSubMs = -Infinity;

      for (const r of subRowsRes.data as Array<{
        entitlement_type?: string | null;
        status?: string | null;
        expires_at?: string | null;
        revoked_at?: string | null;
        updated_at?: string | null;
        source_payment_id?: string | null;
      }>) {
        const type = String(r.entitlement_type ?? '').trim().toLowerCase();
        const status = String(r.status ?? '').trim().toLowerCase();
        const expMs = r.expires_at ? Date.parse(String(r.expires_at)) : NaN;

        if (type === 'subscription') {
          hasSubEntitlementRow = true;
          if (status === 'active' && Number.isFinite(expMs) && expMs > nowMs && expMs > bestActiveSubMs) {
            bestActiveSubMs = expMs;
            bestActiveSubIso = String(r.expires_at);
          } else if (status === 'revoked') {
            const revTs = r.revoked_at || r.updated_at;
            const revMs = revTs ? Date.parse(String(revTs)) : NaN;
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
          if (status === 'active' && Number.isFinite(expMs) && expMs > nowMs) {
            if (!activeTrialExpiresAt || expMs > Date.parse(activeTrialExpiresAt)) {
              activeTrialExpiresAt = String(r.expires_at);
            }
          }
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
  } catch {
    // Fall through to ledger/subscriptions/payments/profile checks
  }

  const isAfterLatestRevoke = (ts: string | null | undefined): boolean => {
    if (latestRevokedMs === -Infinity) return true;
    const ms = ts ? Date.parse(String(ts)) : NaN;
    return Number.isFinite(ms) && ms > latestRevokedMs;
  };

  // 2. Check entitlement_ledger for an active future subscription grant using core schema-safe columns
  try {
    const ledgerRes = await supabase
      .from('entitlement_ledger')
      .select('id, status, expires_at, item_key')
      .eq('user_id', cleanUserId)
      .like('item_key', 'subscription%')
      .eq('status', 'active')
      .order('expires_at', { ascending: false })
      .limit(5);
    if (!ledgerRes.error && Array.isArray(ledgerRes.data)) {
      for (const row of ledgerRes.data as Array<{
        expires_at?: string | null;
        item_key?: string | null;
      }>) {
        const expMs = row.expires_at ? Date.parse(String(row.expires_at)) : NaN;
        if (Number.isFinite(expMs) && expMs > nowMs && isAfterLatestRevoke(row.expires_at)) {
          return {
            ...baseState,
            access_mode: 'full',
            subscription_status: 'active',
            subscription_expires_at: String(row.expires_at),
          };
        }
      }
    }
  } catch {
    // Ignore if entitlement_ledger isn't deployed yet
  }

  // 3. Check verified non-refunded subscription payments (schema-tolerant; also handles NULL entitlement_expires_at)
  //    (self-heals split-brain accounts where the official receipt is verified & active)
  try {
    const payRes = await supabase
      .from('payments')
      .select('*')
      .eq('user_id', cleanUserId)
      .order('created_at', { ascending: false })
      .limit(30);
    if (!payRes.error && Array.isArray(payRes.data)) {
      const profSubEndsAt =
        typeof profile.subscription_ends_at === 'string' ? profile.subscription_ends_at : null;
      const profSubEndsMs = profSubEndsAt ? Date.parse(profSubEndsAt) : NaN;
      const isProfRevoked =
        String(profile.subscription_status ?? '').trim().toLowerCase() === 'revoked';
      let bestPayExpIso: string | null = null;
      let bestPayExpMs = -Infinity;

      for (const pay of payRes.data as Array<Record<string, unknown>>) {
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
        const isSubPay =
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
        if (!isSubPay) continue;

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
  } catch {
    // Ignore if payments table isn't readable by client
  }

  // 4. Check active row in public.subscriptions if user_entitlements trailed behind
  try {
    const subTableRes = await supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', cleanUserId)
      .eq('status', 'active')
      .order('expires_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const subRowRecord = (subTableRes.data ?? null) as Record<string, unknown> | null;
    const subRowExpiresAt =
      typeof subRowRecord?.expires_at === 'string' ? subRowRecord.expires_at : null;
    const subRowUpdatedAt =
      (typeof subRowRecord?.updated_at === 'string' && subRowRecord.updated_at) ||
      (typeof subRowRecord?.created_at === 'string' && subRowRecord.created_at) ||
      null;
    if (!subTableRes.error && subRowExpiresAt) {
      const subRowMs = Date.parse(subRowExpiresAt);
      if (
        Number.isFinite(subRowMs) &&
        subRowMs > nowMs &&
        isAfterLatestRevoke(subRowUpdatedAt)
      ) {
        return {
          ...baseState,
          access_mode: 'full',
          subscription_status: 'active',
          subscription_expires_at: subRowExpiresAt,
        };
      }
    }
  } catch {
    // Ignore if subscriptions table isn't readable by client
  }

  if (activeTrialExpiresAt) {
    return {
      ...baseState,
      access_mode: 'full',
      subscription_status: 'trial',
      subscription_expires_at: activeTrialExpiresAt,
    };
  }

  // 5. Respect genuine revocation when no newer active grant exists
  if (
    latestRevokedMs !== -Infinity ||
    baseState.subscription_status === 'revoked' ||
    String(profile.subscription_status ?? '').trim().toLowerCase() === 'revoked'
  ) {
    return {
      ...baseState,
      access_mode: 'payments_only',
      subscription_status: 'revoked',
    };
  }

  // 6. Fresh profile dates fallback (when user_entitlements has no subscription row — including expired-trial accounts)
  if (!hasSubEntitlementRow) {
    let effectiveTier = String(profile.subscription_tier ?? '').trim().toLowerCase();
    let effectiveStatus = String(profile.subscription_status ?? '').trim().toLowerCase();
    let effectiveSubEnds = profile.subscription_ends_at ?? null;
    let effectiveTrialEnds = profile.trial_ends_at ?? null;

    try {
      const freshProfRes = await supabase
        .from('profiles')
        .select('subscription_tier, subscription_status, subscription_ends_at, trial_ends_at')
        .eq('id', cleanUserId)
        .maybeSingle();
      if (!freshProfRes.error && freshProfRes.data) {
        const fp = freshProfRes.data as {
          subscription_tier?: string | null;
          subscription_status?: string | null;
          subscription_ends_at?: string | null;
          trial_ends_at?: string | null;
        };
        if (fp.subscription_tier) effectiveTier = String(fp.subscription_tier).trim().toLowerCase();
        if (fp.subscription_status) effectiveStatus = String(fp.subscription_status).trim().toLowerCase();
        if (fp.subscription_ends_at) effectiveSubEnds = fp.subscription_ends_at;
        if (fp.trial_ends_at) effectiveTrialEnds = fp.trial_ends_at;
      }
    } catch {
      // Ignore transient profile check failure
    }

    if (effectiveStatus === 'revoked') {
      return { ...baseState, access_mode: 'payments_only', subscription_status: 'revoked' };
    }

    const isPaidTier = isPaidSubscriptionTier(effectiveTier);
    const subMs = effectiveSubEnds ? Date.parse(effectiveSubEnds) : NaN;
    if (isPaidTier && Number.isFinite(subMs) && subMs > nowMs) {
      return {
        ...baseState,
        access_mode: 'full',
        subscription_status: 'active',
        subscription_expires_at: effectiveSubEnds,
      };
    }

    if (!hasTrialEntitlementRow) {
      const trialMs = effectiveTrialEnds ? Date.parse(effectiveTrialEnds) : NaN;
      if (effectiveTier === 'trial' && Number.isFinite(trialMs) && trialMs > nowMs) {
        return {
          ...baseState,
          access_mode: 'full',
          subscription_status: 'trial',
          subscription_expires_at: effectiveTrialEnds,
        };
      }
    }
  }

  return baseState;
}

export async function fetchUserAccessState(
  profile: Pick<
    Profile,
    'id' | 'role' | 'subscription_tier' | 'subscription_ends_at' | 'trial_ends_at'
  > & { subscription_status?: Profile['subscription_status'] }
): Promise<UserAccessState> {
  const cleanUserId = String(profile.id ?? '').trim();
  const isAdmin = profile.role === 'admin';
  if (!cleanUserId || isAdmin) {
    return deriveUserAccessState({
      role: profile.role,
      subscription_tier: profile.subscription_tier,
      subscription_status: profile.subscription_status,
      subscription_ends_at: profile.subscription_ends_at,
      trial_ends_at: profile.trial_ends_at,
    });
  }

  let resolved: UserAccessState;
  const rpcRes = await supabase.rpc('get_user_access_state', {
    p_user_id: cleanUserId,
  });

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const normalized = normalizeUserAccessState(rpcRes.data, { isAdmin: false });
    resolved = await resolveActiveProfileOrSubscriptionFallback(cleanUserId, profile, normalized);
  } else {
    // Fallback when RPC hasn't been deployed yet
    const isMissingRpc =
      rpcRes.error?.code === 'PGRST202' ||
      rpcRes.error?.code === '42883' ||
      String(rpcRes.error?.message ?? '').toLowerCase().includes('get_user_access_state');
    if (rpcRes.error && !isMissingRpc) {
      logSupabaseError('get_user_access_state', 'rpc', rpcRes.error);
    }

    const entitlements = await fetchActiveUserEntitlements(cleanUserId);
    const derived = deriveUserAccessState({
      role: profile.role,
      subscription_tier: profile.subscription_tier,
      subscription_status: profile.subscription_status,
      subscription_ends_at: profile.subscription_ends_at,
      trial_ends_at: profile.trial_ends_at,
      entitlements,
    });
    resolved = await resolveActiveProfileOrSubscriptionFallback(cleanUserId, profile, derived);
  }

  // Always cross-check the server route when the browser reports payments_only:
  // browser RLS or older SQL RPCs can hide verified future subscription receipts.
  if (resolved.access_mode === 'payments_only') {
    try {
      const token = await getSupabaseAccessToken();
      if (token) {
        const res = await fetch('/api/auth/access-state', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const serverPayload = await res.json();
          const serverState = normalizeUserAccessState(serverPayload, { isAdmin: false });
          if (serverState.access_mode === 'full') {
            return serverState;
          }
        }
      }
    } catch {
      // Keep client-resolved state if offline or server unreachable
    }
  }

  return resolved;
}

export interface AccessStateRealtimePayload {
  table: 'user_entitlements' | 'payments' | 'short_course_enrollments';
  eventType: string;
  newRow: Record<string, unknown> | null;
}

/**
 * Subscribe to Realtime postgres_changes on user_entitlements, payments, and
 * short_course_enrollments filtered by user_id = currentUser.id so approvals,
 * renewals, and one-time unlocks apply immediately without a page reload.
 */
export function subscribeToAccessStateChanges(
  userId: string,
  onChange: (payload: AccessStateRealtimePayload) => void
): () => void {
  const cleanUserId = String(userId ?? '').trim();
  if (!cleanUserId) return () => undefined;

  const channel = supabase
    .channel(`access-state-${cleanUserId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'user_entitlements',
        filter: `user_id=eq.${cleanUserId}`,
      },
      (payload) => {
        onChange({
          table: 'user_entitlements',
          eventType: String(payload.eventType ?? ''),
          newRow:
            payload.new && typeof payload.new === 'object'
              ? (payload.new as Record<string, unknown>)
              : null,
        });
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'payments',
        filter: `user_id=eq.${cleanUserId}`,
      },
      (payload) => {
        onChange({
          table: 'payments',
          eventType: String(payload.eventType ?? ''),
          newRow:
            payload.new && typeof payload.new === 'object'
              ? (payload.new as Record<string, unknown>)
              : null,
        });
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'short_course_enrollments',
        filter: `user_id=eq.${cleanUserId}`,
      },
      (payload) => {
        onChange({
          table: 'short_course_enrollments',
          eventType: String(payload.eventType ?? ''),
          newRow:
            payload.new && typeof payload.new === 'object'
              ? (payload.new as Record<string, unknown>)
              : null,
        });
      }
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

// =============================================================================
// Social Hub: Live Peer & Lecturer Directory (no admins), Peer Connections, Study Rooms
// =============================================================================

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  if (err.code === '42703' || err.code === 'PGRST204') return false;
  const msg = (err.message ?? '').toLowerCase();
  if (/\bcolumn\b.*does not exist/i.test(msg)) return false;
  if (msg.includes('could not find the table')) return true;
  return /^(?:error:\s*)?relation\s+["']?[^"']+["']?\s+does not exist/i.test(msg.trim());
}

export interface DirectoryProfile extends Profile {
  is_admin?: boolean | null;
  is_marketplace_player?: boolean | null;
}

let directorySupportsExtendedFlags: boolean | null = null;

export async function fetchDirectoryProfiles(currentUserId: string): Promise<DirectoryProfile[]> {
  const baseCols =
    'id, username, full_name, role, institution_id, institution_name, program_id, program_name, year_of_study, qualifications, lecturer_verified, verification_status, avatar_url';
  const extendedCols = `${baseCols}, is_marketplace_player`;
  const legacyBaseCols =
    'id, username, full_name, role, institution_id, institution_name, program_id, program_name, year_of_study, qualifications, lecturer_verified, verification_status';
  const selectCols = directorySupportsExtendedFlags === false ? baseCols : extendedCols;

  if (await shouldPreferSocialServerProxy(currentUserId)) {
    try {
      const payload = await socialProxyJson<{ profiles?: DirectoryProfile[] }>('/api/social/directory');
      if (Array.isArray(payload.profiles)) {
        return payload.profiles.filter((row) => Boolean(row?.id) && row.id !== currentUserId);
      }
    } catch {
      // Fall through to normal query and admin overview fallback
    }
  }

  const buildQuery = (cols: string) => {
    let q = supabase.from('profiles').select(cols).order('full_name', { ascending: true });
    if (isQueryableUserUuid(currentUserId)) {
      q = q.neq('id', currentUserId);
    }
    return q;
  };

  let { data, error } = await buildQuery(selectCols);

  if (
    error &&
    selectCols !== baseCols &&
    (error.code === '42703' ||
      error.code === 'PGRST204' ||
      /is_marketplace_player/i.test(error.message ?? ''))
  ) {
    directorySupportsExtendedFlags = false;
    const fallback = await buildQuery(baseCols);
    data = fallback.data as typeof data;
    error = fallback.error;
  } else if (!error && selectCols !== baseCols) {
    directorySupportsExtendedFlags = true;
  }

  if (
    error &&
    (error.code === '42703' ||
      error.code === 'PGRST204' ||
      /avatar_url/i.test(error.message ?? ''))
  ) {
    const fallback = await buildQuery(legacyBaseCols);
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error || (currentUserId === ADMIN_SESSION_PROFILE_ID && (!data || data.length === 0))) {
    const adminTok = getEffectiveAdminSessionToken();
    if (adminTok) {
      try {
        const overview = await fetchAdminOverview(adminTok);
        if (Array.isArray(overview.profiles) && overview.profiles.length > 0) {
          return overview.profiles
            .filter((p) => p.id !== ADMIN_SESSION_PROFILE_ID)
            .map((p) => ({
              id: p.id,
              username: p.username,
              full_name: p.full_name,
              role: p.role,
              institution_id: p.institution_id,
              institution_name: p.institution_name,
              program_id: p.program_id,
              program_name: p.program_name ?? null,
              year_of_study: p.year_of_study,
              qualifications: p.qualifications,
              lecturer_verified: p.lecturer_verified,
              verification_status: p.verification_status,
              avatar_url: (p as { avatar_url?: string | null }).avatar_url ?? null,
              is_marketplace_player: p.is_marketplace_player === true,
            })) as DirectoryProfile[];
        }
      } catch {
        // Fall through to standard error handling
      }
    }
  }

  if (error) {
    const isPermissionDenied =
      error.code === '42501' ||
      /permission denied for function is_admin/i.test(String(error.message ?? ''));
    if (isPermissionDenied) {
      try {
        const token = await getSupabaseAccessToken();
        if (token) {
          const res = await fetch('/api/social/directory', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            const payload = (await res.json()) as { profiles?: DirectoryProfile[] };
            if (Array.isArray(payload.profiles)) {
              return payload.profiles.filter(
                (row) => Boolean(row?.id) && row.id !== currentUserId
              );
            }
          }
        }
      } catch {
        // Fall through and log original error below
      }
    }
    logSupabaseError('profiles', 'fetchDirectoryProfiles', error);
    throw new Error(`Unable to load directory: ${error.message}`);
  }

  // Also sync marketplace_profiles table (if present) so marketplace players stay in sync
  const marketplaceUserIds = new Set<string>();
  const { data: mpRows, error: mpError } = await supabase
    .from('marketplace_profiles')
    .select('id, is_marketplace_player')
    .eq('is_marketplace_player', true);
  if (!mpError && mpRows) {
    for (const row of mpRows as Array<{ id?: string | null }>) {
      if (row.id) marketplaceUserIds.add(String(row.id));
    }
  }

  return ((data ?? []) as unknown as DirectoryProfile[])
    .filter((row) => Boolean(row?.id) && row.id !== currentUserId)
    .map((row) => ({
      ...row,
      is_marketplace_player:
        row.is_marketplace_player === true || marketplaceUserIds.has(row.id),
    }));
}

export async function arePeers(
  currentUserId: string,
  targetUserId: string
): Promise<boolean> {
  if (!currentUserId || !targetUserId || currentUserId === targetUserId) return false;
  try {
    const { data, error } = await supabase.rpc('are_peers', {
      p_user_a: currentUserId,
      p_user_b: targetUserId,
    });
    if (!error && typeof data === 'boolean') return data;
  } catch {
    // Fallback to querying peer_connections directly
  }
  const connections = await fetchPeerConnections(currentUserId);
  return derivePeerRelationshipStatus(connections, currentUserId, targetUserId) === 'accepted';
}

export type { PeerRelationshipStatus };

export type PeerConnectionStatus = 'pending' | 'accepted' | 'declined';

export interface PeerConnection {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: PeerConnectionStatus;
  created_at: string;
  updated_at: string;
}

function isMissingColumnSimple(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    /column .* does not exist|could not find the .* column/i.test(String(err.message ?? ''))
  );
}

export async function fetchPeerConnections(userId: string): Promise<PeerConnection[]> {
  if (!userId || userId === ADMIN_SESSION_PROFILE_ID) return [];

  const merged = new Map<string, PeerConnection>();
  const pairKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

  // 1. Primary peer_connections (supports addressee_id or legacy recipient_id)
  const pcRes = await supabase
    .from('peer_connections')
    .select('id, requester_id, addressee_id, status, created_at, updated_at')
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
    .order('updated_at', { ascending: false });

  let pcError = pcRes.error;
  let pcRows: PeerConnection[] = (pcRes.data ?? []) as PeerConnection[];

  if (pcError && isMissingColumnSimple(pcError)) {
    const legacyPc = await supabase
      .from('peer_connections')
      .select('id, requester_id, recipient_id, status, created_at, updated_at')
      .or(`requester_id.eq.${userId},recipient_id.eq.${userId}`)
      .order('updated_at', { ascending: false });
    pcError = legacyPc.error;
    pcRows = (legacyPc.data ?? []).map((r: any) => ({
      id: r.id,
      requester_id: r.requester_id,
      addressee_id: r.recipient_id,
      status: r.status,
      created_at: r.created_at,
      updated_at: r.updated_at,
    })) as PeerConnection[];
  }

  if (pcError) {
    if (!isMissingTableError(pcError)) {
      logSupabaseError('peer_connections', 'select', pcError);
    }
  } else {
    for (const row of pcRows) {
      if (row.requester_id && row.addressee_id) {
        merged.set(pairKey(row.requester_id, row.addressee_id), row);
      }
    }
  }

  // 2. Also read friend_requests (if deployed) and fall back to friendships only when peer_connections failed
  const frRes = await supabase
    .from('friend_requests')
    .select('id, sender_id, receiver_id, status, created_at, updated_at')
    .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`)
    .order('updated_at', { ascending: false });

  if (!frRes.error && Array.isArray(frRes.data)) {
    for (const r of frRes.data as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      status: PeerConnectionStatus;
      created_at: string;
      updated_at: string;
    }>) {
      const key = pairKey(r.sender_id, r.receiver_id);
      if (!merged.has(key)) {
        merged.set(key, {
          id: r.id,
          requester_id: r.sender_id,
          addressee_id: r.receiver_id,
          status: r.status,
          created_at: r.created_at,
          updated_at: r.updated_at,
        });
      }
    }
  }

  if (pcError) {
    const fsRes = await supabase
      .from('friendships')
      .select('id, requester_id, addressee_id, status, created_at')
      .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`);

    if (!fsRes.error && Array.isArray(fsRes.data)) {
      for (const f of fsRes.data as Array<{
        id: string;
        requester_id: string;
        addressee_id: string;
        status?: PeerConnectionStatus;
        created_at: string;
      }>) {
        const key = pairKey(f.requester_id, f.addressee_id);
        const existing = merged.get(key);
        if (!existing || existing.status !== 'accepted') {
          merged.set(key, {
            id: existing?.id ?? f.id,
            requester_id: f.requester_id,
            addressee_id: f.addressee_id,
            status: f.status ?? 'accepted',
            created_at: f.created_at,
            updated_at: f.created_at,
          });
        }
      }
    }
  }

  return Array.from(merged.values());
}

async function upsertFriendRequestSafe(
  requesterId: string,
  addresseeId: string,
  options: { skipIfAlreadyPending?: boolean } = {}
): Promise<{ data: PeerConnection | null; error: { code?: string; message?: string } | null }> {
  const nowIso = new Date().toISOString();

  const mapFrRow = (row: any): PeerConnection => ({
    id: String(row.id),
    requester_id: String(row.sender_id ?? requesterId),
    addressee_id: String(row.receiver_id ?? addresseeId),
    status: (row.status as PeerConnectionStatus) ?? 'pending',
    created_at: String(row.created_at ?? nowIso),
    updated_at: String(row.updated_at ?? row.created_at ?? nowIso),
  });

  // 1. Check existing row without relying on ON CONFLICT (works on both tables and views)
  let existingRes = await supabase
    .from('friend_requests')
    .select('id, sender_id, receiver_id, status, created_at, updated_at')
    .eq('sender_id', requesterId)
    .eq('receiver_id', addresseeId)
    .maybeSingle();

  if (existingRes.error && isMissingColumnSimple(existingRes.error)) {
    existingRes = await supabase
      .from('friend_requests')
      .select('id, sender_id, receiver_id, status, created_at')
      .eq('sender_id', requesterId)
      .eq('receiver_id', addresseeId)
      .maybeSingle() as typeof existingRes;
  }

  if (existingRes.error) {
    return { data: null, error: existingRes.error };
  }

  if (existingRes.data) {
    const existingRow = existingRes.data as any;
    if (options.skipIfAlreadyPending && existingRow.status === 'pending') {
      return { data: mapFrRow(existingRow), error: null };
    }
    if (existingRow.status === 'pending') {
      return { data: mapFrRow(existingRow), error: null };
    }

    let updateRes = await supabase
      .from('friend_requests')
      .update({ status: 'pending', updated_at: nowIso })
      .eq('id', existingRow.id)
      .select('id, sender_id, receiver_id, status, created_at, updated_at')
      .maybeSingle();

    if (
      updateRes.error &&
      isMissingColumnSimple(updateRes.error) &&
      String(updateRes.error.message ?? '').toLowerCase().includes('updated_at')
    ) {
      updateRes = await supabase
        .from('friend_requests')
        .update({ status: 'pending' })
        .eq('id', existingRow.id)
        .select('id, sender_id, receiver_id, status, created_at')
        .maybeSingle() as typeof updateRes;
    }

    if (updateRes.error) {
      return { data: null, error: updateRes.error };
    }
    return { data: mapFrRow(updateRes.data ?? { ...existingRow, status: 'pending', updated_at: nowIso }), error: null };
  }

  // 2. Insert new row without ON CONFLICT
  let insertRes = await supabase
    .from('friend_requests')
    .insert({
      sender_id: requesterId,
      receiver_id: addresseeId,
      status: 'pending',
    })
    .select('id, sender_id, receiver_id, status, created_at, updated_at')
    .single();

  if (
    insertRes.error &&
    isMissingColumnSimple(insertRes.error) &&
    String(insertRes.error.message ?? '').toLowerCase().includes('updated_at')
  ) {
    insertRes = await supabase
      .from('friend_requests')
      .insert({
        sender_id: requesterId,
        receiver_id: addresseeId,
        status: 'pending',
      })
      .select('id, sender_id, receiver_id, status, created_at')
      .single() as typeof insertRes;
  }

  if (insertRes.error?.code === '23505') {
    const retryExisting = await supabase
      .from('friend_requests')
      .select('id, sender_id, receiver_id, status, created_at')
      .eq('sender_id', requesterId)
      .eq('receiver_id', addresseeId)
      .maybeSingle();
    if (!retryExisting.error && retryExisting.data) {
      return { data: mapFrRow(retryExisting.data), error: null };
    }
  }

  if (insertRes.error) {
    return { data: null, error: insertRes.error };
  }

  return { data: mapFrRow(insertRes.data), error: null };
}

export async function sendPeerRequest(
  requesterId: string,
  addresseeId: string
): Promise<PeerConnection> {
  // Best-effort mirror to friend_requests when available (conflict-safe for tables & views)
  const syncFriendRequest = async () => {
    try {
      await upsertFriendRequestSafe(requesterId, addresseeId, { skipIfAlreadyPending: true });
    } catch {
      // Non-fatal if friend_requests is not yet created
    }
  };

  const nowIso = new Date().toISOString();
  let useLegacyRecipient = false;
  let omitUpdatedAt = false;

  const insertPeerConnection = async () => {
    const col = useLegacyRecipient ? 'recipient_id' : 'addressee_id';
    const selectCols = omitUpdatedAt
      ? `id, requester_id, ${col}, status, created_at`
      : `id, requester_id, ${col}, status, created_at, updated_at`;

    const res = await supabase
      .from('peer_connections')
      .insert({
        requester_id: requesterId,
        [col]: addresseeId,
        status: 'pending',
      })
      .select(selectCols)
      .single();

    const mapped = res.data
      ? ({
          id: (res.data as any).id,
          requester_id: (res.data as any).requester_id,
          addressee_id: (res.data as any).addressee_id ?? (res.data as any).recipient_id ?? addresseeId,
          status: (res.data as any).status,
          created_at: (res.data as any).created_at,
          updated_at: (res.data as any).updated_at ?? (res.data as any).created_at ?? nowIso,
        } as PeerConnection)
      : null;

    return { data: mapped, error: res.error };
  };

  let { data, error } = await insertPeerConnection();

  for (let attempt = 0; attempt < 2 && error && isMissingColumnSimple(error); attempt++) {
    const msg = String(error.message ?? '').toLowerCase();
    if (!omitUpdatedAt && msg.includes('updated_at')) {
      omitUpdatedAt = true;
    } else if (!useLegacyRecipient && msg.includes('addressee_id')) {
      useLegacyRecipient = true;
    } else {
      break;
    }
    const retry = await insertPeerConnection();
    data = retry.data;
    error = retry.error;
  }

  // Handle duplicate row cleanly without failing
  if (error?.code === '23505') {
    const col = useLegacyRecipient ? 'recipient_id' : 'addressee_id';
    const selectCols = omitUpdatedAt
      ? `id, requester_id, ${col}, status, created_at`
      : `id, requester_id, ${col}, status, created_at, updated_at`;
    const existingPc = await supabase
      .from('peer_connections')
      .select(selectCols)
      .eq('requester_id', requesterId)
      .eq(col, addresseeId)
      .maybeSingle();

    if (!existingPc.error && existingPc.data) {
      const existingRow = existingPc.data as any;
      if (existingRow.status === 'declined') {
        const upd = await supabase
          .from('peer_connections')
          .update(omitUpdatedAt ? { status: 'pending' } : { status: 'pending', updated_at: nowIso })
          .eq('id', existingRow.id)
          .select(selectCols)
          .maybeSingle();
        if (!upd.error && upd.data) {
          const u = upd.data as any;
          await syncFriendRequest();
          return {
            id: u.id,
            requester_id: u.requester_id,
            addressee_id: u.addressee_id ?? u.recipient_id ?? addresseeId,
            status: u.status,
            created_at: u.created_at,
            updated_at: u.updated_at ?? u.created_at ?? nowIso,
          };
        }
      }
      await syncFriendRequest();
      return {
        id: existingRow.id,
        requester_id: existingRow.requester_id,
        addressee_id: existingRow.addressee_id ?? existingRow.recipient_id ?? addresseeId,
        status: existingRow.status,
        created_at: existingRow.created_at,
        updated_at: existingRow.updated_at ?? existingRow.created_at ?? nowIso,
      };
    }
  }

  if (error && isMissingTableError(error)) {
    const frRes = await upsertFriendRequestSafe(requesterId, addresseeId);
    if (frRes.error || !frRes.data) {
      logSupabaseError('friend_requests', 'insert', frRes.error);
      throw new Error(frRes.error?.message || 'Unable to send friend request.');
    }
    return frRes.data;
  }

  if (error || !data) {
    logSupabaseError('peer_connections', 'insert', error);
    throw new Error(error?.message || 'Unable to send peer request.');
  }

  await syncFriendRequest();
  return data;
}

export async function respondToPeerRequest(
  connectionId: string,
  status: 'accepted' | 'declined'
): Promise<PeerConnection> {
  const nowIso = new Date().toISOString();
  let saved: PeerConnection | null = null;

  const pcRes = await supabase
    .from('peer_connections')
    .update({ status, updated_at: nowIso })
    .eq('id', connectionId)
    .select('id, requester_id, status, created_at, updated_at, addressee_id')
    .maybeSingle();

  if (
    pcRes.error &&
    isMissingColumnSimple(pcRes.error) &&
    String(pcRes.error.message ?? '').toLowerCase().includes('addressee_id')
  ) {
    const legacyPc = await supabase
      .from('peer_connections')
      .update({ status, updated_at: nowIso })
      .eq('id', connectionId)
      .select('id, requester_id, recipient_id, status, created_at, updated_at')
      .maybeSingle();
    if (legacyPc.data) {
      const r = legacyPc.data as any;
      saved = {
        id: r.id,
        requester_id: r.requester_id,
        addressee_id: r.recipient_id,
        status: r.status,
        created_at: r.created_at,
        updated_at: r.updated_at,
      };
    } else if (legacyPc.error && !isMissingTableError(legacyPc.error)) {
      logSupabaseError('peer_connections', 'update', legacyPc.error);
      throw new Error(legacyPc.error.message || 'Unable to update peer request.');
    }
  } else if (pcRes.data) {
    saved = pcRes.data as PeerConnection;
  } else if (pcRes.error && !isMissingTableError(pcRes.error)) {
    logSupabaseError('peer_connections', 'update', pcRes.error);
    throw new Error(pcRes.error.message || 'Unable to update peer request.');
  }

  if (!saved) {
    const frRes = await supabase
      .from('friend_requests')
      .update({ status, updated_at: nowIso })
      .eq('id', connectionId)
      .select('id, sender_id, receiver_id, status, created_at, updated_at')
      .single();
    if (frRes.error) {
      logSupabaseError('friend_requests', 'update', frRes.error);
      throw new Error(frRes.error.message || 'Unable to update friend request.');
    }
    const row = frRes.data as any;
    saved = {
      id: row.id,
      requester_id: row.sender_id,
      addressee_id: row.receiver_id,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  if (saved && status === 'accepted') {
    try {
      await supabase
        .from('friend_requests')
        .update({ status: 'accepted', updated_at: nowIso })
        .eq('sender_id', saved.requester_id)
        .eq('receiver_id', saved.addressee_id);
    } catch {
      // Non-fatal if friend_requests view/table isn't deployed yet
    }
  }

  return saved;
}

export interface LiveStudyRoom {
  id: string;
  host_id: string;
  host_name: string;
  room_name: string;
  topic: string;
  participants_count: number;
  max_participants: number;
  status: 'live' | 'scheduled' | 'ended';
  scheduled_time: string | null;
  created_at: string;
}

export async function fetchStudyRooms(): Promise<{
  rooms: LiveStudyRoom[];
  tableReady: boolean;
}> {
  if (await shouldPreferSocialServerProxy()) {
    const payload = await socialProxyJson<{ rooms?: LiveStudyRoom[]; tableReady?: boolean }>(
      '/api/social/rooms'
    );
    return {
      rooms: Array.isArray(payload.rooms) ? payload.rooms : [],
      tableReady: payload.tableReady !== false,
    };
  }

  let roomsRes = await supabase
    .from('study_rooms')
    .select(
      'id, host_id, room_name, topic, participants_count, max_participants, status, scheduled_time, created_at, is_demo'
    )
    .in('status', ['live', 'scheduled'])
    .neq('is_demo', true)
    .order('created_at', { ascending: false });

  if (roomsRes.error && isMissingColumnSimple(roomsRes.error)) {
    roomsRes = (await supabase
      .from('study_rooms')
      .select(
        'id, host_id, room_name, topic, participants_count, max_participants, status, scheduled_time, created_at'
      )
      .in('status', ['live', 'scheduled'])
      .order('created_at', { ascending: false })) as typeof roomsRes;
  }

  const battlesRes = await supabase
    .from('study_battles')
    .select(
      'id, host_id, title, topic, participants_count, max_participants, status, scheduled_time, created_at, is_demo'
    )
    .in('status', ['live', 'scheduled'])
    .neq('is_demo', true)
    .order('created_at', { ascending: false });

  const roomsMissing = Boolean(roomsRes.error && isMissingTableError(roomsRes.error));
  const battlesMissing = Boolean(battlesRes.error && isMissingTableError(battlesRes.error));

  if (roomsRes.error && isRlsOrPermissionError(roomsRes.error)) {
    const payload = await socialProxyJson<{ rooms?: LiveStudyRoom[]; tableReady?: boolean }>(
      '/api/social/rooms'
    );
    return {
      rooms: Array.isArray(payload.rooms) ? payload.rooms : [],
      tableReady: payload.tableReady !== false,
    };
  }

  if (roomsRes.error && !roomsMissing) {
    logSupabaseError('study_rooms', 'select', roomsRes.error);
    throw new Error(`Unable to load study rooms: ${roomsRes.error.message}`);
  }

  if (roomsMissing && battlesMissing) {
    return { rooms: [], tableReady: false };
  }

  const rawRooms: Array<{
    id: string;
    host_id: string;
    room_name: string;
    topic: string;
    participants_count: number;
    max_participants: number;
    status: 'live' | 'scheduled' | 'ended';
    scheduled_time: string | null;
    created_at: string;
  }> = [];

  if (!roomsRes.error && Array.isArray(roomsRes.data)) {
    for (const r of roomsRes.data as any[]) {
      if (r.is_demo === true) continue;
      rawRooms.push({
        id: r.id,
        host_id: r.host_id,
        room_name: r.room_name,
        topic: r.topic,
        participants_count: Number(r.participants_count) || 1,
        max_participants: Number(r.max_participants) || 10,
        status: r.status,
        scheduled_time: r.scheduled_time ?? null,
        created_at: r.created_at,
      });
    }
  }

  if (!battlesRes.error && Array.isArray(battlesRes.data)) {
    const seenIds = new Set(rawRooms.map((r) => r.id));
    for (const b of battlesRes.data as any[]) {
      if (b.is_demo === true || seenIds.has(b.id)) continue;
      rawRooms.push({
        id: b.id,
        host_id: b.host_id,
        room_name: b.title,
        topic: b.topic,
        participants_count: Number(b.participants_count) || 1,
        max_participants: Number(b.max_participants) || 10,
        status: b.status,
        scheduled_time: b.scheduled_time ?? null,
        created_at: b.created_at,
      });
    }
  }

  if (rawRooms.length === 0) {
    return { rooms: [], tableReady: true };
  }

  const hostIds = sanitizeFilterIds(
    rawRooms.map((r) => r.host_id),
    { uuidOnly: true }
  );
  const hostMap = new Map<string, string>();
  if (hostIds.length > 0) {
    const { data: hostProfiles } = await supabase
      .from('profiles')
      .select('id, full_name, username')
      .in('id', hostIds);
    for (const h of (hostProfiles ?? []) as Array<{
      id: string;
      full_name: string | null;
      username: string | null;
    }>) {
      hostMap.set(h.id, h.full_name || h.username || 'My Scholar Member');
    }
  }

  return {
    tableReady: true,
    rooms: rawRooms
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((r) => ({
        ...r,
        host_name: hostMap.get(r.host_id) || 'My Scholar Member',
      })),
  };
}

export async function createStudyRoom(params: {
  hostId: string;
  hostName: string;
  roomName: string;
  topic: string;
  maxParticipants?: number;
  status?: 'live' | 'scheduled';
  scheduledTime?: string | null;
}): Promise<LiveStudyRoom> {
  if (await shouldPreferSocialServerProxy(params.hostId)) {
    const payload = await socialProxyJson<{ room: LiveStudyRoom }>('/api/social/rooms', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    return payload.room;
  }

  const { data, error } = await supabase
    .from('study_rooms')
    .insert({
      host_id: params.hostId,
      room_name: params.roomName.trim(),
      topic: params.topic.trim() || 'General Studies',
      max_participants: Math.min(100, Math.max(2, params.maxParticipants ?? 10)),
      participants_count: 1,
      status: params.status ?? 'live',
      scheduled_time: params.scheduledTime?.trim() || null,
    })
    .select(
      'id, host_id, room_name, topic, participants_count, max_participants, status, scheduled_time, created_at'
    )
    .single();

  if (error) {
    if (isRlsOrPermissionError(error)) {
      const payload = await socialProxyJson<{ room: LiveStudyRoom }>('/api/social/rooms', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      return payload.room;
    }
    logSupabaseError('study_rooms', 'insert', error);
    if (isMissingTableError(error)) {
      throw new Error('Study rooms are not yet enabled in the database. Run the latest migration first.');
    }
    throw new Error(error.message || 'Unable to create study room.');
  }

  return {
    ...(data as Omit<LiveStudyRoom, 'host_name'>),
    host_name: params.hostName || 'You',
  };
}

export async function deleteStudyRoom(roomId: string): Promise<void> {
  if (await shouldPreferSocialServerProxy()) {
    await socialProxyJson<{ ok: boolean }>(`/api/social/rooms/${encodeURIComponent(roomId)}`, {
      method: 'DELETE',
    });
    return;
  }

  const { error } = await supabase.from('study_rooms').delete().eq('id', roomId);
  if (error) {
    if (isRlsOrPermissionError(error)) {
      await socialProxyJson<{ ok: boolean }>(`/api/social/rooms/${encodeURIComponent(roomId)}`, {
        method: 'DELETE',
      });
      return;
    }
    logSupabaseError('study_rooms', 'delete', error);
    throw new Error(error.message || 'Unable to close study room.');
  }
}






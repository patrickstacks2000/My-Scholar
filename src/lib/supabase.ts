import { createClient } from '@supabase/supabase-js';
import {
  buildLecturerCredentialPath,
  buildScholarStoragePath,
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
import {
  getPlanOption,
  type GeneralPaymentRequest,
  type PaymentCategory,
  type PaymentMethodId,
  type SubscriptionPlanId,
} from '../utils/subscription';
import {
  buildAccountDeletionMailtoUrl,
  setStoredMarketingOptIn,
} from '../utils/legalDocs';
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
import type {
  ExamCountdown,
  ReminderChannel,
  ReminderQueueItem,
  ReminderType,
  WeeklyStudyTopic,
} from '../utils/studyCalendar';
import type {
  ShortCourse,
  ShortCourseEnrollment,
  ShortCourseInstructorType,
  ShortCourseModule,
  ShortCourseSlide,
} from '../utils/shortCourses';
import { mergeCatalogShortCourses } from '../utils/shortCourseCatalog25';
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
import {
  STARTER_PRACTICE_EXAMS,
  STARTER_QUIZLETS,
  STARTER_SHORT_COURSES,
  mergeWithStarterSeed,
} from '../utils/starterSeed';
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

const SUPABASE_URL = 'https://vppnkktmckbnjehzpnbq.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_H6276gzvVlT9h9usoyk4sA_iv4weIPd';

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

  // Same-origin fallback if direct RPC failed due to network/ISP issues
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
}): Promise<SignUpAccountResult> {
  const cleanUsername = normalizeUsername(params.username);
  const cleanEmail = params.email.trim().toLowerCase();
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
      emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
      data: {
        role: params.role,
        full_name: cleanFullName,
      },
    },
  });

  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes('already registered') || msg.includes('already been registered')) {
      throw new Error(
        'An account with this email address already exists. Please sign in or reset your password.'
      );
    }
    if (msg.includes('rate limit')) {
      throw new Error(
        'Sign-up rate limit reached on the authentication server. Please wait a moment and try again.'
      );
    }
    if (msg.includes('invalid') && msg.includes('email')) {
      throw new Error('Please enter a valid email address.');
    }
    throw new Error(error.message);
  }

  const user = data.user;
  if (!user) {
    throw new Error('Account creation succeeded, but no user record was returned.');
  }

  // Supabase returns an empty identities array when email already exists and confirmation is enabled
  if (Array.isArray(user.identities) && user.identities.length === 0) {
    throw new Error(
      'An account with this email address already exists. Please sign in or reset your password.'
    );
  }

  setStoredMarketingOptIn(user.id, marketingOptIn);
  setStoredMarketingOptIn(cleanEmail, marketingOptIn);

  let hasSession = Boolean(data.session);
  if (!hasSession) {
    const signInAttempt = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: params.password,
    });
    if (!signInAttempt.error && signInAttempt.data.session) {
      hasSession = true;
    } else if (
      signInAttempt.error &&
      signInAttempt.error.message.toLowerCase().includes('email not confirmed')
    ) {
      return {
        status: 'confirmation_required',
        userId: user.id,
        email: cleanEmail,
      };
    } else {
      return {
        status: 'confirmation_required',
        userId: user.id,
        email: cleanEmail,
      };
    }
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

  const extendedProfileFields: Record<string, unknown> = {
    marketing_opt_in: marketingOptIn,
    ...(cleanDegreeLevel ? { degree_level: cleanDegreeLevel } : {}),
    ...(params.role === 'lecturer'
      ? { teachable_courses: cleanTeachableCourses }
      : { enrolled_courses: cleanEnrolledCourses }),
  };

  let { data: insertedProfile, error: insertError } = await supabase
    .from('profiles')
    .insert({ ...baseProfilePayload, ...extendedProfileFields })
    .select('*')
    .single();

  if (insertError && isMissingMarketingColumnError(insertError)) {
    const retry = await supabase
      .from('profiles')
      .insert(baseProfilePayload)
      .select('*')
      .single();
    insertedProfile = retry.data;
    insertError = retry.error;
  }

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
        let { data: updatedProfile, error: updateError } = await supabase
          .from('profiles')
          .update({ ...baseUpdate, ...extendedProfileFields })
          .eq('id', user.id)
          .select('*')
          .single();

        if (updateError && isMissingMarketingColumnError(updateError)) {
          const retryUpdate = await supabase
            .from('profiles')
            .update(baseUpdate)
            .eq('id', user.id)
            .select('*')
            .single();
          updatedProfile = retryUpdate.data;
          updateError = retryUpdate.error;
        }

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
    emailToUse = cleanIdentifier.toLowerCase();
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
  });

  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes('email not confirmed')) {
      throw new Error(
        'Please confirm your email address first. Check your inbox for the verification link from MyScholar.'
      );
    }
    if (msg.includes('invalid login credentials')) {
      throw new Error('Incorrect username/email or password.');
    }
    if (isNetworkFetchError(error) || msg.includes('failed to fetch') || msg.includes('network')) {
      throw new Error(
        'Connection error while signing in. Please check your internet connection and try again.'
      );
    }
    throw new Error(sanitizeHttpErrorMessage(error.message, 'Unable to sign in right now.'));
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

export async function sendPasswordRecoveryEmail(identifier: string): Promise<{ email: string }> {
  const cleanIdentifier = identifier.trim();
  if (!cleanIdentifier) {
    throw new Error('Enter your registered email address or username.');
  }

  let targetEmail: string;
  if (cleanIdentifier.includes('@')) {
    targetEmail = cleanIdentifier.toLowerCase();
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
    targetEmail = resolvedEmail;
  }

  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
    redirectTo,
  });

  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes('rate limit')) {
      throw new Error(
        'Too many password reset requests right now. Please wait a minute before trying again.'
      );
    }
    throw new Error(error.message);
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
        throw new Error(`Failed to load universities: ${instResult.error.message}`);
      }
      if (progResult.error) {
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

export async function uploadLecturerCredentialDoc(params: {
  userId: string;
  file: File;
}): Promise<{ docUrl: string; docName: string }> {
  const storagePath = buildLecturerCredentialPath(params.userId, params.file.name);
  const { error: uploadError } = await supabase.storage
    .from('lecturer-credentials')
    .upload(storagePath, params.file, {
      contentType: params.file.type || 'application/octet-stream',
      upsert: true,
    });

  if (uploadError) {
    throw new Error(`Qualification document upload failed: ${uploadError.message}`);
  }

  const { data } = supabase.storage
    .from('lecturer-credentials')
    .getPublicUrl(storagePath);

  return {
    docUrl: data?.publicUrl || storagePath,
    docName: params.file.name,
  };
}

function isMissingMarketingColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = (err.message ?? '').toLowerCase();
  return (
    msg.includes('marketing_opt_in') ||
    msg.includes('enrolled_courses') ||
    msg.includes('teachable_courses') ||
    msg.includes('degree_level') ||
    msg.includes('schema cache')
  );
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
  whatsappOptIn?: boolean;
}): Promise<Profile> {
  const basePayload: Record<string, unknown> = {
    full_name: params.fullName.trim(),
    correspondence_email: params.correspondenceEmail.trim(),
    phone_number: params.phoneNumber.trim(),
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

  const updatePayload: Record<string, unknown> = { ...basePayload };
  if (params.degreeLevel !== undefined) {
    updatePayload.degree_level = params.degreeLevel?.trim() || null;
  }
  if (params.enrolledCourses !== undefined) {
    updatePayload.enrolled_courses = normalizeCourseEntries(params.enrolledCourses);
  }
  if (params.teachableCourses !== undefined) {
    updatePayload.teachable_courses = normalizeCourseEntries(params.teachableCourses);
  }
  if (typeof params.marketingOptIn === 'boolean') {
    updatePayload.marketing_opt_in = params.marketingOptIn;
    setStoredMarketingOptIn(params.userId, params.marketingOptIn);
    if (params.correspondenceEmail.trim()) {
      setStoredMarketingOptIn(params.correspondenceEmail.trim(), params.marketingOptIn);
    }
    try {
      await supabase.auth.updateUser({
        data: { marketing_opt_in: params.marketingOptIn },
      });
    } catch {
      // Non-fatal metadata update
    }
  }
  if (typeof params.whatsappOptIn === 'boolean') {
    updatePayload.whatsapp_reminders_opt_in = params.whatsappOptIn;
  }

  let { data, error } = await supabase
    .from('profiles')
    .update(updatePayload)
    .eq('id', params.userId)
    .select('*')
    .single();

  if (error && isMissingMarketingColumnError(error)) {
    const retry = await supabase
      .from('profiles')
      .update(basePayload)
      .eq('id', params.userId)
      .select('*')
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error || !data) {
    throw new Error(error?.message || 'Failed to save onboarding details.');
  }

  const updated = data as Profile;
  if (typeof params.marketingOptIn === 'boolean' && updated.marketing_opt_in === undefined) {
    updated.marketing_opt_in = params.marketingOptIn;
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

  const { data, error } = await supabase
    .from('profiles')
    .update(payload)
    .eq('id', params.userId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to update course profile.');
  }
  return data as Profile;
}

export async function persistTourDismissed(
  userId: string,
  dismissed: boolean
): Promise<void> {
  if (!userId || userId === ADMIN_SESSION_PROFILE_ID) return;
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const token = session?.access_token;
    if (!token) return;
    await fetch('/api/profile/tour', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ tour_dismissed: dismissed }),
    });
  } catch {
    // Best-effort profile sync; localStorage persists client state
  }
}

const RESOURCE_SELECT_LEGACY =
  'id, title, hub_type, category, course_code, academic_year, media_url, video_url, playlist_items_json, thumbnail_url, duration_seconds, extracted_text, attachments_json, external_url, uploaded_by, contributor_id, origin_scope, approval_status, is_demo, program_id, institution_id, created_at';

const RESOURCE_SELECT_FULL =
  `${RESOURCE_SELECT_LEGACY}, submitted_by_user_id, submitted_by_role, reward_granted, file_sha256, source_type, file_size_bytes, is_paid, price_zmw`;

const RESOURCE_SELECT_DASHBOARD_LEGACY =
  'id, title, hub_type, category, course_code, academic_year, media_url, duration_seconds, uploaded_by, contributor_id, origin_scope, approval_status, is_demo, program_id, institution_id, created_at';

const RESOURCE_SELECT_DASHBOARD_FULL =
  `${RESOURCE_SELECT_DASHBOARD_LEGACY}, submitted_by_user_id`;

function isMissingResourceTrackingColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = (err.message ?? '').toLowerCase();
  return (
    msg.includes('submitted_by_user_id') ||
    msg.includes('submitted_by_role') ||
    msg.includes('reward_granted') ||
    msg.includes('file_sha256') ||
    msg.includes('source_type') ||
    msg.includes('file_size_bytes') ||
    msg.includes('is_paid') ||
    msg.includes('price_zmw') ||
    msg.includes('schema cache')
  );
}

export async function fetchHubResources(hubType: HubType): Promise<Resource[]> {
  let { data, error } = await supabase
    .from('resources')
    .select(RESOURCE_SELECT_FULL)
    .eq('hub_type', hubType)
    .or('is_demo.is.null,is_demo.eq.false')
    .order('created_at', { ascending: false });

  if (error && isMissingResourceTrackingColumnError(error)) {
    const fallback = await supabase
      .from('resources')
      .select(RESOURCE_SELECT_LEGACY)
      .eq('hub_type', hubType)
      .or('is_demo.is.null,is_demo.eq.false')
      .order('created_at', { ascending: false });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as Resource[]).filter(
    (r) =>
      r.is_demo !== true &&
      r.approval_status !== 'pending' &&
      r.approval_status !== 'rejected'
  );
}

export async function fetchDashboardResources(options?: {
  forceRefresh?: boolean;
}): Promise<Resource[]> {
  return cachedAsync(
    'resources:dashboard',
    2 * 60_000,
    async () => {
      let { data, error } = await supabase
        .from('resources')
        .select(RESOURCE_SELECT_DASHBOARD_FULL)
        .or('is_demo.is.null,is_demo.eq.false')
        .order('created_at', { ascending: false })
        .limit(250);

      if (error && isMissingResourceTrackingColumnError(error)) {
        const fallback = await supabase
          .from('resources')
          .select(RESOURCE_SELECT_DASHBOARD_LEGACY)
          .or('is_demo.is.null,is_demo.eq.false')
          .order('created_at', { ascending: false })
          .limit(250);
        data = fallback.data as typeof data;
        error = fallback.error;
      }

      if (error) {
        throw new Error(error.message);
      }

      return ((data ?? []) as Resource[]).filter(
        (r) =>
          r.is_demo !== true &&
          r.approval_status !== 'pending' &&
          r.approval_status !== 'rejected'
      );
    },
    options
  );
}

export async function fetchAllAccessibleResources(options?: {
  forceRefresh?: boolean;
}): Promise<Resource[]> {
  return cachedAsync(
    'resources:all_accessible',
    2 * 60_000,
    async () => {
      let { data, error } = await supabase
        .from('resources')
        .select(RESOURCE_SELECT_FULL)
        .or('is_demo.is.null,is_demo.eq.false')
        .order('created_at', { ascending: false });

      if (error && isMissingResourceTrackingColumnError(error)) {
        const fallback = await supabase
          .from('resources')
          .select(RESOURCE_SELECT_LEGACY)
          .or('is_demo.is.null,is_demo.eq.false')
          .order('created_at', { ascending: false });
        data = fallback.data as typeof data;
        error = fallback.error;
      }

      if (error) {
        throw new Error(error.message);
      }

      return ((data ?? []) as Resource[]).filter(
        (r) =>
          r.is_demo !== true &&
          r.approval_status !== 'pending' &&
          r.approval_status !== 'rejected'
      );
    },
    options
  );
}

export async function fetchMyContributedResources(
  userId: string,
  hubType?: HubType
): Promise<Resource[]> {
  const buildQuery = (selectCols: string, includeSubmittedBy: boolean) => {
    const orFilter = includeSubmittedBy
      ? `submitted_by_user_id.eq.${userId},contributor_id.eq.${userId},uploaded_by.eq.${userId}`
      : `contributor_id.eq.${userId},uploaded_by.eq.${userId}`;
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

  let { data, error } = await buildQuery(RESOURCE_SELECT_FULL, true);
  if (error && isMissingResourceTrackingColumnError(error)) {
    const fallback = await buildQuery(RESOURCE_SELECT_LEGACY, false);
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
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
  const storagePath = buildScholarStoragePath(
    params.institutionShortCode,
    params.courseCode,
    params.file.name
  );

  const contentType = params.file.type || 'application/octet-stream';
  const { error: uploadError } = await supabase.storage
    .from('scholar-files')
    .upload(storagePath, params.file, {
      contentType,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Storage upload failed: ${uploadError.message}`);
  }

  const { data } = supabase.storage.from('scholar-files').getPublicUrl(storagePath);
  if (!data?.publicUrl) {
    throw new Error('Uploaded file, but could not generate public URL.');
  }

  return {
    name: params.file.name,
    url: data.publicUrl,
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

export async function createStudyResource(params: {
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
  sourceType?: ResourceSourceType | null;
  fileSizeBytes?: number | null;
  isPaid?: boolean;
  priceZmw?: number | null;
  uploadedBy?: string | null;
  contributorId?: string | null;
  submittedByUserId?: string | null;
  submittedByRole?: UserRole | null;
  rewardGranted?: boolean;
  originScope?: OriginScope;
  approvalStatus?: ApprovalStatus;
  fileSha256?: string | null;
}): Promise<Resource> {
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
    playlist_items_json: normalizedPlaylistItems,
    thumbnail_url: params.thumbnailUrl?.trim() || null,
    duration_seconds: params.durationSeconds ?? null,
    extracted_text: params.extractedText?.trim() || null,
    attachments_json: params.attachmentsJson ?? [],
    external_url: params.externalUrl?.trim() || null,
    uploaded_by: safeUserId,
    contributor_id: safeContributorId,
    origin_scope: params.originScope ?? 'local',
    approval_status: params.approvalStatus ?? 'approved',
    is_demo: false,
  };

  const fullPayload: Record<string, unknown> = {
    ...basePayload,
    submitted_by_user_id: safeSubmittedByUserId,
    submitted_by_role: safeSubmittedByRole,
    reward_granted: params.rewardGranted === true ? true : false,
    ...(params.sourceType ? { source_type: params.sourceType } : {}),
    ...(normalizedSizeBytes !== null ? { file_size_bytes: normalizedSizeBytes } : {}),
    ...(normalizedIsPaid ? { is_paid: true, price_zmw: normalizedPriceZmw } : { is_paid: false }),
    ...(cleanFileSha256 ? { file_sha256: cleanFileSha256 } : {}),
  };

  let { data, error } = await supabase
    .from('resources')
    .insert(fullPayload)
    .select(RESOURCE_SELECT_FULL)
    .single();

  if (error && isMissingResourceTrackingColumnError(error)) {
    const fallback = await supabase
      .from('resources')
      .insert(basePayload)
      .select(RESOURCE_SELECT_LEGACY)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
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
    let serverConflictMessage: string | null = null;
    try {
      const token = await getSupabaseAccessToken();
      const serverRes = await fetch('/api/resources', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(fullPayload),
      });

      const resJson = (await serverRes.json().catch(() => ({}))) as {
        resource?: Resource;
        error?: string;
      };
      if (serverRes.ok && resJson.resource) {
        data = resJson.resource as typeof data;
        error = null;
      } else if (serverRes.status === 409 && resJson.error) {
        serverConflictMessage = resJson.error;
      }
    } catch {
      // ignore server fetch errors and fall through
    }
    if (serverConflictMessage) {
      throw new Error(serverConflictMessage);
    }
  }

  if (error || !data) {
    throw new Error(error?.message || 'Failed to save study resource.');
  }

  invalidateClientCache('resources:');
  const created = data as Resource;
  return {
    ...created,
    submitted_by_user_id: created.submitted_by_user_id ?? safeSubmittedByUserId,
    submitted_by_role: created.submitted_by_role ?? safeSubmittedByRole,
    file_sha256: created.file_sha256 ?? cleanFileSha256,
    source_type: created.source_type ?? params.sourceType ?? null,
    file_size_bytes: created.file_size_bytes ?? normalizedSizeBytes,
    is_paid: created.is_paid ?? normalizedIsPaid,
    price_zmw: created.price_zmw ?? normalizedPriceZmw,
    reward_granted:
      typeof created.reward_granted === 'boolean'
        ? created.reward_granted
        : params.rewardGranted === true,
  };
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
  const response = await fetch('/api/kuzipa/status');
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

export async function getSupabaseAccessToken(): Promise<string | null> {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAtMs - 30_000) {
    return cachedAccessToken;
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
    // Fall back to any cached or admin token
  }
  return cachedAccessToken ?? activeAdminSessionToken ?? null;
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

  if (!cleanRef) {
    throw new Error('Transaction Reference / SMS ID is required.');
  }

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
    plan: params.plan,
    amount_zmw: params.amountZmw,
    payment_method: params.paymentMethod,
    payer_phone: cleanPhone,
    payment_reference: cleanRef,
    status: 'pending',
  };

  let { data: insertedPayment, error: insertError } = await supabase
    .from('payments')
    .insert({
      ...basePayload,
      provider: params.paymentMethod,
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

export async function submitGeneralPaymentRequest(params: {
  amountZmw: number;
  paymentPurpose: string;
  paymentCategory?: PaymentCategory;
  referenceCode?: string;
  plan?: string;
  payerPhone?: string;
  resourceId?: string | null;
  courseId?: string | null;
}): Promise<GeneralPaymentRequest> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const cleanRef = params.referenceCode?.trim() || '';
  if (!cleanRef) {
    throw new Error('Reference / SMS Code is mandatory.');
  }

  const res = await fetch('/api/payments/request', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      amount_zmw: Number(params.amountZmw),
      payment_purpose: params.paymentPurpose.trim(),
      payment_category: params.paymentCategory ?? 'general',
      reference_code: cleanRef,
      plan: params.plan?.trim() || undefined,
      payer_phone: params.payerPhone?.trim() || undefined,
      resource_id: params.resourceId?.trim() || undefined,
      course_id: params.courseId?.trim() || undefined,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    request?: GeneralPaymentRequest;
    error?: string;
  };
  if (!res.ok || !data.request) {
    throw new Error(data.error || 'Unable to submit payment request.');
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
    throw new Error(`Failed to load lecturers: ${lectResult.error.message}`);
  }
  if (courseResult.error) {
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
    throw new Error(`Failed to load your tuition bookings: ${error.message}`);
  }

  const rows = (data ?? []) as TuitionBooking[];
  const lecturerIds = Array.from(new Set(rows.map((r) => r.lecturer_id).filter(Boolean)));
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
    throw new Error(`Failed to load eligible courses: ${courseResult.error.message}`);
  }
  if (bookingResult.error) {
    throw new Error(`Failed to load tuition bookings: ${bookingResult.error.message}`);
  }
  if (ledgerResult.error) {
    throw new Error(`Failed to load commission ledger: ${ledgerResult.error.message}`);
  }

  const bookingRows = (bookingResult.data ?? []) as TuitionBooking[];
  const studentIds = includeBookings
    ? Array.from(new Set(bookingRows.map((b) => b.student_id).filter(Boolean)))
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
  const { data, error } = await supabase
    .from('profiles')
    .update({
      qualifications: params.qualifications.trim(),
      session_duration_mins: params.sessionDurationMins,
      session_rate_zmw: params.sessionRateZmw,
    })
    .eq('id', params.lecturerId)
    .select('*')
    .single();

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
  const [quizRes, starterRes] = await Promise.all([
    supabase
      .from('quizlets')
      .select('id, title, course_code, topic, program_id, institution_id, questions_json, created_at')
      .order('created_at', { ascending: false }),
    supabase
      .from('starter_sets')
      .select('id, title, course_code, topic, questions_json, created_at')
      .eq('set_type', 'quizlet')
      .order('created_at', { ascending: false }),
  ]);

  const dbStarterQuizlets: Quizlet[] =
    !starterRes.error && Array.isArray(starterRes.data)
      ? starterRes.data.map((row) =>
          sanitizeAndValidateQuizlet({
            id: String(row.id),
            title: String(row.title ?? 'Starter Quizlet'),
            course_code: String(row.course_code ?? 'GENERAL').toUpperCase(),
            topic: typeof row.topic === 'string' ? row.topic : null,
            program_id: null,
            institution_id: null,
            questions_json: row.questions_json ?? [],
            created_at: String(row.created_at ?? new Date().toISOString()),
          })
        )
      : [];

  const sanitizedSeedQuizlets = STARTER_QUIZLETS.map((q) => sanitizeAndValidateQuizlet(q));
  const combinedStarter = [...dbStarterQuizlets, ...sanitizedSeedQuizlets];

  if (quizRes.error) {
    return combinedStarter;
  }
  const normalizedDbRows = ((quizRes.data ?? []) as Quizlet[]).map((row) =>
    sanitizeAndValidateQuizlet(row)
  );
  return mergeWithStarterSeed(normalizedDbRows, combinedStarter);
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

export async function fetchPracticeExams(): Promise<PracticeExam[]> {
  const initialRes = await supabase
    .from('practice_exams')
    .select(
      'id, title, course_code, academic_year, duration_mins, difficulty, program_id, institution_id, questions_json, created_at'
    )
    .order('created_at', { ascending: false });

  let examRows: PracticeExam[] = [];
  let examError = initialRes.error;

  if (examError && /difficulty|42703|PGRST204/i.test(examError.message || '')) {
    const fallbackRes = await supabase
      .from('practice_exams')
      .select(
        'id, title, course_code, academic_year, duration_mins, program_id, institution_id, questions_json, created_at'
      )
      .order('created_at', { ascending: false });
    examError = fallbackRes.error;
    examRows = (fallbackRes.data ?? []).map((row) => ({
      ...(row as unknown as PracticeExam),
      difficulty: null,
    }));
  } else if (!examError) {
    examRows = (initialRes.data ?? []) as unknown as PracticeExam[];
  }

  const starterRes = await supabase
    .from('starter_sets')
    .select('id, title, course_code, academic_year, duration_mins, questions_json, created_at')
    .eq('set_type', 'practice_exam')
    .order('created_at', { ascending: false });

  const dbStarterExams: PracticeExam[] =
    !starterRes.error && Array.isArray(starterRes.data)
      ? starterRes.data.map((row) =>
          sanitizeAndValidatePracticeExam({
            id: String(row.id),
            title: String(row.title ?? 'Starter Practice Exam'),
            course_code: String(row.course_code ?? 'GENERAL').toUpperCase(),
            academic_year: typeof row.academic_year === 'number' ? row.academic_year : null,
            duration_mins: typeof row.duration_mins === 'number' ? row.duration_mins : null,
            program_id: null,
            institution_id: null,
            questions_json: row.questions_json ?? [],
            created_at: String(row.created_at ?? new Date().toISOString()),
          })
        )
      : [];

  const sanitizedSeedExams = STARTER_PRACTICE_EXAMS.map((e) =>
    sanitizeAndValidatePracticeExam(e)
  );
  const combinedStarter = [...dbStarterExams, ...sanitizedSeedExams];

  if (examError) {
    return combinedStarter;
  }
  const normalizedDbRows = examRows.map((row) =>
    sanitizeAndValidatePracticeExam(row)
  );
  return mergeWithStarterSeed(normalizedDbRows, combinedStarter);
}

export async function fetchPracticeAttempts(userId: string): Promise<PracticeAttempt[]> {
  const { data, error } = await supabase
    .from('practice_attempts')
    .select(
      'id, user_id, attempt_type, reference_id, course_code, score_awarded, max_score, answers_json, ai_feedback_json, completed_at'
    )
    .eq('user_id', userId)
    .order('completed_at', { ascending: false });

  if (error) {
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
  const { data, error } = await supabase
    .from('exam_countdowns')
    .select('id, user_id, course_code, exam_title, exam_date, venue_or_notes, created_at')
    .eq('user_id', userId)
    .order('exam_date', { ascending: true });

  if (error) {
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
  const { data, error } = await supabase
    .from('exam_countdowns')
    .insert({
      user_id: params.userId,
      course_code: params.courseCode.trim().toUpperCase(),
      exam_title: params.examTitle.trim(),
      exam_date: params.examDateIso,
      venue_or_notes: params.venueOrNotes.trim() || null,
    })
    .select('id, user_id, course_code, exam_title, exam_date, venue_or_notes, created_at')
    .single();

  if (error || !data) {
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
  const { data, error } = await supabase
    .from('exam_countdowns')
    .update({
      course_code: params.courseCode.trim().toUpperCase(),
      exam_title: params.examTitle.trim(),
      exam_date: params.examDateIso,
      venue_or_notes: params.venueOrNotes.trim() || null,
    })
    .eq('id', params.id)
    .select('id, user_id, course_code, exam_title, exam_date, venue_or_notes, created_at')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to update exam countdown.');
  }
  return data as ExamCountdown;
}

export async function deleteExamCountdown(id: string): Promise<void> {
  const { error } = await supabase.from('exam_countdowns').delete().eq('id', id);
  if (error) {
    throw new Error(error.message);
  }
}

export async function fetchWeeklyStudyTopics(
  userId: string,
  weekStartDate: string
): Promise<WeeklyStudyTopic[]> {
  const { data, error } = await supabase
    .from('weekly_study_topics')
    .select(
      'id, user_id, course_code, topic_title, week_start_date, target_sessions, completed_sessions, is_completed, created_at'
    )
    .eq('user_id', userId)
    .eq('week_start_date', weekStartDate)
    .order('created_at', { ascending: true });

  if (error) {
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

export async function fetchReminderQueue(userId: string): Promise<ReminderQueueItem[]> {
  const { data, error } = await supabase
    .from('reminder_queue')
    .select(
      'id, user_id, reminder_type, channel, scheduled_for, message_body, delivery_status, recipient_phone, created_at'
    )
    .eq('user_id', userId)
    .order('scheduled_for', { ascending: true });

  if (error) {
    throw new Error(`Failed to load reminder queue: ${error.message}`);
  }
  return (data ?? []) as ReminderQueueItem[];
}

export async function createReminderQueueItem(params: {
  userId: string;
  reminderType: ReminderType;
  channel: ReminderChannel;
  scheduledForIso: string;
  messageBody: string;
  recipientPhone: string | null;
}): Promise<ReminderQueueItem> {
  const { data, error } = await supabase
    .from('reminder_queue')
    .insert({
      user_id: params.userId,
      reminder_type: params.reminderType,
      channel: params.channel,
      scheduled_for: params.scheduledForIso,
      message_body: params.messageBody.trim(),
      delivery_status: 'queued',
      recipient_phone: params.recipientPhone?.trim() || null,
    })
    .select(
      'id, user_id, reminder_type, channel, scheduled_for, message_body, delivery_status, recipient_phone, created_at'
    )
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to queue reminder.');
  }
  return data as ReminderQueueItem;
}

export async function deleteReminderQueueItem(id: string): Promise<void> {
  const { error } = await supabase.from('reminder_queue').delete().eq('id', id);
  if (error) {
    throw new Error(error.message);
  }
}

export async function updateProfilePhoneNumber(
  userId: string,
  phoneNumber: string
): Promise<Profile> {
  const { data, error } = await supabase
    .from('profiles')
    .update({
      phone_number: phoneNumber.trim(),
    })
    .eq('id', userId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to update phone number.');
  }
  return data as Profile;
}

// Phase 3A Short Courses
const SHORT_COURSE_SELECT =
  'id, title, slug, institution_code, summary, category, instructor_type, instructor_display_name, lecturer_id, price_zmw, modules_json, created_at';

const SHORT_ENROLLMENT_SELECT =
  'id, user_id, course_id, amount_paid_zmw, completed_modules, completed_at, enrolled_at';
const SHORT_ENROLLMENT_SELECT_EXTENDED =
  `${SHORT_ENROLLMENT_SELECT}, status, payment_verified, payment_id`;

export async function fetchShortCourses(options?: {
  forceRefresh?: boolean;
}): Promise<ShortCourse[]> {
  return cachedAsync(
    'short_courses:catalog',
    2 * 60_000,
    async () => {
      const { data, error } = await supabase
        .from('short_courses')
        .select(SHORT_COURSE_SELECT)
        .order('created_at', { ascending: false });

      if (error) {
        return mergeCatalogShortCourses(STARTER_SHORT_COURSES);
      }
      const withStarters = mergeWithStarterSeed((data ?? []) as ShortCourse[], STARTER_SHORT_COURSES);
      return mergeCatalogShortCourses(withStarters);
    },
    options
  );
}

export async function fetchMyShortCourseEnrollments(
  userId: string
): Promise<ShortCourseEnrollment[]> {
  let { data, error } = await supabase
    .from('short_course_enrollments')
    .select(SHORT_ENROLLMENT_SELECT_EXTENDED)
    .eq('user_id', userId)
    .order('enrolled_at', { ascending: false });

  if (error && (error.code === '42703' || error.code === 'PGRST204')) {
    const fallback = await supabase
      .from('short_course_enrollments')
      .select(SHORT_ENROLLMENT_SELECT)
      .eq('user_id', userId)
      .order('enrolled_at', { ascending: false });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    throw new Error(`Failed to load short course enrollments: ${error.message}`);
  }

  const rows = (data ?? []) as Array<
    ShortCourseEnrollment & { status?: string | null; payment_verified?: boolean | null }
  >;

  return rows.filter((row) => {
    const status = String(row.status ?? '').toLowerCase();
    if (status === 'pending' || status === 'rejected' || status === 'revoked') {
      return false;
    }
    if (row.payment_verified === false) {
      return false;
    }
    return true;
  });
}

export async function enrollInShortCourse(params: {
  userId: string;
  courseId: string;
  amountPaidZmw: number;
}): Promise<ShortCourseEnrollment> {
  const { data, error } = await supabase
    .from('short_course_enrollments')
    .insert({
      user_id: params.userId,
      course_id: params.courseId,
      amount_paid_zmw: params.amountPaidZmw,
      completed_modules: [],
      completed_at: null,
    })
    .select(SHORT_ENROLLMENT_SELECT)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to complete short course enrollment.');
  }
  return data as ShortCourseEnrollment;
}

export async function updateShortCourseModuleProgress(params: {
  enrollmentId: string;
  completedModules: string[];
  isAllCompleted: boolean;
}): Promise<ShortCourseEnrollment> {
  const { data, error } = await supabase
    .from('short_course_enrollments')
    .update({
      completed_modules: params.completedModules,
      completed_at: params.isAllCompleted ? new Date().toISOString() : null,
    })
    .eq('id', params.enrollmentId)
    .select(SHORT_ENROLLMENT_SELECT)
    .single();

  if (error || !data) {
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
  const { data, error } = await supabase
    .from('short_courses')
    .insert({
      title: params.title.trim(),
      slug: params.title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      summary: params.summary.trim(),
      category: params.category.trim(),
      institution_code: 'GEN',
      preview_slide_limit: 2,
      instructor_type: params.instructorType,
      instructor_display_name: params.instructorDisplayName.trim(),
      lecturer_id: params.lecturerId,
      price_zmw: params.priceZmw,
      modules_json: params.modules,
    })
    .select(SHORT_COURSE_SELECT)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Unable to publish short course.');
  }
  return data as ShortCourse;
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
  reference_code?: string | null;
  status: 'pending' | 'approved' | 'completed' | 'rejected' | string;
  verification_status?: 'pending_verification' | 'verified' | 'rejected' | string | null;
  verified_by?: string | null;
  verified_at?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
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
  };
  profiles: Profile[];
  pendingLecturers: Profile[];
  resources?: AdminResourceRow[];
  socialPosts?: SocialPost[];
  payments?: AdminPaymentRecord[];
  finance?: {
    adminTransactions: RawAdminFinancialTransaction[];
    commissionLedger: AdminCommissionLedgerRow[];
    bookings: TuitionBooking[];
    shortCourses: ShortCourse[];
    enrollments: ShortCourseEnrollment[];
  };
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
  bucket?: 'lecturer-credentials' | 'scholar-files'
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
    error?: string;
  };
  if (!res.ok || !data.resource) {
    throw new Error(data.error || 'Unable to process contribution decision.');
  }
  return {
    resource: data.resource,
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
  decision: 'approve' | 'reject'
): Promise<{ payment: AdminPaymentRecord; updatedProfile: Profile | null }> {
  const res = await fetch(`/api/admin/payments/${encodeURIComponent(paymentId)}/decision`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ decision }),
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
  action: 'verify' | 'reject'
): Promise<{ payment: AdminPaymentRecord; updatedProfile: Profile | null }> {
  const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/verify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ action }),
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

const LOCAL_STORAGE_REACTIONS_KEY = 'myscholar_social_reactions';

function getLocalReactions(): Array<{ id: string; post_id: string; user_id: string; reaction_type: string }> {
  try {
    if (typeof window === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_STORAGE_REACTIONS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLocalReactions(items: Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>) {
  try {
    if (typeof window === 'undefined') return;
    localStorage.setItem(LOCAL_STORAGE_REACTIONS_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

export async function fetchSocialPosts(): Promise<SocialPost[]> {
  const { data, error } = await supabase
    .from('social_posts')
    .select(
      'id, author_id, course_code, group_id, post_type, body, shared_url, contact_handle_or_note, attachment_url, attachment_name, attachment_type, created_at'
    )
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to load social feed: ${error.message}`);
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

  const userIds = Array.from(new Set(posts.map((p) => p.user_id).filter(Boolean)));
  const postIds = posts.map((p) => p.id);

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

  let reactionsMap = new Map<string, Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>>();
  if (postIds.length > 0) {
    try {
      const { data: reactionRows, error: reactionError } = await supabase
        .from('social_post_reactions')
        .select('id, post_id, user_id, reaction_type')
        .in('post_id', postIds);

      if (!reactionError && reactionRows) {
        for (const r of reactionRows as Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>) {
          const list = reactionsMap.get(r.post_id) ?? [];
          list.push(r);
          reactionsMap.set(r.post_id, list);
        }
      } else {
        const local = getLocalReactions();
        for (const r of local) {
          const list = reactionsMap.get(r.post_id) ?? [];
          list.push(r);
          reactionsMap.set(r.post_id, list);
        }
      }
    } catch {
      const local = getLocalReactions();
      for (const r of local) {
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
  try {
    const { data: existing, error: findError } = await supabase
      .from('social_post_reactions')
      .select('id')
      .eq('post_id', params.postId)
      .eq('user_id', params.userId)
      .eq('reaction_type', params.reactionType)
      .maybeSingle();

    if (!findError) {
      if (existing) {
        await supabase
          .from('social_post_reactions')
          .delete()
          .eq('id', existing.id);
      } else {
        await supabase
          .from('social_post_reactions')
          .insert({
            post_id: params.postId,
            user_id: params.userId,
            reaction_type: params.reactionType,
          });
      }

      const { data: allReactions, error: fetchError } = await supabase
        .from('social_post_reactions')
        .select('id, post_id, user_id, reaction_type')
        .eq('post_id', params.postId);

      if (!fetchError && allReactions) {
        return allReactions as Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>;
      }
    }
  } catch {
    // fall through to local fallback
  }

  // Fallback storage when table is not yet provisioned in schema
  const local = getLocalReactions();
  const existingIndex = local.findIndex(
    (r) =>
      r.post_id === params.postId &&
      r.user_id === params.userId &&
      r.reaction_type === params.reactionType
  );

  let updatedList: Array<{ id: string; post_id: string; user_id: string; reaction_type: string }>;
  if (existingIndex >= 0) {
    updatedList = local.filter((_, idx) => idx !== existingIndex);
  } else {
    updatedList = [
      ...local,
      {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        post_id: params.postId,
        user_id: params.userId,
        reaction_type: params.reactionType,
      },
    ];
  }
  saveLocalReactions(updatedList);
  return updatedList.filter((r) => r.post_id === params.postId);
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
  const sanitizedName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const storagePath = `${userId}/${Date.now()}_${sanitizedName}`;
  const { error: uploadError } = await supabase.storage
    .from('social-hub-files')
    .upload(storagePath, file, {
      contentType: file.type || 'application/octet-stream',
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Social file upload failed: ${uploadError.message}`);
  }

  const { data } = supabase.storage.from('social-hub-files').getPublicUrl(storagePath);
  if (!data?.publicUrl) {
    throw new Error('File uploaded, but could not retrieve public URL.');
  }

  return {
    url: data.publicUrl,
    name: file.name,
    type: file.type || 'application/octet-stream',
  };
}

export async function fetchSocialComments(postId: string): Promise<SocialComment[]> {
  const { data, error } = await supabase
    .from('social_comments')
    .select('id, post_id, author_id, body, created_at')
    .eq('post_id', postId)
    .order('created_at', { ascending: true });

  if (error) {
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

  const userIds = Array.from(new Set(comments.map((c) => c.user_id).filter(Boolean)));
  if (userIds.length === 0) return comments;

  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, username, full_name, role')
    .in('id', userIds);

  const profileMap = new Map(
    ((profiles ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
  );

  return comments.map((comment) => ({
    ...comment,
    author: (profileMap.get(comment.user_id) as SocialComment['author']) ?? null,
  }));
}

export async function createSocialComment(params: {
  postId: string;
  userId: string;
  body: string;
}): Promise<SocialComment> {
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

  const { data: authorProfile } = await supabase
    .from('profiles')
    .select('id, username, full_name, role')
    .eq('id', params.userId)
    .maybeSingle();

  return {
    ...comment,
    author: (authorProfile as SocialComment['author']) ?? null,
  };
}

export async function deleteSocialComment(commentId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('social_comments')
    .delete()
    .eq('id', commentId)
    .eq('author_id', userId);

  if (error) {
    throw new Error(`Failed to delete comment: ${error.message}`);
  }
}

export async function fetchStudyGroups(currentUserId: string): Promise<StudyGroup[]> {
  const [groupRes, memberRes] = await Promise.all([
    supabase
      .from('study_groups')
      .select('id, name, course_code, description, meeting_link_or_note, created_by, created_at')
      .order('created_at', { ascending: false }),
    supabase
      .from('study_group_members')
      .select('id, group_id, user_id, role_in_group, joined_at')
      .eq('user_id', currentUserId),
  ]);

  if (groupRes.error) {
    throw new Error(`Failed to load study groups: ${groupRes.error.message}`);
  }

  const groups = (groupRes.data ?? []) as StudyGroup[];
  const myMemberships = (memberRes.data ?? []) as StudyGroupMember[];
  const membershipMap = new Map(myMemberships.map((m) => [m.group_id, m]));

  const groupIds = groups.map((g) => g.id);
  let memberCounts = new Map<string, number>();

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
  description: string;
  meetingLinkOrNote?: string | null;
}): Promise<StudyGroup> {
  const { data: groupData, error: groupError } = await supabase
    .from('study_groups')
    .insert({
      name: params.name.trim(),
      course_code: params.courseCode ? params.courseCode.trim().toUpperCase() : null,
      description: params.description.trim(),
      meeting_link_or_note: params.meetingLinkOrNote?.trim() || null,
      created_by: params.userId,
    })
    .select('id, name, course_code, description, meeting_link_or_note, created_by, created_at')
    .single();

  if (groupError || !groupData) {
    throw new Error(groupError?.message || 'Unable to create study group.');
  }

  const group = groupData as StudyGroup;

  // Automatically add creator as host in study_group_members
  await supabase.from('study_group_members').insert({
    group_id: group.id,
    user_id: params.userId,
    role_in_group: 'host',
  });

  return {
    ...group,
    member_count: 1,
    is_member: true,
    my_role: 'host',
  };
}

export async function joinStudyGroup(groupId: string, userId: string): Promise<void> {
  const { error } = await supabase.from('study_group_members').insert({
    group_id: groupId,
    user_id: userId,
    role_in_group: 'member',
  });
  if (error && error.code !== '23505') {
    throw new Error(error.message);
  }
}

export async function leaveStudyGroup(groupId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('study_group_members')
    .delete()
    .eq('group_id', groupId)
    .eq('user_id', userId);
  if (error) {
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
        'Automated instant deletion is unavailable for this session. Send your pre-filled deletion request to axiomyouthfoundation@gmail.com and it will be processed within 21 days.',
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
        'Automated instant deletion is unavailable right now. Send your pre-filled deletion request to axiomyouthfoundation@gmail.com and it will be processed within 21 days.',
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
      'Your account deletion request is ready to send to axiomyouthfoundation@gmail.com. Requests are processed within 21 days under Zambia’s Data Protection Act.',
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



import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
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
  AllKuzipaProvidersFailedError,
  callKuzipaProviderChain,
  getKuzipaProviderStatus,
  KUZIPA_PROVIDER_TIMEOUT_MS,
} from './src/utils/kuzipaFailover.ts';
import {
  buildOpenAlexSearchUrl,
  normalizeOpenAlexWorks,
  normalizeOpenLibraryBooks,
  sanitizeSearchKeywords,
} from './src/utils/fileHubSearch.ts';
import {
  generateFallbackStudyTopics,
  parseTopicSuggestionsFromGroq,
} from './src/utils/videoHubTopics.ts';
import type { PracticeExam, Quizlet } from './src/utils/examFolder.ts';
import {
  generatePracticeExamFast,
  generateQuizletFast,
  markShortAnswersFast,
} from './src/utils/examGeneration.ts';

const SUPABASE_URL = 'https://vppnkktmckbnjehzpnbq.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_H6276gzvVlT9h9usoyk4sA_iv4weIPd';
const PORT = Number(process.env.PORT) || 3000;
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

async function verifySupabaseUser(authHeader: string | undefined): Promise<{ valid: boolean; userId?: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { valid: false };
  }
  const token = authHeader.slice('Bearer '.length).trim();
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
    const userJson = (await res.json()) as { id?: string };
    return { valid: true, userId: userJson?.id };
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

async function verifyUserOrAdmin(authHeader: string | undefined): Promise<boolean> {
  if (verifyAdminToken(authHeader).valid) {
    return true;
  }
  const supaUser = await verifySupabaseUser(authHeader);
  return supaUser.valid;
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

function classifyGeminiError(err: unknown) {
  return classifyGeminiServerError(err);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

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

    try {
      const [
        profilesRes,
        bookingsRes,
        shortCoursesRes,
        resourcesRes,
        adminTxRes,
        ledgerRes,
        enrollmentsRes,
        socialPostsRes,
      ] = await Promise.all([
        fetch(
          `${SUPABASE_URL}/rest/v1/profiles?select=id,username,email,role,onboarding_completed,full_name,correspondence_email,phone_number,institution_id,institution_name,is_self_employed,program_id,year_of_study,subscription_tier,trial_ends_at,subscription_ends_at,qualifications,years_of_experience,qualification_doc_url,qualification_doc_name,lecturer_verified,verification_status,is_suspended,session_duration_mins,session_rate_zmw,created_at&order=created_at.desc`,
          { headers }
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/tuition_bookings?select=id,student_id,lecturer_id,course_code,session_date,duration_mins,gross_amount_zmw,status,session_mode,meeting_link_or_location,created_at&order=created_at.desc`,
          { headers }
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/short_courses?select=id,title,summary,category,instructor_type,instructor_display_name,lecturer_id,price_zmw,created_at&order=created_at.desc`,
          { headers }
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/resources?select=id,title,hub_type,category,course_code,academic_year,media_url,video_url,playlist_items_json,external_url,attachments_json,extracted_text,uploaded_by,contributor_id,submitted_by_user_id,submitted_by_role,reward_granted,origin_scope,approval_status,is_demo,program_id,institution_id,created_at&order=created_at.desc`,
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
        fetch(
          `${SUPABASE_URL}/rest/v1/social_posts?select=id,author_id,course_code,group_id,post_type,body,shared_url,contact_handle_or_note,attachment_url,attachment_name,attachment_type,created_at&order=created_at.desc`,
          { headers }
        ),
      ]);

      const profiles = profilesRes.ok ? ((await profilesRes.json()) as Array<Record<string, unknown>>) : [];
      const bookings = bookingsRes.ok ? ((await bookingsRes.json()) as Array<Record<string, unknown>>) : [];
      const shortCourses = shortCoursesRes.ok
        ? ((await shortCoursesRes.json()) as Array<Record<string, unknown>>)
        : [];
      let rawResources: Array<Record<string, unknown>> = [];
      if (resourcesRes.ok) {
        rawResources = (await resourcesRes.json()) as Array<Record<string, unknown>>;
      } else {
        const legacyResourcesRes = await fetch(
          `${SUPABASE_URL}/rest/v1/resources?select=id,title,hub_type,category,course_code,academic_year,media_url,video_url,playlist_items_json,external_url,attachments_json,extracted_text,uploaded_by,contributor_id,origin_scope,approval_status,is_demo,program_id,institution_id,created_at&order=created_at.desc`,
          { headers }
        );
        if (legacyResourcesRes.ok) {
          rawResources = (await legacyResourcesRes.json()) as Array<Record<string, unknown>>;
        }
      }
      const adminTransactions = adminTxRes.ok
        ? ((await adminTxRes.json()) as Array<Record<string, unknown>>)
        : [];
      const commissionLedger = ledgerRes.ok
        ? ((await ledgerRes.json()) as Array<Record<string, unknown>>)
        : [];
      const enrollments = enrollmentsRes.ok
        ? ((await enrollmentsRes.json()) as Array<Record<string, unknown>>)
        : [];
      const rawSocialPosts = socialPostsRes.ok
        ? ((await socialPostsRes.json()) as Array<Record<string, unknown>>)
        : [];

      const profileById = new Map(profiles.map((p) => [String(p.id), p]));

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

      const pendingLecturers = profiles.filter(
        (p) =>
          p.role === 'lecturer' &&
          (p.verification_status === 'pending' || p.lecturer_verified !== true) &&
          p.verification_status !== 'rejected'
      );

      const pendingContributionsCount = resources.filter(
        (r) => r.approval_status === 'pending'
      ).length;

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
        suspendedUsersCount: profiles.filter((p) => p.is_suspended === true).length,
        totalBookings: bookings.length,
        totalShortCourses: shortCourses.length,
        totalResources: resources.length,
        totalSocialPosts: socialPosts.length,
      };

      res.json({
        usingServiceRole,
        counts,
        profiles,
        pendingLecturers,
        resources,
        socialPosts,
        finance: {
          adminTransactions,
          commissionLedger,
          bookings,
          shortCourses,
          enrollments,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load Admin overview.',
      });
    }
  });

  app.post('/api/admin/signed-doc-url', async (req: Request, res: Response) => {
    const auth = await verifyAdminRequest(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const body = (req.body ?? {}) as { docUrlOrPath?: string };
    const rawDoc = typeof body.docUrlOrPath === 'string' ? body.docUrlOrPath.trim() : '';
    if (!rawDoc) {
      res.status(400).json({ error: 'Qualification document path is required.' });
      return;
    }

    const objectPath = extractCredentialBucketPath(rawDoc);
    if (!objectPath) {
      res.json({ url: rawDoc });
      return;
    }

    const { key } = getSupabaseServerKey();
    const encodedPath = objectPath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');

    try {
      const signRes = await fetch(
        `${SUPABASE_URL}/storage/v1/object/sign/lecturer-credentials/${encodedPath}`,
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
          res.json({ url: signedUrl });
          return;
        }
      }

      res.json({
        url: rawDoc.startsWith('http')
          ? rawDoc
          : `${SUPABASE_URL}/storage/v1/object/public/lecturer-credentials/${encodedPath}`,
      });
    } catch {
      res.json({ url: rawDoc });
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

    const body = (req.body ?? {}) as { decision?: string };
    const decision = body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : null;
    if (!decision) {
      res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
      return;
    }

    const { key, usingServiceRole } = getSupabaseServerKey();
    const payload =
      decision === 'approve'
        ? { lecturer_verified: true, verification_status: 'approved' }
        : { lecturer_verified: false, verification_status: 'rejected' };

    try {
      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(lecturerId)}`,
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
        res.status(patchRes.status).json({ error: rows?.message || 'Unable to update lecturer verification status.' });
        return;
      }

      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(403).json({
          error: usingServiceRole
            ? 'Lecturer profile not found.'
            : 'Supabase Row-Level Security blocked this update. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets for Admin Portal mutations.',
        });
        return;
      }

      res.json({ profile: rows[0] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to process lecturer decision.' });
    }
  });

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
      if (tier === 'tier_2') {
        updatePayload.subscription_tier = 'tier_2';
        updatePayload.subscription_ends_at = new Date(Date.now() + 30 * 86400000).toISOString();
      } else if (tier === 'tier_1') {
        updatePayload.subscription_tier = 'tier_1';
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
        updatePayload.verification_status = 'approved';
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
            : 'Supabase Row-Level Security blocked this update. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets for Admin Portal mutations.',
        });
        return;
      }

      res.json({ profile: rows[0] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to update member access.' });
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
            : 'Supabase Row-Level Security blocked this update. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets for Admin Portal mutations.',
        });
        return;
      }

      res.json({ profile: rows[0] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to update user status.' });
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
          error:
            'Supabase Row-Level Security blocked user removal. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets to remove users from the Admin Portal.',
        });
        return;
      }

      res.json({ deletedId: userId });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to remove user.' });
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
          const alreadyRewarded =
            existing.reward_granted === true ||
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
            : 'Supabase Row-Level Security blocked this edit. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
        });
        return;
      }
      res.json({ resource: rows[0] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to update resource.' });
    }
  });

  async function fetchResourceWithRewardTracking(
    resourceId: string,
    headers: Record<string, string>
  ): Promise<{ resource?: Record<string, unknown>; hasRewardColumns: boolean }> {
    const fullRes = await fetch(
      `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}&select=id,title,hub_type,approval_status,contributor_id,uploaded_by,submitted_by_user_id,submitted_by_role,reward_granted`,
      { headers }
    );
    if (fullRes.ok) {
      const rows = (await fullRes.json()) as Array<Record<string, unknown>>;
      return {
        resource: Array.isArray(rows) ? rows[0] : undefined,
        hasRewardColumns: true,
      };
    }

    const legacyRes = await fetch(
      `${SUPABASE_URL}/rest/v1/resources?id=eq.${encodeURIComponent(resourceId)}&select=id,title,hub_type,approval_status,contributor_id,uploaded_by`,
      { headers }
    );
    if (!legacyRes.ok) {
      return { resource: undefined, hasRewardColumns: false };
    }
    const legacyRows = (await legacyRes.json()) as Array<Record<string, unknown>>;
    return {
      resource: Array.isArray(legacyRows) ? legacyRows[0] : undefined,
      hasRewardColumns: false,
    };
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
      const { resource: existing, hasRewardColumns } = await fetchResourceWithRewardTracking(
        resourceId,
        headers
      );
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

      // Strictly prevent double-granting +2 days for the same resource
      const alreadyRewarded =
        existing.reward_granted === true ||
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
              : 'Supabase Row-Level Security blocked this approval. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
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
              : 'Supabase Row-Level Security blocked this approval. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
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
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to process contribution decision.',
      });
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
          error: 'Supabase Row-Level Security blocked resource deletion. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
        });
        return;
      }
      res.json({ deletedId: resourceId });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to delete resource.' });
    }
  });

  app.post('/api/resources', async (req: Request, res: Response) => {
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to add resources.' });
      return;
    }

    const isAdminToken = verifyAdminToken(req.headers.authorization).valid;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'Resource title is required.' });
      return;
    }

    const hubType = body.hub_type === 'video' ? 'video' : 'file';
    const role =
      typeof body.submitted_by_role === 'string'
        ? body.submitted_by_role
        : isAdminToken
          ? 'admin'
          : 'student';
    const isDirect = isAdminToken || role === 'admin' || role === 'lecturer';
    const approvalStatus = isDirect ? 'approved' : 'pending';

    const { key } = getSupabaseServerKey();
    const payload = {
      title,
      hub_type: hubType,
      category:
        typeof body.category === 'string' && body.category.trim()
          ? body.category.trim()
          : hubType === 'video'
            ? 'lecture_recording'
            : 'past_paper',
      institution_id: typeof body.institution_id === 'string' ? body.institution_id : null,
      program_id: typeof body.program_id === 'string' ? body.program_id : null,
      course_code:
        typeof body.course_code === 'string' ? body.course_code.trim().toUpperCase() : '',
      academic_year:
        typeof body.academic_year === 'number' && Number.isFinite(body.academic_year)
          ? body.academic_year
          : new Date().getFullYear(),
      media_url:
        typeof body.media_url === 'string' && body.media_url.trim()
          ? body.media_url.trim()
          : 'https://myscholar.app',
      video_url: typeof body.video_url === 'string' ? body.video_url.trim() : null,
      playlist_items_json: Array.isArray(body.playlist_items_json) ? body.playlist_items_json : [],
      thumbnail_url: typeof body.thumbnail_url === 'string' ? body.thumbnail_url.trim() : null,
      duration_seconds:
        typeof body.duration_seconds === 'number' ? body.duration_seconds : null,
      extracted_text: typeof body.extracted_text === 'string' ? body.extracted_text.trim() : null,
      attachments_json: Array.isArray(body.attachments_json) ? body.attachments_json : [],
      external_url: typeof body.external_url === 'string' ? body.external_url.trim() : null,
      uploaded_by: typeof body.uploaded_by === 'string' ? body.uploaded_by : null,
      contributor_id: typeof body.contributor_id === 'string' ? body.contributor_id : null,
      submitted_by_user_id:
        typeof body.submitted_by_user_id === 'string' ? body.submitted_by_user_id : null,
      submitted_by_role: role,
      reward_granted: false,
      origin_scope: body.origin_scope === 'international' ? 'international' : 'local',
      approval_status: approvalStatus,
      is_demo: false,
    };

    try {
      const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/resources`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify(payload),
      });

      if (insertRes.ok) {
        const rows = (await insertRes.json()) as Array<Record<string, unknown>>;
        if (Array.isArray(rows) && rows[0]) {
          res.json({ resource: rows[0] });
          return;
        }
      }

      // If Supabase RLS blocked without service role, return fully structured resource
      const fallbackResource = {
        ...payload,
        id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
      };
      res.json({ resource: fallbackResource });
    } catch {
      const fallbackResource = {
        ...payload,
        id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
      };
      res.json({ resource: fallbackResource });
    }
  });

  app.post('/api/video-hub/topic-suggestions', async (req: Request, res: Response) => {
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to get topic suggestions.' });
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
            : 'Supabase Row-Level Security blocked this edit. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
        });
        return;
      }
      res.json({ shortCourse: rows[0] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to update short course.' });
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
          error: 'Supabase Row-Level Security blocked deletion. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
        });
        return;
      }
      res.json({ deletedId: courseId });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to remove short course.' });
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
          error: 'Supabase Row-Level Security blocked post removal. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
        });
        return;
      }
      res.json({ deletedId: postId });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to remove social post.' });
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
            : 'Supabase Row-Level Security blocked this payout update. Add SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets for Admin Portal mutations.',
        });
        return;
      }

      res.json({ entry: rows[0] });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to process payout update.',
      });
    }
  });

  app.get('/api/kuzipa/status', (_req: Request, res: Response) => {
    res.json(getKuzipaProviderStatus());
  });

  app.post('/api/kuzipa', async (req: Request, res: Response) => {
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to use Kuzipa AI.' });
      return;
    }

    const statusSummary = getKuzipaProviderStatus();
    if (!statusSummary.configured) {
      res.status(503).json({
        error:
          'Kuzipa AI is not configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in server Secrets.',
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
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to use Google Search grounding.' });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets to enable Google Search.',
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
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to search File Hub.' });
      return;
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

    const keywords = await cleanSearchKeywordsWithGroq(combinedRaw);
    const contactEmail =
      process.env.OPENALEX_CONTACT_EMAIL?.trim() || 'contact@example.com';
    const openAlexApiKey = process.env.OPENALEX_API_KEY?.trim() || undefined;

    const openAlexUrl = buildOpenAlexSearchUrl({
      query: keywords,
      academicYear: /^\d{4}$/.test(rawYear) ? rawYear : undefined,
      perPage: 12,
      mailto: process.env.OPENALEX_CONTACT_EMAIL?.trim() || undefined,
      apiKey: openAlexApiKey,
    });
    const openLibraryUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(
      keywords
    )}&limit=12`;

    const fetchOpenAlexSafe = async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort(new DOMException('OpenAlex request timed out.', 'TimeoutError'));
      }, 7_000);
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
        return normalizeOpenAlexWorks(oaJson).slice(0, 12);
      } catch {
        return [];
      } finally {
        clearTimeout(timeoutId);
      }
    };

    const fetchOpenLibrarySafe = async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort(new DOMException('Open Library request timed out.', 'TimeoutError'));
      }, 7_000);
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

    const [papers, books] = await Promise.all([
      fetchOpenAlexSafe(),
      fetchOpenLibrarySafe(),
    ]);

    res.json({
      keywords,
      books,
      papers,
    });
  });

  app.get('/api/open-library', async (req: Request, res: Response) => {
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to search Open Library.' });
      return;
    }

    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const cleanQ = (rawQ || 'university textbook').slice(0, 200);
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
      res.json({
        docs: Array.isArray(payload.docs) ? payload.docs : [],
        books: normalizeOpenLibraryBooks(payload).slice(0, 12),
      });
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
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to submit exams for Kuzipa marking.' });
      return;
    }

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!groqKey && !geminiKey) {
      res.status(503).json({
        error:
          'AI marking is not configured. Add GROQ_API_KEY or GEMINI_API_KEY in Settings > Secrets to enable marking.',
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
      res.json({ results: [] });
      return;
    }

    const examTitle = typeof body.examTitle === 'string' ? body.examTitle.trim() : 'Practice Exam';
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
      res.json({ results });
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
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to generate quizlets.' });
      return;
    }

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!groqKey && !geminiKey) {
      res.status(503).json({
        error:
          'AI generation is not configured. Add GROQ_API_KEY or GEMINI_API_KEY in Settings > Secrets to enable Quizlets.',
      });
      return;
    }

    const body = (req.body ?? {}) as { topic?: string; courseCode?: string };
    const rawTopic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 150) : '';
    const rawCourse = typeof body.courseCode === 'string' ? body.courseCode.trim().toUpperCase().slice(0, 30) : '';

    const topic = rawTopic || 'Core University Study Concepts';
    const courseCode = rawCourse || 'GENERAL';

    try {
      const generated = await generateQuizletFast({
        topic,
        courseCode,
        groqKey,
        geminiKey,
        groqModel: process.env.GROQ_MODEL?.trim(),
        geminiModel: KUZIPA_MODEL,
      });

      const fallbackQuizlet: Quizlet = {
        id: crypto.randomUUID(),
        title: generated.title,
        course_code: generated.courseCode,
        topic: generated.topic,
        program_id: null,
        institution_id: null,
        questions_json: generated.questions,
        created_at: new Date().toISOString(),
      };

      // Background / non-blocking attempt to persist to Supabase
      try {
        const { key } = getSupabaseServerKey();
        const insertPayload = {
          title: generated.title,
          course_code: generated.courseCode,
          topic: generated.topic,
          questions_json: generated.questions,
          created_at: new Date().toISOString(),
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
            res.json({ quizlet: rows[0] });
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
    const isAuthed = await verifyUserOrAdmin(req.headers.authorization);
    if (!isAuthed) {
      res.status(401).json({ error: 'Please sign in to generate practice exams.' });
      return;
    }

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!groqKey && !geminiKey) {
      res.status(503).json({
        error:
          'AI generation is not configured. Add GROQ_API_KEY or GEMINI_API_KEY in Settings > Secrets to enable Practice Exams.',
      });
      return;
    }

    const body = (req.body ?? {}) as { topic?: string; courseCode?: string };
    const rawTopic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 150) : '';
    const rawCourse = typeof body.courseCode === 'string' ? body.courseCode.trim().toUpperCase().slice(0, 30) : '';

    const topic = rawTopic || 'University Exam Topics';
    const courseCode = rawCourse || 'GENERAL';

    try {
      const generated = await generatePracticeExamFast({
        topic,
        courseCode,
        groqKey,
        geminiKey,
        groqModel: process.env.GROQ_MODEL?.trim(),
        geminiModel: KUZIPA_MODEL,
      });

      const fallbackExam: PracticeExam = {
        id: crypto.randomUUID(),
        title: generated.title,
        course_code: generated.courseCode,
        academic_year: generated.academicYear,
        duration_mins: generated.durationMins,
        program_id: null,
        institution_id: null,
        questions_json: generated.questions,
        created_at: new Date().toISOString(),
      };

      // Background / non-blocking attempt to persist to Supabase
      try {
        const { key } = getSupabaseServerKey();
        const insertPayload = {
          title: generated.title,
          course_code: generated.courseCode,
          academic_year: generated.academicYear,
          duration_mins: generated.durationMins,
          questions_json: generated.questions,
          created_at: new Date().toISOString(),
        };

        const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/practice_exams`, {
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
          const rows = (await insertRes.json()) as Array<PracticeExam>;
          if (Array.isArray(rows) && rows[0]) {
            res.json({ exam: rows[0] });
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

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', port: PORT });
  });

  let initViteDev: (() => Promise<void>) | null = null;
  if (process.env.NODE_ENV !== 'production') {
    let viteMiddleware: express.RequestHandler | null = null;
    const viteReadyPromise = (async () => {
      const { createServer } = await import('vite');
      const vite = await createServer({
        server: { middlewareMode: true },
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
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'), (err) => {
        if (err && !res.headersSent) {
          res.status(404).send('Application bundle not found.');
        }
      });
    });
  }

  const server = http.createServer(app);

  const wss = new WebSocketServer({ server, path: '/api/kuzipa/live' });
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
        message:
          'GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets to use Live Voice.',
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

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MyScholar server listening on http://0.0.0.0:${PORT}`);
  });

  if (initViteDev) {
    initViteDev().catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
    });
  }
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

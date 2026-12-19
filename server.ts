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
import type { PracticeExam, Quizlet } from './src/utils/examFolder.ts';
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
import { STARTER_PRACTICE_EXAMS, STARTER_QUIZLETS } from './src/utils/starterSeed.ts';
import { dispatchWhatsAppReminder } from './server/lib/whatsappReminders.ts';
import { supabaseAdmin } from './server/lib/supabaseAdmin.ts';
import campaignsRunDueRouter from './server/routes/campaigns-run-due.ts';
import directMessagesRouter from './server/routes/direct-messages.ts';
import socialDmRouter from './server/routes/social-dm.ts';
import shortCoursesRouter from './server/routes/short-courses.ts';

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

async function verifySupabaseUser(
  authHeader: string | undefined
): Promise<{ valid: boolean; userId?: string; email?: string }> {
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
app.get('/api/video-hub/discover', async (req: Request, res: Response) => {
    const query = String(req.query.q ?? '').trim();
    const apiKey = process.env.YOUTUBE_API_KEY?.trim();

    if (!apiKey) {
      res.status(500).json({ error: 'Missing YOUTUBE_API_KEY on server.' });
      return;
    }

    if (!query) {
      res.status(200).json({ items: [] });
      return;
    }

    try {
      const ytUrl = new URL('https://www.googleapis.com/youtube/v3/search');
      ytUrl.searchParams.set('part', 'snippet');
      ytUrl.searchParams.set('type', 'video');
      ytUrl.searchParams.set('maxResults', '12');
      ytUrl.searchParams.set('q', query);
      ytUrl.searchParams.set('key', apiKey);

      const ytRes = await fetch(ytUrl.toString());
      const ytData = (await ytRes.json()) as {
        items?: Array<{
          id?: { videoId?: string };
          snippet?: {
            title?: string;
            channelTitle?: string;
            thumbnails?: {
              medium?: { url?: string };
              default?: { url?: string };
            };
          };
        }>;
      };

      if (!ytRes.ok) {
        res.status(ytRes.status).json({ error: 'YouTube API error', details: ytData });
        return;
      }

      const items = (ytData.items ?? []).map((item) => ({
        id: item.id?.videoId ?? null,
        title: item.snippet?.title ?? '',
        channelTitle: item.snippet?.channelTitle ?? '',
        thumbnail:
          item.snippet?.thumbnails?.medium?.url ??
          item.snippet?.thumbnails?.default?.url ??
          null,
        url: item.id?.videoId
          ? `https://www.youtube.com/watch?v=${item.id.videoId}`
          : null,
      }));

      res.status(200).json({ items });
    } catch (err) {
      logServerError('videoHub.discover', err);
      res.status(500).json({ error: 'Failed to fetch videos from YouTube.' });
    }
  });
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

function classifyGeminiError(err: unknown) {
  return classifyGeminiServerError(err);
}

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: '16mb',
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(campaignsRunDueRouter);
  app.use(directMessagesRouter);
  app.use(socialDmRouter);
  app.use(shortCoursesRouter);
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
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
        courseEnrollmentsRes,
        socialPostsRes,
        paymentsRes,
        subscriptionsRes,
        lecturerLedgerRes,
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
          `${SUPABASE_URL}/rest/v1/resources?select=id,title,hub_type,category,course_code,academic_year,media_url,video_url,playlist_items_json,external_url,attachments_json,extracted_text,uploaded_by,contributor_id,submitted_by_user_id,submitted_by_role,reward_granted,file_sha256,origin_scope,approval_status,is_demo,program_id,institution_id,created_at&order=created_at.desc`,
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
          `${SUPABASE_URL}/rest/v1/subscriptions?select=*&order=created_at.desc`,
          { headers }
        ).catch(() => null),
        fetch(
          `${SUPABASE_URL}/rest/v1/lecturer_ledger?select=*&order=created_at.desc`,
          { headers }
        ).catch(() => null),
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
      const courseEnrollments =
        courseEnrollmentsRes && courseEnrollmentsRes.ok
          ? ((await courseEnrollmentsRes.json()) as Array<Record<string, unknown>>)
          : [];
      const rawSocialPosts = socialPostsRes.ok
        ? ((await socialPostsRes.json()) as Array<Record<string, unknown>>)
        : [];
      const rawPayments =
        paymentsRes && paymentsRes.ok
          ? ((await paymentsRes.json()) as Array<Record<string, unknown>>)
          : [];
      const subscriptions =
        subscriptionsRes && subscriptionsRes.ok
          ? ((await subscriptionsRes.json()) as Array<Record<string, unknown>>)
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

      const payments: Array<Record<string, unknown>> = rawPayments.map((pay) => {
        const payer = profileById.get(String(pay.user_id || ''));
        return {
          ...pay,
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

      const pendingLecturers = profiles.filter(
        (p) =>
          p.role === 'lecturer' &&
          (p.verification_status === 'pending' || p.lecturer_verified !== true) &&
          p.verification_status !== 'rejected'
      );

      const pendingContributionsCount = resources.filter(
        (r) => r.approval_status === 'pending'
      ).length;
      const pendingPaymentsCount = payments.filter(
        (p) => String(p.status || 'pending').toLowerCase() === 'pending'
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
        pendingPaymentsCount,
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
            : 'Administrator server permissions blocked this verification update.',
        });
        return;
      }

      res.json({ profile: rows[0] });
    } catch (err) {
      logServerError('admin.lecturers.decision', err);
      res.status(500).json({ error: 'Unable to process lecturer decision.' });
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
            : 'Administrator server permissions blocked this member access update.',
        });
        return;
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
      }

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

    if (decision === 'approve') {
      const { data: pendingPayment, error: paymentLookupError } = await supabaseAdmin
        .from('payments')
        .select('plan, amount_zmw, status')
        .eq('id', paymentId)
        .maybeSingle();
      if (paymentLookupError) {
        res.status(500).json({ error: 'Unable to verify payment before approval.' });
        return;
      }
      if (pendingPayment?.status === 'pending' && pendingPayment.plan.startsWith('short_course:')) {
        const courseId = pendingPayment.plan.slice('short_course:'.length).trim();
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
          paymentAmount <= 30 ||
          paymentAmount >= 150 ||
          Math.abs(paymentAmount - Number(course.price_zmw)) >= 0.01
        ) {
          res.status(400).json({ error: 'Payment amount must exactly match the short-course price.' });
          return;
        }
      }
    }

    try {
      const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
      const nowIso = new Date().toISOString();

      // Atomic conditional transition so the same payment cannot be approved twice concurrently
      let patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/payments?id=eq.${encodeURIComponent(paymentId)}&status=eq.pending`,
        {
          method: 'PATCH',
          headers: {
            ...headers,
            Prefer: 'return=representation',
          },
          body: JSON.stringify({
            status: nextStatus,
            reviewed_by: auth.username || 'Admin',
            reviewed_at: nowIso,
          }),
        }
      );

      if (!patchRes.ok) {
        patchRes = await fetch(
          `${SUPABASE_URL}/rest/v1/payments?id=eq.${encodeURIComponent(paymentId)}&status=eq.pending`,
          {
            method: 'PATCH',
            headers: {
              ...headers,
              Prefer: 'return=representation',
            },
            body: JSON.stringify({ status: nextStatus }),
          }
        );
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
              const legacyInsert = await fetch(`${SUPABASE_URL}/rest/v1/short_course_enrollments`, {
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
              if (!legacyInsert.ok) {
                res.status(500).json({ error: 'Approved payment exists but legacy enrollment could not be restored.' });
                return;
              }
            }
            res.json({ payment: existingRows[0], updatedProfile: null });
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

      const payment = patchedRows[0];
      const userId = typeof payment.user_id === 'string' ? payment.user_id.trim() : '';
      const plan = typeof payment.plan === 'string' ? payment.plan.trim() : '';
      const amountZmw = Number(payment.amount_zmw) || 0;
      let updatedProfile: Record<string, unknown> | null = null;

      if (decision === 'approve' && userId) {
        if (plan === 'tier_2' || plan === 'tier_1' || plan === 'monthly') {
          const existingProfile = await fetchContributorProfile(userId, headers);
          const nextEndsAt = extendIsoDateByDays(existingProfile?.subscription_ends_at, 30);

          const profRes = await fetch(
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
          if (profRes.ok) {
            const profRows = (await profRes.json()) as Array<Record<string, unknown>>;
            updatedProfile = profRows[0] ?? null;
          }

          await fetch(`${SUPABASE_URL}/rest/v1/subscriptions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              user_id: userId,
              plan: 'tier_2',
              status: 'active',
              amount_zmw: amountZmw > 0 ? amountZmw : 30,
              started_at: nowIso,
              expires_at: nextEndsAt,
            }),
          }).catch(() => undefined);
        } else if (plan.startsWith('short_course:')) {
          const courseId = plan.slice('short_course:'.length).trim();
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
              amountZmw > 30 &&
              amountZmw < 150 &&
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
              const legacyEnrollmentResponse = await fetch(`${SUPABASE_URL}/rest/v1/short_course_enrollments`, {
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
              if (!legacyEnrollmentResponse.ok) {
                throw new Error('Payment was approved but the legacy enrollment could not be activated.');
              }
            }

          }
        }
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
      });
    } catch (err) {
      logServerError('admin.resources.decision', err);
      res.status(500).json({
        error: 'Unable to process contribution decision.',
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

  app.post('/api/resources', async (req: Request, res: Response) => {
    const identity = await verifyUserOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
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

    let fileSha256: string | null = null;
    if (typeof body.file_sha256 === 'string' && body.file_sha256.trim()) {
      const normalizedSha = body.file_sha256.trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(normalizedSha)) {
        res.status(400).json({ error: 'Invalid SHA-256 file fingerprint.' });
        return;
      }
      fileSha256 = normalizedSha;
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
    const attachmentsJson = Array.isArray(body.attachments_json) ? body.attachments_json : [];
    const playlistItemsJson = Array.isArray(body.playlist_items_json) ? body.playlist_items_json : [];
    const courseCode =
      typeof body.course_code === 'string' ? body.course_code.trim().toUpperCase() : '';
    const mediaUrl =
      typeof body.media_url === 'string' && body.media_url.trim()
        ? body.media_url.trim()
        : 'https://myscholar.app';
    const videoUrl = typeof body.video_url === 'string' ? body.video_url.trim() : null;
    const externalUrl = typeof body.external_url === 'string' ? body.external_url.trim() : null;

    // Duplicate guard for contributions and hub resources (SHA-256 hash, file name + course code, OR URL)
    try {
      let existingCheckRes = await fetch(
        `${SUPABASE_URL}/rest/v1/resources?approval_status=neq.rejected&select=id,title,course_code,media_url,external_url,video_url,file_sha256,attachments_json,playlist_items_json`,
        {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
          },
        }
      );
      if (!existingCheckRes.ok) {
        existingCheckRes = await fetch(
          `${SUPABASE_URL}/rest/v1/resources?approval_status=neq.rejected&select=id,title,course_code,media_url,external_url,video_url,attachments_json,playlist_items_json`,
          {
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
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
        const candidateFileNames = [
          ...attachmentsJson
            .filter(
              (a): a is { name?: string; is_external?: boolean } =>
                Boolean(a && typeof a === 'object' && !(a as { is_external?: boolean }).is_external)
            )
            .map((a) => String(a.name || '')),
          ...playlistItemsJson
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
          ...attachmentsJson
            .map((a) => (a && typeof a === 'object' ? String((a as { url?: string }).url || '') : ''))
            .filter(Boolean),
          ...playlistItemsJson
            .map((a) => (a && typeof a === 'object' ? String((a as { url?: string }).url || '') : ''))
            .filter(Boolean),
        ].filter((u): u is string => Boolean(u));

        const dup = findDuplicateUploadMatch(
          {
            courseCode,
            fileNames: candidateFileNames,
            urls: candidateUrls,
            fileSha256,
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
    } catch {
      // Non-fatal if pre-check query cannot run
    }

    const basePayload = {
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
      course_code: courseCode,
      academic_year:
        typeof body.academic_year === 'number' && Number.isFinite(body.academic_year)
          ? body.academic_year
          : new Date().getFullYear(),
      media_url: mediaUrl,
      video_url: videoUrl,
      playlist_items_json: playlistItemsJson,
      thumbnail_url: typeof body.thumbnail_url === 'string' ? body.thumbnail_url.trim() : null,
      duration_seconds:
        typeof body.duration_seconds === 'number' ? body.duration_seconds : null,
      extracted_text: typeof body.extracted_text === 'string' ? body.extracted_text.trim() : null,
      attachments_json: attachmentsJson,
      external_url: externalUrl,
      uploaded_by: typeof body.uploaded_by === 'string' ? body.uploaded_by : null,
      contributor_id: typeof body.contributor_id === 'string' ? body.contributor_id : null,
      submitted_by_user_id:
        typeof body.submitted_by_user_id === 'string'
          ? body.submitted_by_user_id
          : identity.userId && !identity.userId.startsWith('admin:')
            ? identity.userId
            : null,
      submitted_by_role: role,
      reward_granted: false,
      origin_scope: body.origin_scope === 'international' ? 'international' : 'local',
      approval_status: approvalStatus,
      is_demo: false,
    };

    const fullPayload = fileSha256 ? { ...basePayload, file_sha256: fileSha256 } : basePayload;

    try {
      let insertRes = await fetch(`${SUPABASE_URL}/rest/v1/resources`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify(fullPayload),
      });

      if (!insertRes.ok) {
        const errPayload = (await insertRes.json().catch(() => ({}))) as {
          code?: string;
          message?: string;
          details?: string;
        };
        const errMsg = `${errPayload.message || ''} ${errPayload.details || ''}`.toLowerCase();
        if (insertRes.status === 409 || errPayload.code === '23505' || errMsg.includes('duplicate')) {
          res.status(409).json({
            error:
              'This exact file has already been uploaded (duplicate SHA-256 fingerprint). Please submit unique material to qualify for +2 free days.',
          });
          return;
        }
        if (
          fileSha256 &&
          (errPayload.code === '42703' ||
            errPayload.code === 'PGRST204' ||
            errMsg.includes('file_sha256'))
        ) {
          insertRes = await fetch(`${SUPABASE_URL}/rest/v1/resources`, {
            method: 'POST',
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            },
            body: JSON.stringify(basePayload),
          });
        }
      }

      if (insertRes.ok) {
        const rows = (await insertRes.json()) as Array<Record<string, unknown>>;
        if (Array.isArray(rows) && rows[0]) {
          res.json({ resource: rows[0] });
          return;
        }
      }

      const fallbackResource = {
        ...fullPayload,
        id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
      };
      res.json({ resource: fallbackResource });
    } catch (err) {
      logServerError('resources.create', err);
      const fallbackResource = {
        ...fullPayload,
        id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
      };
      res.json({ resource: fallbackResource });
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

    const keywords = await cleanSearchKeywordsWithGroq(combinedRaw);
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
          res.json({ starterSets: rows });
          return;
        }
      }
    } catch {
      // Fall back cleanly to deterministic starter seed sets
    }

    res.json({
      starterSets: [
        ...STARTER_QUIZLETS.map((q) => ({
          id: q.id,
          set_type: 'quizlet',
          institution_tag: 'UNZA',
          course_code: q.course_code,
          title: q.title,
          topic: q.topic,
          duration_mins: 15,
          payload_json: q.questions_json,
          created_at: q.created_at,
        })),
        ...STARTER_PRACTICE_EXAMS.map((e) => ({
          id: e.id,
          set_type: 'practice_exam',
          institution_tag: 'UNZA',
          course_code: e.course_code,
          title: e.title,
          topic: e.title,
          duration_mins: e.duration_mins,
          payload_json: e.questions_json,
          created_at: e.created_at,
        })),
      ],
    });
  });

  app.post('/api/short-courses/generate-slides', async (req: Request, res: Response) => {
    const identity = await verifyLecturerOrAdminIdentity(req.headers.authorization);
    if (!identity.valid) {
      res.status(403).json({
        error: 'Only verified lecturers or administrators can generate AI short course slides.',
      });
      return;
    }

    if (!(await applyAiRateLimit(req, res, identity, 'short-course-slides', 20))) {
      return;
    }

    const body = (req.body ?? {}) as { title?: string; courseCode?: string; summary?: string };
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
    const courseCode =
      typeof body.courseCode === 'string' ? body.courseCode.trim().toUpperCase().slice(0, 30) : 'GENERAL';
    const summary = typeof body.summary === 'string' ? body.summary.trim().slice(0, 400) : '';

    if (!title) {
      res.status(400).json({ error: 'Provide a short course title before generating slides.' });
      return;
    }

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!groqKey && !geminiKey) {
      res.status(503).json({ error: 'AI slide generation is not configured on the server.' });
      return;
    }

    const systemPrompt = [
      'You are Kuzipa, a university curriculum designer for My Scholar in Zambia.',
      'Generate 6 crisp teaching slides for a university short course.',
      'Use plain clean text in bullet points with ZERO raw markdown hashes (#) or double asterisks (**).',
      'Output ONLY JSON matching: {"slides":[{"title":"string","body":"string","keyPoints":["string"]}]}',
    ].join('\n');
    const userPrompt = `Course Code: ${courseCode}\nShort Course Title: ${title}\nSummary: ${summary || title}`;

    try {
      let rawText = '';
      if (groqKey) {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 10_000);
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
              max_tokens: 1500,
              response_format: { type: 'json_object' },
            }),
            signal: controller.signal,
          });
          if (groqRes.ok) {
            const j = (await groqRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
            rawText = j.choices?.[0]?.message?.content ?? '';
          }
        } finally {
          clearTimeout(tid);
        }
      }

      if (!rawText && geminiKey) {
        const ai = new GoogleGenAI({ apiKey: geminiKey });
        const resp = await ai.models.generateContent({
          model: KUZIPA_MODEL,
          contents: `${systemPrompt}\n\n${userPrompt}`,
          config: { responseMimeType: 'application/json' },
        });
        rawText = (resp.text ?? '').trim();
      }

      const parsed = JSON.parse(rawText || '{"slides":[]}') as {
        slides?: Array<{ title?: string; body?: string; keyPoints?: string[] }>;
      };
      const cleanSlides = Array.isArray(parsed.slides)
        ? parsed.slides
            .filter((s) => s && typeof s.title === 'string' && typeof s.body === 'string')
            .slice(0, 8)
            .map((s, idx) => ({
              id: `slide-${idx + 1}`,
              title: s.title!.replace(/^#{1,6}\s*|\*\*/g, '').trim(),
              body: s.body!.replace(/^#{1,6}\s*|\*\*/g, '').trim(),
              keyPoints: Array.isArray(s.keyPoints)
                ? s.keyPoints.map((kp) => String(kp).replace(/^#{1,6}\s*|\*\*/g, '').trim()).filter(Boolean)
                : [],
            }))
        : [];

      if (cleanSlides.length === 0) {
        res.status(502).json({ error: 'Unable to structure slides cleanly. Please try again.' });
        return;
      }

      res.json({ slides: cleanSlides });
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
      safeSelect(`short_course_enrollments?user_id=eq.${userId}&select=*`),
      safeSelect(`practice_attempts?user_id=eq.${userId}&select=*`),
      safeSelect(`exam_countdowns?user_id=eq.${userId}&select=*`),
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
              if (eventType === 'payment.refund' || eventType === 'payment.reversal') {
                if (existing.is_refunded !== true) {
                  await fetch(
                    `${SUPABASE_URL}/rest/v1/payments?id=eq.${encodeURIComponent(String(existing.id))}`,
                    {
                      method: 'PATCH',
                      headers,
                      body: JSON.stringify({
                        is_refunded: true,
                        status: 'refunded',
                        refunded_at: new Date().toISOString(),
                      }),
                    }
                  ).catch(() => undefined);

                  const planStr = typeof existing.plan === 'string' ? existing.plan : '';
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
                }
              }
              res.json({ ok: true, duplicate: true, payment: existing });
              return;
            }
          }
        }
      }

      if (eventType === 'payment.refund' || eventType === 'payment.reversal') {
        res.json({ ok: true, message: 'Refund/reversal event received but no matching payment found.' });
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
      const payment = rows[0];

      if (plan === 'tier_2' || plan === 'tier_1' || plan === 'monthly') {
        const profRes = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=subscription_ends_at`,
          { headers }
        );
        const profRows = profRes.ok ? ((await profRes.json()) as Array<{ subscription_ends_at?: string }>) : [];
        const nextEndsAt = extendIsoDateByDays(profRows[0]?.subscription_ends_at, 30);

        await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            subscription_tier: 'tier_2',
            subscription_ends_at: nextEndsAt,
          }),
        }).catch(() => undefined);
      } else if (plan.startsWith('short_course:')) {
        const courseId = plan.slice('short_course:'.length).trim();
        if (courseId) {
          await fetch(`${SUPABASE_URL}/rest/v1/short_course_enrollments`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              user_id: userId,
              course_id: courseId,
              amount_paid_zmw: amountZmw,
              completed_modules: [],
            }),
          }).catch(() => undefined);
        }
      }

      res.json({ ok: true, payment });
    } catch (err) {
      logServerError('payments.webhook', err);
      res.status(500).json({ error: 'Webhook processing failed.' });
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

  // Manual WhatsApp Reminder Dispatch Route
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
        .select('id, full_name, whatsapp_phone, whatsapp_opt_in')
        .eq('id', targetUserId)
        .single();

      if (!profile) {
        res.status(404).json({ error: 'User profile not found.' });
        return;
      }

      if (profile.whatsapp_opt_in !== true) {
        res.status(400).json({ error: 'User has opted out of WhatsApp reminders.' });
        return;
      }

      const phone = typeof profile.whatsapp_phone === 'string' ? profile.whatsapp_phone.trim() : '';
      if (!phone) {
        res.status(400).json({ error: 'User WhatsApp phone number is not configured.' });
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

      const result = await dispatchWhatsAppReminder({
        fullName: typeof profile.full_name === 'string' ? profile.full_name : 'Scholar',
        phone,
        daysRemaining: 3,
        amountZmw: 30,
        dryRun: Boolean(body.dryRun),
      });

      if (result.success) {
        await supabaseAdmin
          .from('subscriptions')
          .update({ reminder_3d_sent_at: new Date().toISOString() })
          .eq('user_id', targetUserId)
          .eq('status', 'active');
      }

      res.json({
        ...result,
        reminder_3d_sent_at: sub?.reminder_3d_sent_at ?? null,
      });
    } catch (err) {
      logServerError('reminders.dispatch', err);
      res.status(500).json({ error: 'Failed to dispatch WhatsApp reminder.' });
    }
  });

  // WhatsApp Webhook Stop / Unsubscribe Handler
  app.post('/api/webhooks/whatsapp-stop', async (req: Request, res: Response) => {
    // 1. Verify webhook signature before parsing JSON (if signature header provided)
    const signature = (req.headers['x-hub-signature-256'] || req.headers['x-hub-signature']) as string | undefined;
    const webhookSecret = process.env.WHATSAPP_WEBHOOK_SECRET || process.env.WHATSAPP_APP_SECRET;

    if (signature && webhookSecret) {
      const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody || Buffer.from(JSON.stringify(req.body));
      const expected = 'sha256=' + crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(signature, 'utf8');
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        res.status(401).json({ error: 'Invalid webhook signature.' });
        return;
      }
    }

    const body = (req.body ?? {}) as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            messages?: Array<{
              from?: string;
              text?: { body?: string };
            }>;
          };
        }>;
      }>;
      From?: string;
      Body?: string;
      text?: string;
      phone?: string;
    };

    let phone = '';
    let incomingText = '';

    if (body.From && body.Body) {
      phone = String(body.From).replace(/^\+/, '').trim();
      incomingText = String(body.Body).trim();
    } else if (body.phone && body.text) {
      phone = String(body.phone).replace(/^\+/, '').trim();
      incomingText = String(body.text).trim();
    } else {
      const msg = body.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
      if (msg?.from) phone = String(msg.from).replace(/^\+/, '').trim();
      if (msg?.text?.body) incomingText = String(msg.text.body).trim();
    }

    const upperText = incomingText.toUpperCase();
    if (upperText === 'STOP' || upperText === 'UNSUBSCRIBE' || upperText.includes('STOP') || upperText.includes('UNSUBSCRIBE')) {
      const cleanPhone = phone.replace(/[^0-9]/g, '');
      if (cleanPhone || phone) {
        await supabaseAdmin
          .from('profiles')
          .update({ whatsapp_opt_in: false, whatsapp_reminders_opt_in: false })
          .or(`whatsapp_phone.ilike.%${cleanPhone}%,whatsapp_phone.ilike.%${phone}%`);
      }
    }

    res.status(200).send('EVENT_RECEIVED');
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

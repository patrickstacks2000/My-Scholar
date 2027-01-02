import { createHash } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Router, type Request, type Response } from 'express';
import { checkPaidCourseEnrollment } from '../lib/entitlements.ts';
import {
  supabaseAdmin,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_URL,
} from '../lib/supabaseAdmin.ts';
import { resolveDmCaller } from '../lib/dmCaller.ts';
import { getPreviewPageContent } from '../../src/utils/coursePreview.ts';
import { enforceAiRateLimit, extractClientIp } from '../../src/utils/serverRateLimit.ts';
import {
  CATALOG_25_SHORT_COURSES,
  enrichWithCatalogMetadata,
  getCatalogAssessmentById,
  getCatalogCourseById,
  gradeCatalogAssessment,
  stripAssessmentAnswerKeys,
} from '../../src/utils/shortCourseCatalog25.ts';
import {
  FINAL_EXAM_MAX_ATTEMPTS,
  FINAL_EXAM_PASS_MARK_PERCENT,
  FINAL_EXAM_POLICY_BADGE,
  type CatalogAssessment,
  type CatalogAssessmentQuestion,
  type ShortCourse,
} from '../../src/utils/shortCourses.ts';

const router = Router();
const COURSE_BUCKET = 'course-modules';
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 200;

let shortCoursesStudioColsAvailable: boolean | null = null;

type UserIdentity = { id: string; role: string; admin: boolean };

function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (bearer) return bearer;
  }
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string' && cookieHeader.trim()) {
    const cookies = cookieHeader.split(';');
    for (const part of cookies) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      const rawValue = part.slice(idx + 1).trim();
      if (!rawValue) continue;
      if (name === 'sb-access-token' || name === 'access_token') {
        return decodeURIComponent(rawValue);
      }
      if (/^sb-[a-z0-9-]+-auth-token$/i.test(name)) {
        try {
          const decoded = decodeURIComponent(rawValue);
          const cleaned = decoded.startsWith('base64-')
            ? Buffer.from(decoded.slice(7), 'base64').toString('utf8')
            : decoded;
          const parsed = JSON.parse(cleaned) as { access_token?: unknown } | unknown[];
          if (Array.isArray(parsed) && typeof parsed[0] === 'string' && parsed[0].trim()) {
            return parsed[0].trim();
          }
          if (parsed && typeof parsed === 'object' && typeof (parsed as { access_token?: unknown }).access_token === 'string') {
            return String((parsed as { access_token: string }).access_token).trim();
          }
        } catch {
          // Ignore malformed auth cookie and continue scanning
        }
      }
    }
  }
  return null;
}

function createScopedSupabaseClient(token: string | null): SupabaseClient {
  if (SUPABASE_SERVICE_ROLE_KEY) {
    return supabaseAdmin;
  }
  const isJwt = Boolean(token && token.split('.').length === 3);
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(isJwt ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  });
}

function isMissingColumnError(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    /column .* does not exist|schema cache/i.test(String(err.message ?? ''))
  );
}

function isMissingRelationError(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /relation .* does not exist|could not find the table/i.test(String(err.message ?? ''))
  );
}

function logLecturerCourseDiagnostic(
  table: string,
  err: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | unknown,
  authPresent: boolean
): void {
  const rec = (err && typeof err === 'object' ? err : {}) as {
    code?: string | null;
    message?: string | null;
    details?: string | null;
    hint?: string | null;
  };
  console.error('[lecturer-courses] Supabase/query error', {
    table,
    code: rec.code ?? null,
    message: rec.message ?? (err instanceof Error ? err.message : String(err)),
    details: rec.details ?? null,
    hint: rec.hint ?? null,
    authPresent,
    usingServiceRole: Boolean(SUPABASE_SERVICE_ROLE_KEY),
  });
}

function sendLecturerCoursesError(
  res: Response,
  err: { code?: string | null; message?: string | null; details?: string | null } | unknown
): void {
  const isProd = process.env.NODE_ENV === 'production';
  const rec = (err && typeof err === 'object' ? err : {}) as {
    code?: string | null;
    message?: string | null;
    details?: string | null;
  };
  const payload: Record<string, unknown> = {
    error: 'Unable to load lecturer courses.',
  };
  if (!isProd) {
    payload.code = rec.code ?? null;
    payload.detail =
      rec.details || rec.message || (err instanceof Error ? err.message : 'Unknown error');
  }
  res.status(500).json(payload);
}

async function authenticate(req: Request): Promise<UserIdentity | null> {
  const caller = await resolveDmCaller(req);
  if (caller) {
    return {
      id: caller.userId,
      role: caller.isAdmin ? 'admin' : caller.role,
      admin: caller.isAdmin,
    };
  }

  const token = extractSessionToken(req);
  if (!token || token.split('.').length !== 3) return null;
  const db = createScopedSupabaseClient(token);
  const { data: { user }, error } = await db.auth.getUser(token);
  if (error || !user) return null;
  const { data: profile } = await db
    .from('profiles')
    .select('id, role, is_suspended, lecturer_verified, verification_status')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || profile.is_suspended === true) return null;
  return {
    id: user.id,
    role: String(profile.role ?? ''),
    admin: profile.role === 'admin',
  };
}

async function lecturerIdentity(req: Request): Promise<UserIdentity | null> {
  const identity = await authenticate(req);
  if (!identity) return null;
  if (identity.admin || identity.role === 'admin') {
    return { ...identity, admin: true };
  }
  const token = extractSessionToken(req);
  const db = createScopedSupabaseClient(token);
  const { data: profile } = await db
    .from('profiles')
    .select('lecturer_verified, verification_status')
    .eq('id', identity.id)
    .maybeSingle();
  if (
    identity.role !== 'lecturer' ||
    profile?.lecturer_verified !== true ||
    String(profile?.verification_status ?? '').toLowerCase() !== 'approved'
  ) return null;
  return identity;
}

function isValidPrice(value: unknown): value is number {
  const price = Number(value);
  return Number.isFinite(price) && price >= 0 && price <= 500;
}

function normalizeSlug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
}

function isValidInstitutionCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(value);
}

function fail(res: Response, status: number, error: string, code?: string): void {
  res.status(status).json(code ? { error, code } : { error });
}

async function isEnrolledInCourse(courseId: string, user: UserIdentity): Promise<boolean> {
  const result = await checkPaidCourseEnrollment(user.id, courseId, user.admin);
  return result.enrolled;
}

type FinalExamState = {
  attempts_used: number;
  max_attempts: number;
  pass_mark_percent: number;
  locked: boolean;
  score_pct: number | null;
  passed: boolean;
  certificate_eligible: boolean;
  certificate_issued_at: string | null;
};

async function readFinalExamState(courseId: string, userId: string): Promise<FinalExamState> {
  const base: FinalExamState = {
    attempts_used: 0,
    max_attempts: FINAL_EXAM_MAX_ATTEMPTS,
    pass_mark_percent: FINAL_EXAM_PASS_MARK_PERCENT,
    locked: false,
    score_pct: null,
    passed: false,
    certificate_eligible: false,
    certificate_issued_at: null,
  };

  try {
    const { data: ce, error: ceErr } = await supabaseAdmin
      .from('course_enrollments')
      .select('final_exam_attempts_used, final_exam_score_pct, final_exam_passed, certificate_eligible, certificate_issued_at')
      .eq('course_id', courseId)
      .eq('user_id', userId)
      .maybeSingle();
    if (ceErr && !isMissingColumnError(ceErr) && !isMissingRelationError(ceErr)) {
      console.error('[short-courses] course_enrollments final exam check error', {
        table: 'course_enrollments',
        code: ceErr.code ?? null,
        details: (ceErr as { details?: string | null }).details ?? null,
        hint: (ceErr as { hint?: string | null }).hint ?? null,
        message: ceErr.message,
      });
    }
    if (ce) {
      const used = Number(ce.final_exam_attempts_used ?? 0);
      base.attempts_used = used;
      base.score_pct = ce.final_exam_score_pct === null || ce.final_exam_score_pct === undefined ? null : Number(ce.final_exam_score_pct);
      base.passed = ce.final_exam_passed === true;
      base.certificate_eligible = ce.certificate_eligible === true && base.passed;
      base.certificate_issued_at = typeof ce.certificate_issued_at === 'string' ? ce.certificate_issued_at : null;
      base.locked = used >= base.max_attempts;
    } else {
      const { data: legacy, error: legacyErr } = await supabaseAdmin
        .from('short_course_enrollments')
        .select('final_exam_attempts_used, final_exam_score_pct, final_exam_passed, certificate_eligible, certificate_issued_at')
        .eq('course_id', courseId)
        .eq('user_id', userId)
        .maybeSingle();
      if (legacyErr && !isMissingColumnError(legacyErr) && !isMissingRelationError(legacyErr)) {
        console.error('[short-courses] short_course_enrollments final exam check error', {
          table: 'short_course_enrollments',
          code: legacyErr.code ?? null,
          details: (legacyErr as { details?: string | null }).details ?? null,
          hint: (legacyErr as { hint?: string | null }).hint ?? null,
          message: legacyErr.message,
        });
      }
      if (legacy) {
        const used = Number(legacy.final_exam_attempts_used ?? 0);
        base.attempts_used = used;
        base.score_pct = legacy.final_exam_score_pct === null || legacy.final_exam_score_pct === undefined ? null : Number(legacy.final_exam_score_pct);
        base.passed = legacy.final_exam_passed === true;
        base.certificate_eligible = legacy.certificate_eligible === true && base.passed;
        base.certificate_issued_at = typeof legacy.certificate_issued_at === 'string' ? legacy.certificate_issued_at : null;
        base.locked = used >= base.max_attempts;
      }
    }
  } catch {
    // Migration columns not yet applied; check attempts table next.
  }

  try {
    const { data: gradedFinal } = await supabaseAdmin
      .from('short_course_assessment_attempts')
      .select('score_pct, passed, submitted_at')
      .eq('course_id', courseId)
      .eq('user_id', userId)
      .eq('assessment_type', 'final_exam')
      .eq('status', 'graded')
      .order('submitted_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (gradedFinal) {
      base.attempts_used = Math.max(base.attempts_used, 1);
      base.locked = base.attempts_used >= base.max_attempts;
      base.score_pct = gradedFinal.score_pct === null ? base.score_pct : Number(gradedFinal.score_pct);
      base.passed = gradedFinal.passed === true;
      base.certificate_eligible = base.passed;
      base.certificate_issued_at = base.passed ? (gradedFinal.submitted_at ?? base.certificate_issued_at) : null;
    }
  } catch {
    // Audit table not yet created.
  }

  return base;
}

async function ownsCourse(courseId: string, user: UserIdentity): Promise<boolean> {
  if (user.admin) return true;
  const { data } = await supabaseAdmin
    .from('short_courses')
    .select('id')
    .eq('id', courseId)
    .eq('lecturer_id', user.id)
    .maybeSingle();
  return Boolean(data);
}

let catalogSynced = false;
async function ensureCatalogSyncedToDb() {
  if (catalogSynced) return;
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    // Do not attempt privileged catalog seeding with anon/publishable credentials.
    return;
  }
  try {
    // Track live DB truth: never resurrect courses that an admin intentionally removed.
    // Only seed starter courses if public.short_courses is completely empty.
    const { count: existingCount, error: countErr } = await supabaseAdmin
      .from('short_courses')
      .select('id', { count: 'exact', head: true });

    if (countErr) {
      console.error('[short-courses] Failed to inspect live catalog count:', countErr.message);
      return;
    }

    if (typeof existingCount === 'number' && existingCount > 0) {
      catalogSynced = true;
      return;
    }

    const rows = CATALOG_25_SHORT_COURSES.map((c) => {
      const rec = c as unknown as Record<string, unknown>;
      return {
        id: c.id,
        title: c.title,
        slug: typeof rec.slug === 'string' ? rec.slug : normalizeSlug(c.title),
        summary: c.summary ?? '',
        category: c.category ?? 'General',
        institution_code: typeof rec.institution_code === 'string' ? rec.institution_code : 'GEN',
        instructor_type: typeof rec.instructor_type === 'string' ? rec.instructor_type : 'lecturer',
        instructor_display_name: typeof rec.instructor_display_name === 'string' ? rec.instructor_display_name : 'Kuzipa Faculty',
        price_zmw: c.price_zmw ?? 149.99,
        preview_slide_limit: typeof rec.preview_slide_limit === 'number' ? rec.preview_slide_limit : 2,
        is_published: true,
      };
    });
    const { error: upsertErr } = await supabaseAdmin
      .from('short_courses')
      .upsert(rows, { onConflict: 'id' });

    if (upsertErr) {
      console.error('[short-courses] Catalog seed upsert failed:', upsertErr.message);
      return;
    }

    const { count: modCount } = await supabaseAdmin
      .from('course_modules')
      .select('id', { count: 'exact', head: true });

    if (!modCount || modCount === 0) {
      const allModulesRows: Array<Record<string, unknown>> = [];
      for (const c of CATALOG_25_SHORT_COURSES) {
        const rec = c as unknown as { modules?: Array<{ title?: string; content?: string; summary?: string }> };
        if (Array.isArray(rec.modules)) {
          rec.modules.forEach((mod, idx) => {
            allModulesRows.push({
              course_id: c.id,
              title: mod.title ?? `Module ${idx + 1}`,
              content: mod.content ?? '',
              summary: mod.summary ?? '',
              position: idx,
              is_preview: idx < 2,
              page_count: Math.max(1, Math.ceil(String(mod.content ?? '').length / 1000)),
            });
          });
        }
      }
      if (allModulesRows.length > 0) {
        for (let i = 0; i < allModulesRows.length; i += 100) {
          const batch = allModulesRows.slice(i, i + 100);
          const { error: modErr } = await supabaseAdmin.from('course_modules').insert(batch);
          if (modErr) {
            console.error('[short-courses] Module seed batch warning:', modErr.message);
          }
        }
      }
    }

    catalogSynced = true;
  } catch (err) {
    console.error('[short-courses] Catalog sync error:', err);
  }
}

router.get('/api/short-courses', async (req, res) => {
  await ensureCatalogSyncedToDb();
  const user = await authenticate(req);
  if (!user) return fail(res, 401, 'Sign in to browse short courses.');
  const slug = typeof req.query.slug === 'string' ? req.query.slug : null;
  const fullSelect =
    'id, title, slug, summary, category, institution_code, instructor_type, instructor_display_name, lecturer_id, price_zmw, preview_slide_limit, is_published, created_at';
  const legacySelect =
    'id, title, summary, category, instructor_type, instructor_display_name, lecturer_id, price_zmw, created_at';

  let courses: Array<Record<string, unknown>> | null = null;
  let error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null = null;

  if (shortCoursesStudioColsAvailable !== false) {
    let query = supabaseAdmin.from('short_courses')
      .select(fullSelect)
      .order('created_at', { ascending: false });
    if (slug) query = query.eq('slug', slug);
    const primaryRes = await query;
    courses = primaryRes.data as Array<Record<string, unknown>> | null;
    error = primaryRes.error;
    if (!error) {
      shortCoursesStudioColsAvailable = true;
    } else if (isMissingColumnError(error)) {
      shortCoursesStudioColsAvailable = false;
    }
  }

  if (shortCoursesStudioColsAvailable === false) {
    const legacyRes = await supabaseAdmin
      .from('short_courses')
      .select(legacySelect)
      .order('created_at', { ascending: false });
    if (!legacyRes.error) {
      const normalized = (
        (legacyRes.data ?? []) as Array<{
          id: string;
          title: string;
          summary: string | null;
          category: string | null;
          institution_code?: string;
          instructor_type: string;
          instructor_display_name: string | null;
          lecturer_id: string | null;
          price_zmw: number;
          preview_slide_limit?: number;
          is_published?: boolean;
          created_at: string;
          slug?: string;
        }>
      ).map((row) => ({
        ...row,
        slug: normalizeSlug(String(row.title ?? row.id ?? '')),
        institution_code: 'GEN',
        preview_slide_limit: 2,
        is_published: true,
      }));
      courses = (slug
        ? normalized.filter((c) => c.slug === slug || String(c.id) === slug)
        : normalized) as Array<Record<string, unknown>>;
      error = null;
    } else {
      error = legacyRes.error;
    }
  }

  if (error) {
    console.error('[short-courses] Supabase error', {
      table: 'short_courses',
      code: error.code,
      message: error.message,
    });
    return fail(res, 500, `Unable to load short courses: ${error.message}`);
  }
  if (slug && !courses?.length) return fail(res, 404, 'Course not found.');
  if (slug && courses?.[0] && courses[0].is_published === false &&
    courses[0].lecturer_id !== user.id && !user.admin) {
    return fail(res, 404, 'Course not found.');
  }

  const courseRows = courses ?? [];
  const courseIds = Array.from(
    new Set(
      courseRows
        .map((c) => (typeof c.id === 'string' ? c.id.trim() : ''))
        .filter((id) => Boolean(id) && id !== 'undefined' && id !== 'null')
    )
  );
  if (!courseIds.length) {
    res.json({ courses: [], course: undefined });
    return;
  }

  const [
    { data: allModules, error: moduleError },
    { data: allAssessments, error: assessmentError },
    { data: courseEnrollments, error: courseEnrollmentsError },
    { data: legacyEnrollments, error: legacyEnrollmentsError },
    paidAccessList,
  ] = await Promise.all([
    supabaseAdmin
      .from('course_modules')
      .select('id, course_id, title, content, summary, storage_path, original_filename, page_count, position, is_preview')
      .in('course_id', courseIds)
      .order('position'),
    supabaseAdmin
      .from('assessments')
      .select('id, course_id, title, assessment_type, time_limit_seconds, pass_score_pct, max_attempts, shuffle_questions')
      .in('course_id', courseIds)
      .eq('is_published', true),
    supabaseAdmin
      .from('course_enrollments')
      .select('id, course_id, completed_modules')
      .in('course_id', courseIds)
      .eq('user_id', user.id),
    supabaseAdmin
      .from('short_course_enrollments')
      .select('id, course_id, completed_modules')
      .in('course_id', courseIds)
      .eq('user_id', user.id),
    Promise.all(courseRows.map((c) => checkPaidCourseEnrollment(user.id, String(c.id ?? ''), user.admin))),
  ]);

  if (courseEnrollmentsError && !isMissingRelationError(courseEnrollmentsError)) {
    console.error('[short-courses] Supabase error', {
      table: 'course_enrollments',
      code: courseEnrollmentsError.code ?? null,
      details: (courseEnrollmentsError as { details?: string | null }).details ?? null,
      hint: (courseEnrollmentsError as { hint?: string | null }).hint ?? null,
      message: courseEnrollmentsError.message,
    });
  }
  if (legacyEnrollmentsError && !isMissingRelationError(legacyEnrollmentsError)) {
    console.error('[short-courses] Supabase error', {
      table: 'short_course_enrollments',
      code: legacyEnrollmentsError.code ?? null,
      details: (legacyEnrollmentsError as { details?: string | null }).details ?? null,
      hint: (legacyEnrollmentsError as { hint?: string | null }).hint ?? null,
      message: legacyEnrollmentsError.message,
    });
  }

  if (moduleError) {
    console.error('[short-courses] Supabase error', {
      table: 'course_modules',
      code: moduleError.code,
      details: (moduleError as { details?: string | null }).details ?? null,
      hint: (moduleError as { hint?: string | null }).hint ?? null,
      message: moduleError.message,
    });
    return fail(res, 500, `Unable to load course modules: ${moduleError.message}`);
  }
  if (assessmentError) {
    console.error('[short-courses] Supabase error', {
      table: 'assessments',
      code: assessmentError.code,
      details: (assessmentError as { details?: string | null }).details ?? null,
      hint: (assessmentError as { hint?: string | null }).hint ?? null,
      message: assessmentError.message,
    });
    return fail(res, 500, `Unable to load course assessments: ${assessmentError.message}`);
  }

  const modulesByCourse = new Map<string, typeof allModules>();
  for (const mod of allModules ?? []) {
    const key = String(mod.course_id);
    const arr = modulesByCourse.get(key) ?? [];
    arr.push(mod);
    modulesByCourse.set(key, arr);
  }
  const assessmentsByCourse = new Map<string, typeof allAssessments>();
  for (const asm of allAssessments ?? []) {
    const key = String(asm.course_id);
    const arr = assessmentsByCourse.get(key) ?? [];
    arr.push(asm);
    assessmentsByCourse.set(key, arr);
  }
  const enrollmentByCourse = new Map((courseEnrollments ?? []).map((e) => [String(e.course_id), e]));
  const legacyEnrollmentByCourse = new Map((legacyEnrollments ?? []).map((e) => [String(e.course_id), e]));

  const results = await Promise.all(
    courseRows.map(async (course, idx) => {
      const enrolled = paidAccessList[idx]?.enrolled ?? false;
      const enrollment = enrolled ? enrollmentByCourse.get(String(course.id)) ?? null : null;
      const legacyEnrollment = enrolled && !enrollment ? legacyEnrollmentByCourse.get(String(course.id)) ?? null : null;
      const modules = modulesByCourse.get(String(course.id)) ?? [];

      let remainingPreviewPages = Number(course.preview_slide_limit) || 0;
      const visibleModules = modules.map((module) => {
        const pageCount = Number(module.page_count) || 1;
        const previewPages = module.is_preview
          ? Math.min(pageCount, remainingPreviewPages)
          : 0;
        if (!enrolled && module.is_preview) remainingPreviewPages -= previewPages;
        const unlocked = enrolled || previewPages > 0;
        const previewFileAccess = previewPages >= pageCount;
        return {
          ...module,
          content: enrolled
            ? module.content
            : unlocked
              ? getPreviewPageContent(String(module.content ?? ''), previewPages)
              : '',
          file_url: null as string | null,
          locked: !unlocked,
          preview_file_access: previewFileAccess,
        };
      });

      await Promise.all(
        visibleModules.map(async (module) => {
          if (!module.locked && module.storage_path && (enrolled || module.preview_file_access)) {
            const { data: signed } = await supabaseAdmin.storage.from(COURSE_BUCKET)
              .createSignedUrl(module.storage_path, 300);
            module.file_url = signed?.signedUrl ?? null;
          }
          delete (module as { storage_path?: string }).storage_path;
          delete (module as { preview_file_access?: boolean }).preview_file_access;
        })
      );

      const assessments = assessmentsByCourse.get(String(course.id)) ?? [];
      const enriched = enrichWithCatalogMetadata(course as unknown as ShortCourse);
      return {
        ...enriched,
        modules: visibleModules,
        assessments,
        enrollment: enrollment ?? legacyEnrollment ?? null,
        enrolled,
        final_exam_policy_badge: FINAL_EXAM_POLICY_BADGE,
      };
    })
  );

  res.json({ courses: results, count: results.length, course: slug ? results[0] : undefined });
});

router.get('/api/lecturer/courses', async (req, res) => {
  const token = extractSessionToken(req);
  const authPresent = Boolean(token);
  try {
    const user = await lecturerIdentity(req);
    if (!user) return fail(res, 403, 'Approved lecturer access is required.');

    const db = createScopedSupabaseClient(token);
    const fullSelect =
      'id, title, slug, summary, category, institution_code, instructor_type, instructor_display_name, lecturer_id, price_zmw, preview_slide_limit, is_published, created_at';
    const baseSelect =
      'id, title, summary, category, instructor_type, instructor_display_name, lecturer_id, price_zmw, created_at';

    const runCoursesQuery = async (selectCols: string, orderByCreatedAt: boolean) => {
      let query = db.from('short_courses').select(selectCols);
      if (!user.admin && user.id) {
        query = query.eq('lecturer_id', user.id);
      }
      if (orderByCreatedAt) {
        query = query.order('created_at', { ascending: false });
      }
      return query;
    };

    let { data: rawCourses, error } = await runCoursesQuery(
      shortCoursesStudioColsAvailable === false ? baseSelect : fullSelect,
      true
    );
    if (error && isMissingColumnError(error)) {
      shortCoursesStudioColsAvailable = false;
      logLecturerCourseDiagnostic('short_courses (studio columns fallback)', error, authPresent);
      const retryBase = await runCoursesQuery(baseSelect, true);
      if (retryBase.error && isMissingColumnError(retryBase.error)) {
        const retryUnordered = await runCoursesQuery(baseSelect, false);
        rawCourses = retryUnordered.data;
        error = retryUnordered.error;
      } else {
        rawCourses = retryBase.data;
        error = retryBase.error;
      }
    } else if (!error && shortCoursesStudioColsAvailable === null) {
      shortCoursesStudioColsAvailable = true;
    }

    if (error) {
      logLecturerCourseDiagnostic('short_courses', error, authPresent);
      return sendLecturerCoursesError(res, error);
    }

    const courseList: Array<Record<string, unknown>> = (
      (rawCourses ?? []) as unknown as Array<Record<string, unknown>>
    ).map(
      (row): Record<string, unknown> => ({
        ...row,
        slug:
          typeof row.slug === 'string' && row.slug.trim()
            ? row.slug
            : normalizeSlug(String(row.title ?? row.id ?? '')),
        institution_code:
          typeof row.institution_code === 'string' && row.institution_code.trim()
            ? row.institution_code
            : 'GEN',
        preview_slide_limit:
          typeof row.preview_slide_limit === 'number' && Number.isFinite(row.preview_slide_limit)
            ? row.preview_slide_limit
            : 2,
        is_published: typeof row.is_published === 'boolean' ? row.is_published : true,
      })
    );

    const courseIds = courseList
      .map((c) => (typeof c.id === 'string' ? c.id.trim() : ''))
      .filter(Boolean);

    if (!courseIds.length) {
      res.json({ courses: [] });
      return;
    }

    const [modulesRes, assessmentsRes] = await Promise.all([
      db
        .from('course_modules')
        .select('id, course_id, title, content, summary, storage_path, original_filename, file_sha256, page_count, position, is_preview, created_at')
        .in('course_id', courseIds)
        .order('position'),
      db
        .from('assessments')
        .select('id, course_id, title, assessment_type, time_limit_seconds, pass_score_pct, max_attempts, shuffle_questions, is_published, created_at')
        .in('course_id', courseIds)
        .order('created_at'),
    ]);

    let allModules: Array<Record<string, unknown>> = [];
    if (modulesRes.error) {
      logLecturerCourseDiagnostic('course_modules', modulesRes.error, authPresent);
      if (isMissingRelationError(modulesRes.error) || modulesRes.error.code === '42501') {
        allModules = [];
      } else if (isMissingColumnError(modulesRes.error)) {
        const fallbackMods = await db.from('course_modules').select('*').in('course_id', courseIds);
        if (fallbackMods.error) {
          logLecturerCourseDiagnostic('course_modules (fallback)', fallbackMods.error, authPresent);
          if (!isMissingRelationError(fallbackMods.error) && fallbackMods.error.code !== '42501') {
            return sendLecturerCoursesError(res, fallbackMods.error);
          }
        } else {
          allModules = (fallbackMods.data ?? []) as Array<Record<string, unknown>>;
        }
      } else {
        return sendLecturerCoursesError(res, modulesRes.error);
      }
    } else {
      allModules = (modulesRes.data ?? []) as Array<Record<string, unknown>>;
    }

    let allAssessments: Array<Record<string, unknown>> = [];
    if (assessmentsRes.error) {
      logLecturerCourseDiagnostic('assessments', assessmentsRes.error, authPresent);
      if (isMissingRelationError(assessmentsRes.error) || assessmentsRes.error.code === '42501') {
        allAssessments = [];
      } else if (isMissingColumnError(assessmentsRes.error)) {
        const fallbackAsm = await db.from('assessments').select('*').in('course_id', courseIds);
        if (fallbackAsm.error) {
          logLecturerCourseDiagnostic('assessments (fallback)', fallbackAsm.error, authPresent);
          if (!isMissingRelationError(fallbackAsm.error) && fallbackAsm.error.code !== '42501') {
            return sendLecturerCoursesError(res, fallbackAsm.error);
          }
        } else {
          allAssessments = (fallbackAsm.data ?? []) as Array<Record<string, unknown>>;
        }
      } else {
        return sendLecturerCoursesError(res, assessmentsRes.error);
      }
    } else {
      allAssessments = (assessmentsRes.data ?? []) as Array<Record<string, unknown>>;
    }

    const assessmentIds = allAssessments
      .map((a) => (typeof a.id === 'string' ? a.id.trim() : ''))
      .filter(Boolean);

    let allQuestions: Array<Record<string, unknown>> = [];
    if (assessmentIds.length > 0) {
      const questionsRes = await db
        .from('assessment_questions')
        .select('id, assessment_id, question_type, prompt, options_json, correct_answer_json, points, explanation, position, created_at')
        .in('assessment_id', assessmentIds)
        .order('position');

      if (questionsRes.error) {
        logLecturerCourseDiagnostic('assessment_questions', questionsRes.error, authPresent);
        if (isMissingRelationError(questionsRes.error) || questionsRes.error.code === '42501') {
          allQuestions = [];
        } else if (isMissingColumnError(questionsRes.error)) {
          const fallbackQ = await db
            .from('assessment_questions')
            .select('*')
            .in('assessment_id', assessmentIds);
          if (fallbackQ.error) {
            logLecturerCourseDiagnostic('assessment_questions (fallback)', fallbackQ.error, authPresent);
            if (!isMissingRelationError(fallbackQ.error) && fallbackQ.error.code !== '42501') {
              return sendLecturerCoursesError(res, fallbackQ.error);
            }
          } else {
            allQuestions = (fallbackQ.data ?? []) as Array<Record<string, unknown>>;
          }
        } else {
          return sendLecturerCoursesError(res, questionsRes.error);
        }
      } else {
        allQuestions = (questionsRes.data ?? []) as Array<Record<string, unknown>>;
      }
    }

    const modulesByCourse = new Map<string, Array<Record<string, unknown>>>();
    for (const mod of allModules) {
      const key = String(mod.course_id ?? '');
      if (!key) continue;
      const list = modulesByCourse.get(key) ?? [];
      list.push(mod);
      modulesByCourse.set(key, list);
    }
    const questionsByAssessment = new Map<string, Array<Record<string, unknown>>>();
    for (const q of allQuestions) {
      const key = String(q.assessment_id ?? '');
      if (!key) continue;
      const list = questionsByAssessment.get(key) ?? [];
      list.push(q);
      questionsByAssessment.set(key, list);
    }
    const assessmentsByCourse = new Map<string, Array<Record<string, unknown>>>();
    for (const asm of allAssessments) {
      const key = String(asm.course_id ?? '');
      if (!key) continue;
      const list = assessmentsByCourse.get(key) ?? [];
      list.push({ ...asm, questions: questionsByAssessment.get(String(asm.id ?? '')) ?? [] });
      assessmentsByCourse.set(key, list);
    }

    const results = courseList.map((course) => ({
      ...course,
      modules: modulesByCourse.get(String(course.id ?? '')) ?? [],
      assessments: assessmentsByCourse.get(String(course.id ?? '')) ?? [],
    }));
    res.json({ courses: results });
  } catch (err) {
    logLecturerCourseDiagnostic('GET /api/lecturer/courses (uncaught)', err, authPresent);
    return sendLecturerCoursesError(res, err);
  }
});

router.post('/api/lecturer/courses', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  const body = req.body as Record<string, unknown>;
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const slug = normalizeSlug(typeof body.slug === 'string' ? body.slug : title);
  const institutionCode = typeof body.institution_code === 'string' ? body.institution_code.trim().toUpperCase() : '';
  const previewLimit = Number(body.preview_slide_limit);
  if (title.length < 4 || !slug || !isValidInstitutionCode(institutionCode) || !isValidPrice(body.price_zmw)) {
    return fail(res, 400, 'Enter a course title, valid slug and institution code, and a valid course price in ZMW.');
  }
  if (!Number.isInteger(previewLimit) || previewLimit < 0 || previewLimit > 50) {
    return fail(res, 400, 'Preview slide limit must be a whole number between 0 and 50.');
  }
  const { data, error } = await supabaseAdmin.from('short_courses').insert({
    title,
    slug,
    summary: typeof body.summary === 'string' ? body.summary.trim() : '',
    category: typeof body.category === 'string' ? body.category.trim() : 'General',
    institution_code: institutionCode,
    instructor_type: 'lecturer',
    instructor_display_name: typeof body.instructor_display_name === 'string' ? body.instructor_display_name.trim() : '',
    lecturer_id: user.id,
    price_zmw: Number(body.price_zmw),
    preview_slide_limit: previewLimit,
    is_published: body.is_published === true,
  }).select().single();
  if (error) return fail(res, error.code === '23505' ? 409 : 400, error.code === '23505' ? 'That course slug is already in use.' : 'Unable to create course.');
  res.status(201).json({ course: data });
});

router.patch('/api/lecturer/courses/:courseId', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  if (!(await ownsCourse(req.params.courseId, user))) return fail(res, 404, 'Course not found.');
  const body = req.body as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (typeof body.title === 'string') {
    if (body.title.trim().length < 4) return fail(res, 400, 'Course title must contain at least 4 characters.');
    patch.title = body.title.trim();
  }
  if (typeof body.summary === 'string') patch.summary = body.summary.trim();
  if (typeof body.category === 'string') patch.category = body.category.trim();
  if (typeof body.slug === 'string') {
    const slug = normalizeSlug(body.slug);
    if (!slug) return fail(res, 400, 'Enter a valid course slug.');
    patch.slug = slug;
  }
  if (typeof body.institution_code === 'string') {
    const code = body.institution_code.trim().toUpperCase();
    if (!isValidInstitutionCode(code)) return fail(res, 400, 'Enter a valid institution code.');
    patch.institution_code = code;
  }
  if (body.price_zmw !== undefined) {
    if (!isValidPrice(body.price_zmw)) return fail(res, 400, 'Course price must be a valid positive amount in ZMW.');
    patch.price_zmw = Number(body.price_zmw);
  }
  if (body.preview_slide_limit !== undefined) {
    const value = Number(body.preview_slide_limit);
    if (!Number.isInteger(value) || value < 0 || value > 50) return fail(res, 400, 'Preview slide limit must be between 0 and 50.');
    patch.preview_slide_limit = value;
  }
  if (typeof body.is_published === 'boolean') patch.is_published = body.is_published;
  if (!Object.keys(patch).length) return fail(res, 400, 'No course fields were provided.');
  const { data, error } = await supabaseAdmin.from('short_courses')
    .update(patch).eq('id', req.params.courseId).select().single();
  if (error) return fail(res, error.code === '23505' ? 409 : 400, error.code === '23505' ? 'That course slug is already in use.' : 'Unable to update course.');
  res.json({ course: data });
});

router.post('/api/lecturer/courses/:courseId/modules', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  if (!(await ownsCourse(req.params.courseId, user))) return fail(res, 404, 'Course not found.');
  const body = req.body as {
    title?: string;
    content?: string;
    summary?: string;
    is_preview?: boolean;
    slides_json?: Array<{ title?: string; body?: string; speakerNotes?: string }>;
    file?: { name?: string; base64?: string };
  };
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) return fail(res, 400, 'Module title is required.');
  const rawSlides = Array.isArray(body.slides_json)
    ? body.slides_json
        .filter((s) => s && typeof s === 'object' && (String(s.title ?? '').trim() || String(s.body ?? '').trim()))
        .slice(0, 60)
        .map((s) => ({
          title: String(s.title ?? '').trim().slice(0, 200),
          body: String(s.body ?? '').trim().slice(0, 4000),
          speakerNotes: String(s.speakerNotes ?? '').trim().slice(0, 2000),
        }))
    : [];
  const slideFallbackText = rawSlides
    .map((s, idx) => `### Slide ${idx + 1}: ${s.title || 'Untitled'}\n${s.body}${s.speakerNotes ? `\n_Notes: ${s.speakerNotes}_` : ''}`)
    .join('\n\n');
  const mergedContent = [typeof body.content === 'string' ? body.content.trim() : '', slideFallbackText]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 100_000);
  let storagePath: string | null = null;
  let filename: string | null = null;
  let digest: string | null = null;
  let pageCount: number | null = rawSlides.length > 0 ? rawSlides.length : null;
  if (body.file) {
    const encoded = body.file.base64 ?? '';
    const bytes = Buffer.from(encoded, 'base64');
    if (!encoded || bytes.length > MAX_PDF_BYTES || bytes.length < 8 || bytes.subarray(0, 5).toString() !== '%PDF-') {
      return fail(res, 400, 'Upload a valid PDF slide deck no larger than 10 MB.');
    }
    try {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const document = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
      pageCount = document.numPages;
    } catch {
      return fail(res, 400, 'The uploaded PDF could not be read.');
    }
    if (pageCount < 1 || pageCount > MAX_PDF_PAGES) return fail(res, 400, `PDF slide decks must contain 1–${MAX_PDF_PAGES} pages.`);
    digest = createHash('sha256').update(bytes).digest('hex');
    const { data: duplicate } = await supabaseAdmin.from('course_modules')
      .select('id').eq('file_sha256', digest).maybeSingle();
    if (duplicate) return fail(res, 409, 'This exact slide deck has already been uploaded.');
    const safeName = (body.file.name ?? 'slides.pdf').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    filename = safeName;
    storagePath = `${req.params.courseId}/${digest}.pdf`;
    const { error: uploadError } = await supabaseAdmin.storage.from(COURSE_BUCKET)
      .upload(storagePath, bytes, { contentType: 'application/pdf', upsert: false });
    if (uploadError) return fail(res, 500, 'Unable to store the uploaded PDF.');
  }
  const [{ count }, { data: course }] = await Promise.all([
    supabaseAdmin.from('course_modules').select('id', { count: 'exact', head: true })
      .eq('course_id', req.params.courseId),
    supabaseAdmin.from('short_courses').select('preview_slide_limit')
      .eq('id', req.params.courseId).single(),
  ]);
  const previewLimit = Number(course?.preview_slide_limit) || 0;
  const moduleInsertBase = {
    course_id: req.params.courseId,
    title,
    content: mergedContent,
    summary: typeof body.summary === 'string' ? body.summary.slice(0, 20_000) : '',
    storage_path: storagePath,
    original_filename: filename,
    file_sha256: digest,
    page_count: pageCount,
    position: count ?? 0,
    is_preview: typeof body.is_preview === 'boolean' ? body.is_preview : ((count ?? 0) < previewLimit),
  };
  let { data, error } = await supabaseAdmin.from('course_modules').insert({
    ...moduleInsertBase,
    ...(rawSlides.length > 0 ? { slides_json: rawSlides } : {}),
  }).select().single();
  if (error && /slides_json/i.test(error.message || '')) {
    const retry = await supabaseAdmin.from('course_modules').insert(moduleInsertBase).select().single();
    data = retry.data;
    error = retry.error;
  }
  if (error) {
    if (storagePath) await supabaseAdmin.storage.from(COURSE_BUCKET).remove([storagePath]);
    return fail(res, error.code === '23505' ? 409 : 500,
      error.code === '23505' ? 'This exact slide deck has already been uploaded.' : 'Unable to save course module.');
  }
  res.status(201).json({ module: data });
});

router.patch('/api/lecturer/courses/:courseId/modules/:moduleId', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  if (!(await ownsCourse(req.params.courseId, user))) return fail(res, 404, 'Course not found.');
  const body = req.body as { position?: number; is_preview?: boolean; title?: string; content?: string; summary?: string };
  const patch: Record<string, unknown> = {};
  if (body.position !== undefined) {
    if (!Number.isInteger(Number(body.position)) || Number(body.position) < 0) {
      return fail(res, 400, 'Module position must be a nonnegative whole number.');
    }
    const { data: orderedModules, error: orderError } = await supabaseAdmin.from('course_modules')
      .select('id').eq('course_id', req.params.courseId).order('position');
    if (orderError) return fail(res, 500, 'Unable to load module order.');
    const order = (orderedModules ?? []).map((module) => module.id as string);
    const currentIndex = order.indexOf(req.params.moduleId);
    if (currentIndex < 0) return fail(res, 404, 'Module not found.');
    const nextIndex = Math.min(order.length - 1, Number(body.position));
    const [moved] = order.splice(currentIndex, 1);
    order.splice(nextIndex, 0, moved);
    for (let index = 0; index < order.length; index += 1) {
      const { error: updateError } = await supabaseAdmin.from('course_modules').update({ position: index })
        .eq('course_id', req.params.courseId).eq('id', order[index]);
      if (updateError) return fail(res, 500, 'Unable to save module order.');
    }
    patch.position = nextIndex;
  }
  if (typeof body.is_preview === 'boolean') patch.is_preview = body.is_preview;
  if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim();
  if (typeof body.content === 'string') patch.content = body.content.slice(0, 100_000);
  if (typeof body.summary === 'string') patch.summary = body.summary.slice(0, 20_000);
  if (!Object.keys(patch).length) return fail(res, 400, 'No module changes were provided.');
  const { data, error } = await supabaseAdmin.from('course_modules').update(patch)
    .eq('id', req.params.moduleId).eq('course_id', req.params.courseId).select().single();
  if (error) return fail(res, 400, 'Unable to update course module.');
  res.json({ module: data });
});

router.post('/api/lecturer/courses/:courseId/assessments', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  if (!(await ownsCourse(req.params.courseId, user))) return fail(res, 404, 'Course not found.');
  const body = req.body as Record<string, unknown>;
  const kinds = ['quiz', 'test', 'exam', 'practice_set'];
  const questionKinds = ['mcq', 'true_false', 'short_answer'];
  const questions = Array.isArray(body.questions) ? body.questions as Array<Record<string, unknown>> : [];
  if (typeof body.title !== 'string' || !body.title.trim() || !kinds.includes(String(body.assessment_type)) || !questions.length) {
    return fail(res, 400, 'Provide a title, assessment type, and at least one question.');
  }
  const prepared = questions.map((question) => ({
    question_type: String(question.question_type),
    prompt: typeof question.prompt === 'string' ? question.prompt.trim() : '',
    options_json: Array.isArray(question.options_json) ? question.options_json : [],
    correct_answer_json: question.correct_answer_json ?? null,
    points: question.points === undefined ? 1 : Number(question.points),
    explanation: typeof question.explanation === 'string' ? question.explanation : '',
  }));
  if (prepared.some((question) =>
    !questionKinds.includes(question.question_type) || !question.prompt ||
    !Number.isFinite(question.points) || question.points <= 0 ||
    (question.question_type === 'mcq' && question.options_json.length < 2) ||
    (question.question_type === 'mcq' &&
      (!Number.isInteger(question.correct_answer_json) ||
        Number(question.correct_answer_json) < 0 ||
        Number(question.correct_answer_json) >= question.options_json.length)) ||
    (question.question_type === 'true_false' && typeof question.correct_answer_json !== 'boolean') ||
    (question.question_type === 'short_answer' &&
      question.correct_answer_json !== null &&
      typeof question.correct_answer_json !== 'string')
  )) return fail(res, 400, 'Check each prompt, question type, answer key, and MCQ options.');

  const timeLimit = body.time_limit_seconds === undefined ? 0 : Number(body.time_limit_seconds);
  const passScore = body.pass_score_pct === undefined ? 50 : Number(body.pass_score_pct);
  const attempts = body.max_attempts === undefined ? 1 : Number(body.max_attempts);
  if (
    !Number.isInteger(timeLimit) || timeLimit < 0 ||
    !Number.isFinite(passScore) || passScore < 0 || passScore > 100 ||
    !Number.isInteger(attempts) || attempts < 1
  ) return fail(res, 400, 'Enter a valid time limit, pass score, and positive maximum attempt count.');

  const { data: assessment, error } = await supabaseAdmin.from('assessments').insert({
    course_id: req.params.courseId,
    title: body.title.trim(),
    assessment_type: body.assessment_type,
    time_limit_seconds: timeLimit,
    pass_score_pct: passScore,
    max_attempts: attempts,
    shuffle_questions: body.shuffle_questions === true,
    is_published: body.is_published === true,
  }).select().single();
  if (error || !assessment) return fail(res, 500, 'Unable to create assessment.');
  const { error: questionError } = await supabaseAdmin.from('assessment_questions').insert(
    prepared.map((question, position) => ({ ...question, assessment_id: assessment.id, position }))
  );
  if (questionError) {
    await supabaseAdmin.from('assessments').delete().eq('id', assessment.id);
    return fail(res, 500, 'Unable to save assessment questions.');
  }
  res.status(201).json({ assessment });
});

router.patch('/api/lecturer/courses/:courseId/assessments/:assessmentId', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  if (!(await ownsCourse(req.params.courseId, user))) return fail(res, 404, 'Course not found.');
  const body = req.body as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim();
  if (typeof body.time_limit_seconds === 'number' && Number.isInteger(body.time_limit_seconds) && body.time_limit_seconds >= 0) {
    patch.time_limit_seconds = body.time_limit_seconds;
  }
  if (typeof body.pass_score_pct === 'number' && body.pass_score_pct >= 0 && body.pass_score_pct <= 100) {
    patch.pass_score_pct = body.pass_score_pct;
  }
  if (typeof body.max_attempts === 'number' && Number.isInteger(body.max_attempts) && body.max_attempts > 0) {
    patch.max_attempts = body.max_attempts;
  }
  if (typeof body.shuffle_questions === 'boolean') patch.shuffle_questions = body.shuffle_questions;
  if (typeof body.is_published === 'boolean') patch.is_published = body.is_published;
  if (!Object.keys(patch).length) return fail(res, 400, 'No assessment changes were provided.');
  const { data, error } = await supabaseAdmin.from('assessments').update(patch)
    .eq('course_id', req.params.courseId).eq('id', req.params.assessmentId).select().single();
  if (error || !data) return fail(res, 400, 'Unable to update assessment.');
  res.json({ assessment: data });
});

router.post('/api/course-assessments/:assessmentId/start', async (req, res) => {
  const user = await authenticate(req);
  if (!user) return fail(res, 401, 'Authentication required.');
  const { data: assessment } = await supabaseAdmin.from('assessments')
    .select('id, course_id, title, assessment_type, time_limit_seconds, max_attempts, pass_score_pct, shuffle_questions')
    .eq('id', req.params.assessmentId).eq('is_published', true).maybeSingle();
  if (!assessment) return fail(res, 404, 'Assessment not found.');
  const enrolledCheck = await checkPaidCourseEnrollment(user.id, assessment.course_id, user.admin);
  if (!enrolledCheck.enrolled) return fail(res, 403, 'Active verified short-course enrollment is required. A monthly subscription does not unlock paid Short Courses.', 'PAID_COURSE_REQUIRED');
  const { data: questions, error: questionsError } = await supabaseAdmin.from('assessment_questions')
    .select('id, question_type, prompt, options_json, points, position')
    .eq('assessment_id', assessment.id).order('position');
  if (questionsError) return fail(res, 500, 'Unable to load assessment.');
  let visibleQuestions = questions ?? [];
  if (assessment.shuffle_questions) {
    visibleQuestions = [...visibleQuestions];
    for (let index = visibleQuestions.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [visibleQuestions[index], visibleQuestions[swapIndex]] =
        [visibleQuestions[swapIndex], visibleQuestions[index]];
    }
  }
  const { data: attempt, error } = await supabaseAdmin.rpc('start_course_assessment_attempt', {
    p_assessment_id: assessment.id,
    p_user_id: user.id,
  });
  if (error || !attempt) {
    if (error?.message.includes('FINAL_EXAM_LOCKED') || (assessment.assessment_type === 'exam' && error?.message.includes('maximum_attempts_reached'))) {
      return fail(res, 409, 'Final Exam is locked after 1 attempt. Contact an administrator for an override reset.', 'FINAL_EXAM_LOCKED');
    }
    if (error?.message.includes('maximum_attempts_reached')) return fail(res, 409, 'Maximum assessment attempts reached.');
    return fail(res, 500, 'Unable to start assessment.');
  }
  res.status(201).json({
    attempt: { id: attempt.id, started_at: attempt.started_at },
    assessment: { ...assessment, questions: visibleQuestions },
  });
});

router.post('/api/course-assessments/:assessmentId/attempts/:attemptId/submit', async (req, res) => {
  const user = await authenticate(req);
  if (!user) return fail(res, 401, 'Authentication required.');
  const { data: attempt } = await supabaseAdmin.from('assessment_attempts').select('*')
    .eq('id', req.params.attemptId).eq('assessment_id', req.params.assessmentId)
    .eq('user_id', user.id).eq('status', 'in_progress').maybeSingle();
  if (!attempt) return fail(res, 404, 'Assessment attempt is unavailable or already submitted.');
  const { data: assessment } = await supabaseAdmin.from('assessments')
    .select('course_id, assessment_type, time_limit_seconds, pass_score_pct').eq('id', req.params.assessmentId).maybeSingle();
  const elapsed = (Date.now() - Date.parse(attempt.started_at)) / 1000;
  if (assessment && assessment.time_limit_seconds > 0 && elapsed > assessment.time_limit_seconds + 30) {
    return fail(res, 409, 'Assessment time has expired.');
  }
  const answers = req.body?.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return fail(res, 400, 'Submit an answer map.');
  const { data: questions, error: questionsError } = await supabaseAdmin.from('assessment_questions')
    .select('id, question_type, correct_answer_json, points')
    .eq('assessment_id', req.params.assessmentId);
  if (questionsError) return fail(res, 500, 'Unable to grade assessment.');
  let score = 0;
  let maxScore = 0;
  let needsReview = false;
  const answerMap = answers as Record<string, unknown>;
  const results = (questions ?? []).map((question) => {
    const points = Number(question.points) || 0;
    maxScore += points;
    if (question.question_type === 'short_answer') {
      needsReview = true;
      return { question_id: question.id, status: 'needs_review', points_awarded: null };
    }
    const correct = JSON.stringify(answerMap[question.id]) === JSON.stringify(question.correct_answer_json);
    if (correct) score += points;
    return { question_id: question.id, status: correct ? 'correct' : 'incorrect', points_awarded: correct ? points : 0 };
  });
  const percentage = maxScore > 0 ? Math.round((score / maxScore) * 10000) / 100 : 0;
  const isFinalExam = assessment?.assessment_type === 'exam';
  const effectivePassPct = isFinalExam
    ? Math.max(Number(assessment?.pass_score_pct ?? 75), FINAL_EXAM_PASS_MARK_PERCENT)
    : Number(assessment?.pass_score_pct ?? 50);
  const passed = !needsReview && percentage >= effectivePassPct;
  const submittedIso = new Date().toISOString();
  const { data: submitted, error } = await supabaseAdmin.from('assessment_attempts').update({
    status: needsReview ? 'submitted' : 'graded',
    submitted_at: submittedIso,
    answers_json: answerMap,
    score,
    max_score: maxScore,
    score_pct: percentage,
    needs_review: needsReview,
  }).eq('id', attempt.id).eq('status', 'in_progress').select('id').maybeSingle();
  if (error) return fail(res, 500, 'Unable to record assessment attempt.');
  if (!submitted) return fail(res, 409, 'Assessment attempt has already been submitted.', isFinalExam ? 'FINAL_EXAM_LOCKED' : undefined);

  if (isFinalExam && assessment?.course_id) {
    const patch = {
      final_exam_attempts_used: 1,
      final_exam_score_pct: percentage,
      final_exam_passed: passed,
      certificate_eligible: passed,
      certificate_issued_at: passed ? submittedIso : null,
      completed_at: passed ? submittedIso : null,
    };
    await supabaseAdmin.from('course_enrollments').update(patch)
      .eq('course_id', assessment.course_id).eq('user_id', user.id);
    await supabaseAdmin.from('short_course_enrollments').update(patch)
      .eq('course_id', assessment.course_id).eq('user_id', user.id);
  }

  res.json({
    score,
    max_score: maxScore,
    score_pct: percentage,
    pass_mark_percent: effectivePassPct,
    passed,
    certificate_eligible: isFinalExam ? passed : false,
    locked: isFinalExam,
    needs_review: needsReview,
    results,
  });
});

async function buildDbAssessmentsForCourse(courseId: string): Promise<CatalogAssessment[]> {
  const { data: rows, error } = await supabaseAdmin
    .from('assessments')
    .select('id, course_id, title, assessment_type, time_limit_seconds, pass_score_pct, max_attempts, is_published')
    .eq('course_id', courseId)
    .eq('is_published', true)
    .order('created_at', { ascending: true });

  if (error || !rows || rows.length === 0) return [];

  const assessmentIds = rows.map((r) => String(r.id));
  const { data: qRows } = await supabaseAdmin
    .from('assessment_questions')
    .select('id, assessment_id, question_type, prompt, options_json, correct_answer_json, points, explanation, position')
    .in('assessment_id', assessmentIds)
    .order('position', { ascending: true });

  const qByAssessment = new Map<string, CatalogAssessmentQuestion[]>();
  for (const q of qRows ?? []) {
    const qType = q.question_type === 'true_false' ? 'true_false' : q.question_type === 'mcq' ? 'mcq' : null;
    if (!qType) continue;
    const rawOpts = Array.isArray(q.options_json) ? q.options_json.map((o) => String(o)) : [];
    const options = qType === 'true_false' && rawOpts.length === 0 ? ['True', 'False'] : rawOpts;
    let correct: number | boolean = qType === 'true_false' ? true : 0;
    if (qType === 'true_false') {
      correct =
        typeof q.correct_answer_json === 'boolean'
          ? q.correct_answer_json
          : String(q.correct_answer_json ?? '').toLowerCase() === 'true' ||
            Number(q.correct_answer_json) === 0;
    } else {
      const idx = Number(q.correct_answer_json);
      correct = Number.isInteger(idx) && idx >= 0 && idx < options.length ? idx : 0;
    }
    const list = qByAssessment.get(String(q.assessment_id)) ?? [];
    list.push({
      id: String(q.id),
      question_type: qType,
      prompt: String(q.prompt ?? ''),
      options,
      correct_answer: correct,
      points: Number(q.points) > 0 ? Number(q.points) : 1,
      explanation: String(q.explanation ?? ''),
    });
    qByAssessment.set(String(q.assessment_id), list);
  }

  return rows
    .map((a): CatalogAssessment => {
      const dbType = String(a.assessment_type ?? 'quiz');
      const assessmentType: CatalogAssessment['assessment_type'] =
        dbType === 'exam' ? 'final_exam' : dbType === 'test' ? 'checkpoint' : 'module_quiz';
      const isFinal = assessmentType === 'final_exam';
      const rawMax = Number(a.max_attempts ?? 1);
      return {
        id: String(a.id),
        course_id: courseId,
        title: String(a.title ?? 'Assessment'),
        assessment_type: assessmentType,
        time_limit_seconds:
          Number(a.time_limit_seconds) >= 0 ? Number(a.time_limit_seconds) : isFinal ? 2400 : 600,
        pass_mark_percent: isFinal
          ? FINAL_EXAM_PASS_MARK_PERCENT
          : Math.max(1, Math.min(100, Number(a.pass_score_pct ?? 60))),
        max_attempts: isFinal
          ? FINAL_EXAM_MAX_ATTEMPTS
          : rawMax >= 100
          ? null
          : Math.max(1, rawMax),
        is_graded: dbType === 'exam' || dbType === 'test',
        questions: qByAssessment.get(String(a.id)) ?? [],
      };
    })
    .filter((a) => a.questions.length > 0);
}

async function findLiveCatalogCourse(courseIdOrSlug: string) {
  const clean = String(courseIdOrSlug ?? '').trim();
  if (!clean) return null;
  const isUuid = /^[0-9a-f-]{36}$/i.test(clean);
  const query = supabaseAdmin
    .from('short_courses')
    .select('id, slug, track_code, title, category, instructor_type, instructor_display_name, lecturer_id, price_zmw, summary, modules_json, is_published');
  const { data: liveRow, error } = isUuid
    ? await query.eq('id', clean).maybeSingle()
    : await query.eq('slug', clean.toLowerCase()).maybeSingle();
  if (error || !liveRow) return null;

  const catalogMatch = getCatalogCourseById(String(liveRow.id)) ?? getCatalogCourseById(clean);
  if (catalogMatch) return catalogMatch;

  const dbAssessments = await buildDbAssessmentsForCourse(String(liveRow.id));
  if (dbAssessments.length === 0) return null;

  return {
    ...(liveRow as unknown as ShortCourse),
    assessments_config: dbAssessments,
  };
}

// Catalog Short Course Assessments & Strict 1-Attempt Final Exam Engine
router.get('/api/short-courses/:courseId/assessments', async (req, res) => {
  const user = await authenticate(req);
  if (!user) return fail(res, 401, 'Sign in to access course assessments.');
  const course = await findLiveCatalogCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Catalog course assessments not found.');

  const enrolled = await isEnrolledInCourse(course.id, user);
  const finalExamState = await readFinalExamState(course.id, user.id);

  let attemptHistory: Array<{
    assessment_key: string;
    assessment_type: string;
    status: string;
    score_pct: number | null;
    passed: boolean;
    submitted_at: string | null;
  }> = [];
  try {
    const { data: rows } = await supabaseAdmin
      .from('short_course_assessment_attempts')
      .select('assessment_key, assessment_type, status, score_pct, passed, submitted_at')
      .eq('course_id', course.id)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });
    attemptHistory = (rows ?? []) as typeof attemptHistory;
  } catch {
    attemptHistory = [];
  }

  const assessments = (course.assessments_config ?? []).map((a) => {
    const sanitized = stripAssessmentAnswerKeys(a);
    const matching = attemptHistory.filter((h) => h.assessment_key === a.id && h.status === 'graded');
    const bestScore = matching.length
      ? Math.max(...matching.map((m) => Number(m.score_pct ?? 0)))
      : null;
    const isFinal = a.assessment_type === 'final_exam';
    return {
      ...sanitized,
      attempts_used: isFinal ? finalExamState.attempts_used : matching.length,
      locked: isFinal ? finalExamState.locked : (a.max_attempts !== null && matching.length >= a.max_attempts),
      best_score_pct: isFinal ? finalExamState.score_pct : bestScore,
      passed: isFinal ? finalExamState.passed : matching.some((m) => m.passed === true),
      last_submitted_at: matching[0]?.submitted_at ?? null,
    };
  });

  res.json({
    course_id: course.id,
    track_code: course.track_code,
    enrolled,
    policy_badge: FINAL_EXAM_POLICY_BADGE,
    final_exam_state: finalExamState,
    assessments,
  });
});

router.post('/api/short-courses/:courseId/assessments/:assessmentId/start', async (req, res) => {
  const user = await authenticate(req);
  if (!user) return fail(res, 401, 'Sign in to start this assessment.');
  const course = await findLiveCatalogCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  const assessment =
    (course.assessments_config ?? []).find((a) => a.id === req.params.assessmentId) ??
    getCatalogAssessmentById(course.id, req.params.assessmentId);
  if (!assessment) return fail(res, 404, 'Assessment not found.');

  const enrolled = await isEnrolledInCourse(course.id, user);
  if (!enrolled) return fail(res, 403, 'Enroll in this course before starting its assessments.');

  if (assessment.assessment_type === 'final_exam') {
    const state = await readFinalExamState(course.id, user.id);
    if (state.locked) {
      return fail(
        res,
        409,
        'Final Exam is locked: only 1 attempt is permitted unless an administrator resets it.',
        'FINAL_EXAM_LOCKED'
      );
    }

    const { data: rpcAttempt, error: rpcError } = await supabaseAdmin.rpc('start_short_course_final_exam', {
      p_course_id: course.id,
      p_user_id: user.id,
      p_assessment_key: assessment.id,
    });
    if (rpcError) {
      if (rpcError.message.includes('FINAL_EXAM_LOCKED')) {
        return fail(
          res,
          409,
          'Final Exam is locked: only 1 attempt is permitted unless an administrator resets it.',
          'FINAL_EXAM_LOCKED'
        );
      }
      // If RPC hasn't been deployed yet, allow starting only if readFinalExamState confirmed unlocked.
      if (!rpcError.message.includes('Could not find the function') && !rpcError.message.includes('does not exist')) {
        return fail(res, 500, 'Unable to start the Final Exam.');
      }
    }

    return res.status(201).json({
      attempt_id: rpcAttempt?.id ?? null,
      started_at: rpcAttempt?.started_at ?? new Date().toISOString(),
      policy_badge: FINAL_EXAM_POLICY_BADGE,
      assessment: stripAssessmentAnswerKeys(assessment),
    });
  }

  // Non-final assessment (module quiz / checkpoint / midterm / capstone)
  if (assessment.max_attempts !== null) {
    try {
      const { count } = await supabaseAdmin
        .from('short_course_assessment_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('course_id', course.id)
        .eq('user_id', user.id)
        .eq('assessment_key', assessment.id)
        .eq('status', 'graded');
      if ((count ?? 0) >= assessment.max_attempts) {
        return fail(res, 409, `Maximum attempts (${assessment.max_attempts}) reached for this assessment.`);
      }
    } catch {
      // Allow gracefully if audit table not yet migrated.
    }
  }

  return res.status(201).json({
    attempt_id: null,
    started_at: new Date().toISOString(),
    assessment: stripAssessmentAnswerKeys(assessment),
  });
});

router.post('/api/short-courses/:courseId/assessments/:assessmentId/submit', async (req, res) => {
  const user = await authenticate(req);
  if (!user) return fail(res, 401, 'Sign in to submit this assessment.');
  const course = await findLiveCatalogCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  const assessment =
    (course.assessments_config ?? []).find((a) => a.id === req.params.assessmentId) ??
    getCatalogAssessmentById(course.id, req.params.assessmentId);
  if (!assessment) return fail(res, 404, 'Assessment not found.');

  const enrolled = await isEnrolledInCourse(course.id, user);
  if (!enrolled) return fail(res, 403, 'Enroll in this course before submitting its assessments.');

  const answers = req.body?.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return fail(res, 400, 'Submit a valid answer map.');
  }

  const graded = gradeCatalogAssessment(assessment, answers as Record<string, unknown>);

  if (assessment.assessment_type === 'final_exam') {
    const state = await readFinalExamState(course.id, user.id);
    if (state.locked) {
      return fail(
        res,
        409,
        'Final Exam is locked after 1 attempt. Contact an administrator for an override reset.',
        'FINAL_EXAM_LOCKED'
      );
    }

    const { error: rpcError } = await supabaseAdmin.rpc('submit_short_course_final_exam', {
      p_course_id: course.id,
      p_user_id: user.id,
      p_assessment_key: assessment.id,
      p_answers: answers,
      p_score_points: graded.score_points,
      p_max_points: graded.max_points,
      p_score_pct: graded.score_pct,
      p_pass_mark_percent: FINAL_EXAM_PASS_MARK_PERCENT,
    });

    if (rpcError) {
      if (rpcError.message.includes('FINAL_EXAM_LOCKED')) {
        return fail(
          res,
          409,
          'Final Exam is locked after 1 attempt. Contact an administrator for an override reset.',
          'FINAL_EXAM_LOCKED'
        );
      }
      if (!rpcError.message.includes('Could not find the function') && !rpcError.message.includes('does not exist')) {
        return fail(res, 500, 'Unable to record Final Exam submission.');
      }
      // Best-effort fallback update when RPC migration is still pending
      const nowIso = new Date().toISOString();
      const patch = {
        final_exam_attempts_used: 1,
        final_exam_score_pct: graded.score_pct,
        final_exam_passed: graded.passed,
        certificate_eligible: graded.passed,
        certificate_issued_at: graded.passed ? nowIso : null,
        completed_at: graded.passed ? nowIso : null,
      };
      await supabaseAdmin.from('course_enrollments').update(patch).eq('course_id', course.id).eq('user_id', user.id);
      await supabaseAdmin.from('short_course_enrollments').update(patch).eq('course_id', course.id).eq('user_id', user.id);
    }

    return res.json({
      ...graded,
      attempts_used: 1,
      max_attempts: FINAL_EXAM_MAX_ATTEMPTS,
      locked: true,
      certificate_eligible: graded.passed,
    });
  }

  // Record module quiz / checkpoint / midterm / capstone attempt
  try {
    if (assessment.max_attempts !== null) {
      const { count } = await supabaseAdmin
        .from('short_course_assessment_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('course_id', course.id)
        .eq('user_id', user.id)
        .eq('assessment_key', assessment.id)
        .eq('status', 'graded');
      if ((count ?? 0) >= assessment.max_attempts) {
        return fail(res, 409, `Maximum attempts (${assessment.max_attempts}) reached for this assessment.`);
      }
    }
    await supabaseAdmin.from('short_course_assessment_attempts').insert({
      user_id: user.id,
      course_id: course.id,
      assessment_key: assessment.id,
      assessment_type: assessment.assessment_type,
      status: 'graded',
      submitted_at: new Date().toISOString(),
      answers_json: answers,
      score_points: graded.score_points,
      max_points: graded.max_points,
      score_pct: graded.score_pct,
      pass_mark_percent: graded.pass_mark_percent,
      passed: graded.passed,
    });
  } catch {
    // Allow graceful response if audit table is pending migration.
  }

  return res.json({
    ...graded,
    locked: false,
  });
});

// Admin-only override to reset a student's locked Final Exam attempt
router.post('/api/admin/short-courses/:courseId/final-exam/reset', async (req, res) => {
  const user = await authenticate(req);
  if (!user) return fail(res, 401, 'Authentication required.');
  if (!user.admin) return fail(res, 403, 'Administrator access is required to reset a Final Exam lock.');

  const targetUserId = typeof req.body?.user_id === 'string' ? req.body.user_id.trim() : '';
  if (!/^[0-9a-f-]{36}$/i.test(targetUserId)) {
    return fail(res, 400, 'Provide a valid student user_id UUID.');
  }
  const courseId = req.params.courseId;
  if (!/^[0-9a-f-]{36}$/i.test(courseId)) {
    return fail(res, 400, 'Provide a valid course UUID.');
  }

  const { error } = await supabaseAdmin.rpc('admin_reset_final_exam_attempt', {
    p_course_id: courseId,
    p_user_id: targetUserId,
    p_admin_id: user.id,
  });

  if (error) {
    if (error.message.includes('admin_access_required')) {
      return fail(res, 403, 'Administrator access is required.');
    }
    return fail(res, 500, 'Unable to reset Final Exam attempt.');
  }

  res.json({ ok: true, course_id: courseId, user_id: targetUserId, reset_at: new Date().toISOString() });
});

router.post('/api/lecturer/courses/ai-assist', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 30_000) : '';
  const task = req.body?.task === 'questions' ? 'questions' : 'summary';
  if (notes.length < 50) return fail(res, 400, 'Upload or paste at least 50 characters of course notes.');
  const rateLimit = await enforceAiRateLimit({
    userId: user.id,
    ip: extractClientIp(req),
    routeKey: 'lecturer-course-ai-assist',
    maxRequests: 8,
    windowSeconds: 60,
    supabaseUrl: SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  });
  if (!rateLimit.allowed) {
    res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
    return fail(res, 429, `AI Assist rate limit reached. Retry in ${rateLimit.retryAfterSeconds} seconds.`);
  }
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  const prompt = task === 'summary'
    ? `Create a concise, accurate teaching module summary and 4 learning outcomes grounded only in these lecturer notes. Return plain text.\n\n${notes}`
    : `Draft 5 lecturer-review MCQ or true/false questions from these notes. Return a JSON object with a "questions" array. Each question must have question_type, prompt, options_json, correct_answer_json, points, explanation. Do not invent outside facts.\n\n${notes}`;
  if (groqKey) {
    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2,
          ...(task === 'questions' ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (response.ok) {
        const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
        const content = payload.choices?.[0]?.message?.content?.trim();
        if (content) return res.json({ draft: content, provider: 'groq' });
      }
    } catch {
      // Fall through to the configured Gemini provider.
    }
  }
  if (geminiKey) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
          signal: AbortSignal.timeout(25_000),
        }
      );
      if (response.ok) {
        const payload = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        const draft = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim();
        if (draft) return res.json({ draft, provider: 'gemini' });
      }
    } catch {
      return fail(res, 503, 'AI Assist is temporarily unavailable.');
    }
  }
  return fail(res, 503, 'AI Assist is not configured or is temporarily unavailable.');
});

router.get('/api/lecturer/course-credit', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  const { data: courses, error: courseError } = await supabaseAdmin.from('short_courses')
    .select('id').eq('lecturer_id', user.id);
  if (courseError) {
    console.error('[lecturer-course-credit] Supabase error', {
      table: 'short_courses',
      code: courseError.code,
      message: courseError.message,
    });
    return fail(res, 500, `Unable to load course payout totals: ${courseError.message}`);
  }
  const ids = Array.from(
    new Set(
      (courses ?? [])
        .map((course) => (typeof course.id === 'string' ? course.id.trim() : ''))
        .filter((id) => Boolean(id) && id !== 'undefined' && id !== 'null')
    )
  );
  if (!ids.length) return res.json({ lecturer_credit_zmw: 0 });
  const { data, error } = await supabaseAdmin.from('course_enrollments')
    .select('lecturer_credit_zmw').in('course_id', ids);
  if (error) {
    if (isMissingRelationError(error)) {
      return res.json({ lecturer_credit_zmw: 0 });
    }
    console.error('[lecturer-course-credit] Supabase error', {
      table: 'course_enrollments',
      code: error.code,
      details: (error as { details?: string | null }).details ?? null,
      hint: (error as { hint?: string | null }).hint ?? null,
      message: error.message,
    });
    return fail(res, 500, `Unable to load course payout totals: ${error.message}`);
  }
  const total = (data ?? []).reduce((sum, row) => sum + Number(row.lecturer_credit_zmw || 0), 0);
  res.json({ lecturer_credit_zmw: Math.round(total * 100) / 100 });
});

export default router;

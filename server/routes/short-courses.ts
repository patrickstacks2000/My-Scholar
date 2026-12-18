import { createHash } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { supabaseAdmin } from '../lib/supabaseAdmin.ts';
import { getPreviewPageContent } from '../../src/utils/coursePreview.ts';
import { enforceAiRateLimit, extractClientIp } from '../../src/utils/serverRateLimit.ts';

const router = Router();
const COURSE_BUCKET = 'course-modules';
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 200;

type UserIdentity = { id: string; role: string; admin: boolean };

async function authenticate(req: Request): Promise<UserIdentity | null> {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) return null;
  const { data: profile } = await supabaseAdmin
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
  if (!identity || identity.admin) return identity?.admin ? identity : null;
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('lecturer_verified, verification_status')
    .eq('id', identity.id)
    .maybeSingle();
  if (
    identity.role !== 'lecturer' ||
    (profile?.lecturer_verified !== true && profile?.verification_status !== 'approved')
  ) return null;
  return identity;
}

function isValidPrice(value: unknown): value is number {
  const price = Number(value);
  return Number.isFinite(price) && price > 30 && price < 150;
}

function normalizeSlug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
}

function isValidInstitutionCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(value);
}

function fail(res: Response, status: number, error: string): void {
  res.status(status).json({ error });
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

router.get('/api/short-courses', async (req, res) => {
  const user = await authenticate(req);
  if (!user) return fail(res, 401, 'Sign in to browse short courses.');
  const slug = typeof req.query.slug === 'string' ? req.query.slug : null;
  let query = supabaseAdmin.from('short_courses')
    .select('id, title, slug, summary, category, institution_code, instructor_type, instructor_display_name, lecturer_id, price_zmw, preview_slide_limit, is_published, created_at')
    .order('created_at', { ascending: false });
  if (slug) query = query.eq('slug', slug);
  else query = query.eq('is_published', true);
  const { data: courses, error } = await query;
  if (error) return fail(res, 500, 'Unable to load short courses.');
  if (slug && !courses?.length) return fail(res, 404, 'Course not found.');
  if (slug && courses?.[0] && !courses[0].is_published &&
    courses[0].lecturer_id !== user.id && !user.admin) {
    return fail(res, 404, 'Course not found.');
  }

  const courseRows = courses ?? [];
  const results = [];
  for (const course of courseRows) {
    const { data: enrollment } = await supabaseAdmin.from('course_enrollments')
      .select('id, completed_modules')
      .eq('course_id', course.id)
      .eq('user_id', user.id)
      .maybeSingle();
    const { data: legacyEnrollment } = enrollment ? { data: null } : await supabaseAdmin
      .from('short_course_enrollments').select('id, completed_modules')
      .eq('course_id', course.id).eq('user_id', user.id).maybeSingle();
    const enrolled = Boolean(enrollment || legacyEnrollment) || user.admin || course.lecturer_id === user.id;
    const { data: modules, error: moduleError } = await supabaseAdmin.from('course_modules')
      .select('id, title, content, summary, storage_path, original_filename, page_count, position, is_preview')
      .eq('course_id', course.id)
      .order('position');
    if (moduleError) return fail(res, 500, 'Unable to load course modules.');
    let remainingPreviewPages = Number(course.preview_slide_limit) || 0;
    const visibleModules = (modules ?? []).map((module) => {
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
    for (const module of visibleModules) {
      if (!module.locked && module.storage_path && (enrolled || module.preview_file_access)) {
        const { data: signed } = await supabaseAdmin.storage.from(COURSE_BUCKET)
          .createSignedUrl(module.storage_path, 300);
        module.file_url = signed?.signedUrl ?? null;
      }
      delete (module as { storage_path?: string }).storage_path;
      delete (module as { preview_file_access?: boolean }).preview_file_access;
    }

    const { data: assessments, error: assessmentError } = await supabaseAdmin.from('assessments')
      .select('id, title, assessment_type, time_limit_seconds, pass_score_pct, max_attempts, shuffle_questions')
      .eq('course_id', course.id)
      .eq('is_published', true);
    if (assessmentError) return fail(res, 500, 'Unable to load course assessments.');
    results.push({
      ...course,
      modules: visibleModules,
      assessments: assessments ?? [],
      enrollment: enrollment ?? legacyEnrollment ?? null,
      enrolled,
    });
  }
  res.json({ courses: results, course: slug ? results[0] : undefined });
});

router.get('/api/lecturer/courses', async (req, res) => {
  const user = await lecturerIdentity(req);
  if (!user) return fail(res, 403, 'Approved lecturer access is required.');
  let query = supabaseAdmin.from('short_courses')
    .select('id, title, slug, summary, category, institution_code, instructor_type, instructor_display_name, lecturer_id, price_zmw, preview_slide_limit, is_published, created_at')
    .order('created_at', { ascending: false });
  if (!user.admin) query = query.eq('lecturer_id', user.id);
  const { data: courses, error } = await query;
  if (error) return fail(res, 500, 'Unable to load lecturer courses.');
  const results = [];
  for (const course of courses ?? []) {
    const [{ data: modules, error: modulesError }, { data: assessments, error: assessmentsError }] =
      await Promise.all([
        supabaseAdmin.from('course_modules').select('*').eq('course_id', course.id).order('position'),
        supabaseAdmin.from('assessments').select('*').eq('course_id', course.id).order('created_at'),
      ]);
    if (modulesError || assessmentsError) return fail(res, 500, 'Unable to load course studio data.');
    const assessmentRows = [];
    for (const assessment of assessments ?? []) {
      const { data: questions, error: questionsError } = await supabaseAdmin.from('assessment_questions')
        .select('*').eq('assessment_id', assessment.id).order('position');
      if (questionsError) return fail(res, 500, 'Unable to load assessment questions.');
      assessmentRows.push({ ...assessment, questions: questions ?? [] });
    }
    results.push({ ...course, modules: modules ?? [], assessments: assessmentRows });
  }
  res.json({ courses: results });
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
    return fail(res, 400, 'Enter a course title, valid slug and institution code, and a price strictly between ZMW 30 and ZMW 150.');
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
    if (!isValidPrice(body.price_zmw)) return fail(res, 400, 'Course price must be strictly between ZMW 30 and ZMW 150.');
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
  const body = req.body as { title?: string; content?: string; summary?: string; is_preview?: boolean; file?: { name?: string; base64?: string } };
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) return fail(res, 400, 'Module title is required.');
  let storagePath: string | null = null;
  let filename: string | null = null;
  let digest: string | null = null;
  let pageCount: number | null = null;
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
  const { data, error } = await supabaseAdmin.from('course_modules').insert({
    course_id: req.params.courseId,
    title,
    content: typeof body.content === 'string' ? body.content.slice(0, 100_000) : '',
    summary: typeof body.summary === 'string' ? body.summary.slice(0, 20_000) : '',
    storage_path: storagePath,
    original_filename: filename,
    file_sha256: digest,
    page_count: pageCount,
    position: count ?? 0,
    is_preview: typeof body.is_preview === 'boolean' ? body.is_preview : ((count ?? 0) < previewLimit),
  }).select().single();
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
    (question.question_type === 'true_false' && typeof question.correct_answer_json !== 'boolean')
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
    .select('id, course_id, title, time_limit_seconds, max_attempts, shuffle_questions')
    .eq('id', req.params.assessmentId).eq('is_published', true).maybeSingle();
  if (!assessment) return fail(res, 404, 'Assessment not found.');
  const { data: enrollment } = await supabaseAdmin.from('course_enrollments').select('id')
    .eq('course_id', assessment.course_id).eq('user_id', user.id).maybeSingle();
  const { data: legacyEnrollment } = enrollment ? { data: null } : await supabaseAdmin
    .from('short_course_enrollments').select('id')
    .eq('course_id', assessment.course_id).eq('user_id', user.id).maybeSingle();
  if (!enrollment && !legacyEnrollment && !user.admin) return fail(res, 403, 'Enroll in this course before starting its assessment.');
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
    .select('time_limit_seconds, pass_score_pct').eq('id', req.params.assessmentId).maybeSingle();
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
  const { data: submitted, error } = await supabaseAdmin.from('assessment_attempts').update({
    status: needsReview ? 'submitted' : 'graded',
    submitted_at: new Date().toISOString(),
    answers_json: answerMap,
    score,
    max_score: maxScore,
    score_pct: percentage,
    needs_review: needsReview,
  }).eq('id', attempt.id).eq('status', 'in_progress').select('id').maybeSingle();
  if (error) return fail(res, 500, 'Unable to record assessment attempt.');
  if (!submitted) return fail(res, 409, 'Assessment attempt has already been submitted.');
  res.json({
    score,
    max_score: maxScore,
    score_pct: percentage,
    passed: percentage >= Number(assessment?.pass_score_pct ?? 0),
    needs_review: needsReview,
    results,
  });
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
    supabaseUrl: process.env.SUPABASE_URL || 'https://vppnkktmckbnjehzpnbq.supabase.co',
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
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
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
  if (courseError) return fail(res, 500, 'Unable to load course payout totals.');
  const ids = (courses ?? []).map((course) => course.id);
  if (!ids.length) return res.json({ lecturer_credit_zmw: 0 });
  const { data, error } = await supabaseAdmin.from('course_enrollments')
    .select('lecturer_credit_zmw').in('course_id', ids);
  if (error) return fail(res, 500, 'Unable to load course payout totals.');
  const total = (data ?? []).reduce((sum, row) => sum + Number(row.lecturer_credit_zmw || 0), 0);
  res.json({ lecturer_credit_zmw: Math.round(total * 100) / 100 });
});

export default router;

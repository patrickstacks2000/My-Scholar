import { Router, type Request, type Response } from 'express';
import {
  computeLecturerProfileCompletion,
  isSafeHttpOrRelativeImageUrl,
  isSafeProofUrl,
  normalizeAvailabilityText,
  normalizeCoursesTaughtTags,
  normalizeLecturerVerificationStatus,
  normalizeTeachingMode,
  type AiScreeningStatus,
  type LecturerProfileDraftInput,
  type LecturerProofDocument,
  type LecturerVerificationRecord,
} from '../../src/utils/lecturerOnboarding.ts';
import { runLecturerAiPreScreening } from '../lib/lecturerScreening.ts';
import {
  compactLecturerAuthMetadata,
  isAuthMetadataOversized,
  readExtendedProfileStorageBackup,
  uploadImageDataUriToStorage,
} from '../lib/lecturerMetadata.ts';
import { sendLecturerVerificationStatusEmail } from '../lib/brevoEmailService.ts';

export interface LecturerOnboardingRouteDeps {
  supabaseUrl: string;
  getServerKey: () => { key: string; usingServiceRole: boolean };
  verifyUser: (authHeader: string | undefined) => Promise<{ valid: boolean; userId?: string; email?: string }>;
  verifyAdmin: (authHeader: string | undefined) => Promise<{ valid: boolean; username?: string }>;
  logError: (scope: string, err: unknown) => void;
  getAiKeys: () => { groqKey?: string; geminiKey?: string; groqModel?: string; geminiModel?: string };
}

function sanitizeDraftPayload(body: Record<string, unknown>): LecturerProfileDraftInput {
  const isSelfEmployed = body.is_self_employed === true;
  const rawAvatar = typeof body.avatar_url === 'string' ? body.avatar_url.trim() : '';
  const rawProof = typeof body.qualification_doc_url === 'string' ? body.qualification_doc_url.trim() : '';
  const rawRate = body.session_rate_zmw !== undefined && body.session_rate_zmw !== null && body.session_rate_zmw !== ''
    ? Number(body.session_rate_zmw)
    : null;
  const rawDur = body.session_duration_mins !== undefined && body.session_duration_mins !== null && body.session_duration_mins !== ''
    ? Number(body.session_duration_mins)
    : 60;
  const rawExpYears = body.years_of_experience !== undefined && body.years_of_experience !== null && body.years_of_experience !== ''
    ? Math.max(0, Math.min(60, Math.round(Number(body.years_of_experience) || 0)))
    : null;

  return {
    avatar_url: rawAvatar && isSafeHttpOrRelativeImageUrl(rawAvatar) ? rawAvatar : rawAvatar ? '' : null,
    full_name: typeof body.full_name === 'string' ? body.full_name.trim().slice(0, 120) : '',
    email: typeof body.email === 'string' ? body.email.trim().slice(0, 160) : '',
    correspondence_email:
      typeof body.correspondence_email === 'string'
        ? body.correspondence_email.trim().slice(0, 160)
        : typeof body.email === 'string'
          ? body.email.trim().slice(0, 160)
          : '',
    phone_number: typeof body.phone_number === 'string' ? body.phone_number.trim().slice(0, 40) : '',
    institution_name: isSelfEmployed
      ? 'Self-Employed'
      : typeof body.institution_name === 'string'
        ? body.institution_name.trim().slice(0, 160)
        : '',
    is_self_employed: isSelfEmployed,
    department: typeof body.department === 'string' ? body.department.trim().slice(0, 160) : '',
    program_name: typeof body.program_name === 'string' ? body.program_name.trim().slice(0, 160) : '',
    courses_taught: normalizeCoursesTaughtTags(body.courses_taught),
    qualifications: typeof body.qualifications === 'string' ? body.qualifications.trim().slice(0, 600) : '',
    specialization: typeof body.specialization === 'string' ? body.specialization.trim().slice(0, 200) : '',
    teaching_experience_summary:
      typeof body.teaching_experience_summary === 'string'
        ? body.teaching_experience_summary.trim().slice(0, 1200)
        : '',
    years_of_experience: rawExpYears,
    bio: typeof body.bio === 'string' ? body.bio.trim().slice(0, 3000) : '',
    session_rate_zmw:
      rawRate !== null && Number.isFinite(rawRate) && rawRate >= 0
        ? Math.min(500, Math.round(rawRate * 100) / 100)
        : null,
    session_duration_mins: Number.isFinite(rawDur) && rawDur >= 15 && rawDur <= 240 ? Math.round(rawDur) : 60,
    teaching_mode: typeof body.teaching_mode === 'string' ? body.teaching_mode.trim().toLowerCase() : '',
    availability: normalizeAvailabilityText(body.availability).slice(0, 400),
    qualification_doc_url: rawProof && isSafeProofUrl(rawProof) ? rawProof : null,
    qualification_doc_name:
      typeof body.qualification_doc_name === 'string'
        ? body.qualification_doc_name.trim().slice(0, 180)
        : null,
    additional_proof_docs: Array.isArray(body.additional_proof_docs)
      ? body.additional_proof_docs
          .filter(
            (doc): doc is { url?: unknown; name?: unknown } =>
              Boolean(doc) && typeof doc === 'object'
          )
          .map((doc) => ({
            url: typeof doc.url === 'string' ? doc.url.trim() : '',
            name: typeof doc.name === 'string' ? doc.name.trim().slice(0, 180) : 'Document',
          }))
          .filter((doc): doc is LecturerProofDocument => Boolean(doc.url) && isSafeProofUrl(doc.url))
          .slice(0, 6)
      : undefined,
  };
}

function isMissingColumnError(status: number, message: string): boolean {
  if (status !== 400 && status !== 404) return false;
  return /column .* does not exist|could not find the .* column|pgrst204|42703/i.test(message);
}

function isCheckConstraintError(status: number, message: string): boolean {
  if (status !== 400) return false;
  return /23514|violates check constraint/i.test(message);
}

function isRlsOrPermissionError(status: number, message: string): boolean {
  if (status === 401 || status === 403) return true;
  return /42501|row-level security|permission denied/i.test(message);
}

function extractPgErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { message?: string; details?: string; hint?: string; code?: string };
    const parts = [parsed.message, parsed.details, parsed.hint].filter(Boolean);
    if (parts.length > 0) return parts.join(' — ');
  } catch {
    // Plain text fallback
  }
  return raw.trim().slice(0, 320) || 'Database update failed.';
}

function toLegacyVerificationStatus(status: unknown): string | null {
  const s = String(status ?? '').trim().toLowerCase();
  if (s === 'changes_requested' || s === 'pending_review') return 'pending';
  if (s === 'suspended') return 'rejected';
  if (s === 'approved') return 'verified';
  return null;
}

function mergeProfileAndMeta(
  row: Record<string, unknown>,
  meta?: Record<string, unknown> | null
): LecturerVerificationRecord {
  const m = meta ?? {};
  const rawStatus =
    row.lecturer_status ?? m.lecturer_status ?? row.verification_status ?? m.verification_status;
  const isVerified =
    row.is_verified_lecturer === true ||
    row.lecturer_verified === true ||
    (m.is_verified_lecturer === true && rawStatus === 'approved');
  const status = normalizeLecturerVerificationStatus(rawStatus, isVerified);
  const rawAiStatus = String(row.ai_screening_status ?? m.ai_screening_status ?? '').trim().toLowerCase();
  const aiStatus: AiScreeningStatus | null =
    rawAiStatus === 'ready_for_approval' || rawAiStatus === 'needs_review' || rawAiStatus === 'flagged'
      ? rawAiStatus
      : null;
  const rawAiSummary = row.ai_screening_summary ?? m.ai_screening_summary;
  const aiSummary = Array.isArray(rawAiSummary)
    ? rawAiSummary.map((s) => String(s)).filter(Boolean).slice(0, 3)
    : [];
  const rawScore = row.ai_screening_score ?? m.ai_screening_score;
  const aiScore = rawScore !== undefined && rawScore !== null && Number.isFinite(Number(rawScore))
    ? Math.max(0, Math.min(100, Math.round(Number(rawScore))))
    : null;

  return {
    id: String(row.id ?? ''),
    username: row.username ? String(row.username) : undefined,
    email: (row.email ?? m.email ?? null) ? String(row.email ?? m.email) : null,
    correspondence_email: (row.correspondence_email ?? m.correspondence_email ?? null)
      ? String(row.correspondence_email ?? m.correspondence_email)
      : null,
    avatar_url: (row.avatar_url ?? m.avatar_url ?? null) ? String(row.avatar_url ?? m.avatar_url) : null,
    full_name: (row.full_name ?? m.full_name ?? null) ? String(row.full_name ?? m.full_name) : null,
    phone_number: (row.phone_number ?? m.phone_number ?? null) ? String(row.phone_number ?? m.phone_number) : null,
    institution_name: (row.institution_name ?? m.institution_name ?? null)
      ? String(row.institution_name ?? m.institution_name)
      : null,
    is_self_employed: Boolean(row.is_self_employed ?? m.is_self_employed),
    department: (row.department ?? m.department ?? null) ? String(row.department ?? m.department) : null,
    program_name: (row.program_name ?? m.program_name ?? null) ? String(row.program_name ?? m.program_name) : null,
    courses_taught: normalizeCoursesTaughtTags(row.courses_taught ?? m.courses_taught ?? row.teachable_courses),
    qualifications: (row.qualifications ?? m.qualifications ?? null)
      ? String(row.qualifications ?? m.qualifications)
      : null,
    specialization: (row.specialization ?? m.specialization ?? null)
      ? String(row.specialization ?? m.specialization)
      : null,
    teaching_experience_summary: (row.teaching_experience_summary ?? m.teaching_experience_summary ?? null)
      ? String(row.teaching_experience_summary ?? m.teaching_experience_summary)
      : null,
    years_of_experience:
      row.years_of_experience !== undefined && row.years_of_experience !== null
        ? Number(row.years_of_experience)
        : m.years_of_experience !== undefined && m.years_of_experience !== null
          ? Number(m.years_of_experience)
          : null,
    bio: (row.bio ?? m.bio ?? null) ? String(row.bio ?? m.bio) : null,
    session_rate_zmw:
      row.session_rate_zmw !== undefined && row.session_rate_zmw !== null
        ? Number(row.session_rate_zmw)
        : m.session_rate_zmw !== undefined && m.session_rate_zmw !== null
          ? Number(m.session_rate_zmw)
          : null,
    session_duration_mins:
      row.session_duration_mins !== undefined && row.session_duration_mins !== null
        ? Number(row.session_duration_mins)
        : 60,
    teaching_mode: normalizeTeachingMode(row.teaching_mode ?? m.teaching_mode ?? 'online'),
    availability: normalizeAvailabilityText(row.availability ?? m.availability) || null,
    qualification_doc_url: (row.qualification_doc_url ?? m.qualification_doc_url ?? null)
      ? String(row.qualification_doc_url ?? m.qualification_doc_url)
      : null,
    qualification_doc_name: (row.qualification_doc_name ?? m.qualification_doc_name ?? null)
      ? String(row.qualification_doc_name ?? m.qualification_doc_name)
      : null,
    additional_proof_docs: Array.isArray(row.additional_proof_docs ?? m.additional_proof_docs)
      ? ((row.additional_proof_docs ?? m.additional_proof_docs) as unknown[])
          .filter((d): d is { url?: unknown; name?: unknown } => Boolean(d) && typeof d === 'object')
          .map((d) => ({
            url: typeof d.url === 'string' ? d.url.trim() : '',
            name: typeof d.name === 'string' ? d.name.trim().slice(0, 180) : 'Document',
          }))
          .filter((d) => Boolean(d.url) && isSafeProofUrl(d.url))
      : [],
    is_verified_lecturer: status === 'approved' && isVerified,
    lecturer_status: status,
    ai_screening_status: aiStatus,
    ai_screening_summary: aiSummary,
    ai_screening_score: aiScore,
    admin_note: (row.admin_note ?? m.admin_note ?? null) ? String(row.admin_note ?? m.admin_note) : null,
    rejection_reason: (row.rejection_reason ?? m.rejection_reason ?? null)
      ? String(row.rejection_reason ?? m.rejection_reason)
      : null,
    reviewed_at: (row.reviewed_at ?? m.reviewed_at ?? null) ? String(row.reviewed_at ?? m.reviewed_at) : null,
    reviewed_by: (row.reviewed_by ?? m.reviewed_by ?? null) ? String(row.reviewed_by ?? m.reviewed_by) : null,
    submitted_at: (row.lecturer_submitted_at ?? m.lecturer_submitted_at ?? null)
      ? String(row.lecturer_submitted_at ?? m.lecturer_submitted_at)
      : null,
    created_at: row.created_at ? String(row.created_at) : null,
    updated_at: (row.updated_at ?? m.updated_at ?? null) ? String(row.updated_at ?? m.updated_at) : null,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const runWorker = async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await worker(items[idx]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => runWorker())
  );
  return results;
}

function rowHasExtendedLecturerColumns(row: Record<string, unknown>): boolean {
  return (
    Object.prototype.hasOwnProperty.call(row, 'is_verified_lecturer') &&
    Object.prototype.hasOwnProperty.call(row, 'lecturer_status')
  );
}

export function createLecturerOnboardingRouter(deps: LecturerOnboardingRouteDeps): Router {
  const router = Router();

  async function supaFetch(path: string, init: RequestInit = {}) {
    const { key } = deps.getServerKey();
    return fetch(`${deps.supabaseUrl}${path}`, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(12_000),
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  }

  async function fetchAuthUserMetadata(userId: string): Promise<Record<string, unknown> | null> {
    const { key, usingServiceRole } = deps.getServerKey();
    if (!usingServiceRole || !userId || !/^[A-Za-z0-9-]+$/.test(userId)) return null;
    try {
      const [userRes, storageBackup] = await Promise.all([
        supaFetch(`/auth/v1/admin/users/${encodeURIComponent(userId)}`),
        readExtendedProfileStorageBackup(
          { supabaseUrl: deps.supabaseUrl, serverKey: key, usingServiceRole },
          userId
        ),
      ]);
      const json = userRes.ok
        ? ((await userRes.json()) as {
            user_metadata?: Record<string, unknown>;
          })
        : null;
      const metaObj = json?.user_metadata ?? null;
      const lectMeta =
        metaObj?.lecturer_verification && typeof metaObj.lecturer_verification === 'object'
          ? (metaObj.lecturer_verification as Record<string, unknown>)
          : null;

      if (metaObj && isAuthMetadataOversized(metaObj)) {
        void compactLecturerAuthMetadata({
          supabaseUrl: deps.supabaseUrl,
          serverKey: key,
          usingServiceRole,
          userId,
          existingUserMetadata: metaObj,
        });
      }

      if (!lectMeta && !storageBackup) return null;
      return {
        ...(lectMeta ?? {}),
        ...(storageBackup ?? {}),
      };
    } catch {
      return null;
    }
  }

  async function saveAuthUserMetadataFallback(
    userId: string,
    patch: Record<string, unknown>
  ): Promise<void> {
    const { key, usingServiceRole } = deps.getServerKey();
    if (!usingServiceRole || !userId || !/^[A-Za-z0-9-]+$/.test(userId)) return;
    await compactLecturerAuthMetadata({
      supabaseUrl: deps.supabaseUrl,
      serverKey: key,
      usingServiceRole,
      userId,
      extraPatch: patch,
    });
  }

  async function patchProfileSchemaSafe(
    userId: string,
    extendedPayload: Record<string, unknown>,
    corePayload: Record<string, unknown>
  ): Promise<{
    row: Record<string, unknown> | null;
    usedFallback: boolean;
    error?: string;
    httpStatus?: number;
  }> {
    const runPatch = (payload: Record<string, unknown>) =>
      supaFetch(`/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(payload),
      });

    const attempt1 = await runPatch(extendedPayload);

    if (attempt1.ok) {
      const rows = (await attempt1.json()) as Array<Record<string, unknown>>;
      return { row: Array.isArray(rows) ? rows[0] ?? null : null, usedFallback: false };
    }

    const errText = await attempt1.text();
    const isMissingCol = isMissingColumnError(attempt1.status, errText);
    const isCheckErr = isCheckConstraintError(attempt1.status, errText);

    if (!isMissingCol && !isCheckErr) {
      return {
        row: null,
        usedFallback: false,
        httpStatus: attempt1.status,
        error: errText || 'Database update failed.',
      };
    }

    // Schema hasn't run migration or has a stricter CHECK constraint — preserve full payload in Auth metadata
    await saveAuthUserMetadataFallback(userId, extendedPayload);

    const legacyStatus = toLegacyVerificationStatus(corePayload.verification_status);
    const mutableExtended = { ...extendedPayload };
    let lastStatus = attempt1.status;
    let lastError = errText || 'Core profile update failed.';

    // Iteratively strip any missing column reported by PostgREST so valid columns still persist
    for (let i = 0; i < 8; i += 1) {
      const colMatch = lastError.match(/Could not find the '([^']+)' column|column "([^"]+)"/i);
      const badCol = colMatch ? (colMatch[1] || colMatch[2]) : null;
      if (badCol && badCol in mutableExtended) {
        delete mutableExtended[badCol];
        const retry = await runPatch(mutableExtended);
        if (retry.ok) {
          const rows = (await retry.json()) as Array<Record<string, unknown>>;
          return { row: Array.isArray(rows) ? rows[0] ?? null : null, usedFallback: true };
        }
        lastStatus = retry.status;
        lastError = await retry.text();
        continue;
      }
      break;
    }

    const candidates: Array<Record<string, unknown>> = [];
    if (isCheckErr && legacyStatus) {
      candidates.push({ ...mutableExtended, verification_status: legacyStatus });
    }
    candidates.push(corePayload);
    if (legacyStatus) {
      candidates.push({ ...corePayload, verification_status: legacyStatus });
    }
    // Minimal safe subset for strict DBs
    const safeSubset: Record<string, unknown> = {};
    for (const k of ['full_name', 'phone_number', 'institution_name', 'qualifications', 'bio']) {
      if (extendedPayload[k] !== undefined && extendedPayload[k] !== null) {
        safeSubset[k] = extendedPayload[k];
      }
    }
    if (Object.keys(safeSubset).length > 0) {
      candidates.push(safeSubset);
    }

    for (const candidate of candidates) {
      const retry = await runPatch(candidate);
      if (retry.ok) {
        const rows = (await retry.json()) as Array<Record<string, unknown>>;
        return { row: Array.isArray(rows) ? rows[0] ?? null : null, usedFallback: true };
      }
      lastStatus = retry.status;
      lastError = await retry.text();
      if (!isMissingColumnError(retry.status, lastError) && !isCheckConstraintError(retry.status, lastError)) {
        continue;
      }
    }

    // Auth metadata fallback already saved the complete draft — return usedFallback cleanly instead of 500
    deps.logError('lecturers.patchProfileSchemaSafe.fallback', lastError);
    return { row: null, usedFallback: true, httpStatus: lastStatus };
  }

  async function tryWriteVerificationAudit(record: Record<string, unknown>): Promise<string | null> {
    try {
      const res = await supaFetch('/rest/v1/lecturer_verifications', {
        method: 'POST',
        headers: {
          Prefer: 'return=representation',
        },
        body: JSON.stringify(record),
      });
      if (!res.ok) {
        return null;
      }
      const rows = (await res.json().catch(() => [])) as Array<{ id?: string }>;
      return Array.isArray(rows) && rows[0]?.id ? String(rows[0].id) : null;
    } catch {
      return null;
    }
  }

  async function fetchSingleProfile(userId: string): Promise<Record<string, unknown> | null> {
    const res = await supaFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=*&limit=1`
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    return Array.isArray(rows) ? rows[0] ?? null : null;
  }

  // 1. GET own dedicated lecturer profile & verification status
  router.get('/api/lecturers/my-verification', async (req: Request, res: Response) => {
    const auth = await deps.verifyUser(req.headers.authorization);
    if (!auth.valid || !auth.userId) {
      res.status(401).json({ error: 'Sign in to view your lecturer profile.' });
      return;
    }

    try {
      const [profileRow, meta] = await Promise.all([
        fetchSingleProfile(auth.userId),
        fetchAuthUserMetadata(auth.userId),
      ]);
      if (!profileRow) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }

      const record = mergeProfileAndMeta(profileRow, meta);
      const completion = computeLecturerProfileCompletion(record);
      res.json({
        lecturerProfile: record,
        completion,
      });
    } catch (err) {
      deps.logError('lecturers.my-verification', err);
      res.status(500).json({ error: 'Unable to load lecturer verification status.' });
    }
  });

  // 1b. POST upload lecturer avatar image to Supabase Storage cleanly
  router.post('/api/lecturers/upload-avatar', async (req: Request, res: Response) => {
    const auth = await deps.verifyUser(req.headers.authorization);
    if (!auth.valid || !auth.userId) {
      res.status(401).json({ error: 'Sign in to upload a profile photo.' });
      return;
    }
    const body = (req.body ?? {}) as { dataUrl?: unknown };
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'Provide a valid PNG, JPEG, WEBP, or GIF image.' });
      return;
    }

    const { key, usingServiceRole } = deps.getServerKey();
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const publicUrl = await uploadImageDataUriToStorage({
      supabaseUrl: deps.supabaseUrl,
      serverKey: key,
      usingServiceRole,
      userId: auth.userId,
      dataUri: dataUrl,
      userAccessToken: bearer,
    });
    if (!publicUrl) {
      res.status(422).json({ error: 'Unable to store avatar image. Try pasting an https:// photo URL.' });
      return;
    }
    res.json({ url: publicUrl });
  });

  // 2. POST save incomplete draft (does NOT trigger AI pre-screening or admin queue)
  router.post('/api/lecturers/save-draft', async (req: Request, res: Response) => {
    const auth = await deps.verifyUser(req.headers.authorization);
    if (!auth.valid || !auth.userId) {
      res.status(401).json({ error: 'Sign in to save your lecturer profile draft.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.qualification_doc_url === 'string' && body.qualification_doc_url.trim()) {
      if (!isSafeProofUrl(body.qualification_doc_url)) {
        res.status(400).json({ error: 'Verification proof link must be a valid https:// URL or uploaded file path.' });
        return;
      }
    }
    if (typeof body.avatar_url === 'string' && body.avatar_url.trim()) {
      if (!isSafeHttpOrRelativeImageUrl(body.avatar_url)) {
        res.status(400).json({ error: 'Profile photo must be a valid uploaded image or https:// URL.' });
        return;
      }
    }

    try {
      const existing = await fetchSingleProfile(auth.userId);
      const existingMeta = await fetchAuthUserMetadata(auth.userId);
      if (!existing) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }

      const merged = mergeProfileAndMeta(existing, existingMeta);
      const sanitized = sanitizeDraftPayload(body);

      const teachableEntries = (sanitized.courses_taught ?? []).map((tag) => {
        const parts = tag.split(/\s+-\s+/);
        return parts.length >= 2
          ? { code: parts[0].trim(), title: parts.slice(1).join(' - ').trim() }
          : { code: tag.trim().slice(0, 20), title: tag.trim() };
      });

      const keepApproved = merged.is_verified_lecturer && merged.lecturer_status === 'approved';
      const nextStatus = keepApproved
        ? 'approved'
        : merged.lecturer_status === 'pending_review'
          ? 'pending_review'
          : 'draft';

      const corePayload: Record<string, unknown> = {
        full_name: sanitized.full_name || existing.full_name || null,
        correspondence_email: sanitized.correspondence_email || existing.correspondence_email || auth.email || null,
        phone_number: sanitized.phone_number || existing.phone_number || null,
        institution_name: sanitized.institution_name || existing.institution_name || null,
        is_self_employed: Boolean(sanitized.is_self_employed),
        program_name: sanitized.program_name || existing.program_name || null,
        qualifications: sanitized.qualifications || existing.qualifications || null,
        years_of_experience: sanitized.years_of_experience ?? existing.years_of_experience ?? null,
        teachable_courses: teachableEntries,
        session_rate_zmw: sanitized.session_rate_zmw ?? existing.session_rate_zmw ?? null,
        session_duration_mins: sanitized.session_duration_mins ?? existing.session_duration_mins ?? 60,
        qualification_doc_url: sanitized.qualification_doc_url ?? existing.qualification_doc_url ?? null,
        qualification_doc_name: sanitized.qualification_doc_name ?? existing.qualification_doc_name ?? null,
      };

      let resolvedAvatarUrl = sanitized.avatar_url || null;
      if (resolvedAvatarUrl && resolvedAvatarUrl.startsWith('data:image/')) {
        const { key, usingServiceRole } = deps.getServerKey();
        const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
        const storedAvatarUrl = await uploadImageDataUriToStorage({
          supabaseUrl: deps.supabaseUrl,
          serverKey: key,
          usingServiceRole,
          userId: auth.userId,
          dataUri: resolvedAvatarUrl,
          userAccessToken: bearer,
        });
        if (storedAvatarUrl) {
          resolvedAvatarUrl = storedAvatarUrl;
        } else if (resolvedAvatarUrl.length > 32_000) {
          resolvedAvatarUrl = null;
        }
      }

      const extendedPayload: Record<string, unknown> = {
        ...corePayload,
        avatar_url: resolvedAvatarUrl,
        department: sanitized.department || null,
        courses_taught: sanitized.courses_taught ?? [],
        specialization: sanitized.specialization || null,
        teaching_experience_summary: sanitized.teaching_experience_summary || null,
        bio: sanitized.bio || null,
        teaching_mode: sanitized.teaching_mode ? normalizeTeachingMode(sanitized.teaching_mode) : null,
        availability: sanitized.availability || null,
        additional_proof_docs: sanitized.additional_proof_docs ?? merged.additional_proof_docs ?? [],
        is_verified_lecturer: keepApproved,
        lecturer_status: nextStatus,
      };

      const result = await patchProfileSchemaSafe(auth.userId, extendedPayload, corePayload);
      if (result.error) {
        res.status(500).json({ error: 'Unable to save lecturer profile draft.' });
        return;
      }

      // Always mirror latest extended snapshot inside auth metadata fallback too if fallback was used
      const refreshedMeta = result.usedFallback ? extendedPayload : await fetchAuthUserMetadata(auth.userId);
      const record = mergeProfileAndMeta(result.row ?? { ...existing, ...corePayload }, refreshedMeta);
      const completion = computeLecturerProfileCompletion(record);

      res.json({
        saved: true,
        profile: result.row ?? { ...existing, ...corePayload },
        lecturerProfile: record,
        completion,
      });
    } catch (err) {
      deps.logError('lecturers.save-draft', err);
      res.status(500).json({ error: 'Unable to save lecturer profile draft.' });
    }
  });

  // 3. POST submit complete (100%) lecturer profile for verification + AI Pre-Screening
  router.post('/api/lecturers/submit-verification', async (req: Request, res: Response) => {
    const auth = await deps.verifyUser(req.headers.authorization);
    if (!auth.valid || !auth.userId) {
      res.status(401).json({ error: 'Sign in to submit your lecturer profile for verification.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.qualification_doc_url === 'string' && body.qualification_doc_url.trim()) {
      if (!isSafeProofUrl(body.qualification_doc_url)) {
        res.status(400).json({ error: 'Verification proof link must be a valid https:// URL or uploaded file path.' });
        return;
      }
    }
    if (typeof body.avatar_url === 'string' && body.avatar_url.trim()) {
      if (!isSafeHttpOrRelativeImageUrl(body.avatar_url)) {
        res.status(400).json({ error: 'Profile photo must be a valid uploaded image or https:// URL.' });
        return;
      }
    }

    try {
      const existing = await fetchSingleProfile(auth.userId);
      const existingMeta = await fetchAuthUserMetadata(auth.userId);
      if (!existing) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }

      const prevMerged = mergeProfileAndMeta(existing, existingMeta);
      const incoming = Object.keys(body).length > 0 ? sanitizeDraftPayload(body) : {};
      const candidate: LecturerProfileDraftInput = {
        avatar_url: incoming.avatar_url ?? prevMerged.avatar_url,
        full_name: incoming.full_name ?? prevMerged.full_name,
        email: incoming.email || auth.email || prevMerged.email,
        correspondence_email: incoming.correspondence_email || prevMerged.correspondence_email || auth.email,
        phone_number: incoming.phone_number ?? prevMerged.phone_number,
        institution_name: incoming.institution_name ?? prevMerged.institution_name,
        is_self_employed: incoming.is_self_employed ?? prevMerged.is_self_employed,
        department: incoming.department ?? prevMerged.department,
        program_name: incoming.program_name ?? prevMerged.program_name,
        courses_taught:
          incoming.courses_taught && incoming.courses_taught.length > 0
            ? incoming.courses_taught
            : prevMerged.courses_taught,
        qualifications: incoming.qualifications ?? prevMerged.qualifications,
        specialization: incoming.specialization ?? prevMerged.specialization,
        teaching_experience_summary:
          incoming.teaching_experience_summary ?? prevMerged.teaching_experience_summary,
        years_of_experience: incoming.years_of_experience ?? prevMerged.years_of_experience,
        bio: incoming.bio ?? prevMerged.bio,
        session_rate_zmw: incoming.session_rate_zmw ?? prevMerged.session_rate_zmw,
        session_duration_mins: incoming.session_duration_mins ?? prevMerged.session_duration_mins,
        teaching_mode: incoming.teaching_mode ?? prevMerged.teaching_mode,
        availability: incoming.availability ?? prevMerged.availability,
        qualification_doc_url: incoming.qualification_doc_url ?? prevMerged.qualification_doc_url,
        qualification_doc_name: incoming.qualification_doc_name ?? prevMerged.qualification_doc_name,
        additional_proof_docs:
          incoming.additional_proof_docs ?? prevMerged.additional_proof_docs ?? [],
      };

      // STRICT 100% COMPLETION GATE (server-side enforcement)
      const completion = computeLecturerProfileCompletion(candidate);
      if (!completion.canSubmit) {
        res.status(400).json({
          error: `Complete all required Lecturer Profile fields before submitting (${completion.percent}% complete).`,
          missingFields: completion.missingFields,
          missingLabels: completion.missingLabels,
          completion,
        });
        return;
      }

      // Check duplicate lecturer profiles by phone or name
      let duplicateMatchFound = false;
      let duplicateReason: string | null = null;
      try {
        const dupRes = await supaFetch(
          `/rest/v1/profiles?role=eq.lecturer&id=neq.${encodeURIComponent(auth.userId)}&select=id,full_name,phone_number,correspondence_email&limit=200`
        );
        if (dupRes.ok) {
          const others = (await dupRes.json()) as Array<{
            id?: string;
            full_name?: string | null;
            phone_number?: string | null;
            correspondence_email?: string | null;
          }>;
          const myPhoneDigits = String(candidate.phone_number ?? '').replace(/\D+/g, '');
          const myName = String(candidate.full_name ?? '').trim().toLowerCase();
          const myEmail = String(candidate.correspondence_email ?? '').trim().toLowerCase();
          for (const other of others) {
            const otherPhone = String(other.phone_number ?? '').replace(/\D+/g, '');
            const otherName = String(other.full_name ?? '').trim().toLowerCase();
            const otherEmail = String(other.correspondence_email ?? '').trim().toLowerCase();
            if (myEmail && otherEmail && myEmail === otherEmail) {
              duplicateMatchFound = true;
              duplicateReason = 'Matches email of another lecturer profile.';
              break;
            }
            if (myPhoneDigits.length >= 9 && otherPhone === myPhoneDigits) {
              duplicateMatchFound = true;
              duplicateReason = 'Matches phone number of another lecturer profile.';
              break;
            }
            if (myName.length >= 6 && otherName === myName) {
              duplicateMatchFound = true;
              duplicateReason = 'Matches full name of another lecturer profile.';
              break;
            }
          }
        }
      } catch {
        // Non-fatal duplicate check
      }

      // Run AI Pre-Screening (never auto-flips is_verified_lecturer!)
      const aiKeys = deps.getAiKeys();
      const screening = await runLecturerAiPreScreening(candidate, {
        duplicateMatchFound,
        duplicateReason,
        groqKey: aiKeys.groqKey,
        geminiKey: aiKeys.geminiKey,
        groqModel: aiKeys.groqModel,
        geminiModel: aiKeys.geminiModel,
      });

      const submittedAt = new Date().toISOString();
      const teachableEntries = (candidate.courses_taught ?? []).map((tag) => {
        const parts = tag.split(/\s+-\s+/);
        return parts.length >= 2
          ? { code: parts[0].trim(), title: parts.slice(1).join(' - ').trim() }
          : { code: tag.trim().slice(0, 20), title: tag.trim() };
      });

      // SECURITY: Always force unverified pending_review on submission — human admin approval required.
      const corePayload: Record<string, unknown> = {
        role: 'lecturer',
        full_name: candidate.full_name,
        correspondence_email: candidate.correspondence_email || auth.email || null,
        phone_number: candidate.phone_number,
        institution_name: candidate.institution_name,
        is_self_employed: Boolean(candidate.is_self_employed),
        program_name: candidate.program_name,
        qualifications: candidate.qualifications,
        years_of_experience: candidate.years_of_experience ?? null,
        teachable_courses: teachableEntries,
        session_rate_zmw: candidate.session_rate_zmw,
        session_duration_mins: candidate.session_duration_mins ?? 60,
        qualification_doc_url: candidate.qualification_doc_url || null,
        qualification_doc_name: candidate.qualification_doc_name || null,
        lecturer_verified: false,
        verification_status: 'pending_review',
        onboarding_completed: true,
      };

      let resolvedSubmitAvatar = candidate.avatar_url || null;
      if (resolvedSubmitAvatar && resolvedSubmitAvatar.startsWith('data:image/')) {
        const { key, usingServiceRole } = deps.getServerKey();
        const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
        const storedAvatarUrl = await uploadImageDataUriToStorage({
          supabaseUrl: deps.supabaseUrl,
          serverKey: key,
          usingServiceRole,
          userId: auth.userId,
          dataUri: resolvedSubmitAvatar,
          userAccessToken: bearer,
        });
        if (storedAvatarUrl) {
          resolvedSubmitAvatar = storedAvatarUrl;
        } else if (resolvedSubmitAvatar.length > 32_000) {
          resolvedSubmitAvatar = null;
        }
      }

      const extendedPayload: Record<string, unknown> = {
        ...corePayload,
        avatar_url: resolvedSubmitAvatar,
        department: candidate.department,
        courses_taught: candidate.courses_taught ?? [],
        specialization: candidate.specialization,
        teaching_experience_summary: candidate.teaching_experience_summary,
        bio: candidate.bio,
        teaching_mode: normalizeTeachingMode(candidate.teaching_mode),
        availability: candidate.availability,
        additional_proof_docs: candidate.additional_proof_docs ?? [],
        is_verified_lecturer: false,
        lecturer_status: 'pending_review',
        lecturer_submitted_at: submittedAt,
        ai_screening_status: screening.ai_screening_status,
        ai_screening_summary: screening.ai_screening_summary,
        ai_screening_score: screening.ai_screening_score,
        rejection_reason: null,
      };

      const patchResult = await patchProfileSchemaSafe(auth.userId, extendedPayload, corePayload);
      if (patchResult.error) {
        res.status(500).json({ error: 'Unable to submit lecturer profile for verification.' });
        return;
      }

      // Mirror fallback metadata even when DB columns exist so both stay synchronized
      if (patchResult.usedFallback) {
        await saveAuthUserMetadataFallback(auth.userId, extendedPayload);
      }

      await tryWriteVerificationAudit({
        lecturer_id: auth.userId,
        status: 'pending_review',
        snapshot_json: candidate,
        ai_screening_status: screening.ai_screening_status,
        ai_screening_summary: screening.ai_screening_summary,
        ai_screening_score: screening.ai_screening_score,
        submitted_at: submittedAt,
      });

      const finalMeta = patchResult.usedFallback ? extendedPayload : await fetchAuthUserMetadata(auth.userId);
      const record = mergeProfileAndMeta(patchResult.row ?? { ...existing, ...corePayload }, finalMeta);

      res.json({
        submitted: true,
        profile: patchResult.row ?? { ...existing, ...corePayload },
        lecturerProfile: record,
        completion,
        screening,
      });
    } catch (err) {
      deps.logError('lecturers.submit-verification', err);
      res.status(500).json({ error: 'Unable to submit lecturer profile right now.' });
    }
  });

  // 3b. GET /api/admin/lecturers — Full Admin Directory with status filter, search, and KPIs
  router.get('/api/admin/lecturers', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const rawStatus = String(req.query.status ?? 'approved').trim().toLowerCase();
    const statusFilter: 'approved' | 'pending' | 'rejected' | 'all' =
      rawStatus === 'pending' || rawStatus === 'pending_review'
        ? 'pending'
        : rawStatus === 'rejected' || rawStatus === 'suspended'
          ? 'rejected'
          : rawStatus === 'all'
            ? 'all'
            : 'approved';
    const searchQuery = String(req.query.search ?? '').trim().toLowerCase();

    try {
      // Service-role query fetches all lecturer profiles plus any user who started lecturer onboarding
      const profilesRes = await supaFetch(
        '/rest/v1/profiles?role=eq.lecturer&select=*&order=created_at.desc&limit=500'
      );
      if (!profilesRes.ok) {
        const errText = await profilesRes.text();
        deps.logError('admin.lecturers.directory', errText);
        res.status(profilesRes.status).json({ error: 'Unable to fetch lecturers directory.' });
        return;
      }

      const rows = (await profilesRes.json()) as Array<Record<string, unknown>>;
      const hydrated = await mapWithConcurrency(rows, 8, async (row) => {
        const meta = rowHasExtendedLecturerColumns(row)
          ? null
          : await fetchAuthUserMetadata(String(row.id ?? ''));
        return { row, merged: mergeProfileAndMeta(row, meta) };
      });

      const allRecords: LecturerVerificationRecord[] = [];
      let totalApproved = 0;
      let totalPending = 0;
      let totalRejectedOrSuspended = 0;
      let approvedRateSum = 0;
      let approvedRateCount = 0;

      for (const { row, merged } of hydrated) {
        const completion = computeLecturerProfileCompletion(merged);
        const enriched: LecturerVerificationRecord = {
          ...merged,
          profile_completion_pct: completion.percent,
        };

        const isSuspended = Boolean(row.is_suspended) || enriched.lecturer_status === 'suspended';
        const isApproved = !isSuspended && enriched.is_verified_lecturer && enriched.lecturer_status === 'approved';
        const isRejectedOrSuspended = isSuspended || enriched.lecturer_status === 'rejected';
        const isPending =
          !isApproved &&
          !isRejectedOrSuspended &&
          (enriched.lecturer_status === 'pending_review' ||
            String(row.verification_status ?? '').toLowerCase() === 'pending_review' ||
            String(row.verification_status ?? '').toLowerCase() === 'pending') &&
          (completion.canSubmit || Boolean(row.verification_status));

        if (isApproved) {
          totalApproved += 1;
          if (enriched.session_rate_zmw && enriched.session_rate_zmw > 0) {
            approvedRateSum += enriched.session_rate_zmw;
            approvedRateCount += 1;
          }
        } else if (isPending) {
          totalPending += 1;
        } else if (isRejectedOrSuspended) {
          totalRejectedOrSuspended += 1;
        }

        if (statusFilter === 'approved' && !isApproved) continue;
        if (statusFilter === 'pending' && !isPending) continue;
        if (statusFilter === 'rejected' && !isRejectedOrSuspended) continue;

        if (searchQuery) {
          const hay = [
            enriched.full_name ?? '',
            enriched.username ?? '',
            enriched.email ?? '',
            enriched.correspondence_email ?? '',
            enriched.phone_number ?? '',
            enriched.institution_name ?? '',
            enriched.department ?? '',
            enriched.program_name ?? '',
            enriched.specialization ?? '',
            ...enriched.courses_taught,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(searchQuery)) continue;
        }

        allRecords.push(enriched);
      }

      allRecords.sort((a, b) => {
        const ta = a.reviewed_at || a.submitted_at || a.created_at ? Date.parse(a.reviewed_at || a.submitted_at || a.created_at || '') : 0;
        const tb = b.reviewed_at || b.submitted_at || b.created_at ? Date.parse(b.reviewed_at || b.submitted_at || b.created_at || '') : 0;
        return tb - ta;
      });

      res.json({
        lecturers: allRecords,
        count: allRecords.length,
        status: statusFilter,
        summary: {
          totalApproved,
          totalPending,
          totalRejectedOrSuspended,
          avgHourlyRateZmw:
            approvedRateCount > 0 ? Math.round((approvedRateSum / approvedRateCount) * 100) / 100 : 0,
        },
        usingServiceRole: deps.getServerKey().usingServiceRole,
      });
    } catch (err) {
      deps.logError('admin.lecturers.directory', err);
      res.status(500).json({ error: 'Unable to load lecturers directory.' });
    }
  });

  // 4. GET /api/admin/lecturers/pending — Admin-only pending review queue
  router.get('/api/admin/lecturers/pending', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    try {
      const profilesRes = await supaFetch(
        '/rest/v1/profiles?role=eq.lecturer&select=*&order=created_at.desc&limit=500'
      );
      if (!profilesRes.ok) {
        const errText = await profilesRes.text();
        deps.logError('admin.lecturers.pending', errText);
        res.status(profilesRes.status).json({ error: 'Unable to fetch pending lecturers.' });
        return;
      }

      const rows = (await profilesRes.json()) as Array<Record<string, unknown>>;
      const hydrated = await mapWithConcurrency(rows, 8, async (row) => {
        const meta = rowHasExtendedLecturerColumns(row)
          ? null
          : await fetchAuthUserMetadata(String(row.id ?? ''));
        return { row, merged: mergeProfileAndMeta(row, meta) };
      });
      const pending: LecturerVerificationRecord[] = [];

      for (const { row, merged } of hydrated) {
        // Skip approved or rejected
        if (merged.is_verified_lecturer && merged.lecturer_status === 'approved') continue;
        if (merged.lecturer_status === 'rejected') continue;

        // Only show submitted complete applications (pending_review) or legacy pending rows
        const isPendingStatus =
          merged.lecturer_status === 'pending_review' ||
          String(row.verification_status ?? '').toLowerCase() === 'pending_review' ||
          String(row.verification_status ?? '').toLowerCase() === 'pending';

        if (!isPendingStatus) continue;

        // Enforce completeness gate on newly submitted profiles unless legacy row had no lecturer_status
        const completion = computeLecturerProfileCompletion(merged);
        if (!completion.canSubmit && !row.verification_status) continue;
        if (!completion.canSubmit && merged.lecturer_status === 'draft') continue;

        pending.push(merged);
      }

      // Sort: flagged/needs_review/ready_for_approval cleanly, newest submissions first
      pending.sort((a, b) => {
        const ta = a.submitted_at ? Date.parse(a.submitted_at) : 0;
        const tb = b.submitted_at ? Date.parse(b.submitted_at) : 0;
        return tb - ta;
      });

      res.json({
        pendingLecturers: pending,
        count: pending.length,
        usingServiceRole: deps.getServerKey().usingServiceRole,
      });
    } catch (err) {
      deps.logError('admin.lecturers.pending', err);
      res.status(500).json({ error: 'Unable to load pending lecturer applications.' });
    }
  });

  // 5. POST /api/admin/lecturers/:id/review — One-click Approve / Request Info / Reject
  router.post('/api/admin/lecturers/:id/review', async (req: Request, res: Response) => {
    const auth = await deps.verifyAdmin(req.headers.authorization);
    if (!auth.valid) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }

    const lecturerId = String(req.params.id || '').trim();
    if (!lecturerId || !/^[A-Za-z0-9-]+$/.test(lecturerId)) {
      res.status(400).json({ error: 'Invalid lecturer ID.' });
      return;
    }

    const body = (req.body ?? {}) as {
      action?: string;
      note?: string;
      reason?: string;
    };
    const rawAction = String(body.action ?? '').trim().toLowerCase();
    const action =
      rawAction === 'approve'
        ? 'approve'
        : rawAction === 'request_info' || rawAction === 'changes_requested'
          ? 'request_info'
          : rawAction === 'suspend' || rawAction === 'revoke'
            ? 'suspend'
            : rawAction === 'reject'
              ? 'reject'
              : null;

    if (!action) {
      res.status(400).json({ error: 'Action must be "approve", "request_info", "suspend", or "reject".' });
      return;
    }

    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 800) : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 800) : '';
    if (action === 'reject' && reason.length < 3) {
      res.status(400).json({ error: 'Provide a clear reason when rejecting a lecturer application.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const reviewer = auth.username || 'admin';

    const corePayload: Record<string, unknown> =
      action === 'approve'
        ? {
            lecturer_verified: true,
            verification_status: 'approved',
            is_suspended: false,
            onboarding_completed: true,
          }
        : action === 'request_info'
          ? {
              lecturer_verified: false,
              verification_status: 'changes_requested',
            }
          : action === 'suspend'
            ? {
                lecturer_verified: false,
                verification_status: 'suspended',
                is_suspended: false,
              }
            : {
                lecturer_verified: false,
                verification_status: 'rejected',
              };

    const extendedPayload: Record<string, unknown> =
      action === 'approve'
        ? {
            ...corePayload,
            is_verified_lecturer: true,
            lecturer_status: 'approved',
            admin_note: null,
            rejection_reason: null,
            reviewed_at: nowIso,
            reviewed_by: reviewer,
          }
        : action === 'request_info'
          ? {
              ...corePayload,
              is_verified_lecturer: false,
              lecturer_status: 'changes_requested',
              admin_note: note || 'Please update your profile details or upload clearer verification proof.',
              rejection_reason: null,
              reviewed_at: nowIso,
              reviewed_by: reviewer,
            }
          : action === 'suspend'
            ? {
                ...corePayload,
                is_verified_lecturer: false,
                lecturer_status: 'suspended',
                admin_note: reason || note || 'Verification revoked by administrator.',
                rejection_reason: reason || note || 'Verification revoked by administrator.',
                reviewed_at: nowIso,
                reviewed_by: reviewer,
              }
            : {
                ...corePayload,
                is_verified_lecturer: false,
                lecturer_status: 'rejected',
                rejection_reason: reason,
                reviewed_at: nowIso,
                reviewed_by: reviewer,
              };

    try {
      const { usingServiceRole } = deps.getServerKey();
      const result = await patchProfileSchemaSafe(lecturerId, extendedPayload, corePayload);
      if (result.error) {
        deps.logError('admin.lecturers.review.patch', {
          lecturerId,
          action,
          status: result.httpStatus ?? 500,
          usingServiceRole,
          error: result.error,
        });
        const cleanMsg = extractPgErrorMessage(result.error);
        if (isRlsOrPermissionError(result.httpStatus ?? 500, result.error) || !usingServiceRole) {
          res.status(result.httpStatus === 401 || result.httpStatus === 403 ? result.httpStatus : 403).json({
            error: `Unable to update lecturer review status: server lacks permission (${usingServiceRole ? cleanMsg : 'SUPABASE_SERVICE_ROLE_KEY is not configured'}).`,
          });
          return;
        }
        res.status(500).json({
          error: `Unable to update lecturer review status: ${cleanMsg}`,
        });
        return;
      }
      if (!result.row) {
        res.status(usingServiceRole ? 404 : 403).json({
          error: usingServiceRole
            ? 'Lecturer profile not found.'
            : 'Unable to update lecturer review status: SUPABASE_SERVICE_ROLE_KEY is not configured, so row-level security blocked the update.',
        });
        return;
      }
      if (result.usedFallback) {
        await saveAuthUserMetadataFallback(lecturerId, extendedPayload);
      }

      const verificationId = await tryWriteVerificationAudit({
        lecturer_id: lecturerId,
        status: extendedPayload.lecturer_status,
        admin_note: extendedPayload.admin_note ?? null,
        rejection_reason: extendedPayload.rejection_reason ?? null,
        reviewed_by: reviewer,
        reviewed_at: nowIso,
      });

      const meta = result.usedFallback ? extendedPayload : await fetchAuthUserMetadata(lecturerId);
      const record = mergeProfileAndMeta(result.row, meta);

      if (action === 'approve' || action === 'reject') {
        const emailStatus = action === 'approve' ? 'approved' : 'rejected';
        void sendLecturerVerificationStatusEmail({
          verificationId: verificationId || `${lecturerId}-${nowIso.slice(0, 10)}`,
          lecturerId,
          status: emailStatus,
          recipientEmail: record.correspondence_email || record.email || null,
          recipientName: record.full_name || record.username || null,
          reasonOrNote: action === 'reject' ? reason : null,
        }).catch(() => undefined);
      }

      res.json({
        profile: result.row,
        lecturerProfile: record,
      });
    } catch (err) {
      deps.logError('admin.lecturers.review', err);
      res.status(500).json({ error: 'Unable to process lecturer review.' });
    }
  });

  return router;
}

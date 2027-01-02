export type LecturerTeachingMode = 'online' | 'in_person' | 'both';

export type LecturerVerificationStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'changes_requested'
  | 'rejected'
  | 'suspended';

export type AiScreeningStatus = 'ready_for_approval' | 'needs_review' | 'flagged';

export const LECTURER_TEACHING_MODES: ReadonlyArray<{
  value: LecturerTeachingMode;
  label: string;
}> = [
  { value: 'online', label: 'Online' },
  { value: 'in_person', label: 'In-Person' },
  { value: 'both', label: 'Both (Online & In-Person)' },
];

export const LECTURER_BIO_MIN_CHARS = 100;
export const MAX_LECTURER_PROOF_BYTES = 75 * 1024 * 1024; // 75 MB limit
export const MAX_LECTURER_AVATAR_BYTES = 15 * 1024 * 1024; // 15 MB avatar image limit

export interface LecturerProofDocument {
  url: string;
  name: string;
}

export interface LecturerProfileDraftInput {
  avatar_url?: string | null;
  full_name?: string | null;
  email?: string | null;
  correspondence_email?: string | null;
  phone_number?: string | null;
  institution_name?: string | null;
  is_self_employed?: boolean | null;
  department?: string | null;
  program_name?: string | null;
  courses_taught?: string[] | null;
  qualifications?: string | null;
  specialization?: string | null;
  teaching_experience_summary?: string | null;
  years_of_experience?: number | string | null;
  bio?: string | null;
  session_rate_zmw?: number | string | null;
  session_duration_mins?: number | string | null;
  teaching_mode?: string | null;
  availability?: string | null;
  qualification_doc_url?: string | null;
  qualification_doc_name?: string | null;
  additional_proof_docs?: LecturerProofDocument[] | null;
}

export interface LecturerCompletionCheckItem {
  key: string;
  label: string;
  completed: boolean;
  hint?: string;
}

export interface LecturerCompletionReport {
  percent: number;
  completedCount: number;
  totalRequired: number;
  canSubmit: boolean;
  missingFields: string[];
  missingLabels: string[];
  checklist: LecturerCompletionCheckItem[];
  recommendedProofAdded: boolean;
}

export interface AiScreeningResult {
  ai_screening_status: AiScreeningStatus;
  ai_screening_summary: string[];
  ai_screening_score: number;
  screened_at: string;
}

export interface LecturerVerificationRecord {
  id: string;
  username?: string;
  email?: string | null;
  correspondence_email?: string | null;
  avatar_url?: string | null;
  full_name?: string | null;
  phone_number?: string | null;
  institution_name?: string | null;
  is_self_employed?: boolean | null;
  department?: string | null;
  program_name?: string | null;
  courses_taught: string[];
  qualifications?: string | null;
  specialization?: string | null;
  teaching_experience_summary?: string | null;
  years_of_experience?: number | null;
  bio?: string | null;
  session_rate_zmw?: number | null;
  session_duration_mins?: number | null;
  teaching_mode: LecturerTeachingMode;
  availability?: string | null;
  qualification_doc_url?: string | null;
  qualification_doc_name?: string | null;
  additional_proof_docs?: LecturerProofDocument[];
  is_verified_lecturer: boolean;
  lecturer_status: LecturerVerificationStatus;
  ai_screening_status: AiScreeningStatus | null;
  ai_screening_summary: string[];
  ai_screening_score: number | null;
  admin_note?: string | null;
  rejection_reason?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  submitted_at?: string | null;
  profile_completion_pct?: number;
  created_at?: string | null;
  updated_at?: string | null;
}

export function isSafeHttpOrRelativeImageUrl(raw: string | null | undefined): boolean {
  const val = String(raw ?? '').trim();
  if (!val) return false;
  if (/^javascript:/i.test(val) || /^vbscript:/i.test(val)) return false;
  if (val.startsWith('data:image/')) {
    return /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(val);
  }
  if (val.startsWith('/')) return !val.startsWith('//');
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeProofUrl(raw: string | null | undefined): boolean {
  const val = String(raw ?? '').trim();
  if (!val) return false;
  if (/^javascript:/i.test(val) || /^vbscript:/i.test(val) || /^data:/i.test(val)) return false;
  // Allow Supabase bucket object path (no protocol) or https/http URL
  if (!val.includes('://')) {
    return /^[A-Za-z0-9/_\-. ]+$/.test(val) && !val.includes('..');
  }
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function toSafeText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '[object Object]') return '';
    return raw;
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  if (Array.isArray(raw)) {
    return raw
      .map((item) => toSafeText(item).trim())
      .filter(Boolean)
      .join(', ');
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const k of ['text', 'summary', 'label', 'schedule', 'notes', 'value']) {
      if (typeof obj[k] === 'string' && obj[k].trim()) {
        return obj[k].trim();
      }
    }
    const entries = Object.entries(obj)
      .map(([k, v]) => {
        const val = toSafeText(v).trim();
        return val ? `${k}: ${val}` : '';
      })
      .filter(Boolean);
    return entries.join('; ');
  }
  return '';
}

export function normalizeAvailabilityText(raw: unknown): string {
  const text = toSafeText(raw).trim();
  if (!text || text === '{}' || text === '[]' || text === '[object Object]') return '';
  return text;
}

export function normalizeTeachingMode(raw: unknown): LecturerTeachingMode {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'in_person' || val === 'in-person') return 'in_person';
  if (val === 'both' || val === 'hybrid') return 'both';
  return 'online';
}

export function formatTeachingModeLabel(raw: unknown): string {
  const mode = normalizeTeachingMode(raw);
  if (mode === 'in_person') return 'In-Person';
  if (mode === 'both') return 'Online & In-Person';
  return 'Online';
}

export function normalizeCoursesTaughtTags(raw: unknown): string[] {
  const collected: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        const cleaned = item.trim();
        if (cleaned) collected.push(cleaned);
      } else if (item && typeof item === 'object') {
        const obj = item as { code?: unknown; title?: unknown };
        const code = String(obj.code ?? '').trim();
        const title = String(obj.title ?? '').trim();
        if (code && title) collected.push(`${code} - ${title}`);
        else if (code) collected.push(code);
        else if (title) collected.push(title);
      }
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return normalizeCoursesTaughtTags(parsed);
    } catch {
      raw
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((s) => collected.push(s));
    }
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const tag of collected) {
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(tag.slice(0, 80));
    }
    if (deduped.length >= 25) break;
  }
  return deduped;
}

export function normalizeLecturerVerificationStatus(
  rawStatus: unknown,
  isVerified?: boolean | null
): LecturerVerificationStatus {
  const val = String(rawStatus ?? '').trim().toLowerCase();
  if (val === 'suspended' || val === 'revoked') return 'suspended';
  if (val === 'rejected') return 'rejected';
  if (val === 'changes_requested') return 'changes_requested';
  if (val === 'pending_review' || val === 'pending') return 'pending_review';
  if (val === 'approved' || (isVerified === true && !val)) return 'approved';
  if (isVerified === true) return 'approved';
  return 'draft';
}

export function formatLecturerStatusLabel(status: LecturerVerificationStatus): string {
  switch (status) {
    case 'approved':
      return 'Verified Lecturer';
    case 'pending_review':
      return 'Pending Review';
    case 'changes_requested':
      return 'Changes Requested';
    case 'rejected':
      return 'Rejected';
    case 'suspended':
      return 'Suspended';
    default:
      return 'Draft (Incomplete)';
  }
}

export function buildWhatsAppHref(phone: string | null | undefined, message?: string): string | null {
  const digits = String(phone ?? '').replace(/\D+/g, '');
  if (digits.length < 7) return null;
  const normalized = digits.startsWith('0') && digits.length === 10
    ? `260${digits.slice(1)}`
    : digits;
  const base = `https://wa.me/${normalized}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export function formatAiScreeningLabel(status: AiScreeningStatus | null | undefined): string {
  switch (status) {
    case 'ready_for_approval':
      return 'Ready for Approval';
    case 'flagged':
      return 'Flagged';
    case 'needs_review':
      return 'Needs Review';
    default:
      return 'Not Screened';
  }
}

export function isStrictlyValidTeachingMode(raw: unknown): boolean {
  const val = String(raw ?? '').trim().toLowerCase();
  return val === 'online' || val === 'in_person' || val === 'both';
}

export function computeLecturerProfileCompletion(
  input: LecturerProfileDraftInput
): LecturerCompletionReport {
  const fullName = toSafeText(input.full_name).trim();
  const phoneDigits = toSafeText(input.phone_number).replace(/\D+/g, '');
  const institutionName = input.is_self_employed
    ? 'Self-Employed'
    : toSafeText(input.institution_name).trim();
  const department = toSafeText(input.department).trim();
  const programName = toSafeText(input.program_name).trim();
  const courses = normalizeCoursesTaughtTags(input.courses_taught);
  const qualifications = toSafeText(input.qualifications).trim();
  const specialization = toSafeText(input.specialization).trim();
  const experienceSummary = toSafeText(input.teaching_experience_summary).trim();
  const bio = toSafeText(input.bio).trim();
  const rawRate = input.session_rate_zmw;
  const hasRateInput = rawRate !== null && rawRate !== undefined && String(rawRate).trim() !== '';
  const rateNum = Number(rawRate ?? NaN);
  const hasValidRate = hasRateInput && Number.isFinite(rateNum) && rateNum >= 0 && rateNum <= 500;
  const hasValidMode = isStrictlyValidTeachingMode(input.teaching_mode);
  const availability = normalizeAvailabilityText(input.availability);
  const hasValidAvatar = isSafeHttpOrRelativeImageUrl(input.avatar_url);
  const hasValidProof = isSafeProofUrl(input.qualification_doc_url);

  const checklist: LecturerCompletionCheckItem[] = [
    {
      key: 'avatar_url',
      label: 'Profile photo',
      completed: hasValidAvatar,
      hint: 'Upload a clear headshot or paste a valid https:// photo URL.',
    },
    {
      key: 'full_name',
      label: 'Full name',
      completed: fullName.length >= 2,
    },
    {
      key: 'phone_number',
      label: 'Contact phone number',
      completed: phoneDigits.length >= 7,
      hint: 'Include at least 7 digits (e.g. +260 97...).',
    },
    {
      key: 'institution_name',
      label: 'Institution',
      completed: institutionName.length >= 2,
      hint: 'Select UNILUS, UNZA, CBU, ZCAS, or enter your institution.',
    },
    {
      key: 'department',
      label: 'Department / Faculty',
      completed: department.length >= 2,
    },
    {
      key: 'program_name',
      label: 'Academic program',
      completed: programName.length >= 2,
      hint: 'e.g. Medicine, Law, Economics, Computer Science.',
    },
    {
      key: 'courses_taught',
      label: 'Courses taught (at least 1 tag)',
      completed: courses.length >= 1,
    },
    {
      key: 'qualifications',
      label: 'Academic qualifications',
      completed: qualifications.length >= 2,
      hint: 'e.g. PhD, MSc Economics, LLB, ZICA.',
    },
    {
      key: 'specialization',
      label: 'Specialization',
      completed: specialization.length >= 3,
    },
    {
      key: 'teaching_experience_summary',
      label: 'Teaching experience summary',
      completed: experienceSummary.length >= 20,
      hint: 'Summarize years taught, modules delivered, or mentoring background (20+ chars).',
    },
    {
      key: 'bio',
      label: `Full bio (${LECTURER_BIO_MIN_CHARS}+ characters)`,
      completed: bio.length >= LECTURER_BIO_MIN_CHARS,
      hint: `${bio.length}/${LECTURER_BIO_MIN_CHARS} characters completed.`,
    },
    {
      key: 'session_rate_zmw',
      label: 'Hourly / session rate (ZMW 0–500)',
      completed: hasValidRate,
      hint: 'Enter ZMW 0 (free) up to ZMW 500.',
    },
    {
      key: 'teaching_mode',
      label: 'Teaching mode',
      completed: hasValidMode,
      hint: 'Choose Online, In-Person, or Both.',
    },
    {
      key: 'availability',
      label: 'Weekly availability',
      completed: availability.length >= 5,
      hint: 'e.g. Mon–Thu 17:00–20:00, Sat 09:00–13:00 CAT.',
    },
  ];

  const completedCount = checklist.filter((item) => item.completed).length;
  const totalRequired = checklist.length;
  const percent = Math.round((completedCount / totalRequired) * 100);
  const missingItems = checklist.filter((item) => !item.completed);

  return {
    percent,
    completedCount,
    totalRequired,
    canSubmit: missingItems.length === 0,
    missingFields: missingItems.map((item) => item.key),
    missingLabels: missingItems.map((item) => item.label),
    checklist,
    recommendedProofAdded: hasValidProof,
  };
}

export function validateProofUploadFile(file: { name: string; size: number; type?: string }): string | null {
  if (!file || (!file.name && !file.type)) return 'Select a verification file to upload.';
  if (file.size <= 0) return 'Selected file appears empty.';
  if (file.size > MAX_LECTURER_PROOF_BYTES) {
    return 'Verification proof file must be under 50 MB.';
  }
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase().trim();
  const allowedExt = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif', '.doc', '.docx'];
  const allowedMime = new Set([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/heic',
    'image/heif',
    'image/heic-sequence',
    'image/heif-sequence',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ]);
  if (!allowedExt.some((ext) => lower.endsWith(ext)) && !allowedMime.has(mime)) {
    return 'Upload a PDF, image (PNG/JPG/HEIC/WEBP), or Word document (DOC/DOCX).';
  }
  return null;
}

export function validateAvatarUploadFile(file: { name: string; size: number; type?: string }): string | null {
  if (!file || (!file.name && !file.type)) return 'Select an image file for your profile photo.';
  if (file.size <= 0) return 'Selected image appears empty.';
  if (file.size > MAX_LECTURER_AVATAR_BYTES) {
    return 'Profile photo must be under 5 MB.';
  }
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase().trim();
  const allowedExt = ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'];
  const allowedMime = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/heic',
    'image/heif',
    'image/heic-sequence',
    'image/heif-sequence',
  ]);
  if (!allowedExt.some((ext) => lower.endsWith(ext)) && !allowedMime.has(mime)) {
    return 'Profile photo must be a PNG, JPG, HEIC, or WEBP image.';
  }
  return null;
}

const GENERIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'icloud.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
]);

const ACADEMIC_DOMAIN_HINTS = [
  '.ac.zm',
  '.edu.zm',
  '.edu',
  '.ac.za',
  '.ac.uk',
  'unza.zm',
  'cbu.ac.zm',
  'unilus.ac.zm',
  'zcas.ac.zm',
  'zcasu.edu.zm',
];

const SPAM_PATTERNS = [
  /\b(crypto|forex|casino|betting|guaranteed money|whatsapp me now|telegram|buy followers|click here)\b/i,
  /(.)\1{6,}/,
  /(https?:\/\/\S+){3,}/i,
];

export function buildDeterministicAiScreening(
  input: LecturerProfileDraftInput,
  options?: { duplicateMatchFound?: boolean; duplicateReason?: string | null }
): AiScreeningResult {
  const email = String(input.correspondence_email || input.email || '').trim().toLowerCase();
  const domain = email.includes('@') ? email.split('@')[1] || '' : '';
  const isAcademicEmail =
    Boolean(domain) && ACADEMIC_DOMAIN_HINTS.some((hint) => domain.endsWith(hint));
  const isGenericEmail = Boolean(domain) && GENERIC_EMAIL_DOMAINS.has(domain);

  const quals = String(input.qualifications ?? '').trim();
  const spec = String(input.specialization ?? '').trim();
  const bio = String(input.bio ?? '').trim();
  const exp = String(input.teaching_experience_summary ?? '').trim();
  const courses = normalizeCoursesTaughtTags(input.courses_taught);
  const hasProof = isSafeProofUrl(input.qualification_doc_url);
  const combinedText = `${quals} ${spec} ${bio} ${exp} ${courses.join(' ')}`;

  const hasSpam = SPAM_PATTERNS.some((p) => p.test(combinedText));
  const looksLowEffort =
    /^(test|n\/a|none|asdf|lorem ipsum)/i.test(quals) ||
    /^(test|n\/a|none|asdf|lorem ipsum)/i.test(bio) ||
    new Set(bio.toLowerCase().split(/\s+/).filter(Boolean)).size < 12;

  const hasDegreeKeyword = /\b(phd|doctor|msc|m\.sc|ma\b|m\.a|mba|med|m\.ed|llb|llm|bsc|b\.sc|bachelor|degree|diploma|acca|cpa|zica|fellow|lecturer|professor|tutor|certified)\b/i.test(
    quals
  );

  // Check rough alignment between qualification/specialization/bio and course tags
  const qualTokens = new Set(
    `${quals} ${spec} ${input.program_name ?? ''} ${input.department ?? ''}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4)
  );
  const courseMatchesContext = courses.some((tag) => {
    const tokens = tag
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4);
    return tokens.some((tok) => qualTokens.has(tok));
  });

  let score = 60;
  const bullets: string[] = [];

  if (options?.duplicateMatchFound) {
    score -= 35;
    bullets.push(
      `Flag: ${options.duplicateReason || 'Potential duplicate profile detected matching an existing lecturer account.'}`
    );
  }

  if (hasSpam) {
    score -= 40;
    bullets.push('Flag: Profile copy contains promotional, spammy, or repetitive patterns requiring manual scrutiny.');
  } else if (looksLowEffort) {
    score -= 25;
    bullets.push('Caution: Qualifications or bio read as placeholder/low-detail text.');
  } else if (hasDegreeKeyword && bio.length >= 140 && courses.length >= 1) {
    score += 18;
    bullets.push(
      `Strong completeness: verified credentials language, ${courses.length} course tag${courses.length === 1 ? '' : 's'}, and detailed bio (${bio.length} chars).`
    );
  } else {
    score += 5;
    bullets.push(`All required fields submitted (${courses.length} course tag${courses.length === 1 ? '' : 's'}), though credentials phrasing could be more specific.`);
  }

  if (isAcademicEmail) {
    score += 14;
    bullets.push(`Institutional email domain detected (${domain}), consistent with university affiliation.`);
  } else if (isGenericEmail) {
    score -= 6;
    bullets.push(`Uses generic email (${domain || 'personal mail'}) — verify university ID or certificate manually.`);
  }

  if (hasProof) {
    score += 10;
    bullets.push('Supporting verification proof (ID/certificate or external link) attached for quick inspection.');
  } else {
    score -= 6;
    bullets.push('No verification proof uploaded — consider requesting proof before approving.');
  }

  if (courseMatchesContext && !hasSpam && !looksLowEffort) {
    score += 4;
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  let status: AiScreeningStatus;
  if (hasSpam || options?.duplicateMatchFound || finalScore < 45) {
    status = 'flagged';
  } else if (finalScore >= 78 && hasDegreeKeyword && (hasProof || isAcademicEmail)) {
    status = 'ready_for_approval';
  } else {
    status = 'needs_review';
  }

  return {
    ai_screening_status: status,
    ai_screening_summary: bullets.slice(0, 3),
    ai_screening_score: finalScore,
    screened_at: new Date().toISOString(),
  };
}

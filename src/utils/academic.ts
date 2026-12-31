import {
  isValidEmailAddress,
  normalizeEmail,
  normalizePhoneToE164,
  validateNormalizedPhoneInput,
} from './credentialNormalization.ts';

export { normalizeEmail, normalizePhoneToE164 };

export type UserRole = 'student' | 'lecturer' | 'admin';
export type HubType = 'file' | 'video';

export interface Institution {
  id: string;
  name: string;
  short_code: string | null;
}

export interface Program {
  id: string;
  institution_id: string;
  name: string;
}

export interface ProfileCourseEntry {
  code: string;
  title: string;
}

export const DEGREE_LEVEL_OPTIONS = [
  'Certificate',
  'Diploma',
  "Bachelor's",
  "Master's",
  'PhD',
  'Professional',
] as const;

export type DegreeLevel = (typeof DEGREE_LEVEL_OPTIONS)[number];
export type ResourceSourceType = 'uploaded_file' | 'external_link';

export interface Profile {
  id: string;
  username: string;
  email?: string | null;
  role: UserRole;
  onboarding_completed: boolean;
  full_name: string | null;
  correspondence_email: string | null;
  phone_number: string | null;
  institution_id: string | null;
  institution_name?: string | null;
  is_self_employed?: boolean | null;
  program_id: string | null;
  program_name?: string | null;
  year_of_study: number | null;
  degree_level?: string | null;
  enrolled_courses?: ProfileCourseEntry[] | null;
  teachable_courses?: ProfileCourseEntry[] | null;
  subscription_tier: string | null;
  subscription_status?: 'active' | 'trial' | 'expired' | 'revoked' | 'none' | string | null;
  trial_ends_at?: string | null;
  subscription_ends_at?: string | null;
  qualifications: string | null;
  years_of_experience?: number | null;
  qualification_doc_url?: string | null;
  qualification_doc_name?: string | null;
  lecturer_verified?: boolean | null;
  is_verified_lecturer?: boolean | null;
  verification_status?: string | null;
  lecturer_status?: string | null;
  lecturer_submitted_at?: string | null;
  avatar_url?: string | null;
  department?: string | null;
  courses_taught?: string[] | null;
  specialization?: string | null;
  teaching_experience_summary?: string | null;
  bio?: string | null;
  teaching_mode?: 'online' | 'in_person' | 'both' | string | null;
  availability?: string | null;
  ai_screening_status?: 'ready_for_approval' | 'needs_review' | 'flagged' | string | null;
  ai_screening_summary?: string[] | null;
  ai_screening_score?: number | null;
  admin_note?: string | null;
  rejection_reason?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  is_suspended?: boolean | null;
  session_duration_mins?: number | null;
  session_rate_zmw?: number | null;
  marketing_opt_in?: boolean | null;
  email_reminders_opt_in?: boolean | null;
  preferred_locale?: string | null;
  tour_dismissed?: boolean | null;
  startup_tour_dismissed_at?: string | null;
  created_at?: string | null;
}

export interface ResourceAttachment {
  name: string;
  url: string;
  type: string;
  size_bytes: number;
  storage_path?: string | null;
  is_external?: boolean;
  institution_tag?: string | null;
}

export type OriginScope = 'local' | 'international';
export type ApprovalStatus = 'approved' | 'pending' | 'rejected';
export type ResourceUploadMode = 'separate' | 'bundle';

export interface Resource {
  id: string;
  title: string;
  hub_type: HubType;
  category: string | null;
  course_code: string | null;
  academic_year: number | null;
  media_url: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  extracted_text?: string | null;
  attachments_json?: ResourceAttachment[] | unknown;
  playlist_items_json?: ResourceAttachment[] | unknown;
  video_url?: string | null;
  external_url?: string | null;
  external_pdf_url?: string | null;
  file_url?: string | null;
  storage_path?: string | null;
  source_type?: ResourceSourceType | null;
  file_size_bytes?: number | null;
  is_paid?: boolean | null;
  price_zmw?: number | null;
  institution_tag?: string | null;
  origin_scope?: OriginScope | null;
  approval_status?: ApprovalStatus | null;
  contributor_id?: string | null;
  uploaded_by?: string | null;
  submitted_by_user_id?: string | null;
  submitted_by_role?: UserRole | null;
  reward_granted?: boolean | null;
  reward_days?: number | null;
  upload_mode?: ResourceUploadMode | null;
  bundle_id?: string | null;
  file_count?: number | null;
  file_sha256?: string | null;
  is_demo?: boolean | null;
  program_id: string | null;
  institution_id: string | null;
  created_at: string | null;
}

export const MAX_PDF_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_STUDY_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB per file
export const MAX_STUDY_FILES_PER_UPLOAD = 10; // files per study-file upload bundle
export const MAX_VIDEO_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB per video
export const MAX_CREDENTIAL_DOC_BYTES = 50 * 1024 * 1024; // 50 MB Supabase Storage limit

export const QUICK_INSTITUTION_OPTIONS = [
  'UNZA',
  'CBU',
  'UNILUS',
  'ZCAS',
  'Self-Employed',
] as const;

export const FILE_HUB_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'past_paper', label: 'Past Paper' },
  { value: 'lecture_slides', label: 'Lecture Slides' },
  { value: 'lecture_notes', label: 'Lecture Notes' },
  { value: 'syllabus', label: 'Syllabus' },
  { value: 'study_guide', label: 'Study Guide' },
  { value: 'textbook', label: 'Textbook' },
  { value: 'reference_book', label: 'Reference Book' },
  { value: 'other_material', label: 'Other Material' },
];

const LEGACY_CATEGORY_LABELS: Record<string, string> = {
  lecture_note: 'Lecture Note',
  book: 'Book',
  article: 'Article',
};

export const VIDEO_HUB_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'lecture_recording', label: 'Lecture Recording' },
  { value: 'exam_walkthrough', label: 'Exam Walkthrough' },
  { value: 'tutorial_lab', label: 'Tutorial / Lab' },
  { value: 'crash_course', label: 'Crash Course' },
  { value: 'video_lesson', label: 'Video Lesson' },
];

export function formatCategoryLabel(category: string | null | undefined): string {
  if (!category) return '';
  const all = [...FILE_HUB_CATEGORIES, ...VIDEO_HUB_CATEGORIES];
  const found = all.find((c) => c.value === category);
  if (found) return found.label;
  if (LEGACY_CATEGORY_LABELS[category]) return LEGACY_CATEGORY_LABELS[category];
  return category
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function isAccountSuspended(profile: Profile | null | undefined): boolean {
  return Boolean(profile && profile.is_suspended === true);
}

export function isApprovedLecturer(profile: Profile | null | undefined): boolean {
  if (!profile || profile.role !== 'lecturer') return false;
  if (profile.is_suspended === true) return false;
  const legacyStatus = (profile.verification_status ?? '').trim().toLowerCase();
  const newStatus = (profile.lecturer_status ?? '').trim().toLowerCase();
  const isVerified = profile.is_verified_lecturer === true || profile.lecturer_verified === true;
  if (!isVerified) return false;
  if (
    newStatus === 'suspended' ||
    newStatus === 'revoked' ||
    newStatus === 'rejected' ||
    newStatus === 'changes_requested' ||
    newStatus === 'pending_review' ||
    legacyStatus === 'suspended' ||
    legacyStatus === 'revoked' ||
    legacyStatus === 'rejected' ||
    legacyStatus === 'changes_requested' ||
    legacyStatus === 'pending_review'
  ) {
    return false;
  }
  return newStatus === 'approved' || legacyStatus === 'approved';
}

export function canUploadResources(profile: Profile | null | undefined): boolean {
  if (!profile || profile.is_suspended === true) return false;
  if (profile.role === 'admin') return true;
  return isApprovedLecturer(profile);
}

export function canContributeToHub(profile: Profile | null | undefined): boolean {
  if (!profile || profile.is_suspended === true) return false;
  if (profile.role === 'admin' || profile.role === 'student') return true;
  return isApprovedLecturer(profile);
}

export function canContributeToFileHub(profile: Profile | null | undefined): boolean {
  return canContributeToHub(profile);
}

const DAY_MS = 86_400_000;

export function extendExpiryByDays(
  currentIso: string | null | undefined,
  days = 2,
  nowMs = Date.now()
): string {
  const safeDays = Number.isFinite(days) && days > 0 ? days : 0;
  const parsedMs =
    typeof currentIso === 'string' && currentIso.trim() ? Date.parse(currentIso) : NaN;
  const baseMs = Number.isFinite(parsedMs) && parsedMs > nowMs ? parsedMs : nowMs;
  return new Date(baseMs + safeDays * DAY_MS).toISOString();
}

export function isStudentRewardEligible(
  resource: Pick<Resource, 'reward_granted' | 'submitted_by_role'>,
  contributorRole?: string | null
): boolean {
  if (resource.reward_granted === true) return false;
  const effectiveRole = (resource.submitted_by_role ?? contributorRole ?? '')
    .trim()
    .toLowerCase();
  return effectiveRole === 'student';
}

export interface ContributionStatusBadge {
  label: string;
  tone: 'pending' | 'approved' | 'rejected';
}

export const REWARD_DAYS_PER_APPROVED_ENTRY = 2;

export function cleanFileBaseName(fileName: string): string {
  return fileName
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function deriveSeparateResourceTitle(
  baseTitle: string,
  fileName: string,
  firstFileName?: string | null
): string {
  const cleanFile = cleanFileBaseName(fileName) || fileName.trim() || 'Study Material';
  const trimmedBase = baseTitle.trim();
  if (!trimmedBase) return cleanFile;
  const cleanFirst = firstFileName ? cleanFileBaseName(firstFileName) : '';
  if (cleanFirst && trimmedBase.toLowerCase() === cleanFirst.toLowerCase()) {
    return cleanFile;
  }
  if (trimmedBase.toLowerCase() === cleanFile.toLowerCase()) {
    return cleanFile;
  }
  return `${trimmedBase} — ${cleanFile}`;
}

export function generateResourceBundleId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `bundle_${globalThis.crypto.randomUUID()}`;
  }
  return `bundle_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function calculateContributionRewardPreview(params: {
  fileCount: number;
  linkCount?: number;
  uploadMode: ResourceUploadMode;
}): {
  entriesCount: number;
  rewardDays: number;
  summary: string;
} {
  const totalItems = Math.max(0, Math.floor(params.fileCount)) + Math.max(0, Math.floor(params.linkCount ?? 0));
  if (totalItems === 0) {
    return {
      entriesCount: 0,
      rewardDays: 0,
      summary: '+2 free days per approved submission',
    };
  }
  if (params.uploadMode === 'bundle') {
    return {
      entriesCount: 1,
      rewardDays: REWARD_DAYS_PER_APPROVED_ENTRY,
      summary: `1 bundled entry (${totalItems} file${totalItems === 1 ? '' : 's'}) = +${REWARD_DAYS_PER_APPROVED_ENTRY} free days once approved`,
    };
  }
  const rewardDays = totalItems * REWARD_DAYS_PER_APPROVED_ENTRY;
  return {
    entriesCount: totalItems,
    rewardDays,
    summary: `${totalItems} separate file${totalItems === 1 ? '' : 's'} × +${REWARD_DAYS_PER_APPROVED_ENTRY} days = +${rewardDays} free days once approved`,
  };
}

export function computeApprovalRewardDays(
  resource: Pick<Resource, 'reward_granted' | 'submitted_by_role' | 'approval_status' | 'bundle_id'>,
  options?: {
    contributorRole?: string | null;
    bundleAlreadyRewarded?: boolean;
  }
): number {
  if (resource.reward_granted === true) return 0;
  if (options?.bundleAlreadyRewarded) return 0;
  if (!isStudentRewardEligible(resource, options?.contributorRole)) return 0;
  return REWARD_DAYS_PER_APPROVED_ENTRY;
}

export interface ResourceDisplayGroup<T extends Resource> {
  key: string;
  bundleId: string | null;
  items: T[];
  isGroupedBundle: boolean;
}

export function groupResourcesByBundle<T extends Resource>(rows: T[]): ResourceDisplayGroup<T>[] {
  const groups: ResourceDisplayGroup<T>[] = [];
  const bundleIndex = new Map<string, number>();

  for (const row of rows) {
    const rawBundleId = typeof row.bundle_id === 'string' ? row.bundle_id.trim() : '';
    if (rawBundleId) {
      const existingIdx = bundleIndex.get(rawBundleId);
      if (existingIdx !== undefined) {
        groups[existingIdx].items.push(row);
        groups[existingIdx].isGroupedBundle = true;
      } else {
        bundleIndex.set(rawBundleId, groups.length);
        groups.push({
          key: `bundle:${rawBundleId}`,
          bundleId: rawBundleId,
          items: [row],
          isGroupedBundle: row.upload_mode === 'bundle',
        });
      }
    } else {
      groups.push({
        key: `row:${row.id}`,
        bundleId: null,
        items: [row],
        isGroupedBundle: false,
      });
    }
  }

  return groups;
}

export function isMultiFileBundleResource(
  resource: Pick<Resource, 'upload_mode' | 'file_count'>
): boolean {
  if (resource.upload_mode === 'bundle') return true;
  return typeof resource.file_count === 'number' && Number.isFinite(resource.file_count) && resource.file_count > 1;
}

export interface ExpandedResourceCard<T extends Resource> {
  key: string;
  resource: T;
  attachment: ResourceAttachment | null;
  isBundle: boolean;
  bundleFileCount: number;
}

export function expandSeparateResourceCards<T extends Resource>(
  rows: T[]
): ExpandedResourceCard<T>[] {
  const cards: ExpandedResourceCard<T>[] = [];

  for (const row of rows) {
    const attachments = normalizeResourceAttachments(row);
    const isBundle = isMultiFileBundleResource(row);

    if (isBundle) {
      const bundleFileCount = Math.max(
        typeof row.file_count === 'number' && Number.isFinite(row.file_count) ? Math.round(row.file_count) : 1,
        attachments.length || 1
      );
      cards.push({
        key: row.id,
        resource: row,
        attachment: attachments[0] ?? null,
        isBundle: true,
        bundleFileCount,
      });
      continue;
    }

    if (attachments.length > 1) {
      attachments.forEach((att, idx) => {
        const splitResource: T = {
          ...row,
          title: deriveSeparateResourceTitle(row.title, att.name),
          media_url: att.url,
          file_url: att.url,
          storage_path: att.storage_path ?? row.storage_path ?? null,
          external_url: att.is_external ? att.url : null,
          attachments_json: [att],
          upload_mode: 'separate',
          bundle_id: null,
          file_count: 1,
        };
        cards.push({
          key: `${row.id}::file::${idx}::${att.url}`,
          resource: splitResource,
          attachment: att,
          isBundle: false,
          bundleFileCount: 1,
        });
      });
      continue;
    }

    cards.push({
      key: row.id,
      resource: row,
      attachment: attachments[0] ?? null,
      isBundle: false,
      bundleFileCount: 1,
    });
  }

  return cards;
}

export function getContributionStatusBadge(
  resource: Pick<Resource, 'approval_status' | 'reward_granted' | 'submitted_by_role' | 'upload_mode' | 'bundle_id'>,
  options?: { isStudentContribution?: boolean }
): ContributionStatusBadge {
  const status = resource.approval_status ?? 'approved';
  if (status === 'pending') {
    const isBundle = resource.upload_mode === 'bundle' || Boolean(resource.bundle_id);
    return {
      label: isBundle
        ? 'Pending Admin Approval — +2 Days Reward (Bundle)'
        : 'Pending Admin Approval — +2 Days Reward on Approval',
      tone: 'pending',
    };
  }
  if (status === 'rejected') {
    return {
      label: 'Declined',
      tone: 'rejected',
    };
  }
  if (resource.reward_granted === true) {
    return {
      label: 'Approved (+2 Days Granted)',
      tone: 'approved',
    };
  }
  if (
    options?.isStudentContribution ||
    resource.submitted_by_role === 'student'
  ) {
    if (resource.bundle_id) {
      return {
        label: 'Approved (Bundle Rewarded Once)',
        tone: 'approved',
      };
    }
    return {
      label: 'Approved (+2 Days Granted)',
      tone: 'approved',
    };
  }
  return {
    label: 'Approved',
    tone: 'approved',
  };
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function toSyntheticEmail(username: string): string {
  const clean = normalizeUsername(username);
  return `${clean}@myscholar.local`;
}

export function validateUsernameInput(username: string): string | null {
  const clean = normalizeUsername(username);
  if (!clean) {
    return 'Enter your username.';
  }
  if (clean.length < 3) {
    return 'Username must be at least 3 characters.';
  }
  if (!/^[a-z0-9._-]+$/.test(clean)) {
    return 'Username may only contain letters, numbers, dots, underscores, or hyphens.';
  }
  return null;
}

export function validateEmailInput(
  email: string,
  options?: { disallowSynthetic?: boolean }
): string | null {
  const clean = normalizeEmail(email);
  if (!clean) {
    return 'Enter your email address.';
  }
  if (!isValidEmailAddress(clean)) {
    return 'Enter a valid email address (e.g. mwamba@unza.zm).';
  }
  if (options?.disallowSynthetic !== false && clean.endsWith('@myscholar.local')) {
    return 'Enter your real email address (not a synthetic @myscholar.local address).';
  }
  return null;
}

export function validateCredentials(
  username: string,
  password: string,
  mode: 'signin' | 'signup'
): string | null {
  const usernameError = validateUsernameInput(username);
  if (usernameError) return usernameError;
  if (!password) {
    return 'Enter your password.';
  }
  if (mode === 'signup' && password.length < 6) {
    return 'Password must be at least 6 characters.';
  }
  return null;
}

export interface SignUpFormInput {
  username: string;
  email: string;
  fullName: string;
  institutionName: string;
  isSelfEmployed: boolean;
  password: string;
}

export function validateSignUpInput(input: SignUpFormInput): string | null {
  const cleanUsername = normalizeUsername(input.username);
  if (cleanUsername === 'admin') {
    return 'The username "Admin" is reserved. Please choose another username.';
  }
  const usernameErr = validateUsernameInput(input.username);
  if (usernameErr) return usernameErr;

  const emailErr = validateEmailInput(input.email, { disallowSynthetic: true });
  if (emailErr) return emailErr;

  if (!input.fullName.trim() || input.fullName.trim().length < 2) {
    return 'Enter your full name.';
  }

  if (!input.isSelfEmployed && input.institutionName.trim().length < 2) {
    return 'Select or enter your university/college, or choose Self-Employed.';
  }

  if (!input.password) {
    return 'Enter a password.';
  }
  if (input.password.length < 6) {
    return 'Password must be at least 6 characters.';
  }
  return null;
}

export function validateSignInInput(identifier: string, password: string): string | null {
  const clean = identifier.trim();
  if (!clean) {
    return 'Enter your username or email address.';
  }
  if (clean.includes('@')) {
    const emailErr = validateEmailInput(clean, { disallowSynthetic: false });
    if (emailErr) return emailErr;
  } else {
    const usernameErr = validateUsernameInput(clean);
    if (usernameErr) return usernameErr;
  }
  if (!password) {
    return 'Enter your password.';
  }
  return null;
}

export function validateNewPassword(newPassword: string, confirmPassword: string): string | null {
  if (!newPassword) {
    return 'Enter a new password.';
  }
  if (newPassword.length < 6) {
    return 'New password must be at least 6 characters.';
  }
  if (newPassword !== confirmPassword) {
    return 'Passwords do not match.';
  }
  return null;
}

export function maskEmail(email: string): string {
  const clean = email.trim();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 1) return clean;
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex);
  if (local.length <= 2) {
    return `${local[0]}***${domain}`;
  }
  return `${local[0]}${'*'.repeat(Math.min(5, local.length - 2))}${local[local.length - 1]}${domain}`;
}

export const COMMON_ACADEMIC_PROGRAMS = [
  'Medicine & Surgery (MBChB)',
  'Law (LLB)',
  'Computer Science & IT',
  'Nursing & Public Health',
  'Pharmacy',
  'Business Administration & Management',
  'Accounting & Finance',
  'Civil & Environmental Engineering',
  'Electrical & Electronics Engineering',
  'Mechanical Engineering',
  'Economics & Statistics',
  'Agriculture & Agribusiness',
  'Education',
] as const;

export type CommonAcademicProgram = (typeof COMMON_ACADEMIC_PROGRAMS)[number];

export interface OnboardingFormValues {
  fullName: string;
  correspondenceEmail: string;
  phoneNumber: string;
  institutionId: string;
  institutionName: string;
  isSelfEmployed: boolean;
  programId: string;
  programName?: string;
  yearOfStudy: string;
  qualifications: string;
  yearsOfExperience: string;
  hasQualificationDoc?: boolean;
}

export function findMatchingInstitution(
  institutions: Institution[],
  institutionName: string
): Institution | null {
  const clean = institutionName.trim().toLowerCase();
  if (!clean || clean === 'self-employed') return null;
  return (
    institutions.find(
      (inst) =>
        inst.name.trim().toLowerCase() === clean ||
        (inst.short_code ?? '').trim().toLowerCase() === clean
    ) ?? null
  );
}

export function validateQualificationFile(
  file: File | null,
  existingDocUrl?: string | null
): string | null {
  if (!file) {
    if (existingDocUrl && existingDocUrl.trim()) {
      return null;
    }
    return 'Upload your qualification document (PDF, JPG, PNG, HEIC, WEBP, DOC, or DOCX).';
  }

  const lowerName = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase().trim();
  const allowedExt =
    lowerName.endsWith('.pdf') ||
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg') ||
    lowerName.endsWith('.png') ||
    lowerName.endsWith('.webp') ||
    lowerName.endsWith('.heic') ||
    lowerName.endsWith('.heif') ||
    lowerName.endsWith('.doc') ||
    lowerName.endsWith('.docx');
  const allowedMime =
    mime === '' ||
    mime === 'application/octet-stream' ||
    mime === 'application/pdf' ||
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/png' ||
    mime === 'image/webp' ||
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime === 'image/heic-sequence' ||
    mime === 'image/heif-sequence' ||
    mime === 'application/msword' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  const hasValidMimeWithoutExt =
    !lowerName.includes('.') &&
    mime !== '' &&
    mime !== 'application/octet-stream' &&
    allowedMime;

  if ((!allowedExt && !hasValidMimeWithoutExt) || !allowedMime) {
    return 'Qualification document must be a PDF, image (JPG, PNG, HEIC, WEBP), or Word file (DOC/DOCX).';
  }
  if (file.size <= 0) {
    return 'Selected file appears empty.';
  }
  if (file.size > MAX_CREDENTIAL_DOC_BYTES) {
    return 'Qualification document exceeds the 50 MB maximum file size.';
  }
  return null;
}

export function buildLecturerCredentialPath(userId: string, fileName: string): string {
  const safeUser = userId.trim().replace(/[^A-Za-z0-9_-]/g, '');
  const trimmedName = (fileName || 'qualification').trim().replace(/[/\\]+/g, '_');
  const safeName =
    trimmedName
      .replace(/\s+/g, '_')
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'qualification';
  return `${safeUser}/${safeName}`;
}

export function validateOnboardingStep1(values: OnboardingFormValues): string | null {
  if (!values.fullName.trim() || values.fullName.trim().length < 2) {
    return 'Enter your full name.';
  }
  const email = normalizeEmail(values.correspondenceEmail);
  if (!email || !isValidEmailAddress(email)) {
    return 'Enter a valid correspondence email address.';
  }
  const phoneCheck = validateNormalizedPhoneInput(values.phoneNumber, { required: true });
  if (!phoneCheck.valid) {
    return phoneCheck.error || 'Enter a valid phone number (e.g. 0971234567 or +260971234567).';
  }
  return null;
}

export function validateOnboardingStep2(
  values: OnboardingFormValues,
  role: UserRole,
  options?: { requireCredentialDoc?: boolean }
): string | null {
  const hasInstitutionText =
    values.isSelfEmployed || values.institutionName.trim().length >= 2 || Boolean(values.institutionId);
  if (!hasInstitutionText) {
    return 'Enter your university or college name, or select Self-Employed.';
  }

  const yearNum = Number(values.yearOfStudy);
  if (!values.yearOfStudy || !Number.isInteger(yearNum) || yearNum < 1 || yearNum > 7) {
    return 'Select a valid year of study (1–7).';
  }

  if (role === 'lecturer') {
    if (values.qualifications.trim().length < 3) {
      return 'Enter your academic qualifications or teaching credentials.';
    }
    const expNum = Number(values.yearsOfExperience);
    if (
      !values.yearsOfExperience.trim() ||
      !Number.isFinite(expNum) ||
      !Number.isInteger(expNum) ||
      expNum < 0 ||
      expNum > 65
    ) {
      return 'Enter your years of experience (0–65).';
    }
    if (options?.requireCredentialDoc && !values.hasQualificationDoc) {
      return 'Upload your qualification document (PDF, JPG, or PNG).';
    }
  }
  return null;
}

export function filterProgramsByInstitution(
  programs: Program[],
  institutionId: string
): Program[] {
  if (!institutionId) return [];
  return programs.filter((program) => program.institution_id === institutionId);
}

export function formatDurationSeconds(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) {
    return '00:00';
  }
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export interface ResourceFilterOptions {
  search: string;
  category: string;
  academicYear: string;
}

export function filterResources(
  resources: Resource[],
  options: ResourceFilterOptions
): Resource[] {
  const query = options.search.trim().toLowerCase();
  return resources.filter((item) => {
    if (options.category && options.category !== 'all') {
      if ((item.category ?? '').toLowerCase() !== options.category.toLowerCase()) {
        return false;
      }
    }
    if (options.academicYear && options.academicYear !== 'all') {
      if (String(item.academic_year ?? '') !== options.academicYear) {
        return false;
      }
    }
    if (query) {
      const title = item.title.toLowerCase();
      const course = (item.course_code ?? '').toLowerCase();
      const category = (item.category ?? '').toLowerCase();
      const categoryLabel = formatCategoryLabel(item.category).toLowerCase();
      const extracted = (item.extracted_text ?? '').toLowerCase();
      return (
        title.includes(query) ||
        course.includes(query) ||
        category.includes(query) ||
        categoryLabel.includes(query) ||
        extracted.includes(query)
      );
    }
    return true;
  });
}

export interface TierDisplayInfo {
  label: string;
  scopeDescription: string;
  isPro: boolean;
}

export function getTierDisplayInfo(
  subscriptionTier: string | null | undefined,
  role?: UserRole | null
): TierDisplayInfo {
  if (role === 'admin') {
    return {
      label: 'Admin · Unlimited',
      scopeDescription: 'Unrestricted access across all universities, degree programs, and publishing tools.',
      isPro: true,
    };
  }
  const raw = (subscriptionTier ?? '').trim().toLowerCase();
  const isPaid =
    raw === 'tier_1' ||
    raw === 'tier_2' ||
    raw === 'tier_2_pro' ||
    raw === 'monthly' ||
    raw.includes('pro') ||
    raw.includes('tier_2') ||
    raw.includes('tier 2') ||
    raw === '2';

  if (isPaid) {
    return {
      label: 'MyScholar Monthly · ZMW 30/mo',
      scopeDescription:
        'Full monthly access across File Hub, Video Hub, Quizlets, Practice Exams, and Kuzipa AI. Paid short courses and paid study materials are unlocked separately.',
      isPro: true,
    };
  }

  return {
    label: '7-Day Free Trial',
    scopeDescription: '7-day free trial access, then ZMW 30/month.',
    isPro: false,
  };
}

export interface ParsedYouTubeResult {
  isYouTube: boolean;
  videoId: string | null;
  embedUrl: string;
  thumbnailUrl: string | null;
}

export function parseYouTubeUrl(rawUrl: string): ParsedYouTubeResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { isYouTube: false, videoId: null, embedUrl: '', thumbnailUrl: null };
  }
  const ytMatch = trimmed.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{6,})/i
  );
  if (ytMatch && ytMatch[1]) {
    const videoId = ytMatch[1];
    return {
      isYouTube: true,
      videoId,
      embedUrl: `https://www.youtube.com/embed/${videoId}`,
      thumbnailUrl: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
    };
  }
  return {
    isYouTube: false,
    videoId: null,
    embedUrl: trimmed,
    thumbnailUrl: null,
  };
}

export function toYouTubeWatchUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  const parsed = parseYouTubeUrl(rawUrl);
  if (parsed.isYouTube && parsed.videoId) {
    return `https://www.youtube.com/watch?v=${parsed.videoId}`;
  }
  return rawUrl.trim();
}

export function getEmbeddableVideoInfo(url: string | null | undefined): {
  kind: 'youtube' | 'vimeo' | 'gdrive' | 'archive' | 'dailymotion' | 'direct' | 'external';
  embedUrl: string;
} {
  if (!url) {
    return { kind: 'external', embedUrl: '' };
  }
  const trimmedUrl = url.trim();
  if (!/^https?:\/\//i.test(trimmedUrl)) {
    return { kind: 'external', embedUrl: '' };
  }
  const yt = parseYouTubeUrl(trimmedUrl);
  if (yt.isYouTube) {
    return { kind: 'youtube', embedUrl: yt.embedUrl };
  }
  const vimeoMatch = trimmedUrl.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vimeoMatch) {
    return {
      kind: 'vimeo',
      embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
    };
  }
  const dmMatch = trimmedUrl.match(/dailymotion\.com\/(?:embed\/)?video\/([A-Za-z0-9]+)/i);
  if (dmMatch && dmMatch[1]) {
    return {
      kind: 'dailymotion',
      embedUrl: `https://www.dailymotion.com/embed/video/${encodeURIComponent(dmMatch[1])}`,
    };
  }
  const gdriveMatch = trimmedUrl.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
  if (gdriveMatch && gdriveMatch[1]) {
    return {
      kind: 'gdrive',
      embedUrl: `https://drive.google.com/file/d/${gdriveMatch[1]}/preview`,
    };
  }
  const archiveMatch = trimmedUrl.match(/archive\.org\/(?:embed|details)\/([A-Za-z0-9._-]+)/i);
  if (archiveMatch && archiveMatch[1]) {
    return {
      kind: 'archive',
      embedUrl: `https://archive.org/embed/${encodeURIComponent(archiveMatch[1])}`,
    };
  }
  if (/\.(mp4|webm|ogg|mov|m4v|m3u8)(\?.*)?$/i.test(trimmedUrl)) {
    return { kind: 'direct', embedUrl: trimmedUrl };
  }
  return { kind: 'external', embedUrl: trimmedUrl };
}

export function filterRealResourcesOnly<T extends { is_demo?: boolean | null }>(
  items: T[]
): T[] {
  return items.filter((item) => item.is_demo !== true);
}

function guessMimeFromNameOrUrl(nameOrUrl: string): string {
  const lower = nameOrUrl.toLowerCase().split('?')[0];
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.pptx'))
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (lower.endsWith('.ppt')) return 'application/vnd.ms-powerpoint';
  if (lower.endsWith('.docx'))
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  return 'application/octet-stream';
}

function extractFilenameFromUrl(url: string, fallbackTitle: string): string {
  try {
    const pathname = new URL(url).pathname;
    const last = decodeURIComponent(pathname.split('/').pop() || '');
    if (last && last.includes('.')) {
      return last.replace(/^\d+_/, '');
    }
  } catch {
    // ignore URL parse error
  }
  return fallbackTitle || 'Study File';
}

export function normalizeResourceAttachments(resource: Resource): ResourceAttachment[] {
  const parsedList: ResourceAttachment[] = [];
  const seenUrls = new Set<string>();

  let rawArr: unknown[] = [];
  if (Array.isArray(resource.attachments_json)) {
    rawArr = resource.attachments_json;
  } else if (typeof resource.attachments_json === 'string' && resource.attachments_json.trim()) {
    try {
      const parsed = JSON.parse(resource.attachments_json);
      if (Array.isArray(parsed)) rawArr = parsed;
    } catch {
      rawArr = [];
    }
  }

  for (const entry of rawArr) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    const name =
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim()
        : extractFilenameFromUrl(url, resource.title);
    const type =
      typeof obj.type === 'string' && obj.type.trim()
        ? obj.type.trim()
        : guessMimeFromNameOrUrl(name || url);
    const sizeBytes = Number(obj.size_bytes ?? 0);
    parsedList.push({
      name,
      url,
      type,
      size_bytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0,
      is_external: Boolean(obj.is_external),
      institution_tag:
        typeof obj.institution_tag === 'string' && obj.institution_tag.trim()
          ? obj.institution_tag.trim()
          : null,
    });
  }

  const singleUrls: Array<{ url: string; isExternal: boolean }> = [];
  for (const raw of [resource.file_url, resource.media_url]) {
    if (typeof raw === 'string' && raw.trim()) {
      singleUrls.push({ url: raw.trim(), isExternal: false });
    }
  }
  for (const raw of [resource.external_pdf_url, resource.external_url]) {
    if (typeof raw === 'string' && raw.trim()) {
      singleUrls.push({ url: raw.trim(), isExternal: true });
    }
  }

  for (const item of singleUrls) {
    if (seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    const name = extractFilenameFromUrl(item.url, resource.title);
    const guessedMime = guessMimeFromNameOrUrl(name || item.url);
    parsedList.push({
      name,
      url: item.url,
      type:
        item.isExternal && guessedMime === 'application/octet-stream'
          ? 'application/pdf'
          : guessedMime,
      size_bytes: 0,
      is_external: item.isExternal,
      institution_tag: resource.institution_tag ?? null,
    });
  }

  return parsedList;
}

export function getFileKindForPreview(attachment: {
  name: string;
  url: string;
  type?: string;
}): 'image' | 'pdf' | 'slides' | 'doc' | 'other' {
  const mime = (attachment.type ?? '').toLowerCase();
  const target = `${attachment.name} ${attachment.url}`.toLowerCase().split('?')[0];

  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(target)) {
    return 'image';
  }
  if (mime === 'application/pdf' || /\.pdf(\?.*)?$/i.test(target)) {
    return 'pdf';
  }
  if (
    mime.includes('presentation') ||
    mime.includes('powerpoint') ||
    /\.(pptx?|key)(\?.*)?$/i.test(target)
  ) {
    return 'slides';
  }
  if (
    mime.includes('wordprocessing') ||
    mime === 'application/msword' ||
    mime === 'text/plain' ||
    /\.(docx?|txt)(\?.*)?$/i.test(target)
  ) {
    return 'doc';
  }
  return 'other';
}

export function getVideoExternalUrl(
  mediaUrl: string | null | undefined,
  externalUrl?: string | null,
  videoUrl?: string | null
): string | null {
  for (const candidate of [externalUrl, videoUrl, mediaUrl]) {
    const clean = (candidate ?? '').trim();
    if (!clean) continue;
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return toYouTubeWatchUrl(clean) ?? clean;
      }
    } catch {
      // ignore invalid URLs
    }
  }
  return null;
}

export interface NormalizedVideoEntry {
  id: string;
  label: string;
  playUrl: string;
  externalUrl: string | null;
  isUploadedFile: boolean;
}

function parseJsonAttachmentArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function normalizeResourceVideos(resource: Resource): NormalizedVideoEntry[] {
  const entries: NormalizedVideoEntry[] = [];
  const seen = new Set<string>();

  const canonicalKey = (raw: string): string => {
    const parsed = parseYouTubeUrl(raw);
    if (parsed.isYouTube && parsed.videoId) return `yt:${parsed.videoId}`;
    return raw.trim();
  };

  const pushEntry = (label: string, rawUrl: string, explicitExternal?: string | null) => {
    const clean = rawUrl.trim();
    if (!clean) return;
    const key = canonicalKey(clean);
    if (seen.has(key)) return;
    seen.add(key);
    const embed = getEmbeddableVideoInfo(clean);
    const ext = getVideoExternalUrl(clean, explicitExternal);
    entries.push({
      id: `vid-${entries.length + 1}`,
      label: label.trim() || `Part ${entries.length + 1}`,
      playUrl: clean,
      externalUrl: ext,
      isUploadedFile: embed.kind === 'direct',
    });
  };

  const primarySources = [
    resource.video_url,
    resource.media_url,
    resource.file_url,
    resource.external_url,
  ];
  for (const src of primarySources) {
    if (typeof src === 'string' && src.trim()) {
      pushEntry(
        entries.length === 0 ? resource.title || 'Part 1 — Main Lecture' : `Part ${entries.length + 1}`,
        src,
        resource.external_url || src
      );
      break;
    }
  }

  const combinedLists = [
    ...parseJsonAttachmentArray(resource.playlist_items_json),
    ...parseJsonAttachmentArray(resource.attachments_json),
  ];

  for (const item of combinedLists) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawUrl =
      typeof obj.url === 'string'
        ? obj.url.trim()
        : typeof obj.video_url === 'string'
          ? obj.video_url.trim()
          : '';
    if (!rawUrl) continue;
    const label =
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim()
        : typeof obj.title === 'string' && obj.title.trim()
          ? obj.title.trim()
          : `Part ${entries.length + 1}`;
    const explicitExt =
      typeof obj.external_url === 'string' && obj.external_url.trim()
        ? obj.external_url.trim()
        : rawUrl;
    pushEntry(label, rawUrl, explicitExt);
  }

  return entries;
}

const ALLOWED_STUDY_MATERIAL_EXTENSIONS = [
  '.pdf',
  '.ppt',
  '.pptx',
  '.doc',
  '.docx',
  '.txt',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
];

export const STUDY_MATERIAL_ACCEPT =
  '.pdf,.ppt,.pptx,.doc,.docx,.txt,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/png,image/jpeg,image/webp';

export const VIDEO_FILE_ACCEPT = '.mp4,.webm,.mov,.m4v,.ogg,video/mp4,video/webm,video/quicktime,video/ogg';

export function validateStudyMaterialFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_STUDY_MATERIAL_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasAllowedExt) {
    return `"${file.name}" is not a supported study file. Use PDF, PPT/PPTX, DOC/DOCX, TXT, PNG, JPEG, or WebP.`;
  }
  if (file.size > MAX_STUDY_FILE_SIZE_BYTES) {
    return `"${file.name}" exceeds the 20 MB maximum file size.`;
  }
  return null;
}

export function validateVideoUploadFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  const mime = (file.type || '').trim().toLowerCase();
  const hasAllowedExt = /\.(mp4|webm|mov|m4v|ogg)$/i.test(lower);
  const hasAllowedMime =
    !mime || mime === 'application/octet-stream' || mime.startsWith('video/');
  if (!hasAllowedExt || !hasAllowedMime) {
    return `"${file.name}" is not a supported video file. Use MP4, WebM, or MOV.`;
  }
  if (file.size > MAX_VIDEO_FILE_SIZE_BYTES) {
    return `"${file.name}" exceeds the 50 MB direct upload limit. Use the Large-File External Link tab instead.`;
  }
  return null;
}

export function normalizeCourseEntries(raw: unknown): ProfileCourseEntry[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }

  const deduped = new Map<string, ProfileCourseEntry>();
  for (const item of list) {
    if (typeof item === 'string') {
      const code = item.trim().toUpperCase().replace(/\s+/g, '');
      if (!code || code.length < 2) continue;
      if (!deduped.has(code)) {
        deduped.set(code, { code, title: code });
      }
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawCode = String(obj.code ?? obj.course_code ?? '').trim().toUpperCase();
    const rawTitle = String(obj.title ?? obj.name ?? obj.course_title ?? '').trim();
    const code = rawCode || rawTitle.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 14);
    if (!code || code.length < 2) continue;
    deduped.set(code, {
      code,
      title: rawTitle || code,
    });
  }
  return Array.from(deduped.values());
}

export function getSavedCoursesForProfile(
  profile: Pick<Profile, 'role' | 'enrolled_courses' | 'teachable_courses'> | null | undefined
): ProfileCourseEntry[] {
  if (!profile) return [];
  const primary =
    profile.role === 'lecturer'
      ? normalizeCourseEntries(profile.teachable_courses)
      : normalizeCourseEntries(profile.enrolled_courses);
  if (primary.length > 0) return primary;
  const secondary =
    profile.role === 'lecturer'
      ? normalizeCourseEntries(profile.enrolled_courses)
      : normalizeCourseEntries(profile.teachable_courses);
  return secondary;
}

export function resourceMatchesSavedCourses(
  resource: Pick<Resource, 'course_code' | 'title' | 'category' | 'extracted_text'>,
  courses: ProfileCourseEntry[]
): boolean {
  if (courses.length === 0) return true;
  const haystack = [
    resource.course_code ?? '',
    resource.title ?? '',
    resource.category ?? '',
    resource.extracted_text ?? '',
  ]
    .join(' ')
    .toLowerCase();

  return courses.some((course) => {
    const code = course.code.trim().toLowerCase();
    const compactCode = code.replace(/[^a-z0-9]/g, '');
    const titleWords = course.title
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    if (code && haystack.includes(code)) return true;
    if (compactCode && haystack.replace(/[^a-z0-9]/g, '').includes(compactCode)) return true;
    return titleWords.some((word) => haystack.includes(word));
  });
}

export function buildScholarStoragePath(
  institutionShortCode: string | null | undefined,
  courseCode: string,
  fileName: string,
  timestamp: number = Date.now()
): string {
  const shortCode = (institutionShortCode || 'GENERAL')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const cleanCourse = courseCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const safeFileName = fileName.trim().replace(/[/\\]+/g, '_').replace(/\s+/g, '_');
  return [shortCode, cleanCourse, `${timestamp}_${safeFileName}`]
    .filter(Boolean)
    .join('/')
    .replace(/\/+/g, '/')
    .replace(/^\/+/, '');
}

export interface ResourceUploadValidationInput {
  hubType: HubType;
  category: string;
  institutionId: string;
  institutionTag?: string;
  originScope?: OriginScope;
  programId: string;
  courseCode: string;
  academicYear: string;
  title: string;
  file: File | null;
  files?: File[];
  externalLinks?: string[];
  videoUrl: string;
  videoUrls?: string[];
  videoFiles?: File[];
  videoSourceType?: ResourceSourceType;
  durationMinutes: string;
}

export function validateResourceUploadForm(
  input: ResourceUploadValidationInput
): string | null {
  if (!input.title.trim() || input.title.trim().length < 2) {
    return input.hubType === 'video'
      ? 'Enter a video name.'
      : 'Enter a title or name for this resource.';
  }

  if (input.academicYear.trim()) {
    const yearNum = Number(input.academicYear);
    if (!Number.isInteger(yearNum) || yearNum < 1990 || yearNum > 2100) {
      return 'Enter a valid academic year (e.g. 2025).';
    }
  }

  if (input.hubType === 'file') {
    const selectedFiles =
      input.files && input.files.length > 0
        ? input.files
        : input.file
          ? [input.file]
          : [];
    const extLinks = (input.externalLinks ?? []).map((u) => u.trim()).filter(Boolean);

    if (selectedFiles.length === 0 && extLinks.length === 0) {
      return 'Select at least one study file or paste an external PDF/document link.';
    }
    for (const f of selectedFiles) {
      const fileErr = validateStudyMaterialFile(f);
      if (fileErr) return fileErr;
    }
    for (const rawLink of extLinks) {
      try {
        const parsed = new URL(rawLink);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return 'Document links must start with http:// or https://.';
        }
      } catch {
        return 'Enter valid document URLs starting with https:// or http://.';
      }
    }
  } else {
    const urls = (
      input.videoUrls && input.videoUrls.length > 0
        ? input.videoUrls
        : input.videoUrl.trim()
          ? [input.videoUrl.trim()]
          : []
    )
      .map((u) => u.trim())
      .filter(Boolean);
    const vFiles = input.videoFiles ?? [];

    if (input.videoSourceType === 'uploaded_file') {
      if (vFiles.length === 0) {
        return 'Select an MP4, WebM, or MOV video file (max 50 MB) to upload.';
      }
    } else if (input.videoSourceType === 'external_link') {
      if (urls.length === 0) {
        return 'Enter an external link to the large video file (https://...).';
      }
    } else if (urls.length === 0 && vFiles.length === 0) {
      return 'Upload a video file (max 50 MB) or enter an external large-file link.';
    }

    for (const rawUrl of urls) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return 'Video links must start with http:// or https://.';
        }
      } catch {
        return 'Enter a valid web link starting with https:// or http://.';
      }
    }
    for (const vf of vFiles) {
      const vfErr = validateVideoUploadFile(vf);
      if (vfErr) return vfErr;
    }
    if (input.durationMinutes.trim()) {
      const mins = Number(input.durationMinutes);
      if (!Number.isFinite(mins) || mins <= 0) {
        return 'Duration must be a positive number of minutes.';
      }
    }
  }

  return null;
}

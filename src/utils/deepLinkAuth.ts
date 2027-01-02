export type ParsedDeepLinkSection =
  | 'dashboard'
  | 'social'
  | 'kuzipa'
  | 'files'
  | 'videos'
  | 'courses'
  | 'studio'
  | 'exams'
  | 'practice_exams'
  | 'calendar'
  | 'reminders'
  | 'research'
  | 'lecturers'
  | 'teaching'
  | 'upload'
  | 'payments'
  | 'lecturer_profile'
  | 'profile'
  | 'admin';

const VALID_SECTIONS = new Set<ParsedDeepLinkSection>([
  'dashboard',
  'social',
  'kuzipa',
  'files',
  'videos',
  'courses',
  'studio',
  'exams',
  'practice_exams',
  'calendar',
  'reminders',
  'research',
  'lecturers',
  'teaching',
  'upload',
  'payments',
  'lecturer_profile',
  'profile',
  'admin',
]);

export interface ParsedAuthAndDeepLink {
  isPasswordRecovery: boolean;
  isAuthCallback: boolean;
  pkceCode: string | null;
  tokenHash: string | null;
  authType: string | null;
  authError: string | null;
  hasAuthHashToken: boolean;
  targetSection: ParsedDeepLinkSection | null;
  courseSlug: string | null;
  paymentReturnStatus: string | null;
  paymentReturnRef: string | null;
  cleanPath: string;
}

export function normalizeDeepLinkSection(raw: string | null | undefined): ParsedDeepLinkSection | null {
  if (!raw) return null;
  const candidate = raw.trim().toLowerCase().replace(/-/g, '_') as ParsedDeepLinkSection;
  return VALID_SECTIONS.has(candidate) ? candidate : null;
}

export function parseAuthAndDeepLinkUrl(href: string): ParsedAuthAndDeepLink {
  const url = new URL(href, 'https://myscholar.local');
  const pathname = url.pathname || '/';
  const hashRaw = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
  const hashParams = new URLSearchParams(hashRaw);
  const searchParams = url.searchParams;

  const authType = (hashParams.get('type') || searchParams.get('type') || '').trim().toLowerCase() || null;
  const pkceCode = searchParams.get('code')?.trim() || null;
  const tokenHash = searchParams.get('token_hash')?.trim() || null;
  const isAuthCallback = pathname === '/auth/callback' || pathname === '/auth/callback/';
  const hasAuthHashToken = hashParams.has('access_token') || hashParams.has('refresh_token');
  const rawErrorDesc =
    hashParams.get('error_description') ||
    searchParams.get('error_description') ||
    hashParams.get('error') ||
    searchParams.get('error');
  const authError = rawErrorDesc ? rawErrorDesc.replace(/\+/g, ' ').trim() : null;

  // Only route to ResetPasswordView for genuine recovery callbacks (NOT magic links / signups / OAuth ?code=)
  const isPasswordRecovery =
    pathname.startsWith('/reset-password') || authType === 'recovery';

  const paymentReturnStatus =
    searchParams.get('payment_status')?.trim() || searchParams.get('tx_status')?.trim() || null;
  const paymentReturnRef =
    searchParams.get('payment_ref')?.trim() ||
    searchParams.get('tx_ref')?.trim() ||
    searchParams.get('reference')?.trim() ||
    null;

  const courseMatch = pathname.match(/^\/courses\/([^/]+)\/?$/);
  const courseSlug = courseMatch ? decodeURIComponent(courseMatch[1]) : null;

  let targetSection = normalizeDeepLinkSection(searchParams.get('section'));
  if (!targetSection) {
    if (pathname === '/payments' || pathname === '/payments/' || paymentReturnStatus || paymentReturnRef) {
      targetSection = 'payments';
    } else if (pathname.startsWith('/lecturer/courses')) {
      targetSection = 'studio';
    } else if (pathname === '/research' || pathname.startsWith('/research/')) {
      targetSection = 'research';
    } else if (courseSlug) {
      targetSection = 'courses';
    }
  }

  // Strip sensitive Supabase auth params from cleanPath
  const cleanSearch = new URLSearchParams(searchParams);
  for (const key of [
    'code',
    'token_hash',
    'type',
    'error',
    'error_code',
    'error_description',
    'payment_status',
    'tx_status',
    'payment_ref',
    'tx_ref',
    'reference',
  ]) {
    cleanSearch.delete(key);
  }
  const cleanQuery = cleanSearch.toString();
  const baseCleanPath = isPasswordRecovery || isAuthCallback ? '/' : pathname || '/';
  const cleanPath = cleanQuery ? `${baseCleanPath}?${cleanQuery}` : baseCleanPath;

  return {
    isPasswordRecovery,
    isAuthCallback,
    pkceCode,
    tokenHash,
    authType,
    authError,
    hasAuthHashToken,
    targetSection,
    courseSlug,
    paymentReturnStatus,
    paymentReturnRef,
    cleanPath,
  };
}

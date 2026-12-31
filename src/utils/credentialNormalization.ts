export const DEFAULT_PHONE_COUNTRY_CODE = '+260';

export const ALLOWED_AUTH_ORIGINS = [
  'https://my-scholar.fly.dev',
  'https://axiomtech.run.place',
] as const;

export function normalizeEmail(email: string | null | undefined): string {
  return String(email ?? '').trim().toLowerCase();
}

export function isValidEmailAddress(email: string | null | undefined): boolean {
  const clean = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

/**
 * Normalize phone numbers to strict E.164 format.
 * Defaults local Zambian mobile numbers (09x / 07x / 021x or 9-digit 9x / 7x)
 * to +260 when no country code is provided.
 */
export function normalizePhoneToE164(
  rawPhone: string | null | undefined,
  defaultCountryCode: string = DEFAULT_PHONE_COUNTRY_CODE
): string {
  const trimmed = String(rawPhone ?? '').trim();
  if (!trimmed) return '';

  const ccDigits = defaultCountryCode.replace(/\D/g, '') || '260';
  const stripped = trimmed.replace(/[\s\-().]/g, '');

  // Already has explicit '+' prefix
  if (stripped.startsWith('+')) {
    const digits = stripped.slice(1).replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0')) {
      return `+${digits}`;
    }
    return '';
  }

  // International dialing prefix 00...
  if (stripped.startsWith('00')) {
    const digits = stripped.slice(2).replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0')) {
      return `+${digits}`;
    }
    return '';
  }

  const digits = stripped.replace(/\D/g, '');
  if (!digits) return '';

  // Local Zambian numbers starting with 09x / 07x / 021x (10 digits, or 9-10 with leading 0)
  if (/^0(?:9|7)\d{8}$/.test(digits) || /^021\d{7}$/.test(digits)) {
    return `+${ccDigits}${digits.slice(1)}`;
  }

  // Zambian local 9-digit mobile without leading 0 (e.g. 971234567 / 771234567)
  if (/^(?:9|7)\d{8}$/.test(digits)) {
    return `+${ccDigits}${digits}`;
  }

  // Already starts with country code digits without '+' (e.g. 260971234567)
  if (digits.startsWith(ccDigits) && digits.length === ccDigits.length + 9) {
    return `+${digits}`;
  }

  // Generic local number with leading 0 (e.g. other countries when default cc is passed)
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 11) {
    const candidate = `${ccDigits}${digits.slice(1)}`;
    if (candidate.length >= 8 && candidate.length <= 15) {
      return `+${candidate}`;
    }
  }

  // Fallback for valid international digit-only input (10-15 digits)
  if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')) {
    return `+${digits}`;
  }

  return '';
}

export function isValidE164Phone(phone: string | null | undefined): boolean {
  const clean = String(phone ?? '').trim();
  return /^\+[1-9]\d{7,14}$/.test(clean);
}

export function validateNormalizedPhoneInput(
  rawPhone: string | null | undefined,
  options?: { required?: boolean; defaultCountryCode?: string }
): { valid: boolean; normalized: string; error: string | null } {
  const trimmed = String(rawPhone ?? '').trim();
  if (!trimmed) {
    if (options?.required) {
      return {
        valid: false,
        normalized: '',
        error: 'Enter your phone number (e.g. 0971234567 or +260971234567).',
      };
    }
    return { valid: true, normalized: '', error: null };
  }

  const normalized = normalizePhoneToE164(trimmed, options?.defaultCountryCode);
  if (!normalized || !isValidE164Phone(normalized)) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter a valid phone number (e.g. 0971234567 or +260971234567).',
    };
  }
  return { valid: true, normalized, error: null };
}

/**
 * Returns a safe, consistent redirect URL for Supabase Auth emails and OAuth.
 * Only permits known My Scholar production hosts or the active browser origin.
 */
export function getAuthRedirectUrl(path: string = '/'): string {
  const safePath = path.startsWith('/') ? path : `/${path}`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin.replace(/\/+$/, '');
    if (
      ALLOWED_AUTH_ORIGINS.includes(origin as (typeof ALLOWED_AUTH_ORIGINS)[number]) ||
      origin.startsWith('http://localhost') ||
      origin.startsWith('http://127.0.0.1') ||
      origin.endsWith('.run.app')
    ) {
      return `${origin}${safePath}`;
    }
  }
  return `https://my-scholar.fly.dev${safePath}`;
}

export const NON_ENUMERATING_SIGNUP_COLLISION_MESSAGE =
  'An account with this email already exists—sign in or reset your password.';

export function mapAuthErrorToUserMessage(
  rawMessage: string | null | undefined,
  context: 'signup' | 'signin' | 'reset' | 'oauth' = 'signin'
): string {
  const raw = String(rawMessage ?? '').trim();
  const lower = raw.toLowerCase();

  if (
    context === 'signup' &&
    (lower.includes('already registered') ||
      lower.includes('already been registered') ||
      lower.includes('already exists') ||
      lower.includes('duplicate') ||
      lower.includes('user_already_exists'))
  ) {
    return NON_ENUMERATING_SIGNUP_COLLISION_MESSAGE;
  }

  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address first. Check your inbox or click "Resend verification email" below.';
  }

  if (lower.includes('invalid login credentials') || lower.includes('invalid credentials')) {
    return 'Incorrect email/username or password. Double-check your details or reset your password.';
  }

  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many requests right now. Please wait a minute before trying again.';
  }

  if (lower.includes('invalid') && lower.includes('email')) {
    return 'Please enter a valid email address.';
  }

  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Connection error while contacting the authentication server. Please check your internet connection and try again.';
  }

  if (
    context === 'signup' &&
    (lower.includes('database error saving new user') ||
      (lower.includes('null value') && lower.includes('role')) ||
      lower.includes('23502'))
  ) {
    return 'Sign-up is temporarily blocked by a database profile-trigger error. Please contact support or ask an administrator to check System Readiness.';
  }

  return raw || 'Authentication failed. Please try again.';
}

export function formatAuthProviderLabel(provider: string | null | undefined): string {
  const clean = String(provider ?? '').trim().toLowerCase();
  if (clean === 'google') return 'Google';
  if (clean === 'email') return 'Email & Password';
  if (clean === 'phone') return 'Phone';
  if (clean === 'apple') return 'Apple';
  if (clean === 'github') return 'GitHub';
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Email & Password';
}

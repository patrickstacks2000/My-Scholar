/**
 * Shared credential normalization helpers used at every trust boundary where a
 * user types an email or phone number: sign-up, sign-in, profile edit.
 *
 * Emails are trimmed and lowercased so `A@X.com` and `a@x.com` dedupe to one
 * account. Phones are normalized to E.164 with a +260 (Zambia) default because
 * local input is 09x/07x.
 */

const ZAMBIA_COUNTRY_CODE = '+260';

export function normalizeEmail(raw: string | null | undefined): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  const clean = normalizeEmail(email);
  if (!clean || clean.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

/**
 * Normalizes a phone number to E.164 (+260XXXXXXXXX).
 * Accepts local formats (09..., 07..., 9..., 7... with optional spaces/dashes),
 * already-international formats (+260..., 260...), and returns null when the
 * input cannot be a plausible phone number.
 */
export function normalizePhoneToE164(
  raw: string | null | undefined,
  defaultCountryCode: string = ZAMBIA_COUNTRY_CODE
): string | null {
  const cleaned = String(raw ?? '')
    .replace(/[\s\-().]/g, '')
    .trim();

  if (!cleaned) return null;

  let digits = cleaned.replace(/^\+/, '').replace(/\D/g, '');

  if (!digits) return null;

  // Local Zambian mobile prefixes: 09x / 07x (10 digits total)
  if (digits.length === 10 && digits.startsWith('0')) {
    digits = digits.slice(1); // 0975... -> 975...
  }

  // Local without trunk prefix: 9xx / 7xx (9 digits)
  if (digits.length === 9 && (digits.startsWith('9') || digits.startsWith('7'))) {
    return `${defaultCountryCode}${digits}`;
  }

  // Already international without plus: 260975...
  if (digits.length === 12 && digits.startsWith('260')) {
    return `+${digits}`;
  }

  // Starts with a plausible country code already (e.g. 26, 27, 44, 1...) with 11-15 digits
  if (digits.length >= 11 && digits.length <= 15) {
    return `+${digits}`;
  }

  return null;
}

export function isValidE164Phone(phone: string | null | undefined): boolean {
  return /^\+[1-9]\d{7,14}$/.test(String(phone ?? '').trim());
}

/** Formats +260XXXXXXXXX back to the familiar local display form (09XX XXX XXX). */
export function formatE164ForDisplay(phone: string | null | undefined): string {
  const clean = String(phone ?? '').trim();
  if (!clean.startsWith('+260') || clean.length !== 13) return clean || '—';
  const local = clean.slice(4);
  return `0${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5)}`;
}

/** True when two accounts should be treated as the same person by email or verified phone. */
export function credentialsMatch(
  a: { email?: string | null; phone_e164?: string | null },
  b: { email?: string | null; phone_e164?: string | null }
): boolean {
  const aEmail = normalizeEmail(a.email);
  const bEmail = normalizeEmail(b.email);
  if (aEmail && bEmail && aEmail === bEmail) return true;
  const aPhone = String(a.phone_e164 ?? '').trim();
  const bPhone = String(b.phone_e164 ?? '').trim();
  if (aPhone && bPhone && aPhone === bPhone) return true;
  return false;
}

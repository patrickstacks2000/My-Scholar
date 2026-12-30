export const CAT_TIMEZONE = 'Africa/Lusaka';
export const SUPPORT_EMAIL = 'myscholarsupport@axiomtech.run.place';
export const DEFAULT_SENDER_NAME = 'My Scholar';

export function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Converts a local date ("YYYY-MM-DD") and time ("HH:MM") in CAT (UTC+2, no DST)
 * into a UTC ISO-8601 string.
 */
export function convertCatLocalToUtcIso(dateStr: string, timeStr: string): string | null {
  const cleanDate = String(dateStr ?? '').trim();
  const cleanTime = String(timeStr ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return null;
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(cleanTime)) return null;
  const hhmm = cleanTime.slice(0, 5);
  const parsed = new Date(`${cleanDate}T${hhmm}:00+02:00`);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function formatUtcAsCatDisplay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return String(iso);
  return `${parsed.toLocaleString('en-ZM', {
    timeZone: CAT_TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} CAT`;
}

export function buildScheduledEmailHtml(params: {
  subject: string;
  bodyText: string;
  recipientName?: string | null;
}): string {
  const safeSubject = escapeHtml(params.subject);
  const safeGreeting = params.recipientName
    ? `Hello ${escapeHtml(params.recipientName)},`
    : 'Hello,';
  const safeBodyHtml = escapeHtml(params.bodyText).replace(/\r?\n/g, '<br />');

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
        <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">My Scholar · Official Notice</p>
        <h1 style="margin: 0 0 16px; font-size: 20px; color: #0f172a;">${safeSubject}</h1>
        <p style="margin: 0 0 12px; font-size: 14px; color: #334155;">${safeGreeting}</p>
        <div style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #1e293b;">${safeBodyHtml}</div>
        <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
        <p style="margin: 0; font-size: 12px; color: #64748b;">Questions? Reach us at <strong>${escapeHtml(SUPPORT_EMAIL)}</strong> · My Scholar</p>
      </div>
    </div>
  `.trim();
}

export function isValidEmailAddress(email: string): boolean {
  const trimmed = String(email ?? '').trim();
  if (!trimmed || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

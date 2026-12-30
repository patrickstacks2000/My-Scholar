import { isSafeAttachmentUrl } from './social';

/**
 * Chat (Direct Inbox) attachment helpers.
 *
 * Messages written before attachment columns existed carry the file inline:
 *   "hey\n[Attachment: notes.pdf] https://<project>.supabase.co/storage/v1/object/public/..."
 * `extractAttachment` prefers the structured columns and falls back to that
 * legacy text so old threads render exactly like new ones.
 */

export type ChatAttachmentKind = 'image' | 'audio' | 'file';

export interface ChatAttachmentMessage {
  body?: string | null;
  attachment_url?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
  attachment_size?: number | string | null;
}

export interface ExtractedAttachment {
  url: string;
  name: string;
  type: string | null;
  size: number | null;
  kind: ChatAttachmentKind;
  /** Message text with the legacy tag and any raw storage URL removed. */
  text: string;
}

const LEGACY_ATTACHMENT_SOURCE = '\\[Attachment:\\s*([^\\]]*)\\]\\s*([^\\s\\]]+)';
const LEGACY_ATTACHMENT_PATTERN = new RegExp(LEGACY_ATTACHMENT_SOURCE, 'gi');
const STORAGE_URL_PATTERN =
  /https?:\/\/[^\s"'<>]*\/storage\/v1\/object\/[^\s"'<>)\]]+/gi;
const TIMESTAMP_PREFIX_PATTERN = /^\d{10,17}[-_]+/;
const UUID_PREFIX_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-(?:[0-9a-f]{4}-)?[0-9a-f]{12}[-_]+/i;
const SHORT_ID_PREFIX_PATTERN = /^[0-9a-f]{8}[-_]+/i;

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'weba']);

export function attachmentFileExtension(name?: string | null): string {
  const clean = (name ?? '').split(/[?#]/)[0].trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot > 0 && dot < clean.length - 1 ? clean.slice(dot + 1) : '';
}

function decodeFileName(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function fileNameFromUrl(url?: string | null): string {
  if (!url) return '';
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    return segments.length ? segments[segments.length - 1] : '';
  } catch {
    return '';
  }
}

/**
 * Display name for an attachment: decoded, without the storage folder, and
 * without the `<timestamp>-<uuid>-` prefix the uploaders add.
 */
export function cleanAttachmentFileName(
  name?: string | null,
  url?: string | null
): string {
  const candidate = (typeof name === 'string' ? name.trim() : '') || fileNameFromUrl(url);
  if (!candidate) return 'Attachment';

  let clean = decodeFileName(candidate).replace(/\\/g, '/');
  clean = clean.slice(clean.lastIndexOf('/') + 1).trim();
  for (let i = 0; i < 4; i += 1) {
    const next = clean
      .replace(TIMESTAMP_PREFIX_PATTERN, '')
      .replace(UUID_PREFIX_PATTERN, '')
      .replace(SHORT_ID_PREFIX_PATTERN, '');
    if (next === clean) break;
    clean = next;
  }
  return clean.replace(/^[-_]+/, '').trim() || 'Attachment';
}

export function resolveAttachmentKind(
  type?: string | null,
  name?: string | null
): ChatAttachmentKind {
  const mime = (type ?? '').trim().toLowerCase();
  if (mime.startsWith('video/')) return 'file';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) {
    // HEIC/HEIF cannot render in browsers, so they get the file card instead.
    return mime === 'image/heic' || mime === 'image/heif' ? 'file' : 'image';
  }
  const ext = attachmentFileExtension(name);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  return 'file';
}

/** Reads `[Attachment: <name>] <url>` out of a legacy message body. */
export function parseLegacyAttachment(
  body?: string | null
): { name: string; url: string } | null {
  if (!body) return null;
  const pattern = new RegExp(LEGACY_ATTACHMENT_SOURCE, 'i');
  const match = pattern.exec(body);
  if (!match) return null;
  const url = (match[2] ?? '').trim();
  if (!url) return null;
  return { name: (match[1] ?? '').trim(), url };
}

/** Removes legacy attachment tags, the attachment URL and raw storage URLs. */
export function stripLegacyAttachmentText(
  body?: string | null,
  attachmentUrl?: string | null
): string {
  if (!body) return '';
  let text = body.replace(LEGACY_ATTACHMENT_PATTERN, ' ');
  if (attachmentUrl) text = text.split(attachmentUrl).join(' ');
  text = text.replace(STORAGE_URL_PATTERN, ' ');
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractAttachment(
  message?: ChatAttachmentMessage | null
): ExtractedAttachment | null {
  if (!message) return null;

  const body = typeof message.body === 'string' ? message.body : '';
  const legacy = parseLegacyAttachment(body);

  const structuredUrl = isSafeAttachmentUrl(message.attachment_url)
    ? message.attachment_url!.trim()
    : null;
  const legacyUrl = legacy && isSafeAttachmentUrl(legacy.url) ? legacy.url : null;
  const url = structuredUrl ?? legacyUrl;

  if (!url) return null;

  const name = cleanAttachmentFileName(message.attachment_name || legacy?.name, url);
  const rawSize = Number(message.attachment_size);
  const size = Number.isFinite(rawSize) && rawSize > 0 ? Math.round(rawSize) : null;
  const type =
    typeof message.attachment_type === 'string' && message.attachment_type.trim()
      ? message.attachment_type.trim()
      : null;

  return {
    url,
    name,
    type,
    size,
    kind: resolveAttachmentKind(type, name),
    text: stripLegacyAttachmentText(body, url),
  };
}

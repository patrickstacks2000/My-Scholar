const CANONICAL_VIDEO_EXTENSION_MIME_MAP: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
};

const EXTENSION_MIME_MAP: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
  ...CANONICAL_VIDEO_EXTENSION_MIME_MAP,
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
};

export type StorageBucketName = 'scholar-files' | 'social-hub-files' | 'lecturer-credentials';

function getFileExtension(fileName?: string | null): string {
  const rawName = typeof fileName === 'string' ? fileName.trim().toLowerCase() : '';
  const dotIdx = rawName.lastIndexOf('.');
  if (dotIdx >= 0 && dotIdx < rawName.length - 1) {
    return rawName.slice(dotIdx + 1).split(/[?#]/)[0];
  }
  return '';
}

export function isVideoUploadFile(file?: {
  name?: string | null;
  type?: string | null;
} | null): boolean {
  if (!file) return false;
  const ext = getFileExtension(file.name);
  if (ext && CANONICAL_VIDEO_EXTENSION_MIME_MAP[ext]) return true;
  const rawType = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  return rawType.startsWith('video/');
}

export function resolveBucketForHubType(hubType: 'file' | 'video'): StorageBucketName {
  return hubType === 'video' ? 'social-hub-files' : 'scholar-files';
}

export function resolveBucketForUpload(
  hubType: 'file' | 'video',
  file?: { name?: string | null; type?: string | null } | null
): StorageBucketName {
  if (hubType === 'video' || isVideoUploadFile(file)) {
    return 'social-hub-files';
  }
  return 'scholar-files';
}

export function resolveUploadContentType(file: {
  name?: string | null;
  type?: string | null;
}): string {
  const ext = getFileExtension(file.name);
  // Always normalize canonical video extensions so browsers reporting video/mov,
  // video/x-mp4, audio/webm, or application/octet-stream never trigger 415 InvalidMimeType.
  if (ext && CANONICAL_VIDEO_EXTENSION_MIME_MAP[ext]) {
    return CANONICAL_VIDEO_EXTENSION_MIME_MAP[ext];
  }

  const rawType = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  if (rawType === 'image/jpg') return 'image/jpeg';
  if (rawType === 'image/heic-sequence') return 'image/heic';
  if (rawType === 'image/heif-sequence') return 'image/heif';
  if (rawType && rawType !== 'application/octet-stream') {
    return rawType;
  }

  if (ext && EXTENSION_MIME_MAP[ext]) {
    return EXTENSION_MIME_MAP[ext];
  }

  return rawType || 'application/octet-stream';
}

export function normalizeStorageObjectPath(rawPath: string): string {
  return String(rawPath ?? '')
    .replace(/\\+/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

export const ALLOWED_STORAGE_BUCKETS: ReadonlyArray<StorageBucketName> = [
  'scholar-files',
  'social-hub-files',
  'lecturer-credentials',
];

export function isRlsStorageError(errorMessage?: string | null): boolean {
  const msg = String(errorMessage ?? '').toLowerCase();
  return (
    msg.includes('row-level security') ||
    msg.includes('violates row-level security') ||
    msg.includes('42501') ||
    msg.includes('new row violates')
  );
}

export function formatStorageUploadError(
  bucket: string,
  errorMessage?: string | null,
  details?: {
    path?: string;
    contentType?: string;
    statusCode?: number | string | null;
    error?: string | null;
    project?: string | null;
  }
): string {
  const message = (errorMessage ?? '').trim() || 'Unknown storage error';
  const rlsHint = isRlsStorageError(message)
    ? ' — Storage RLS policy blocked this upload. Run supabase/migrations/20261223010000_storage_buckets_and_rls.sql in Supabase SQL Editor.'
    : '';
  const hasStatus =
    details?.statusCode !== undefined &&
    details?.statusCode !== null &&
    String(details.statusCode).trim() !== '';
  const cleanError = typeof details?.error === 'string' ? details.error.trim() : '';
  const cleanProject = typeof details?.project === 'string' ? details.project.trim() : '';
  if (details?.path || details?.contentType || hasStatus || cleanError || cleanProject) {
    const parts: string[] = [`bucket: "${bucket}"`];
    if (cleanProject) parts.push(`project: "${cleanProject}"`);
    parts.push(`path: "${details?.path ?? ''}"`);
    parts.push(`contentType: "${details?.contentType ?? ''}"`);
    if (hasStatus) parts.push(`statusCode: ${details?.statusCode}`);
    if (cleanError) parts.push(`error: "${cleanError}"`);
    parts.push(`message: "${message}"`);
    return `Storage upload failed { ${parts.join(', ')} }${rlsHint}`;
  }
  return `Storage upload to "${bucket}" failed: ${message}${rlsHint}`;
}

export function isNonAdminDirectoryProfile(
  profile: {
    id?: string | null;
    role?: string | null;
    is_admin?: boolean | null;
  },
  currentUserId: string
): boolean {
  if (!profile?.id || profile.id === currentUserId) return false;
  if (String(profile.role ?? '').trim().toLowerCase() === 'admin') return false;
  if (profile.is_admin === true) return false;
  return true;
}

export type PeerRelationshipStatus = 'none' | 'pending_sent' | 'pending_received' | 'accepted';

export function derivePeerRelationshipStatus(
  connections: ReadonlyArray<{
    requester_id: string;
    addressee_id?: string | null;
    recipient_id?: string | null;
    status: string;
  }>,
  currentUserId: string,
  targetUserId: string
): PeerRelationshipStatus {
  if (!currentUserId || !targetUserId || currentUserId === targetUserId) return 'none';
  let pendingSent = false;
  let pendingReceived = false;
  for (const conn of connections) {
    const otherPartyId = conn.addressee_id ?? conn.recipient_id ?? '';
    const matchesPair =
      (conn.requester_id === currentUserId && otherPartyId === targetUserId) ||
      (conn.requester_id === targetUserId && otherPartyId === currentUserId);
    if (!matchesPair) continue;
    const status = String(conn.status ?? '').toLowerCase();
    if (status === 'accepted') return 'accepted';
    if (status === 'pending') {
      if (conn.requester_id === currentUserId) pendingSent = true;
      else pendingReceived = true;
    }
  }
  if (pendingReceived) return 'pending_received';
  if (pendingSent) return 'pending_sent';
  return 'none';
}

export function normalizePeerDiscoveryQuery(query: string): string {
  return query.trim().replace(/^@+/, '').toLowerCase();
}

export function filterDiscoverablePeerRows<
  T extends {
    id: string;
    role?: string | null;
    is_admin?: boolean | null;
    username?: string | null;
    full_name?: string | null;
    institution_name?: string | null;
    program_name?: string | null;
  },
>(
  rows: ReadonlyArray<T>,
  currentUserId: string,
  excludedIds: ReadonlySet<string>,
  query = ''
): T[] {
  const cleanQuery = normalizePeerDiscoveryQuery(query);
  return rows.filter((row) => {
    if (!isNonAdminDirectoryProfile(row, currentUserId)) return false;
    if (excludedIds.has(row.id)) return false;
    if (!cleanQuery) return true;
    const haystack = [
      row.full_name ?? '',
      row.username ?? '',
      row.institution_name ?? '',
      row.program_name ?? '',
      row.role ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(cleanQuery);
  });
}

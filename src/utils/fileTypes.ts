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
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export type StorageBucketName = 'scholar-files' | 'social-hub-files' | 'lecturer-credentials';

export function resolveBucketForHubType(hubType: 'file' | 'video'): StorageBucketName {
  return hubType === 'video' ? 'social-hub-files' : 'scholar-files';
}

export function resolveUploadContentType(file: {
  name?: string | null;
  type?: string | null;
}): string {
  const rawType = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  if (rawType && rawType !== 'application/octet-stream') {
    return rawType;
  }

  const rawName = typeof file.name === 'string' ? file.name.trim().toLowerCase() : '';
  const dotIdx = rawName.lastIndexOf('.');
  if (dotIdx >= 0 && dotIdx < rawName.length - 1) {
    const ext = rawName.slice(dotIdx + 1);
    if (EXTENSION_MIME_MAP[ext]) {
      return EXTENSION_MIME_MAP[ext];
    }
  }

  return rawType || 'application/octet-stream';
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
  details?: { path?: string; contentType?: string }
): string {
  const message = (errorMessage ?? '').trim() || 'Unknown storage error';
  const rlsHint = isRlsStorageError(message)
    ? ' — Storage RLS policy blocked this upload. Run supabase/migrations/20261223010000_storage_buckets_and_rls.sql in Supabase SQL Editor.'
    : '';
  if (details?.path || details?.contentType) {
    return `Storage upload failed { bucket: "${bucket}", path: "${details.path ?? ''}", contentType: "${details.contentType ?? ''}", message: "${message}" }${rlsHint}`;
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
    recipient_id: string;
    status: string;
  }>,
  currentUserId: string,
  targetUserId: string
): PeerRelationshipStatus {
  if (!currentUserId || !targetUserId || currentUserId === targetUserId) return 'none';
  let pendingSent = false;
  let pendingReceived = false;
  for (const conn of connections) {
    const matchesPair =
      (conn.requester_id === currentUserId && conn.recipient_id === targetUserId) ||
      (conn.requester_id === targetUserId && conn.recipient_id === currentUserId);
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

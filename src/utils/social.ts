import { getSafeExternalHttpUrl } from './tuition';
import type { PeerRelationshipStatus } from './fileTypes';

export type PostType = 'discussion' | 'shared_link' | 'peer_link' | 'lecturer_promo';

export interface SocialPostReaction {
  id: string;
  post_id: string;
  user_id: string;
  reaction_type: string;
  created_at?: string | null;
}

export interface SocialPost {
  id: string;
  user_id: string;
  course_code: string | null;
  group_id: string | null;
  post_type: PostType | string;
  body: string;
  shared_url: string | null;
  contact_handle_or_note: string | null;
  attachment_url?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
  created_at: string | null;
  author?: {
    id: string;
    username: string;
    full_name: string | null;
    role: string;
    institution_name?: string | null;
    lecturer_verified?: boolean;
    verification_status?: string;
  } | null;
  comment_count?: number;
  reactions?: SocialPostReaction[];
}

export interface SocialComment {
  id: string;
  post_id: string;
  user_id: string;
  body: string;
  created_at: string | null;
  author?: {
    id: string;
    username: string;
    full_name: string | null;
    role: string;
  } | null;
}

export interface StudyGroup {
  id: string;
  name: string;
  course_code: string | null;
  description: string | null;
  meeting_link_or_note: string | null;
  created_by: string;
  created_at: string | null;
  member_count?: number;
  is_member?: boolean;
  my_role?: string | null;
}

export interface StudyGroupMember {
  id: string;
  group_id: string;
  user_id: string;
  role_in_group: 'host' | 'member' | string;
  joined_at: string | null;
}

export function validateSocialPostForm(input: {
  body: string;
  postType: PostType;
  sharedUrl?: string | null;
  userRole: string;
  lecturerVerified?: boolean;
  verificationStatus?: string;
}): string | null {
  const cleanBody = input.body.trim();
  if (!cleanBody || cleanBody.length < 3) {
    return 'Post body must be at least 3 characters long.';
  }
  if (input.sharedUrl && input.sharedUrl.trim()) {
    const safeUrl = getSafeExternalHttpUrl(input.sharedUrl);
    if (!safeUrl) {
      return 'Shared link must start with https:// or http://.';
    }
  }
  if (input.postType === 'lecturer_promo') {
    const isApprovedLect =
      input.userRole === 'admin' ||
      (input.userRole === 'lecturer' &&
        input.lecturerVerified === true &&
        input.verificationStatus === 'approved');
    if (!isApprovedLect) {
      return 'Only verified, approved lecturers or admins can publish Lecturer Promo posts.';
    }
  }
  return null;
}

export function validateStudyGroupForm(input: {
  name: string;
  courseCode?: string | null;
  description: string;
}): string | null {
  if (!input.name.trim() || input.name.trim().length < 2) {
    return 'Study group name is required (at least 2 characters).';
  }
  if (!input.description.trim() || input.description.trim().length < 5) {
    return 'Study group description is required (at least 5 characters).';
  }
  return null;
}

export const ALLOWED_SOCIAL_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

export function validateSocialAttachment(file: File): { ok: boolean; error?: string } {
  const maxBytes = 10 * 1024 * 1024; // 10 MB limit
  if (file.size > maxBytes) {
    return {
      ok: false,
      error: 'File size exceeds the 10 MB limit (Supabase Free storage policy). Please choose a smaller file.',
    };
  }

  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  const isValidType =
    ALLOWED_SOCIAL_MIME_TYPES.has(mime) ||
    ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'heif', 'doc', 'docx', 'txt'].includes(ext);

  if (!isValidType) {
    return {
      ok: false,
      error: 'Unsupported file format. Allowed formats: PDF, Images (PNG, JPEG, WebP, GIF, HEIC), Word (.doc, .docx), and Text (.txt).',
    };
  }

  return { ok: true };
}

export function orderDmParticipants(userA: string, userB: string): [string, string] {
  return userA < userB ? [userA, userB] : [userB, userA];
}

export function validateDmMessageBody(body: string): { valid: boolean; error?: string } {
  const trimmed = body.trim();
  if (trimmed.length < 1) {
    return { valid: false, error: 'Message cannot be empty.' };
  }
  if (trimmed.length > 2000) {
    return { valid: false, error: 'Message cannot exceed 2,000 characters.' };
  }
  return { valid: true };
}

export function sanitizePeerDisplayName(peer?: { full_name?: string | null; username?: string }): string {
  if (!peer) return 'Scholar';
  return peer.full_name?.trim() || peer.username?.trim() || 'Scholar';
}

export const FRIEND_REQUEST_DM_REQUIRED_MESSAGE =
  'Direct messages require an accepted peer connection';

export function canMessageDirectoryPeer(
  relationshipStatus: PeerRelationshipStatus,
  isBlocked = false,
  isAdmin = false,
  peerRole?: string | null
): boolean {
  if (isAdmin) return true;
  if (isBlocked) return false;
  if (String(peerRole ?? '').trim().toLowerCase() === 'admin') return true;
  return relationshipStatus === 'accepted';
}

export function isDmPeerAllowed(input: {
  peerStatus?: PeerRelationshipStatus | null;
  threadIsPeer?: boolean;
  isBlocked?: boolean;
  isAdmin?: boolean;
  peerRole?: string | null;
}): boolean {
  if (input.isAdmin) return true;
  if (input.isBlocked) return false;
  if (String(input.peerRole ?? '').trim().toLowerCase() === 'admin') return true;
  if (input.peerStatus !== undefined && input.peerStatus !== null) {
    return input.peerStatus === 'accepted';
  }
  return input.threadIsPeer === true;
}

export function isSafeAttachmentUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isImageAttachment(mimeType?: string | null, fileName?: string | null): boolean {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const ext = (fileName ?? '').split('.').pop()?.toLowerCase() ?? '';
  return ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
}

export function formatFileSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isPeerGateError(
  err:
    | {
        code?: string | null;
        status?: number | null;
        message?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code ?? '').trim().toUpperCase();
  if (code === 'P0001' || code === 'NOT_PEERS') return true;
  const message = String(err.message ?? '');
  if (/P0001|are_peers|accepted peer|friend request before messaging/i.test(message)) {
    return true;
  }
  return err.status === 403 && /peer|friend request|not_peers/i.test(message);
}

export function formatDmSendError(err: unknown): string {
  if (err && typeof err === 'object') {
    const candidate = err as { code?: string | null; status?: number | null; message?: string | null };
    if (isPeerGateError(candidate)) {
      return FRIEND_REQUEST_DM_REQUIRED_MESSAGE;
    }
    if (typeof candidate.message === 'string' && candidate.message.trim()) {
      return candidate.message;
    }
  }
  return err instanceof Error && err.message ? err.message : 'Unable to send message.';
}


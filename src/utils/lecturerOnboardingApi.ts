import { getSupabaseAccessToken, supabase } from '../lib/supabase';
import type { Profile } from './academic';
import type {
  AiScreeningResult,
  LecturerCompletionReport,
  LecturerProfileDraftInput,
  LecturerVerificationRecord,
} from './lecturerOnboarding';
import {
  validateAvatarUploadFile,
  validateProofUploadFile,
} from './lecturerOnboarding';
import { cachedAsync, invalidateClientCache, setClientCacheValue } from './clientCache';
import { resilientFetch, toFriendlyFetchError } from './resilientFetch';
import { formatStorageUploadError, resolveUploadContentType } from './fileTypes';

async function getAccessToken(): Promise<string> {
  const token = await getSupabaseAccessToken();
  if (!token) throw new Error('Please sign in again to continue.');
  return token;
}

export async function fetchMyLecturerVerification(options?: {
  forceRefresh?: boolean;
}): Promise<{
  lecturerProfile: LecturerVerificationRecord;
  completion: LecturerCompletionReport;
}> {
  return cachedAsync(
    'lecturer:my_verification',
    60_000,
    async () => {
      try {
        const token = await getAccessToken();
        const res = await resilientFetch('/api/lecturers/my-verification', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json()) as {
          lecturerProfile?: LecturerVerificationRecord;
          completion?: LecturerCompletionReport;
          error?: string;
        };
        if (!res.ok || !data.lecturerProfile || !data.completion) {
          throw new Error(data.error || 'Unable to load Lecturer Profile.');
        }
        return { lecturerProfile: data.lecturerProfile, completion: data.completion };
      } catch (err) {
        throw toFriendlyFetchError(err, 'Unable to load Lecturer Profile right now. Please try again.');
      }
    },
    options
  );
}

export async function saveLecturerProfileDraft(
  payload: LecturerProfileDraftInput
): Promise<{
  profile: Profile;
  lecturerProfile: LecturerVerificationRecord;
  completion: LecturerCompletionReport;
}> {
  try {
    const token = await getAccessToken();
    const res = await resilientFetch('/api/lecturers/save-draft', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      profile?: Profile;
      lecturerProfile?: LecturerVerificationRecord;
      completion?: LecturerCompletionReport;
      error?: string;
    };
    if (!res.ok || !data.lecturerProfile || !data.completion) {
      throw new Error(data.error || 'Unable to save draft.');
    }
    setClientCacheValue(
      'lecturer:my_verification',
      { lecturerProfile: data.lecturerProfile, completion: data.completion },
      60_000
    );
    return {
      profile: data.profile as Profile,
      lecturerProfile: data.lecturerProfile,
      completion: data.completion,
    };
  } catch (err) {
    throw toFriendlyFetchError(err, 'Unable to save your Lecturer Profile draft right now. Please try again.');
  }
}

export async function submitLecturerVerification(
  payload: LecturerProfileDraftInput
): Promise<{
  profile: Profile;
  lecturerProfile: LecturerVerificationRecord;
  completion: LecturerCompletionReport;
  screening: AiScreeningResult;
}> {
  try {
    const token = await getAccessToken();
    const res = await resilientFetch('/api/lecturers/submit-verification', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      profile?: Profile;
      lecturerProfile?: LecturerVerificationRecord;
      completion?: LecturerCompletionReport;
      screening?: AiScreeningResult;
      missingLabels?: string[];
      error?: string;
    };
    if (!res.ok || !data.lecturerProfile || !data.completion || !data.screening) {
      const missingNote =
        Array.isArray(data.missingLabels) && data.missingLabels.length > 0
          ? ` Missing: ${data.missingLabels.join(', ')}.`
          : '';
      throw new Error(`${data.error || 'Unable to submit for verification.'}${missingNote}`);
    }
    invalidateClientCache('lecturer:my_verification');
    setClientCacheValue(
      'lecturer:my_verification',
      { lecturerProfile: data.lecturerProfile, completion: data.completion },
      60_000
    );
    return {
      profile: data.profile as Profile,
      lecturerProfile: data.lecturerProfile,
      completion: data.completion,
      screening: data.screening,
    };
  } catch (err) {
    throw toFriendlyFetchError(err, 'Unable to submit for verification right now. Please check your connection and retry.');
  }
}

async function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

const MAX_AVATAR_BYTES = 1 * 1024 * 1024; // 1 MB

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image file.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Image compression failed.'))),
      'image/jpeg',
      quality
    );
  });
}

export async function resizeAvatarToUnder1MB(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file for your profile photo.');
  }

  const img = await loadImage(file);
  const maxDimension = 1024;
  const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  let quality = 0.85;
  let blob = await canvasToBlob(canvas, quality);

  while (blob.size > MAX_AVATAR_BYTES && quality > 0.45) {
    quality -= 0.1;
    blob = await canvasToBlob(canvas, quality);
  }

  while (blob.size > MAX_AVATAR_BYTES && canvas.width > 480) {
    canvas.width = Math.round(canvas.width * 0.75);
    canvas.height = Math.round(canvas.height * 0.75);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    blob = await canvasToBlob(canvas, 0.75);
  }

  if (blob.size > MAX_AVATAR_BYTES) {
    throw new Error('Profile photo could not be compressed under 1 MB.');
  }

  const safeName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
  return new File([blob], safeName, { type: 'image/jpeg' });
}

export async function uploadLecturerAvatar(params: {
  userId: string;
  file: File;
}): Promise<string> {
  const err = validateAvatarUploadFile(params.file);
  if (err) throw new Error(err);

  const compressed = await resizeAvatarToUnder1MB(params.file);
  const safePath = `${params.userId}/avatar_${Date.now()}.jpg`;

  try {
    const { error } = await supabase.storage
      .from('lecturer-credentials')
      .upload(safePath, compressed, {
        cacheControl: '3600',
        upsert: true,
        contentType: 'image/jpeg',
      });

    if (!error) {
      const { data } = supabase.storage.from('lecturer-credentials').getPublicUrl(safePath);
      if (data?.publicUrl) return data.publicUrl;
    }
  } catch {
    // Fall through to server-side upload fallback
  }

  try {
    const token = await getAccessToken();
    const rawDataUrl = await fileToDataUrl(compressed);
    const res = await resilientFetch('/api/lecturers/upload-avatar', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dataUrl: rawDataUrl, fileName: params.file.name }),
    }, { timeoutMs: 25_000 });
    if (res.ok) {
      const payload = (await res.json()) as { url?: string };
      if (typeof payload.url === 'string' && payload.url.trim()) {
        return payload.url.trim();
      }
    }
  } catch {
    // Fall through
  }

  throw new Error('Unable to upload profile photo. Try a smaller image or paste an https:// URL.');
}

export async function uploadLecturerProofFile(params: {
  userId: string;
  file: File;
}): Promise<{ path: string; name: string }> {
  const err = validateProofUploadFile(params.file);
  if (err) throw new Error(err);

  const safeName = params.file.name.replace(/[^A-Za-z0-9._-]/g, '_');
  const objectPath = `${params.userId}/${Date.now()}_${safeName}`;
  try {
    const contentType = resolveUploadContentType(params.file);
    const { error } = await supabase.storage
      .from('lecturer-credentials')
      .upload(objectPath, params.file, {
        cacheControl: '3600',
        upsert: true,
        contentType,
      });

    if (error) {
      throw new Error(formatStorageUploadError('lecturer-credentials', error.message));
    }
    return { path: objectPath, name: params.file.name };
  } catch (uploadErr) {
    throw toFriendlyFetchError(
      uploadErr,
      'Unable to upload proof document right now. Check your connection or paste an external https:// link.'
    );
  }
}

export async function fetchAdminPendingLecturers(adminToken: string): Promise<{
  pendingLecturers: LecturerVerificationRecord[];
  count: number;
  usingServiceRole: boolean;
}> {
  try {
    const res = await resilientFetch('/api/admin/lecturers/pending', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const data = (await res.json()) as {
      pendingLecturers?: LecturerVerificationRecord[];
      count?: number;
      usingServiceRole?: boolean;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to load pending lecturer applications.');
    }
    return {
      pendingLecturers: Array.isArray(data.pendingLecturers) ? data.pendingLecturers : [],
      count: Number(data.count ?? 0),
      usingServiceRole: Boolean(data.usingServiceRole),
    };
  } catch (err) {
    throw toFriendlyFetchError(err, 'Unable to load pending lecturer applications.');
  }
}

export interface AdminLecturersDirectorySummary {
  totalApproved: number;
  totalPending: number;
  totalRejectedOrSuspended: number;
  avgHourlyRateZmw: number;
}

export async function fetchAdminLecturersDirectory(params: {
  adminToken: string;
  status?: 'approved' | 'pending' | 'rejected' | 'all';
  search?: string;
}): Promise<{
  lecturers: LecturerVerificationRecord[];
  count: number;
  summary: AdminLecturersDirectorySummary;
  usingServiceRole: boolean;
}> {
  try {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    const res = await resilientFetch(`/api/admin/lecturers?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${params.adminToken}` },
    });
    const data = (await res.json()) as {
      lecturers?: LecturerVerificationRecord[];
      count?: number;
      summary?: AdminLecturersDirectorySummary;
      usingServiceRole?: boolean;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to load lecturers directory.');
    }
    return {
      lecturers: Array.isArray(data.lecturers) ? data.lecturers : [],
      count: Number(data.count ?? 0),
      summary: data.summary ?? {
        totalApproved: 0,
        totalPending: 0,
        totalRejectedOrSuspended: 0,
        avgHourlyRateZmw: 0,
      },
      usingServiceRole: Boolean(data.usingServiceRole),
    };
  } catch (err) {
    throw toFriendlyFetchError(err, 'Unable to load lecturers directory right now. Please tap Refresh.');
  }
}

export async function reviewLecturerApplication(params: {
  adminToken: string;
  lecturerId: string;
  action: 'approve' | 'request_info' | 'suspend' | 'reject';
  note?: string;
  reason?: string;
}): Promise<{
  profile: Profile;
  lecturerProfile: LecturerVerificationRecord;
}> {
  try {
    const res = await resilientFetch(`/api/admin/lecturers/${encodeURIComponent(params.lecturerId)}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.adminToken}`,
      },
      body: JSON.stringify({
        action: params.action,
        note: params.note,
        reason: params.reason,
      }),
    });
    const data = (await res.json()) as {
      profile?: Profile;
      lecturerProfile?: LecturerVerificationRecord;
      error?: string;
    };
    if (!res.ok || !data.lecturerProfile) {
      throw new Error(data.error || 'Unable to process lecturer review.');
    }
    return {
      profile: data.profile as Profile,
      lecturerProfile: data.lecturerProfile,
    };
  } catch (err) {
    throw toFriendlyFetchError(err, 'Unable to process lecturer review right now. Please try again.');
  }
}

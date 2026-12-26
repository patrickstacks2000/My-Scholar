import { supabase } from './supabase';

export const SOCIAL_BUCKET = 'social-hub-files';
export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

export function extractStoragePath(
  value: string | null | undefined,
  bucket = SOCIAL_BUCKET
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return trimmed.replace(/^\/+/, '');
  }

  try {
    const url = new URL(trimmed);
    const markers = [
      `/storage/v1/object/public/${bucket}/`,
      `/storage/v1/object/sign/${bucket}/`,
      `/storage/v1/object/authenticated/${bucket}/`,
      `/object/public/${bucket}/`,
      `/object/sign/${bucket}/`,
    ];

    for (const marker of markers) {
      const idx = url.pathname.indexOf(marker);
      if (idx !== -1) {
        return decodeURIComponent(url.pathname.slice(idx + marker.length));
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function resolveMediaUrl(
  value: string | null | undefined,
  options: { bucket?: string; isPrivateBucket?: boolean; expiresInSec?: number } = {}
): Promise<string | null> {
  if (!value) return null;
  const bucket = options.bucket ?? SOCIAL_BUCKET;
  const path = extractStoragePath(value, bucket);

  if (!path) {
    return value.startsWith('https://') || value.startsWith('http://') ? value : null;
  }

  if (options.isPrivateBucket) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(path, options.expiresInSec ?? 3600);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  }

  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

export interface StorageBackupContext {
  supabaseUrl: string;
  serverKey: string;
  usingServiceRole: boolean;
}

const COMPACT_META_ALLOWED_SCALARS = new Set([
  'is_verified_lecturer',
  'lecturer_verified',
  'lecturer_status',
  'verification_status',
  'onboarding_completed',
  'ai_screening_status',
  'ai_screening_score',
  'reviewed_at',
  'reviewed_by',
  'lecturer_submitted_at',
  'session_rate_zmw',
  'session_duration_mins',
  'teaching_mode',
  'is_self_employed',
  'years_of_experience',
]);

export function parseImageDataUri(
  raw: string | null | undefined
): { mime: string; ext: string; buffer: Buffer } | null {
  const val = String(raw ?? '').trim();
  const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(val);
  if (!match) return null;
  const sub = match[1].toLowerCase();
  const ext = sub === 'jpeg' ? 'jpg' : sub;
  const mime = sub === 'jpg' ? 'image/jpeg' : `image/${sub}`;
  try {
    const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) return null;
    return { mime, ext, buffer };
  } catch {
    return null;
  }
}

export async function uploadImageDataUriToStorage(params: {
  supabaseUrl: string;
  serverKey: string;
  usingServiceRole: boolean;
  userId: string;
  dataUri: string;
  userAccessToken?: string;
}): Promise<string | null> {
  if (!params.userId || !/^[A-Za-z0-9-]+$/.test(params.userId)) return null;
  const parsed = parseImageDataUri(params.dataUri);
  if (!parsed) return null;

  const authBearer = params.usingServiceRole
    ? params.serverKey
    : params.userAccessToken || params.serverKey;
  const objectPath = `${params.userId}/avatar_${Date.now()}.${parsed.ext}`;

  try {
    const res = await fetch(
      `${params.supabaseUrl}/storage/v1/object/lecturer-credentials/${objectPath}`,
      {
        method: 'POST',
        headers: {
          apikey: params.serverKey,
          Authorization: `Bearer ${authBearer}`,
          'Content-Type': parsed.mime,
          'x-upsert': 'true',
          'cache-control': '3600',
        },
        body: new Uint8Array(parsed.buffer),
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) return null;
    return `${params.supabaseUrl}/storage/v1/object/public/lecturer-credentials/${objectPath}`;
  } catch {
    return null;
  }
}

export function compactLecturerMetaForJwt(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const compact: Record<string, unknown> = {};

  for (const key of COMPACT_META_ALLOWED_SCALARS) {
    const val = raw[key];
    if (val === undefined) continue;
    if (typeof val === 'string') {
      if (val.startsWith('data:')) continue;
      compact[key] = val.slice(0, 120);
    } else if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
      compact[key] = val;
    }
  }

  for (const shortKey of ['department', 'program_name', 'specialization', 'qualification_doc_name']) {
    const val = raw[shortKey];
    if (typeof val === 'string' && val.trim() && !val.trim().startsWith('data:')) {
      compact[shortKey] = val.trim().slice(0, 120);
    }
  }

  for (const urlKey of ['avatar_url', 'qualification_doc_url']) {
    const val = typeof raw[urlKey] === 'string' ? raw[urlKey].trim() : '';
    if (val && !val.startsWith('data:') && val.length <= 400) {
      compact[urlKey] = val;
    }
  }

  if (Array.isArray(raw.courses_taught)) {
    compact.courses_taught = raw.courses_taught
      .map((item) => String(item ?? '').trim())
      .filter((s) => Boolean(s) && !s.startsWith('data:'))
      .slice(0, 8)
      .map((s) => s.slice(0, 50));
  }

  if (typeof raw.availability === 'string' && raw.availability.trim() && !raw.availability.startsWith('data:')) {
    compact.availability = raw.availability.trim().slice(0, 140);
  }

  // Hard cap total JSON footprint so JWT headers stay tiny (< 1.6 KB)
  let serialized = JSON.stringify(compact);
  if (serialized.length > 1400) {
    delete compact.courses_taught;
    delete compact.availability;
    delete compact.qualification_doc_name;
    serialized = JSON.stringify(compact);
  }
  if (serialized.length > 1400) {
    delete compact.avatar_url;
    delete compact.qualification_doc_url;
  }

  return compact;
}

export function isAuthMetadataOversized(
  userMetadata: Record<string, unknown> | null | undefined
): boolean {
  if (!userMetadata || typeof userMetadata !== 'object') return false;
  try {
    const serialized = JSON.stringify(userMetadata);
    if (serialized.length > 2200) return true;
    const lect = userMetadata.lecturer_verification;
    if (lect && typeof lect === 'object') {
      const rec = lect as Record<string, unknown>;
      for (const val of Object.values(rec)) {
        if (typeof val === 'string' && val.trim().startsWith('data:')) return true;
      }
      if (JSON.stringify(rec).length > 1800) return true;
    }
  } catch {
    return true;
  }
  return false;
}

export async function writeExtendedProfileStorageBackup(
  ctx: StorageBackupContext,
  userId: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (!ctx.usingServiceRole || !userId || !/^[A-Za-z0-9-]+$/.test(userId)) return;
  const sanitized = { ...payload };
  if (typeof sanitized.avatar_url === 'string' && sanitized.avatar_url.startsWith('data:') && sanitized.avatar_url.length > 35_000) {
    delete sanitized.avatar_url;
  }
  const objectPath = `${userId}/_lecturer_profile.json`;
  try {
    await fetch(`${ctx.supabaseUrl}/storage/v1/object/lecturer-credentials/${objectPath}`, {
      method: 'POST',
      headers: {
        apikey: ctx.serverKey,
        Authorization: `Bearer ${ctx.serverKey}`,
        'Content-Type': 'application/json',
        'x-upsert': 'true',
      },
      body: JSON.stringify(sanitized),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // Non-fatal backup write
  }
}

export async function readExtendedProfileStorageBackup(
  ctx: StorageBackupContext,
  userId: string
): Promise<Record<string, unknown> | null> {
  if (!ctx.usingServiceRole || !userId || !/^[A-Za-z0-9-]+$/.test(userId)) return null;
  const objectPath = `${userId}/_lecturer_profile.json`;
  try {
    const res = await fetch(
      `${ctx.supabaseUrl}/storage/v1/object/authenticated/lecturer-credentials/${objectPath}`,
      {
        headers: {
          apikey: ctx.serverKey,
          Authorization: `Bearer ${ctx.serverKey}`,
        },
        signal: AbortSignal.timeout(5_000),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    return json && typeof json === 'object' ? json : null;
  } catch {
    return null;
  }
}

export async function compactLecturerAuthMetadata(params: {
  supabaseUrl: string;
  serverKey: string;
  usingServiceRole: boolean;
  userId: string;
  userAccessToken?: string;
  existingUserMetadata?: Record<string, unknown> | null;
  extraPatch?: Record<string, unknown> | null;
}): Promise<{
  compacted: boolean;
  cleanedUserMetadata: Record<string, unknown>;
  resolvedAvatarUrl: string | null;
}> {
  let prevMeta: Record<string, unknown> = params.existingUserMetadata ?? {};
  if (!params.existingUserMetadata && params.userId && /^[A-Za-z0-9-]+$/.test(params.userId)) {
    try {
      const target = params.usingServiceRole
        ? `${params.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(params.userId)}`
        : `${params.supabaseUrl}/auth/v1/user`;
      const bearer = params.usingServiceRole ? params.serverKey : params.userAccessToken || '';
      if (bearer) {
        const res = await fetch(target, {
          headers: {
            apikey: params.serverKey,
            Authorization: `Bearer ${bearer}`,
          },
          signal: AbortSignal.timeout(8_000),
        });
        if (res.ok) {
          const json = (await res.json()) as { user_metadata?: Record<string, unknown> };
          if (json?.user_metadata && typeof json.user_metadata === 'object') {
            prevMeta = json.user_metadata;
          }
        }
      }
    } catch {
      // Proceed with empty prevMeta
    }
  }

  const prevLect =
    prevMeta.lecturer_verification && typeof prevMeta.lecturer_verification === 'object'
      ? (prevMeta.lecturer_verification as Record<string, unknown>)
      : {};
  const mergedLect: Record<string, unknown> = {
    ...prevLect,
    ...(params.extraPatch ?? {}),
  };

  let resolvedAvatarUrl =
    typeof mergedLect.avatar_url === 'string' && mergedLect.avatar_url.trim()
      ? mergedLect.avatar_url.trim()
      : null;

  if (resolvedAvatarUrl && resolvedAvatarUrl.startsWith('data:image/')) {
    const uploadedUrl = await uploadImageDataUriToStorage({
      supabaseUrl: params.supabaseUrl,
      serverKey: params.serverKey,
      usingServiceRole: params.usingServiceRole,
      userId: params.userId,
      dataUri: resolvedAvatarUrl,
      userAccessToken: params.userAccessToken,
    });
    if (uploadedUrl) {
      resolvedAvatarUrl = uploadedUrl;
      mergedLect.avatar_url = uploadedUrl;
      if (params.usingServiceRole) {
        // Best-effort update to profiles.avatar_url (silently ignored if column doesn't exist)
        await fetch(
          `${params.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(params.userId)}`,
          {
            method: 'PATCH',
            headers: {
              apikey: params.serverKey,
              Authorization: `Bearer ${params.serverKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ avatar_url: uploadedUrl }),
            signal: AbortSignal.timeout(6_000),
          }
        ).catch(() => undefined);
      }
    } else {
      delete mergedLect.avatar_url;
      resolvedAvatarUrl = null;
    }
  }

  if (params.usingServiceRole && Object.keys(mergedLect).length > 0) {
    await writeExtendedProfileStorageBackup(
      {
        supabaseUrl: params.supabaseUrl,
        serverKey: params.serverKey,
        usingServiceRole: params.usingServiceRole,
      },
      params.userId,
      mergedLect
    );
  }

  // Strip any oversized/data-URI keys from top-level user_metadata too
  const cleanedTopMeta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(prevMeta)) {
    if (k === 'lecturer_verification') continue;
    if (typeof v === 'string' && (v.startsWith('data:') || v.length > 500)) continue;
    cleanedTopMeta[k] = v;
  }

  const compactLect = compactLecturerMetaForJwt(mergedLect);
  const cleanedUserMetadata: Record<string, unknown> =
    Object.keys(compactLect).length > 0
      ? { ...cleanedTopMeta, lecturer_verification: compactLect }
      : cleanedTopMeta;

  let compacted = false;
  try {
    if (params.usingServiceRole && params.userId && /^[A-Za-z0-9-]+$/.test(params.userId)) {
      const putRes = await fetch(
        `${params.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(params.userId)}`,
        {
          method: 'PUT',
          headers: {
            apikey: params.serverKey,
            Authorization: `Bearer ${params.serverKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ user_metadata: cleanedUserMetadata }),
          signal: AbortSignal.timeout(10_000),
        }
      );
      compacted = putRes.ok;
    } else if (params.userAccessToken) {
      const putRes = await fetch(`${params.supabaseUrl}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: params.serverKey,
          Authorization: `Bearer ${params.userAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ data: cleanedUserMetadata }),
        signal: AbortSignal.timeout(10_000),
      });
      compacted = putRes.ok;
    }
  } catch {
    compacted = false;
  }

  return {
    compacted,
    cleanedUserMetadata,
    resolvedAvatarUrl,
  };
}

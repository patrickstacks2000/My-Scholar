import crypto from 'node:crypto';
import type { Request } from 'express';
import {
  supabaseAdmin,
  SUPABASE_SERVICE_ROLE_KEY,
} from './supabaseAdmin.ts';
import { verifyAdminToken } from './adminToken.ts';

export const SYNTHETIC_ADMIN_PROFILE_ID = '00000000-0000-4000-8000-000000000001';
const ADMIN_PORTAL_FALLBACK_EMAIL = 'admin@myscholar.zm';

export interface DmCallerIdentity {
  userId: string;
  isAdmin: boolean;
  viaAdminPortal: boolean;
  isFallbackProfile: boolean;
  displayName: string;
  role: string;
  email?: string;
}

interface AdminProfileCandidate {
  id: string;
  username?: string | null;
  full_name?: string | null;
  role?: string | null;
  is_admin?: boolean | null;
  is_suspended?: boolean | null;
  created_at?: string | null;
}

const cachedPortalAdminByUsername = new Map<
  string,
  { userId: string; displayName: string; email?: string; expiresAt: number }
>();

export function extractAuthHeaderFromHttpRequest(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && /^Bearer\s+\S+/i.test(authHeader.trim())) {
    return authHeader.trim();
  }
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string' && cookieHeader.trim()) {
    const cookies = cookieHeader.split(';');
    for (const part of cookies) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      const rawValue = part.slice(idx + 1).trim();
      if (!rawValue) continue;
      if (name === 'sb-access-token' || name === 'access_token' || name === 'myscholar_admin_token') {
        try {
          const val = decodeURIComponent(rawValue).trim();
          if (val) return `Bearer ${val}`;
        } catch {
          if (rawValue) return `Bearer ${rawValue}`;
        }
      }
      if (/^sb-[a-z0-9-]+-auth-token$/i.test(name)) {
        try {
          const decoded = decodeURIComponent(rawValue);
          const cleaned = decoded.startsWith('base64-')
            ? Buffer.from(decoded.slice(7), 'base64').toString('utf8')
            : decoded;
          const parsed = JSON.parse(cleaned) as { access_token?: unknown } | unknown[];
          if (Array.isArray(parsed) && typeof parsed[0] === 'string' && parsed[0].trim()) {
            return `Bearer ${parsed[0].trim()}`;
          }
          if (
            parsed &&
            typeof parsed === 'object' &&
            typeof (parsed as { access_token?: unknown }).access_token === 'string'
          ) {
            return `Bearer ${String((parsed as { access_token: string }).access_token).trim()}`;
          }
        } catch {
          // Ignore malformed auth cookie
        }
      }
    }
  }
  return undefined;
}

export function pickPreferredAdminProfile(
  rows: ReadonlyArray<AdminProfileCandidate>,
  preferredUsername?: string
): AdminProfileCandidate | null {
  const active = rows.filter(
    (row) =>
      Boolean(row?.id) &&
      row.is_suspended !== true &&
      (String(row.role ?? '').trim().toLowerCase() === 'admin' || row.is_admin === true)
  );
  if (!active.length) return null;

  const nonSyntheticActive = active.filter(
    (row) => row.id.toLowerCase() !== SYNTHETIC_ADMIN_PROFILE_ID
  );
  const pool = nonSyntheticActive.length > 0 ? nonSyntheticActive : active;

  const cleanUser = (preferredUsername ?? '').trim().toLowerCase();
  if (cleanUser) {
    const byUsername = pool.find(
      (row) => String(row.username ?? '').trim().toLowerCase() === cleanUser
    );
    if (byUsername) return byUsername;
  }

  return [...pool].sort((a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : Number.MAX_SAFE_INTEGER;
    const tb = b.created_at ? Date.parse(b.created_at) : Number.MAX_SAFE_INTEGER;
    return ta - tb;
  })[0];
}

export async function getCallerProfileInfo(
  userId: string
): Promise<{ isAdmin: boolean; isSuspended: boolean; displayName: string; role: string }> {
  try {
    let { data, error } = await supabaseAdmin
      .from('profiles')
      .select('role, is_admin, is_suspended, full_name, username')
      .eq('id', userId)
      .maybeSingle();

    if (error && (error.code === '42703' || error.code === 'PGRST204')) {
      const retry = await supabaseAdmin
        .from('profiles')
        .select('role, full_name, username')
        .eq('id', userId)
        .maybeSingle();
      data = retry.data as typeof data;
      error = retry.error;
    }

    if (error || !data) {
      return { isAdmin: false, isSuspended: false, displayName: 'A scholar', role: 'student' };
    }
    const row = data as {
      role?: string | null;
      is_admin?: boolean | null;
      is_suspended?: boolean | null;
      full_name?: string | null;
      username?: string | null;
    };
    const role = String(row.role ?? '').trim().toLowerCase() || 'student';
    const isSuspended = row.is_suspended === true;
    const isAdmin = !isSuspended && (role === 'admin' || row.is_admin === true);
    const displayName =
      String(row.full_name ?? '').trim() || String(row.username ?? '').trim() || 'A scholar';
    return { isAdmin, isSuspended, displayName, role };
  } catch {
    return { isAdmin: false, isSuspended: false, displayName: 'A scholar', role: 'student' };
  }
}

async function findExistingAdminAuthUserId(): Promise<{ id: string; email?: string } | null> {
  if (!SUPABASE_SERVICE_ROLE_KEY) return null;
  for (let page = 1; page <= 3; page += 1) {
    const { data: listData, error } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error || !Array.isArray(listData?.users) || listData.users.length === 0) {
      break;
    }
    const match = listData.users.find(
      (u) =>
        String(u.email ?? '').toLowerCase() === ADMIN_PORTAL_FALLBACK_EMAIL ||
        String((u.user_metadata as Record<string, unknown> | undefined)?.role ?? '').toLowerCase() ===
          'admin'
    );
    if (match?.id) {
      return { id: match.id, email: match.email ?? ADMIN_PORTAL_FALLBACK_EMAIL };
    }
    if (listData.users.length < 1000) break;
  }
  return null;
}

export async function resolveAdminPortalActor(
  adminUsername?: string
): Promise<{ userId: string; displayName: string; email?: string } | null> {
  const cleanKey = (adminUsername || 'admin').trim().toLowerCase() || 'admin';
  const cached = cachedPortalAdminByUsername.get(cleanKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { userId: cached.userId, displayName: cached.displayName, email: cached.email };
  }

  let rows: AdminProfileCandidate[] = [];
  const primaryQuery = await supabaseAdmin
    .from('profiles')
    .select('id, username, full_name, role, is_admin, is_suspended, created_at')
    .or(`role.eq.admin,is_admin.eq.true,id.eq.${SYNTHETIC_ADMIN_PROFILE_ID}`)
    .limit(25);

  if (!primaryQuery.error && Array.isArray(primaryQuery.data)) {
    rows = primaryQuery.data as AdminProfileCandidate[];
  } else {
    const fallbackQuery = await supabaseAdmin
      .from('profiles')
      .select('id, username, full_name, role, created_at')
      .or(`role.eq.admin,id.eq.${SYNTHETIC_ADMIN_PROFILE_ID}`)
      .limit(25);
    if (!fallbackQuery.error && Array.isArray(fallbackQuery.data)) {
      rows = fallbackQuery.data as AdminProfileCandidate[];
    }
  }

  const preferred = pickPreferredAdminProfile(rows, cleanKey);
  if (preferred && preferred.id.toLowerCase() !== SYNTHETIC_ADMIN_PROFILE_ID) {
    const displayName =
      String(preferred.full_name ?? '').trim() ||
      String(preferred.username ?? '').trim() ||
      'MyScholar Administrator';
    cachedPortalAdminByUsername.set(cleanKey, {
      userId: preferred.id,
      displayName,
      email: ADMIN_PORTAL_FALLBACK_EMAIL,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return { userId: preferred.id, displayName, email: ADMIN_PORTAL_FALLBACK_EMAIL };
  }

  if (!SUPABASE_SERVICE_ROLE_KEY) {
    if (preferred) {
      const displayName =
        String(preferred.full_name ?? '').trim() ||
        String(preferred.username ?? '').trim() ||
        'MyScholar Administrator';
      return { userId: preferred.id, displayName, email: ADMIN_PORTAL_FALLBACK_EMAIL };
    }
    return null;
  }

  // Bootstrap a persistent real auth.users + public.profiles admin record if none exists yet
  try {
    let existing = await findExistingAdminAuthUserId();
    let authUserId = existing?.id ?? null;

    if (!authUserId) {
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: ADMIN_PORTAL_FALLBACK_EMAIL,
        password: crypto.randomBytes(24).toString('hex'),
        email_confirm: true,
        user_metadata: {
          role: 'admin',
          username: cleanKey,
          full_name: 'MyScholar Administrator',
        },
      });
      if (!createErr && created?.user?.id) {
        authUserId = created.user.id;
      } else {
        existing = await findExistingAdminAuthUserId();
        authUserId = existing?.id ?? null;
      }
    }

    if (!authUserId) {
      return preferred
        ? {
            userId: preferred.id,
            displayName:
              String(preferred.full_name ?? '').trim() ||
              String(preferred.username ?? '').trim() ||
              'MyScholar Administrator',
            email: ADMIN_PORTAL_FALLBACK_EMAIL,
          }
        : null;
    }

    const baseUpsert = {
      id: authUserId,
      username: cleanKey,
      email: existing?.email || ADMIN_PORTAL_FALLBACK_EMAIL,
      role: 'admin',
      full_name: 'MyScholar Administrator',
      onboarding_completed: true,
    };

    const upsertRes = await supabaseAdmin
      .from('profiles')
      .upsert({ ...baseUpsert, is_admin: true }, { onConflict: 'id' });
    if (upsertRes.error && (upsertRes.error.code === '42703' || upsertRes.error.code === 'PGRST204')) {
      await supabaseAdmin.from('profiles').upsert(baseUpsert, { onConflict: 'id' });
    }

    cachedPortalAdminByUsername.set(cleanKey, {
      userId: authUserId,
      displayName: 'MyScholar Administrator',
      email: existing?.email || ADMIN_PORTAL_FALLBACK_EMAIL,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return {
      userId: authUserId,
      displayName: 'MyScholar Administrator',
      email: existing?.email || ADMIN_PORTAL_FALLBACK_EMAIL,
    };
  } catch {
    return null;
  }
}

export async function resolveCallerFromAuthHeader(
  authorization: string | undefined
): Promise<DmCallerIdentity | null> {
  if (!authorization || !/^Bearer\s+/i.test(authorization.trim())) return null;

  const adminToken = verifyAdminToken(authorization);
  if (adminToken.valid) {
    const actor = await resolveAdminPortalActor(adminToken.username).catch(() => null);
    if (actor?.userId) {
      return {
        userId: actor.userId,
        isAdmin: true,
        viaAdminPortal: true,
        isFallbackProfile: actor.userId.toLowerCase() === SYNTHETIC_ADMIN_PROFILE_ID,
        displayName: actor.displayName,
        role: 'admin',
        email: actor.email ?? ADMIN_PORTAL_FALLBACK_EMAIL,
      };
    }
    // Always honor a cryptographically valid Admin Portal token even if
    // SUPABASE_SERVICE_ROLE_KEY is absent or profiles lookup could not bootstrap.
    return {
      userId: SYNTHETIC_ADMIN_PROFILE_ID,
      isAdmin: true,
      viaAdminPortal: true,
      isFallbackProfile: true,
      displayName: 'MyScholar Administrator',
      role: 'admin',
      email: ADMIN_PORTAL_FALLBACK_EMAIL,
    };
  }

  const token = authorization.trim().replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    const authUserId = error ? null : data.user?.id ?? null;
    if (!authUserId) return null;

    const info = await getCallerProfileInfo(authUserId);
    if (info.isSuspended) return null;
    const isAdminFromMetadata =
      String((data.user?.user_metadata as Record<string, unknown> | undefined)?.role ?? '')
        .trim()
        .toLowerCase() === 'admin';
    const isAdmin = info.isAdmin || isAdminFromMetadata;

    return {
      userId: authUserId,
      isAdmin,
      viaAdminPortal: false,
      isFallbackProfile: false,
      displayName: info.displayName,
      role: isAdmin ? 'admin' : info.role,
      email: data.user?.email ?? undefined,
    };
  } catch {
    return null;
  }
}

export async function resolveDmCaller(req: Request): Promise<DmCallerIdentity | null> {
  const authorization = extractAuthHeaderFromHttpRequest(req);
  return resolveCallerFromAuthHeader(authorization);
}

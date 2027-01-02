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
  displayName: string;
  role: string;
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
  { userId: string; displayName: string; expiresAt: number }
>();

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

  const syntheticMatch = active.find(
    (row) => row.id.toLowerCase() === SYNTHETIC_ADMIN_PROFILE_ID
  );
  if (syntheticMatch) return syntheticMatch;

  const cleanUser = (preferredUsername ?? '').trim().toLowerCase();
  if (cleanUser) {
    const byUsername = active.find(
      (row) => String(row.username ?? '').trim().toLowerCase() === cleanUser
    );
    if (byUsername) return byUsername;
  }

  return [...active].sort((a, b) => {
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

async function resolveAdminPortalActor(
  adminUsername?: string
): Promise<{ userId: string; displayName: string } | null> {
  const cleanKey = (adminUsername || 'admin').trim().toLowerCase() || 'admin';
  const cached = cachedPortalAdminByUsername.get(cleanKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { userId: cached.userId, displayName: cached.displayName };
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
  if (preferred) {
    const displayName =
      String(preferred.full_name ?? '').trim() ||
      String(preferred.username ?? '').trim() ||
      'MyScholar Administrator';
    cachedPortalAdminByUsername.set(cleanKey, {
      userId: preferred.id,
      displayName,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return { userId: preferred.id, displayName };
  }

  if (!SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }

  // Bootstrap a persistent real auth.users + public.profiles admin record if none exists yet
  try {
    let authUserId: string | null = null;
    const { data: listData } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 200,
    });
    const existingAuth = (listData?.users ?? []).find(
      (u) =>
        String(u.email ?? '').toLowerCase() === ADMIN_PORTAL_FALLBACK_EMAIL ||
        String((u.user_metadata as Record<string, unknown> | undefined)?.role ?? '').toLowerCase() ===
          'admin'
    );
    if (existingAuth?.id) {
      authUserId = existingAuth.id;
    } else {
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
      }
    }

    if (!authUserId) return null;

    await supabaseAdmin
      .from('profiles')
      .upsert(
        {
          id: authUserId,
          username: cleanKey,
          email: ADMIN_PORTAL_FALLBACK_EMAIL,
          role: 'admin',
          full_name: 'MyScholar Administrator',
          onboarding_completed: true,
        },
        { onConflict: 'id' }
      );

    cachedPortalAdminByUsername.set(cleanKey, {
      userId: authUserId,
      displayName: 'MyScholar Administrator',
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return { userId: authUserId, displayName: 'MyScholar Administrator' };
  } catch {
    return null;
  }
}

export async function resolveDmCaller(req: Request): Promise<DmCallerIdentity | null> {
  const authorization = req.headers.authorization;
  if (!authorization || !/^Bearer\s+/i.test(authorization.trim())) return null;

  const adminToken = verifyAdminToken(authorization);
  if (adminToken.valid) {
    const actor = await resolveAdminPortalActor(adminToken.username);
    if (!actor) return null;
    return {
      userId: actor.userId,
      isAdmin: true,
      viaAdminPortal: true,
      displayName: actor.displayName,
      role: 'admin',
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
    return {
      userId: authUserId,
      isAdmin: info.isAdmin,
      viaAdminPortal: false,
      displayName: info.displayName,
      role: info.role,
    };
  } catch {
    return null;
  }
}

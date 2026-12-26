import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_URL =
  process.env.SUPABASE_URL?.trim() ||
  process.env.VITE_SUPABASE_URL?.trim() ||
  'https://vppnkktmckbnjehzpnbq.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_ANON_KEY?.trim() ||
  process.env.VITE_SUPABASE_ANON_KEY?.trim() ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  'sb_publishable_H6276gzvVlT9h9usoyk4sA_iv4weIPd';
export const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';

export const supabaseAdminKey = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_PUBLISHABLE_KEY;

if (!SUPABASE_SERVICE_ROLE_KEY) {
  console.warn(
    '[SERVER WARNING] SUPABASE_SERVICE_ROLE_KEY is not configured. Falling back to publishable key.'
  );
}

export const supabaseAdmin = createClient(SUPABASE_URL, supabaseAdminKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

export function extractSupabaseJwtFromAuthHeader(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const token = authHeader.trim().replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  // Standard Supabase JWTs have 3 dot-separated base64url segments (unlike 2-part HMAC admin tokens).
  return token.split('.').length === 3 ? token : null;
}

export function createScopedSupabaseClient(bearerOrAuthHeader?: string | null): SupabaseClient {
  if (SUPABASE_SERVICE_ROLE_KEY) {
    return supabaseAdmin;
  }
  const jwt = extractSupabaseJwtFromAuthHeader(bearerOrAuthHeader ?? undefined);
  if (!jwt) {
    return supabaseAdmin;
  }
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
    },
  });
}

import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = process.env.SUPABASE_URL || 'https://vppnkktmckbnjehzpnbq.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_ANON_KEY || 'sb_publishable_H6276gzvVlT9h9usoyk4sA_iv4weIPd';
export const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || SUPABASE_PUBLISHABLE_KEY;

export const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

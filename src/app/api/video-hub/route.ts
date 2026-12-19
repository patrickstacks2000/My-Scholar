import { createClient } from '@supabase/supabase-js';

function normalizeHubRow(row: Record<string, unknown>): Record<string, unknown> {
  const externalUrl =
    typeof row.external_url === 'string' ? row.external_url.trim() || null : null;
  const videoStoragePath =
    typeof row.video_storage_path === 'string'
      ? row.video_storage_path.trim() || null
      : null;
  const rawType =
    typeof row.item_type === 'string'
      ? row.item_type
      : typeof row.video_type === 'string'
        ? row.video_type
        : typeof row.source_type === 'string'
          ? row.source_type
          : null;
  const itemType =
    rawType === 'uploaded_video' || rawType === 'external_link'
      ? rawType
      : videoStoragePath
        ? 'uploaded_video'
        : 'external_link';

  return {
    ...row,
    item_type: itemType,
    external_url: externalUrl,
    video_storage_path: videoStoragePath,
  };
}

export async function GET(req: Request): Promise<Response> {
  const supabaseUrl =
    (typeof process !== 'undefined' && process.env.SUPABASE_URL) ||
    'https://vppnkktmckbnjehzpnbq.supabase.co';
  const supabaseAnonKey =
    (typeof process !== 'undefined' && process.env.SUPABASE_ANON_KEY) ||
    'sb_publishable_H6276gzvVlT9h9usoyk4sA_iv4weIPd';

  const authHeader = req.headers.get('authorization')?.trim() ?? '';
  const bearerToken = /^Bearer\s+/i.test(authHeader)
    ? authHeader.replace(/^Bearer\s+/i, '').trim()
    : '';

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(bearerToken
      ? { global: { headers: { Authorization: `Bearer ${bearerToken}` } } }
      : {}),
  });

  try {
    let userId: string | null = null;
    if (bearerToken) {
      const { data: userData } = await supabase.auth.getUser(bearerToken);
      userId = userData?.user?.id ?? null;
    }

    if (userId) {
      const withCreatedBy = await supabase
        .from('video_hub_items')
        .select('*')
        .or(`is_published.eq.true,created_by.eq.${userId}`)
        .order('created_at', { ascending: false });

      if (!withCreatedBy.error) {
        return Response.json(
          {
            items: (withCreatedBy.data ?? []).map((row) =>
              normalizeHubRow(row as Record<string, unknown>)
            ),
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const withUserId = await supabase
        .from('video_hub_items')
        .select('*')
        .or(`is_published.eq.true,user_id.eq.${userId}`)
        .order('created_at', { ascending: false });

      if (!withUserId.error) {
        return Response.json(
          {
            items: (withUserId.data ?? []).map((row) =>
              normalizeHubRow(row as Record<string, unknown>)
            ),
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }
    }

    const { data, error } = await supabase
      .from('video_hub_items')
      .select('*')
      .eq('is_published', true)
      .order('created_at', { ascending: false });

    if (error) {
      return Response.json(
        { error: error.message },
        { status: 500, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return Response.json(
      {
        items: (data ?? []).map((row) => normalizeHubRow(row as Record<string, unknown>)),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Unable to load Video Hub items.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

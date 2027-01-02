import { Router, type Request, type Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import {
  extractSupabaseJwtFromAuthHeader,
  supabaseAdmin,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
} from '../lib/supabaseAdmin.ts';
import { resolveDmCaller } from '../lib/dmCaller.ts';

const router = Router();

router.get('/api/video-hub', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const caller = await resolveDmCaller(req);
  const bearerToken = extractSupabaseJwtFromAuthHeader(req.headers.authorization);
  const isAdmin = caller?.isAdmin === true;

  const client = isAdmin
    ? supabaseAdmin
    : createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
        ...(bearerToken
          ? {
              global: {
                headers: {
                  Authorization: `Bearer ${bearerToken}`,
                },
              },
            }
          : {}),
      });

  try {
    let itemsQuery = client
      .from('video_hub_items')
      .select('*')
      .eq('item_type', 'video');
    if (!isAdmin) {
      itemsQuery = itemsQuery.eq('is_published', true);
    }
    const { data, error } = await itemsQuery.order('created_at', { ascending: false });

    if (error) {
      const msg = `${error.message ?? ''} ${error.details ?? ''}`;
      if (error.code === '42P01' || error.code === 'PGRST205' || /video_hub_items/i.test(msg)) {
        const fb = await client
          .from('resources')
          .select('*')
          .eq('hub_type', 'video')
          .order('created_at', { ascending: false });
        if (!fb.error) {
          const rows = (fb.data ?? [])
            .filter((r) => isAdmin || (r as Record<string, unknown>).approval_status !== 'rejected')
            .map((row) => normalizeHubRow(row as Record<string, unknown>));
          res.json({ items: rows });
          return;
        }
      }
      res.status(500).json({ error: error.message });
      return;
    }

    const rows = (data ?? []).map((row) => normalizeHubRow(row as Record<string, unknown>));
    res.json({ items: rows });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to load Video Hub items.',
    });
  }
});

function normalizeHubRow(row: Record<string, unknown>): Record<string, unknown> {
  const externalUrl = typeof row.external_url === 'string' ? row.external_url.trim() || null : null;
  const videoStoragePath =
    typeof row.video_storage_path === 'string' ? row.video_storage_path.trim() || null : null;
  const rawType =
    typeof row.source_type === 'string'
      ? row.source_type
      : typeof row.item_type === 'string'
        ? row.item_type
        : typeof row.video_type === 'string'
          ? row.video_type
          : null;
  const sourceType =
    rawType === 'uploaded_file' || rawType === 'uploaded_video'
      ? 'uploaded_file'
      : rawType === 'external_link'
        ? 'external_link'
        : videoStoragePath
          ? 'uploaded_file'
          : 'external_link';

  return {
    ...row,
    source_type: sourceType,
    item_type: sourceType === 'uploaded_file' ? 'uploaded_video' : 'external_link',
    external_url: externalUrl,
    video_storage_path: videoStoragePath,
    file_size_bytes: typeof row.file_size_bytes === 'number' ? row.file_size_bytes : null,
  };
}

export default router;

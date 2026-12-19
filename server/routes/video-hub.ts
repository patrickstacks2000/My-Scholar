import { Router, type Request, type Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../lib/supabaseAdmin.ts';
import {
  runMultiSourceVideoDiscovery,
  type DiscoveredVideoItem,
  type VideoDiscoveryResponse,
} from '../../src/utils/videoDiscovery.ts';

const router = Router();

export type { DiscoveredVideoItem, VideoDiscoveryResponse };

export async function discoverVideos(rawQuery: string): Promise<VideoDiscoveryResponse> {
  return runMultiSourceVideoDiscovery(rawQuery, {
    youtubeApiKey: process.env.YOUTUBE_API_KEY,
    maxResults: 16,
  });
}

router.get('/api/video-hub/discover', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const payload = await discoverVideos(q);
  res.json(payload);
});

router.get('/api/video-hub', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const authHeader = req.headers.authorization?.trim() || '';
  const bearerToken = /^Bearer\s+/i.test(authHeader)
    ? authHeader.replace(/^Bearer\s+/i, '').trim()
    : '';

  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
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
    let userId: string | null = null;
    if (bearerToken) {
      const { data: userData } = await client.auth.getUser(bearerToken);
      userId = userData?.user?.id ?? null;
    }

    let query = client
      .from('video_hub_items')
      .select('*')
      .order('created_at', { ascending: false });

    if (userId) {
      // Rely on explicit OR filter when owner column exists, and fall back to RLS-scoped select if schema differs
      const withOwner = await client
        .from('video_hub_items')
        .select('*')
        .or(`is_published.eq.true,created_by.eq.${userId}`)
        .order('created_at', { ascending: false });

      if (!withOwner.error) {
        const rows = (withOwner.data ?? []).map((row) => normalizeHubRow(row as Record<string, unknown>));
        res.json({ items: rows });
        return;
      }

      const withUser = await client
        .from('video_hub_items')
        .select('*')
        .or(`is_published.eq.true,user_id.eq.${userId}`)
        .order('created_at', { ascending: false });

      if (!withUser.error) {
        const rows = (withUser.data ?? []).map((row) => normalizeHubRow(row as Record<string, unknown>));
        res.json({ items: rows });
        return;
      }
    }

    query = query.eq('is_published', true);
    const { data, error } = await query;

    if (error) {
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
  const rawType = typeof row.item_type === 'string'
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

export default router;

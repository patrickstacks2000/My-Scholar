import {
  runMultiSourceVideoDiscovery,
  type DiscoveredVideoItem,
} from '../../../../utils/videoDiscovery.ts';

export type { DiscoveredVideoItem };

export async function GET(req: Request): Promise<Response> {
  const reqUrl = new URL(req.url);
  const q = (reqUrl.searchParams.get('q') ?? '').trim().slice(0, 120);
  if (!q) {
    return Response.json(
      { items: [] },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const youtubeApiKey =
    typeof process !== 'undefined' ? process.env.YOUTUBE_API_KEY : undefined;

  const payload = await runMultiSourceVideoDiscovery(q, {
    youtubeApiKey,
    maxResults: 16,
  });

  return Response.json(payload, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

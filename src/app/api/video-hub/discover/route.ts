import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q')?.trim() || '';
  if (!q) {
    return NextResponse.json({ items: [] });
  }

  const results: Array<{
    id: string;
    title: string;
    topic: string;
    source: string;
    url: string;
    embedUrl?: string;
  }> = [];

  // 1. Official YouTube Data API (if configured)
  const ytKey = process.env.YOUTUBE_API_KEY;
  if (ytKey) {
    try {
      const endpoint = new URL('https://www.googleapis.com/youtube/v3/search');
      endpoint.searchParams.set('part', 'snippet');
      endpoint.searchParams.set('type', 'video');
      endpoint.searchParams.set('maxResults', '12');
      endpoint.searchParams.set('q', q);
      endpoint.searchParams.set('key', ytKey);

      const res = await fetch(endpoint.toString(), { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        for (const entry of data.items ?? []) {
          const id = entry?.id?.videoId;
          if (!id) continue;
          results.push({
            id: `yt-${id}`,
            title: entry?.snippet?.title || 'YouTube Video',
            topic: q,
            source: 'YouTube',
            url: `https://www.youtube.com/watch?v=${id}`,
            embedUrl: `https://www.youtube.com/embed/${id}`,
          });
        }
      }
    } catch {
      // Continue to fallback source
    }
  }

  // 2. Open archive fallback (no API key required)
  if (results.length === 0) {
    try {
      const iaUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
        `${q} AND mediatype:movies`
      )}&fl[]=identifier,title&rows=12&page=1&output=json`;
      const res = await fetch(iaUrl, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        for (const doc of data?.response?.docs ?? []) {
          if (!doc?.identifier) continue;
          results.push({
            id: `ia-${doc.identifier}`,
            title: doc.title || doc.identifier,
            topic: q,
            source: 'Internet Archive',
            url: `https://archive.org/details/${doc.identifier}`,
            embedUrl: `https://archive.org/embed/${doc.identifier}`,
          });
        }
      }
    } catch {
      // Ignore network errors
    }
  }

  return NextResponse.json({ items: results });
}

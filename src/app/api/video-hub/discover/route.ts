import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q')?.trim() || 'university economics accounting lecture';

  // 1. Free, no-key YouTube search via Piped API
  try {
    const pipedRes = await fetch(
      `https://pipedapi.kavin.rocks/search?q=${encodeURIComponent(q + ' lecture')}&filter=videos`,
      { next: { revalidate: 3600 } }
    );
    if (pipedRes.ok) {
      const data = await pipedRes.json();
      const items = (data.items ?? []).slice(0, 10).map((v: any) => {
        const videoId = v.url?.split('v=')[1]?.split('&')[0] || '';
        return {
          id: videoId || v.url,
          title: v.title || 'Study Lecture',
          topic: q,
          source: 'YouTube',
          url: videoId ? `https://www.youtube.com/watch?v=${videoId}` : v.url,
          embedUrl: videoId ? `https://www.youtube.com/embed/${videoId}` : undefined,
        };
      }).filter((i: any) => i.url);

      if (items.length > 0) return NextResponse.json({ items });
    }
  } catch {
    // Fall through to Internet Archive
  }

  // 2. Fallback: Free, no-key Internet Archive open lectures
  try {
    const iaRes = await fetch(
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}+AND+mediatype:movies&fl[]=identifier,title&rows=10&page=1&output=json`,
      { next: { revalidate: 3600 } }
    );
    if (iaRes.ok) {
      const iaData = await iaRes.json();
      const docs = iaData?.response?.docs ?? [];
      const items = docs.map((d: any) => ({
        id: d.identifier,
        title: d.title || 'Open Lecture',
        topic: q,
        source: 'Internet Archive',
        url: `https://archive.org/details/${d.identifier}`,
        embedUrl: `https://archive.org/embed/${d.identifier}`,
      }));
      return NextResponse.json({ items });
    }
  } catch {
    // Return empty array on network error
  }

  return NextResponse.json({ items: [] });
}

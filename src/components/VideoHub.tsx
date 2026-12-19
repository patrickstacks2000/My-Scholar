'use client';

import { useEffect, useMemo, useState } from 'react';

interface HubItem {
  id: string;
  item_type?: 'uploaded_video' | 'external_link';
  title: string;
  topic?: string;
  subtopic?: string;
  category?: string;
  video_storage_path?: string;
  thumbnail_url?: string;
  external_url?: string;
  source_label?: string;
  vid?: string;
}

function getEmbedConfig(item: HubItem): {
  kind: 'iframe' | 'video' | 'link';
  src?: string;
  platform: string;
} {
  if (item.video_storage_path) {
    return { kind: 'video', src: item.video_storage_path, platform: 'Upload' };
  }

  const raw = item.external_url?.trim() || '';
  if (!raw) return { kind: 'link', platform: item.source_label || 'Link' };

  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      if (id) return { kind: 'iframe', src: `https://www.youtube.com/embed/${id}`, platform: 'YouTube' };
    }

    if (host.endsWith('youtube.com')) {
      const v = url.searchParams.get('v');
      const parts = url.pathname.split('/').filter(Boolean);
      const id = v || (parts[0] === 'shorts' || parts[0] === 'embed' ? parts[1] : undefined);
      if (id) return { kind: 'iframe', src: `https://www.youtube.com/embed/${id}`, platform: 'YouTube' };
    }

    if (host.endsWith('tiktok.com')) {
      const parts = url.pathname.split('/').filter(Boolean);
      const videoIndex = parts.findIndex((p) => p === 'video' || p === 'photo');
      const id = videoIndex >= 0 ? parts[videoIndex + 1] : undefined;
      if (id) {
        return {
          kind: 'iframe',
          src: `https://www.tiktok.com/player/v1/${id}`,
          platform: 'TikTok',
        };
      }
      return { kind: 'link', src: raw, platform: 'TikTok' };
    }

    if (host.endsWith('facebook.com') || host === 'fb.watch') {
      const embedUrl = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(raw)}&show_text=false`;
      return { kind: 'iframe', src: embedUrl, platform: 'Facebook' };
    }

    return { kind: 'link', src: raw, platform: item.source_label || host };
  } catch {
    return { kind: 'link', src: raw, platform: item.source_label || 'Link' };
  }
}

export default function VideoHub() {
  const [items, setItems] = useState<HubItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('All Topics');

  const loadFeed = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/video-hub', { cache: 'no-store' });
      if (!res.ok) throw new Error(`Failed to load feed (${res.status})`);
      const data = await res.json();
      setItems(Array.isArray(data) ? data : data.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load videos');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFeed();
  }, []);

  const topics = useMemo(() => {
    const set = new Set<string>(['All Topics']);
    for (const item of items) {
      const t = item.topic || item.category;
      if (t) set.add(t);
    }
    return Array.from(set);
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      const itemTopic = item.topic || item.category || 'All Topics';
      const matchesTopic = topic === 'All Topics' || itemTopic === topic;
      const matchesQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        (item.vid ?? '').toLowerCase().includes(q) ||
        (item.subtopic ?? '').toLowerCase().includes(q);
      return matchesTopic && matchesQuery;
    });
  }, [items, query, topic]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by vid or topic"
          className="flex-1 min-w-[180px] rounded-lg border px-3 py-2 text-sm"
        />
        <select
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm bg-white"
        >
          {topics.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={loadFeed}
          className="rounded-lg border px-3 py-2 text-sm font-medium"
        >
          Refresh
        </button>
      </div>

      {loading && <p className="text-sm text-gray-500 py-6">Loading study feed...</p>}
      {error && <p className="text-sm text-red-600 py-4">{error}</p>}

      {!loading && !error && filtered.length === 0 && (
        <div className="rounded-xl border p-6 text-center text-sm text-gray-500">
          0 videos in this view yet. Add a YouTube, TikTok, or Facebook study link to seed the feed.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4">
        {filtered.map((item) => {
          const embed = getEmbedConfig(item);
          return (
            <article key={item.id} className="rounded-xl border bg-white overflow-hidden shadow-sm">
              <div className="aspect-video w-full bg-black">
                {embed.kind === 'iframe' && embed.src && (
                  <iframe
                    src={embed.src}
                    title={item.title}
                    className="h-full w-full"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                )}
                {embed.kind === 'video' && embed.src && (
                  <video src={embed.src} controls className="h-full w-full" poster={item.thumbnail_url} />
                )}
                {embed.kind === 'link' && (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-white text-center">
                    <span className="text-xs uppercase tracking-wide opacity-80">{embed.platform}</span>
                    {embed.src && (
                      <a
                        href={embed.src}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-black"
                      >
                        Watch on {embed.platform}
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div className="p-3.5 flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-semibold uppercase text-blue-700">
                    {embed.platform}
                    {(item.topic || item.category) ? ` · ${item.topic || item.category}` : ''}
                  </span>
                  <h3 className="text-base font-semibold text-gray-900">{item.title}</h3>
                </div>
                {item.external_url && (
                  <a
                    href={item.external_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 text-xs font-medium text-blue-600 hover:underline"
                  >
                    Source
                  </a>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

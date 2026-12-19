'use client';

import { useEffect, useMemo, useState } from 'react';

interface FeedItem {
  id: string;
  title: string;
  topic?: string;
  url: string;
  source: string;
  embedUrl?: string;
  embeddable?: boolean;
  vid?: string;
}

const STARTER_STUDY_FEED: FeedItem[] = [
  {
    id: 'starter-1',
    title: 'Microeconomics: Supply, Demand & Equilibrium',
    topic: 'Economics',
    source: 'YouTube',
    url: 'https://www.youtube.com/watch?v=3e8p0f7pG2k',
    embedUrl: 'https://www.youtube.com/embed/3e8p0f7pG2k',
    embeddable: true,
    vid: 'ECON-101',
  },
  {
    id: 'starter-2',
    title: 'Financial Accounting Basics & Double Entry',
    topic: 'Accounting',
    source: 'YouTube',
    url: 'https://www.youtube.com/watch?v=yYX4o1Tvywk',
    embedUrl: 'https://www.youtube.com/embed/yYX4o1Tvywk',
    embeddable: true,
    vid: 'ACC-102',
  },
  {
    id: 'starter-3',
    title: 'Statistics & Probability Exam Revision',
    topic: 'Exam Review & Past Questions',
    source: 'YouTube',
    url: 'https://www.youtube.com/watch?v=xxpc-HPKN28',
    embedUrl: 'https://www.youtube.com/embed/xxpc-HPKN28',
    embeddable: true,
    vid: 'STAT-201',
  },
  {
    id: 'starter-4',
    title: 'Research Methods & Quantitative Analysis',
    topic: 'Core Theoretical Concepts',
    source: 'YouTube',
    url: 'https://www.youtube.com/watch?v=69qGp6C2B4s',
    embedUrl: 'https://www.youtube.com/embed/69qGp6C2B4s',
    embeddable: true,
    vid: 'RES-301',
  },
];

function normalizeItem(raw: any, index: number): FeedItem | null {
  const url = raw?.external_url || raw?.url || raw?.video_storage_path || '';
  if (!url) return null;

  let embedUrl: string | undefined;
  let embeddable = false;
  let source = raw?.source_label || raw?.source || 'Web';

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      if (id) {
        embedUrl = `https://www.youtube.com/embed/${id}`;
        embeddable = true;
        source = 'YouTube';
      }
    } else if (host.endsWith('youtube.com')) {
      const v = parsed.searchParams.get('v');
      const parts = parsed.pathname.split('/').filter(Boolean);
      const id = v || (parts[0] === 'shorts' || parts[0] === 'embed' ? parts[1] : undefined);
      if (id) {
        embedUrl = `https://www.youtube.com/embed/${id}`;
        embeddable = true;
        source = 'YouTube';
      }
    }
  } catch {
    embeddable = false;
  }

  return {
    id: String(raw?.id ?? `db-${index}`),
    title: raw?.title || 'Study Lecture',
    topic: raw?.topic || raw?.category || 'General Studies',
    url,
    source,
    embedUrl,
    embeddable,
    vid: raw?.vid,
  };
}

export default function VideoHub() {
  const [items, setItems] = useState<FeedItem[]>(STARTER_STUDY_FEED);
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('All Topics');
  const [searching, setSearching] = useState(false);

  const loadHub = async (searchTerm = '') => {
    setSearching(true);
    try {
      const [dbRes, discoverRes] = await Promise.allSettled([
        fetch('/api/video-hub', { cache: 'no-store' }),
        fetch(`/api/video-hub/discover?q=${encodeURIComponent(searchTerm || 'university lecture study')}`, {
          cache: 'no-store',
        }),
      ]);

      const merged: FeedItem[] = [];

      if (dbRes.status === 'fulfilled' && dbRes.value.ok) {
        const dbData = await dbRes.value.json();
        const list = Array.isArray(dbData) ? dbData : dbData?.items ?? [];
        list.forEach((row: any, i: number) => {
          const normalized = normalizeItem(row, i);
          if (normalized) merged.push(normalized);
        });
      }

      if (discoverRes.status === 'fulfilled' && discoverRes.value.ok) {
        const discData = await discoverRes.value.json();
        const discList = Array.isArray(discData) ? discData : discData?.items ?? [];
        discList.forEach((row: any, i: number) => {
          const normalized = normalizeItem(row, i + 1000);
          if (normalized && !merged.some((m) => m.url === normalized.url)) {
            merged.push(normalized);
          }
        });
      }

      if (merged.length > 0) {
        setItems(merged);
      } else if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const localMatches = STARTER_STUDY_FEED.filter(
          (i) => i.title.toLowerCase().includes(q) || (i.topic ?? '').toLowerCase().includes(q)
        );
        setItems(localMatches.length > 0 ? localMatches : STARTER_STUDY_FEED);
      } else {
        setItems(STARTER_STUDY_FEED);
      }
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    loadHub('');
  }, []);

  const topics = useMemo(() => {
    const set = new Set<string>(['All Topics']);
    items.forEach((i) => i.topic && set.add(i.topic));
    return Array.from(set);
  }, [items]);

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      const topicOk = topic === 'All Topics' || item.topic === topic;
      const queryOk =
        !q ||
        item.title.toLowerCase().includes(q) ||
        (item.vid ?? '').toLowerCase().includes(q) ||
        (item.topic ?? '').toLowerCase().includes(q);
      return topicOk && queryOk;
    });
  }, [items, query, topic]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadHub(query);
  };

  return (
    <div className="space-y-4">
      <form onSubmit={handleSearchSubmit} className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search lectures, topics, or vid..."
          className="flex-1 rounded-lg border px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={searching}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {searching ? 'Searching...' : 'Search'}
        </button>
      </form>

      <div className="flex items-center justify-between gap-2">
        <select
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          className="rounded-lg border bg-white px-3 py-2 text-sm"
        >
          {topics.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <span className="text-xs text-gray-500">{visibleItems.length} items</span>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {visibleItems.map((item) => (
          <article key={item.id} className="overflow-hidden rounded-xl border bg-white shadow-sm">
            {item.embeddable && item.embedUrl ? (
              <div className="aspect-video w-full bg-black">
                <iframe
                  src={item.embedUrl}
                  title={item.title}
                  className="h-full w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-3 p-3.5">
              <div className="min-w-0">
                <p className="text-xs text-gray-500">{item.topic || item.source}</p>
                <h3 className="truncate text-sm font-semibold text-gray-900">{item.title}</h3>
              </div>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50"
              >
                Open
              </a>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

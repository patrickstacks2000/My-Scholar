export interface DiscoveredVideoItem {
  id: string;
  title: string;
  topic: string;
  source: 'YouTube' | 'Dailymotion Education' | 'Internet Archive' | string;
  url: string;
  embedUrl?: string;
  durationSeconds?: number;
  channelName?: string;
}

export interface VideoDiscoveryResponse {
  items: DiscoveredVideoItem[];
  note?: string;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'onto',
  'over',
  'under',
  'about',
  'what',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'why',
  'how',
  'your',
  'our',
  'their',
  'they',
  'them',
  'then',
  'than',
  'are',
  'was',
  'were',
  'been',
  'being',
  'have',
  'has',
  'had',
  'does',
  'did',
  'but',
  'not',
  'can',
  'will',
  'shall',
  'should',
  'would',
  'could',
  'may',
  'might',
  'must',
  'all',
  'any',
  'some',
  'each',
  'every',
  'more',
  'most',
  'such',
  'only',
  'own',
  'same',
  'too',
  'very',
  'just',
  'also',
  'using',
  'use',
  'used',
  'via',
  'per',
]);

// Generic study framing words used when building topic queries;
// when specific subject keywords exist, relevance checks prioritize them.
const GENERIC_STUDY_WORDS = new Set([
  'exam',
  'exams',
  'review',
  'past',
  'question',
  'questions',
  'paper',
  'papers',
  'lecture',
  'lectures',
  'tutorial',
  'tutorials',
  'video',
  'videos',
  'course',
  'courses',
  'study',
  'guide',
  'notes',
  'lesson',
  'lessons',
  'topic',
  'topics',
  'core',
  'key',
  'basic',
  'basics',
  'overview',
  'introduction',
  'intro',
  'class',
  'session',
  'university',
]);

const EXCLUDED_NON_ACADEMIC_TITLE_PATTERN =
  /\b(city council|town council|county council|borough council|board meeting|county board|school board|zoning board|public meeting|public hearing|planning commission|c-?span|senate hearing|congressional hearing|house committee|subcommittee hearing|committee meeting|council meeting|regular meeting|special meeting|budget hearing|press briefing|white house briefing|city hall|parliamentary debate|municipal court|news bulletin|breaking news|live coverage|music video|official video|official audio|lyric video|prank|meme|vlog|gameplay|walkthrough|let'?s play|unboxing|asmr|trailer|full movie|movie clip|film clip|tv clip|lecture clip|cartoons?|nursery rhyme|comedy skit|parody|satire|rich or broke|tik\s?tok|compilation|reaction video|highlight reel|sports highlights)\b/i;

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

export function toSafeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function extractMeaningfulKeywords(query: string): string[] {
  const cleaned = query
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));

  return Array.from(new Set(cleaned));
}

function titleMatchesKeyword(normalizedTitle: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match at a word start so e.g. "econ" matches "economics" and "tax" matches "taxation",
  // while avoiding coincidental matches inside unrelated words.
  const regex = new RegExp(`\\b${escaped}`, 'i');
  return regex.test(normalizedTitle);
}

export function isTitleRelevantToQuery(
  title: string,
  query: string,
  options?: { strict?: boolean }
): boolean {
  const cleanTitle = title.trim();
  if (!cleanTitle) return false;
  if (EXCLUDED_NON_ACADEMIC_TITLE_PATTERN.test(cleanTitle)) {
    return false;
  }

  const allKeywords = extractMeaningfulKeywords(query);
  if (allKeywords.length === 0) return false;

  const subjectKeywords = allKeywords.filter((kw) => !GENERIC_STUDY_WORDS.has(kw));
  const checkKeywords = subjectKeywords.length > 0 ? subjectKeywords : allKeywords;

  const normalizedTitle = cleanTitle.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ');
  const matchedCount = checkKeywords.filter((kw) =>
    titleMatchesKeyword(normalizedTitle, kw)
  ).length;

  // For fallback sources (Dailymotion / Internet Archive), require at least 2 matching
  // subject keywords when the query has 2+ subject keywords so unrelated clips that
  // happen to share one broad word (e.g. "business" or "environment") are rejected.
  if (options?.strict && checkKeywords.length >= 2) {
    return matchedCount >= 2;
  }

  return matchedCount >= 1;
}

export function canonicalizeVideoUrl(rawUrl: string | null | undefined): string {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return '';
  const ytMatch = trimmed.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{6,})/i
  );
  if (ytMatch?.[1]) return `yt:${ytMatch[1].toLowerCase()}`;

  const dmMatch = trimmed.match(/dailymotion\.com\/(?:embed\/)?video\/([A-Za-z0-9]+)/i);
  if (dmMatch?.[1]) return `dm:${dmMatch[1].toLowerCase()}`;

  const iaMatch = trimmed.match(/archive\.org\/(?:embed|details)\/([A-Za-z0-9._-]+)/i);
  if (iaMatch?.[1]) return `ia:${iaMatch[1].toLowerCase()}`;

  return trimmed.replace(/\/+$/, '').toLowerCase();
}

export function getShortSourceBadge(source: string | null | undefined): string | null {
  const clean = (source ?? '').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (lower.includes('youtube')) return 'YouTube';
  if (lower.includes('dailymotion')) return 'Dailymotion';
  if (lower.includes('internet archive') || lower === 'archive.org') return 'Internet Archive';
  return null;
}

export function escapeArchiveLuceneTerm(input: string): string {
  return input.replace(/[\\"]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function buildInternetArchiveAcademicQuery(rawQuery: string): string {
  const escaped = escapeArchiveLuceneTerm(rawQuery);
  const allKeywords = extractMeaningfulKeywords(rawQuery);
  const subjectKeywords = allKeywords.filter((kw) => !GENERIC_STUDY_WORDS.has(kw));
  const titleTerms = (subjectKeywords.length > 0 ? subjectKeywords : allKeywords)
    .slice(0, 5)
    .map((kw) => `title:${escapeArchiveLuceneTerm(kw)}`);

  const subjectMatch =
    titleTerms.length > 0
      ? `(${titleTerms.join(' OR ')}) AND subject:("education" OR "lecture" OR "course" OR "tutorial" OR "exam")`
      : `subject:("education" OR "lecture" OR "course" OR "tutorial" OR "exam")`;

  const positive = escaped
    ? `(title:("${escaped}") OR (${subjectMatch}))`
    : `(${subjectMatch})`;

  return `(${positive} AND mediatype:movies) NOT (title:"city council" OR title:"town council" OR title:"board meeting" OR title:"CSPAN" OR title:"public meeting")`;
}

export function buildAnchoredSubtopicQuery(params: {
  currentSearch: string;
  programName?: string | null;
  subtopic: string;
}): string {
  const cleanSubtopic = params.subtopic.trim();
  if (!cleanSubtopic) return '';

  const cleanSearch = params.currentSearch.trim();
  const cleanProgram = (params.programName ?? '').trim();
  const anchor =
    cleanSearch && cleanSearch.toLowerCase() !== cleanSubtopic.toLowerCase()
      ? cleanSearch
      : cleanProgram;

  if (!anchor) return cleanSubtopic;

  const subtopicLower = cleanSubtopic.toLowerCase();
  const anchorLower = anchor.toLowerCase();
  if (subtopicLower.includes(anchorLower)) return cleanSubtopic;
  if (anchorLower.includes(subtopicLower)) return anchor;

  return `${anchor} ${cleanSubtopic}`.replace(/\s+/g, ' ').trim();
}

export function filterAndMergeDiscoveredVideos(
  query: string,
  candidates: DiscoveredVideoItem[],
  maxResults = 16,
  options?: { strict?: boolean; fallbackNote?: string }
): VideoDiscoveryResponse {
  const seenUrls = new Set<string>();
  const filtered: DiscoveredVideoItem[] = [];

  for (const item of candidates) {
    const safeUrl = toSafeHttpUrl(item.url);
    if (!safeUrl) continue;
    const cleanTitle = decodeHtmlEntities(item.title ?? '').trim();
    if (!cleanTitle) continue;
    if (!isTitleRelevantToQuery(cleanTitle, query, { strict: options?.strict })) continue;

    const key = canonicalizeVideoUrl(safeUrl);
    if (!key || seenUrls.has(key)) continue;
    seenUrls.add(key);

    filtered.push({
      ...item,
      title: cleanTitle,
      topic: query,
      url: safeUrl,
      embedUrl: toSafeHttpUrl(item.embedUrl),
    });

    if (filtered.length >= maxResults) {
      break;
    }
  }

  if (filtered.length === 0) {
    return {
      items: [],
      note: 'Add YOUTUBE_API_KEY for full YouTube lecture coverage.',
    };
  }

  return options?.fallbackNote
    ? { items: filtered, note: options.fallbackNote }
    : { items: filtered };
}

export async function runMultiSourceVideoDiscovery(
  rawQuery: string,
  options?: {
    youtubeApiKey?: string | null;
    maxResults?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<VideoDiscoveryResponse> {
  const q = rawQuery.trim().slice(0, 120);
  if (!q) {
    return { items: [] };
  }

  const ytKey = (options?.youtubeApiKey ?? '').trim().replace(/^["']|["']$/g, '');
  const maxResults = options?.maxResults ?? 16;
  const doFetch = options?.fetchImpl ?? fetch;

  const fetchYouTube = async (): Promise<{
    items: DiscoveredVideoItem[];
    errorReason?: string;
  }> => {
    if (!ytKey) return { items: [] };
    const endpoint = new URL('https://www.googleapis.com/youtube/v3/search');
    endpoint.searchParams.set('part', 'snippet');
    endpoint.searchParams.set('type', 'video');
    endpoint.searchParams.set('videoCategoryId', '27'); // Education
    endpoint.searchParams.set('relevanceLanguage', 'en');
    endpoint.searchParams.set('safeSearch', 'moderate');
    endpoint.searchParams.set('maxResults', '12');
    endpoint.searchParams.set('q', `${q} lecture tutorial`);
    endpoint.searchParams.set('key', ytKey);

    const res = await doFetch(endpoint.toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      let reason = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as {
          error?: { message?: string; errors?: Array<{ reason?: string }> };
        };
        const apiReason = errBody?.error?.errors?.[0]?.reason;
        const apiMsg = errBody?.error?.message ?? '';
        if (res.status === 401 && /API keys are not supported/i.test(apiMsg)) {
          reason =
            'YOUTUBE_API_KEY is not a YouTube Data API v3 key (use a Google Cloud API key starting with AIza... with YouTube Data API v3 enabled)';
        } else {
          const detail = [apiReason, apiMsg].filter(Boolean).join(': ');
          if (detail) {
            reason = `HTTP ${res.status} (${detail.slice(0, 140)})`;
          }
        }
      } catch {
        // ignore JSON parse errors
      }
      // Never leak key substring in any diagnostic note
      return {
        items: [],
        errorReason: reason.split(ytKey).join('[redacted]'),
      };
    }

    const data = (await res.json()) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: { title?: string; channelTitle?: string };
      }>;
    };

    const items: DiscoveredVideoItem[] = [];
    for (const entry of data.items ?? []) {
      const videoId = typeof entry?.id?.videoId === 'string' ? entry.id.videoId.trim() : '';
      if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) continue;
      const title =
        typeof entry?.snippet?.title === 'string' ? decodeHtmlEntities(entry.snippet.title.trim()) : '';
      if (!title) continue;
      items.push({
        id: `yt-${videoId}`,
        title,
        topic: q,
        source: 'YouTube',
        url: `https://www.youtube.com/watch?v=${videoId}`,
        embedUrl: `https://www.youtube.com/embed/${videoId}`,
        channelName:
          typeof entry?.snippet?.channelTitle === 'string'
            ? entry.snippet.channelTitle.trim() || undefined
            : undefined,
      });
    }
    return { items };
  };

  const fetchDailymotion = async (): Promise<DiscoveredVideoItem[]> => {
    const dmUrl = `https://api.dailymotion.com/videos?search=${encodeURIComponent(
      `${q} lecture OR tutorial`
    )}&fields=id,title,url,duration,owner.screenname&limit=10&family_filter=true&channel=school`;

    const res = await doFetch(dmUrl, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];

    const data = (await res.json()) as {
      list?: Array<{
        id?: string;
        title?: string;
        url?: string;
        duration?: number;
        'owner.screenname'?: string;
      }>;
    };

    const items: DiscoveredVideoItem[] = [];
    for (const entry of data.list ?? []) {
      const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
      if (!id || !/^[A-Za-z0-9]+$/.test(id)) continue;
      const title = typeof entry?.title === 'string' ? entry.title.trim() : '';
      if (!title) continue;
      const watchUrl =
        toSafeHttpUrl(entry.url) || `https://www.dailymotion.com/video/${encodeURIComponent(id)}`;
      items.push({
        id: `dm-${id}`,
        title,
        topic: q,
        source: 'Dailymotion Education',
        url: watchUrl,
        embedUrl: `https://www.dailymotion.com/embed/video/${encodeURIComponent(id)}`,
        durationSeconds:
          typeof entry.duration === 'number' && Number.isFinite(entry.duration) && entry.duration > 0
            ? Math.round(entry.duration)
            : undefined,
        channelName:
          typeof entry['owner.screenname'] === 'string'
            ? entry['owner.screenname'].trim() || undefined
            : undefined,
      });
    }
    return items;
  };

  const fetchInternetArchive = async (): Promise<DiscoveredVideoItem[]> => {
    const luceneQuery = buildInternetArchiveAcademicQuery(q);
    const iaUrl = new URL('https://archive.org/advancedsearch.php');
    iaUrl.searchParams.set('q', luceneQuery);
    iaUrl.searchParams.append('fl[]', 'identifier');
    iaUrl.searchParams.append('fl[]', 'title');
    iaUrl.searchParams.set('rows', '12');
    iaUrl.searchParams.set('page', '1');
    iaUrl.searchParams.set('output', 'json');

    const res = await doFetch(iaUrl.toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];

    const data = (await res.json()) as {
      response?: {
        docs?: Array<{
          identifier?: string;
          title?: string | string[];
        }>;
      };
    };

    const items: DiscoveredVideoItem[] = [];
    for (const doc of data?.response?.docs ?? []) {
      const identifier = typeof doc?.identifier === 'string' ? doc.identifier.trim() : '';
      if (!identifier || !/^[A-Za-z0-9._-]+$/.test(identifier)) continue;
      const rawTitle = Array.isArray(doc.title)
        ? doc.title.find((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : typeof doc.title === 'string'
          ? doc.title
          : undefined;
      const title = (rawTitle ?? '').trim();
      if (!title) continue;
      const encodedId = encodeURIComponent(identifier);
      items.push({
        id: `ia-${identifier}`,
        title,
        topic: q,
        source: 'Internet Archive',
        url: `https://archive.org/details/${encodedId}`,
        embedUrl: `https://archive.org/embed/${encodedId}`,
      });
    }
    return items;
  };

  // 1. Always try YouTube Data API v3 FIRST; return immediately if relevant videos are found.
  let ytErrorReason: string | undefined;
  if (ytKey) {
    try {
      const ytRes = await fetchYouTube();
      ytErrorReason = ytRes.errorReason;
      const ytFiltered = filterAndMergeDiscoveredVideos(q, ytRes.items, maxResults);
      if (ytFiltered.items.length > 0) {
        return ytFiltered;
      }
      if (!ytErrorReason && ytRes.items.length === 0) {
        ytErrorReason = 'No YouTube Education results matched this search query.';
      }
    } catch (err) {
      ytErrorReason = err instanceof Error ? err.message.slice(0, 120) : 'Network error';
    }
  }

  const fallbackNote = !ytKey
    ? 'Showing filtered fallback sources. Add YOUTUBE_API_KEY in Secrets for YouTube Education lectures.'
    : ytErrorReason
      ? `YouTube API unavailable (${ytErrorReason}) — showing fallback results.`
      : undefined;

  // 2. Fallback to Dailymotion Education (with stricter multi-keyword matching)
  try {
    const dmItems = await fetchDailymotion();
    const dmFiltered = filterAndMergeDiscoveredVideos(q, dmItems, maxResults, {
      strict: true,
      fallbackNote,
    });
    if (dmFiltered.items.length > 0) {
      return dmFiltered;
    }
  } catch {
    // Fall through to Internet Archive
  }

  // 3. Final fallback to strictly scoped Internet Archive
  try {
    const iaItems = await fetchInternetArchive();
    const iaFiltered = filterAndMergeDiscoveredVideos(q, iaItems, maxResults, {
      strict: true,
      fallbackNote,
    });
    if (iaFiltered.items.length > 0) {
      return iaFiltered;
    }
  } catch {
    // Return empty state below
  }

  return {
    items: [],
    note: fallbackNote || 'Add YOUTUBE_API_KEY for full YouTube lecture coverage.',
  };
}

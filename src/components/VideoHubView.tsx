import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Flag,
  Play,
  PlaySquare,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  fetchHubResources,
  fetchInstitutionsAndPrograms,
  fetchMyContributedResources,
  getFlaggedVideoReports,
  getSupabaseAccessToken,
  reportBrokenVideo,
} from '../lib/supabase';
import {
  VIDEO_HUB_CATEGORIES,
  canContributeToHub,
  canUploadResources,
  filterRealResourcesOnly,
  formatCategoryLabel,
  formatDurationSeconds,
  getContributionStatusBadge,
  getEmbeddableVideoInfo,
  getVideoExternalUrl,
  normalizeResourceVideos,
  type Institution,
  type Profile,
  type Resource,
} from '../utils/academic';
import { filterVideoHubResources } from '../utils/fileHubSearch';
import {
  buildAnchoredSubtopicQuery,
  canonicalizeVideoUrl,
  getShortSourceBadge,
} from '../utils/videoDiscovery';
import { fetchVideoHubTopicSuggestions } from '../utils/videoHubTopics';
import { UploadResourceModal } from './UploadResourceModal';

interface VideoHubViewProps {
  profile: Profile;
}

interface DiscoveredVideoItem {
  id: string;
  title: string;
  topic?: string;
  source?: string;
  url: string;
  embedUrl?: string;
}

interface VideoHubApiItem {
  id: string;
  title?: string;
  topic?: string | null;
  course_code?: string | null;
  category?: string | null;
  item_type?: 'uploaded_video' | 'external_link' | string | null;
  external_url?: string | null;
  video_storage_path?: string | null;
  duration_seconds?: number | null;
  is_published?: boolean | null;
  created_at?: string | null;
}

function toSafeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function canonicalVideoKey(item: Resource): string {
  const rawUrl = (item.external_url || item.media_url || item.video_url || '').trim();
  if (!rawUrl) return `id:${item.id}`;
  return canonicalizeVideoUrl(rawUrl) || `id:${item.id}`;
}

function resolveVideoSourceBadge(video: Resource): string | null {
  const fromCourse = getShortSourceBadge(video.course_code);
  if (fromCourse) return fromCourse;
  const rawUrl = (video.external_url || video.media_url || video.video_url || '').toLowerCase();
  if (rawUrl.includes('youtube.com') || rawUrl.includes('youtu.be')) return 'YouTube';
  if (rawUrl.includes('dailymotion.com')) return 'Dailymotion';
  if (rawUrl.includes('archive.org')) return 'Internet Archive';
  return null;
}

function getSourceBadgeClasses(badge: string): string {
  if (badge === 'YouTube') {
    return 'bg-red-50 text-red-800 border-red-200';
  }
  if (badge === 'Dailymotion') {
    return 'bg-sky-50 text-sky-900 border-sky-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function discoveredToResource(item: DiscoveredVideoItem): Resource | null {
  const safeUrl = toSafeHttpUrl(item.url);
  if (!safeUrl) return null;
  const safeEmbed = toSafeHttpUrl(item.embedUrl);
  return {
    id: item.id,
    title: item.title,
    course_code: item.source || 'Web',
    category: item.topic || 'video_lesson',
    hub_type: 'video',
    approval_status: 'approved',
    external_url: safeUrl,
    media_url: safeUrl,
    video_url: safeEmbed || safeUrl,
  } as Resource;
}

function hubApiItemToResource(item: VideoHubApiItem): Resource | null {
  const rawExternal = toSafeHttpUrl(item.external_url);
  const rawStorage = toSafeHttpUrl(item.video_storage_path);
  const playUrl = rawStorage || rawExternal;
  if (!playUrl && !item.video_storage_path) return null;
  return {
    id: `vhub-${item.id}`,
    title: (item.title ?? '').trim() || 'Study Video',
    course_code: item.course_code ?? (item.item_type === 'uploaded_video' ? 'Uploaded Video' : 'Video Link'),
    category: item.category || item.topic || 'video_lesson',
    hub_type: 'video',
    approval_status: item.is_published === false ? 'pending' : 'approved',
    external_url: rawExternal,
    media_url: playUrl,
    video_url: playUrl,
    file_url: rawStorage,
    duration_seconds: item.duration_seconds ?? null,
    created_at: item.created_at ?? undefined,
  } as Resource;
}

export function VideoHubView({ profile }: VideoHubViewProps) {
  const [videos, setVideos] = useState<Resource[]>([]);
  const [discoveredVideos, setDiscoveredVideos] = useState<Resource[]>([]);
  const [myContributions, setMyContributions] = useState<Resource[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [activeVideo, setActiveVideo] = useState<Resource | null>(null);
  const [activeEntryIndex, setActiveEntryIndex] = useState(0);
  const [embedFailed, setEmbedFailed] = useState(false);

  const [reportedVideoIds, setReportedVideoIds] = useState<Record<string, boolean>>(() => {
    const existing = getFlaggedVideoReports();
    return Object.fromEntries(existing.map((r) => [r.resourceId, true]));
  });
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [addedNotice, setAddedNotice] = useState<string | null>(null);

  const [topicSuggestions, setTopicSuggestions] = useState<string[]>([]);
  const [loadingTopics, setLoadingTopics] = useState(false);
  const [programName, setProgramName] = useState<string | null>(null);
  const [discoverNote, setDiscoverNote] = useState<string | null>(null);
  const [lastDiscoveredQuery, setLastDiscoveredQuery] = useState<string>('');
  const discoverSeqRef = useRef(0);

  const canContribute = canContributeToHub(profile);
  const isImmediatePublisher = canUploadResources(profile);

  const loadDiscoveredVideos = async (
    queryText?: string,
    topicOverride?: string,
    programOverride?: string | null
  ) => {
    const seq = ++discoverSeqRef.current;
    const activeTopic =
      topicOverride !== undefined
        ? topicOverride
        : categoryFilter !== 'all'
          ? formatCategoryLabel(categoryFilter)
          : '';
    const trimmedSearch = (queryText ?? search).trim();
    const fallbackAnchor =
      (programOverride !== undefined ? programOverride : programName)?.trim() ||
      profile.institution_name ||
      'university lecture';
    const q = [trimmedSearch, activeTopic].filter(Boolean).join(' ').trim() || fallbackAnchor;
    setDiscovering(true);
    setDiscoverNote(null);
    setLastDiscoveredQuery(q);
    try {
      const res = await fetch(`/api/video-hub/discover?q=${encodeURIComponent(q)}`, {
        cache: 'no-store',
      });
      if (seq !== discoverSeqRef.current) return;
      if (!res.ok) {
        setDiscoveredVideos([]);
        setDiscoverNote('Add YOUTUBE_API_KEY for full YouTube lecture coverage.');
        return;
      }
      const data = await res.json();
      if (seq !== discoverSeqRef.current) return;
      const rows: DiscoveredVideoItem[] = Array.isArray(data) ? data : data?.items ?? [];
      const note = typeof data?.note === 'string' && data.note.trim() ? data.note.trim() : null;
      const mapped = rows
        .map((r, idx) =>
          discoveredToResource({
            ...r,
            id: r.id || `disc-${idx}-${r.url}`,
          })
        )
        .filter((r): r is Resource => r !== null);
      setDiscoveredVideos(mapped);
      setDiscoverNote(note);
    } catch {
      if (seq === discoverSeqRef.current) {
        setDiscoveredVideos([]);
        setDiscoverNote('Add YOUTUBE_API_KEY for full YouTube lecture coverage.');
      }
    } finally {
      if (seq === discoverSeqRef.current) {
        setDiscovering(false);
      }
    }
  };

  const loadTopicSuggestions = async (searchQuery?: string) => {
    setLoadingTopics(true);
    try {
      const token = await getSupabaseAccessToken();
      const suggestions = await fetchVideoHubTopicSuggestions({
        query: searchQuery ?? search,
        courseCode: profile.institution_name || undefined,
        token,
      });
      setTopicSuggestions(suggestions);
    } catch {
      // fallback handled within helper
    } finally {
      setLoadingTopics(false);
    }
  };

  const loadVideos = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const token = await getSupabaseAccessToken().catch(() => null);
      const [data, catalog, myRows, hubApiRes] = await Promise.all([
        fetchHubResources('video'),
        fetchInstitutionsAndPrograms().catch(() => ({ institutions: [], programs: [] })),
        profile.role === 'student'
          ? fetchMyContributedResources(profile.id, 'video').catch(() => [])
          : Promise.resolve([]),
        fetch('/api/video-hub', {
          cache: 'no-store',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        })
          .then(async (res) => {
            if (!res.ok) return [] as VideoHubApiItem[];
            const payload = await res.json();
            return (Array.isArray(payload) ? payload : payload?.items ?? []) as VideoHubApiItem[];
          })
          .catch(() => [] as VideoHubApiItem[]),
      ]);
      const hubMapped = hubApiRes
        .map((row) => hubApiItemToResource(row))
        .filter((r): r is Resource => r !== null);
      const mergedVideos =
        profile.role === 'student'
          ? [
              ...myRows.filter((r) => r.approval_status === 'pending'),
              ...data.filter((d) => !myRows.some((m) => m.id === d.id)),
              ...hubMapped,
            ]
          : [...data, ...hubMapped];
      const resolvedProgramName =
        catalog.programs.find((p) => p.id === profile.program_id)?.name?.trim() || null;
      setVideos(mergedVideos);
      setInstitutions(catalog.institutions);
      setProgramName(resolvedProgramName);
      setMyContributions(myRows);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load Video Hub entries.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadVideos();
    loadTopicSuggestions();
    loadDiscoveredVideos('');
  }, [profile.id, profile.program_id, profile.subscription_tier, profile.institution_name]);

  useEffect(() => {
    if (!activeVideo) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveVideo(null);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [activeVideo]);

  const visibleScopeVideos = useMemo(
    () => filterRealResourcesOnly(videos),
    [videos]
  );

  // Merge database videos first, then live discovered results (deduped by canonical URL)
  const combinedFeedVideos = useMemo(() => {
    const seenUrls = new Set<string>();
    const merged: Resource[] = [];

    const pushUnique = (item: Resource) => {
      const key = canonicalVideoKey(item);
      if (!key || seenUrls.has(key)) return;
      seenUrls.add(key);
      merged.push(item);
    };

    visibleScopeVideos.forEach(pushUnique);
    discoveredVideos.forEach(pushUnique);
    return merged;
  }, [visibleScopeVideos, discoveredVideos]);

  const topicOptions = useMemo(() => {
    const base = VIDEO_HUB_CATEGORIES.filter((c) => c.value !== 'video_lesson');
    const seenValues = new Set(base.map((c) => c.value.toLowerCase()));
    const items: Array<{ value: string; label: string }> = [...base];

    combinedFeedVideos.forEach((v) => {
      const cat = (v.category ?? '').trim();
      if (cat && !seenValues.has(cat.toLowerCase())) {
        seenValues.add(cat.toLowerCase());
        items.push({ value: cat, label: formatCategoryLabel(cat) });
      }
    });

    const seenCourses = new Set<string>();
    combinedFeedVideos.forEach((v) => {
      const code = (v.course_code ?? '').trim();
      if (
        code &&
        !getShortSourceBadge(code) &&
        !seenValues.has(code.toLowerCase()) &&
        !seenCourses.has(code.toLowerCase())
      ) {
        seenCourses.add(code.toLowerCase());
        items.push({ value: code, label: `${code} (Course / Topic)` });
      }
    });

    return items;
  }, [combinedFeedVideos]);

  const filteredVideos = useMemo(() => {
    const dbFiltered = filterVideoHubResources(visibleScopeVideos, institutions, {
      search,
      originScope: 'all',
      institutionTag: 'All',
      category: categoryFilter,
      academicYear: 'all',
    });

    const dbKeys = new Set(dbFiltered.map((item) => canonicalVideoKey(item)));
    const matchingDiscovered = discoveredVideos.filter((item) => {
      const key = canonicalVideoKey(item);
      if (dbKeys.has(key)) return false;
      if (categoryFilter === 'all') return true;
      const cat = categoryFilter.toLowerCase().trim();
      return (
        (item.category ?? '').toLowerCase().includes(cat) ||
        (item.title ?? '').toLowerCase().includes(formatCategoryLabel(categoryFilter).toLowerCase()) ||
        (item.category ?? '').toLowerCase() === lastDiscoveredQuery.toLowerCase()
      );
    });

    return [...dbFiltered, ...matchingDiscovered];
  }, [visibleScopeVideos, discoveredVideos, institutions, search, categoryFilter, lastDiscoveredQuery]);

  const handleOpenVideo = (video: Resource) => {
    setReportNotice(null);
    setActiveVideo(video);
    setActiveEntryIndex(0);
    setEmbedFailed(false);
  };

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    loadDiscoveredVideos('', '');
  };

  const hasActiveFilters = Boolean(search.trim() || categoryFilter !== 'all');

  const handleReportBrokenVideo = async (video: Resource) => {
    setReportingId(video.id);
    setReportNotice(null);
    try {
      await reportBrokenVideo({
        resourceId: video.id,
        title: video.title,
        courseCode: video.course_code,
        mediaUrl: video.video_url || video.media_url,
        reportedBy: profile.full_name || profile.username,
      });
      setReportedVideoIds((prev) => ({ ...prev, [video.id]: true }));
      setReportNotice(
        `Reported "${video.title}" as broken or unavailable for administrator review.`
      );
    } finally {
      setReportingId(null);
    }
  };

  const activeVideoEntries = useMemo(
    () => (activeVideo ? normalizeResourceVideos(activeVideo) : []),
    [activeVideo]
  );
  const activeEntry = activeVideoEntries[activeEntryIndex] ?? activeVideoEntries[0] ?? null;
  const embedInfo = activeEntry ? getEmbeddableVideoInfo(activeEntry.playUrl) : null;
  const activeWatchUrl = toSafeHttpUrl(
    activeEntry?.externalUrl ??
      (activeVideo
        ? getVideoExternalUrl(activeVideo.media_url, activeVideo.external_url, activeVideo.video_url)
        : null)
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Video Hub
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Study videos and links from YouTube, TikTok, Facebook, and course lectures
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto shrink-0">
          {canContribute && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shadow-sm shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>
                {isImmediatePublisher
                  ? 'Add Video Link'
                  : 'Add Video Link (+2 Days)'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              loadVideos();
              loadDiscoveredVideos(search);
            }}
            disabled={loading || discovering}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading || discovering ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {addedNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>{addedNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setAddedNotice(null)}
            className="text-xs font-semibold text-emerald-800 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search & Topic Filter */}
      <section
        aria-label="Search Video Hub"
        className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5"
      >
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadDiscoveredVideos(search);
            }}
            className="flex-1 flex gap-2"
          >
            <div className="flex-1 relative">
              <Search
                className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search videos by name or course tag"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search study videos, topics, or course tags…"
                className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-9 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearch('');
                    loadDiscoveredVideos('');
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-0.5"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={discovering}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              <span>{discovering ? 'Searching...' : 'Search'}</span>
            </button>
          </form>

          <div className="flex items-center gap-3">
            <select
              aria-label="Filter videos by topic"
              value={categoryFilter}
              onChange={(e) => {
                const nextCategory = e.target.value;
                setCategoryFilter(nextCategory);
                loadDiscoveredVideos(
                  search,
                  nextCategory === 'all' ? '' : formatCategoryLabel(nextCategory)
                );
              }}
              className="w-full md:w-56 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            >
              <option value="all">All Topics</option>
              {topicOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <span className="text-xs text-slate-600 tabular-nums whitespace-nowrap">
              {filteredVideos.length} {filteredVideos.length === 1 ? 'item' : 'items'}
            </span>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {topicSuggestions.length > 0 && (
          <div className="mt-3.5 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 shrink-0">
              <Sparkles className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
              <span>Suggested Subtopics:</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {topicSuggestions.map((topic) => {
                const anchoredQuery = buildAnchoredSubtopicQuery({
                  currentSearch: search,
                  programName,
                  subtopic: topic,
                });
                const isActive =
                  search.toLowerCase() === topic.toLowerCase() ||
                  search.toLowerCase() === anchoredQuery.toLowerCase();
                return (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => {
                      if (isActive) {
                        setSearch('');
                        loadDiscoveredVideos('', undefined, programName);
                      } else {
                        setSearch(anchoredQuery);
                        loadDiscoveredVideos(anchoredQuery, undefined, programName);
                      }
                    }}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                      isActive
                        ? 'bg-[#1E3A5F] text-white shadow-xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 hover:text-slate-900'
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => loadTopicSuggestions(search)}
              disabled={loadingTopics}
              title="Refresh topic suggestions"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-[#1E3A5F] ml-auto shrink-0"
            >
              <RefreshCw className={`h-3 w-3 ${loadingTopics ? 'animate-spin' : ''}`} />
              <span>Refresh Topics</span>
            </button>
          </div>
        )}
      </section>

      {/* Student Video Contribution Status Strip */}
      {profile.role === 'student' && myContributions.length > 0 && (
        <section
          aria-label="My submitted Video Hub contributions"
          className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-emerald-950 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>Your Video Contributions ({myContributions.length})</span>
            </p>
            <span className="text-xs text-emerald-800">
              Each approved link awards +2 free days
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {myContributions.slice(0, 6).map((item) => {
              const badge = getContributionStatusBadge(item, { isStudentContribution: true });
              return (
                <div
                  key={item.id}
                  className="inline-flex flex-wrap items-center gap-2 rounded-lg bg-white border border-emerald-200 px-3 py-1.5 text-xs"
                >
                  <span className="font-medium text-slate-900 truncate max-w-[200px]">
                    {item.title}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                      badge.tone === 'approved'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : badge.tone === 'rejected'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {badge.label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={loadVideos}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {discoverNote && filteredVideos.length > 0 && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>{discoverNote}</span>
        </div>
      )}

      {/* Feed List */}
      <section aria-label="Video Hub list" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading && combinedFeedVideos.length === 0 ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="px-6 py-4 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-64 bg-slate-100 rounded animate-pulse" />
                  <div className="h-3 w-36 bg-slate-100 rounded animate-pulse" />
                </div>
                <div className="h-9 w-28 bg-slate-100 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : filteredVideos.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <PlaySquare className="h-8 w-8 text-slate-300 mx-auto mb-3" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900">
              {combinedFeedVideos.length === 0
                ? 'No relevant academic videos found'
                : 'No matching study items'}
            </p>
            <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
              {combinedFeedVideos.length === 0
                ? discoverNote ||
                  (lastDiscoveredQuery
                    ? `No verified lecture or tutorial videos matched "${lastDiscoveredQuery}". Try a broader subject term or add a study video link.`
                    : 'Try searching for a subject or course above, or add a real study video link.')
                : 'Try clearing your search or topic filter.'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              {canContribute && (
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {isImmediatePublisher ? 'Add Video Link' : 'Add Video Link (+2 Days)'}
                  </span>
                </button>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Reset Feed
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredVideos.map((video) => {
              const entries = normalizeResourceVideos(video);
              const primaryUrl = toSafeHttpUrl(
                entries[0]?.externalUrl ??
                  getVideoExternalUrl(video.media_url, video.external_url, video.video_url)
              );
              const primaryEmbed = entries[0] ? getEmbeddableVideoInfo(entries[0].playUrl) : null;
              const canPlayInApp =
                Boolean(entries[0]) &&
                primaryEmbed !== null &&
                primaryEmbed.kind !== 'external';

              const sourceBadge = resolveVideoSourceBadge(video);
              const metaParts: string[] = [];
              if (video.course_code?.trim() && !getShortSourceBadge(video.course_code)) {
                metaParts.push(video.course_code.trim());
              }
              if (video.category && video.category !== 'video_lesson') {
                metaParts.push(formatCategoryLabel(video.category));
              }
              if (video.duration_seconds) {
                metaParts.push(formatDurationSeconds(video.duration_seconds));
              }

              return (
                <article
                  key={video.id}
                  className="p-4 sm:px-6 sm:py-4 flex flex-col gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm sm:text-base font-medium text-slate-900 leading-snug break-words">
                          {video.title}
                        </h2>
                        {sourceBadge && (
                          <span
                            className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium shrink-0 ${getSourceBadgeClasses(
                              sourceBadge
                            )}`}
                          >
                            {sourceBadge}
                          </span>
                        )}
                        {video.approval_status && video.approval_status !== 'approved' && (
                          <span className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                            Pending Approval (+2 Days Reward)
                          </span>
                        )}
                      </div>
                      {metaParts.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
                          {metaParts.map((part, idx) => (
                            <React.Fragment key={`${part}-${idx}`}>
                              {idx > 0 && <span aria-hidden="true">·</span>}
                              <span
                                className={
                                  idx === 0 && video.course_code?.trim() && !getShortSourceBadge(video.course_code)
                                    ? 'font-mono font-medium text-slate-700'
                                    : ''
                                }
                              >
                                {part}
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {primaryUrl && (
                        <a
                          href={primaryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Open Link</span>
                        </a>
                      )}
                      {canPlayInApp && (
                        <button
                          type="button"
                          onClick={() => handleOpenVideo(video)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
                        >
                          <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Watch</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Video Player Modal */}
      {activeVideo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="video-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/75"
        >
          <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[92vh] flex flex-col shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2
                  id="video-modal-title"
                  className="font-display text-base sm:text-lg font-semibold text-slate-900 truncate"
                >
                  {activeVideo.title}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close video player"
                onClick={() => setActiveVideo(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {activeVideoEntries.length > 1 && (
              <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2 shrink-0">
                {activeVideoEntries.map((entry, idx) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setActiveEntryIndex(idx);
                      setEmbedFailed(false);
                    }}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      idx === activeEntryIndex
                        ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            )}

            <div className="aspect-video bg-slate-950 shrink-0">
              {!embedFailed &&
              embedInfo &&
              embedInfo.embedUrl &&
              (embedInfo.kind === 'youtube' ||
                embedInfo.kind === 'vimeo' ||
                embedInfo.kind === 'dailymotion' ||
                embedInfo.kind === 'gdrive' ||
                embedInfo.kind === 'archive') ? (
                <iframe
                  title={activeEntry?.label || activeVideo.title}
                  src={embedInfo.embedUrl}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  onError={() => setEmbedFailed(true)}
                  className="h-full w-full border-0"
                />
              ) : !embedFailed && embedInfo && embedInfo.kind === 'direct' && embedInfo.embedUrl ? (
                <video
                  src={embedInfo.embedUrl}
                  controls
                  autoPlay
                  onError={() => setEmbedFailed(true)}
                  className="h-full w-full"
                />
              ) : (
                <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center text-white bg-slate-900">
                  <p className="text-sm text-slate-200 max-w-md">
                    Embedding is restricted for this link. Open it directly in a new tab.
                  </p>
                  {activeWatchUrl && (
                    <a
                      href={activeWatchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
                    >
                      <span>Open Link</span>
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-2.5">
                {activeWatchUrl && (
                  <a
                    href={activeWatchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Link</span>
                  </a>
                )}
                <button
                  type="button"
                  disabled={
                    reportingId === activeVideo.id || Boolean(reportedVideoIds[activeVideo.id])
                  }
                  onClick={() => handleReportBrokenVideo(activeVideo)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                    reportedVideoIds[activeVideo.id]
                      ? 'border-amber-300 bg-amber-100 text-amber-950 cursor-default'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200'
                  }`}
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {reportedVideoIds[activeVideo.id]
                      ? 'Reported Broken Link'
                      : 'Report Broken Link'}
                  </span>
                </button>
              </div>
              {activeWatchUrl && !embedFailed && embedInfo && embedInfo.kind !== 'direct' && (
                <button
                  type="button"
                  onClick={() => setEmbedFailed(true)}
                  className="text-xs font-medium text-slate-600 hover:text-[#1E3A5F] underline underline-offset-2 whitespace-nowrap"
                >
                  Video not playing? Open externally
                </button>
              )}
            </div>

            {reportNotice && (
              <div
                role="status"
                className="px-5 py-2.5 bg-amber-50 border-t border-amber-200 flex items-center gap-2 text-xs text-amber-950 shrink-0"
              >
                <CheckCircle2 className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                <span>{reportNotice}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {canContribute && (
        <UploadResourceModal
          open={uploadOpen}
          profile={profile}
          initialHubType="video"
          onClose={() => setUploadOpen(false)}
          onUploaded={(created) => {
            const resolvedHubType = created.hub_type || 'video';
            if (resolvedHubType === 'video') {
              const fullCreated: Resource = {
                ...created,
                hub_type: 'video',
                approval_status:
                  created.approval_status || (isImmediatePublisher ? 'approved' : 'pending'),
              };

              setVideos((prev) => [fullCreated, ...prev.filter((v) => v.id !== fullCreated.id)]);
              if (fullCreated.approval_status === 'pending') {
                setMyContributions((prev) => [
                  fullCreated,
                  ...prev.filter((v) => v.id !== fullCreated.id),
                ]);
              }

              setAddedNotice(
                fullCreated.approval_status === 'pending'
                  ? `Added "${fullCreated.title}" — submitted for approval (+2 days reward)!`
                  : `Added "${fullCreated.title}" to Video Hub!`
              );

              if (search.trim() || categoryFilter !== 'all') {
                setSearch('');
                setCategoryFilter('all');
              }
            }
            loadVideos();
          }}
        />
      )}
    </div>
  );
}

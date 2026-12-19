import React, { useEffect, useMemo, useState } from 'react';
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

const FALLBACK_STUDY_VIDEOS: DiscoveredVideoItem[] = [
  {
    id: 'disc-econ-1',
    title: 'Supply, Demand, and Market Equilibrium — Economics Lecture',
    topic: 'Economics',
    source: 'YouTube',
    url: 'https://www.youtube.com/watch?v=3e8p0f7pG2k',
    embedUrl: 'https://www.youtube.com/embed/3e8p0f7pG2k',
  },
  {
    id: 'disc-acc-1',
    title: 'Accounting Basics: Debits, Credits & Financial Statements',
    topic: 'Accounting',
    source: 'YouTube',
    url: 'https://www.youtube.com/watch?v=yYX4o1Tvywk',
    embedUrl: 'https://www.youtube.com/embed/yYX4o1Tvywk',
  },
  {
    id: 'disc-stat-1',
    title: 'Statistics & Probability Full Revision Guide',
    topic: 'Statistics',
    source: 'YouTube',
    url: 'https://www.youtube.com/watch?v=xxpc-HPKN28',
    embedUrl: 'https://www.youtube.com/embed/xxpc-HPKN28',
  },
  {
    id: 'disc-res-1',
    title: 'Quantitative Research Methods & Data Analysis',
    topic: 'Research Methods',
    source: 'YouTube',
    url: 'https://www.youtube.com/watch?v=69qGp6C2B4s',
    embedUrl: 'https://www.youtube.com/embed/69qGp6C2B4s',
  },
];

function discoveredToResource(item: DiscoveredVideoItem): Resource {
  return {
    id: item.id,
    title: item.title,
    course_code: item.source || 'Web',
    category: item.topic || 'video_lesson',
    hub_type: 'video',
    approval_status: 'approved',
    external_url: item.url,
    media_url: item.url,
    video_url: item.embedUrl || item.url,
  } as Resource;
}

export function VideoHubView({ profile }: VideoHubViewProps) {
  const [videos, setVideos] = useState<Resource[]>([]);
  const [discoveredVideos, setDiscoveredVideos] = useState<Resource[]>(() =>
    FALLBACK_STUDY_VIDEOS.map(discoveredToResource)
  );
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

  const canContribute = canContributeToHub(profile);
  const isImmediatePublisher = canUploadResources(profile);

  const loadDiscoveredVideos = async (queryText?: string) => {
    const q = (queryText ?? search).trim() || profile.institution_name || 'university lecture study';
    setDiscovering(true);
    try {
      const res = await fetch(`/api/video-hub/discover?q=${encodeURIComponent(q)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json();
      const rows: DiscoveredVideoItem[] = Array.isArray(data) ? data : data?.items ?? [];
      const mapped = rows
        .filter((r) => r?.url)
        .map((r, idx) =>
          discoveredToResource({
            ...r,
            id: r.id || `disc-${idx}-${r.url}`,
          })
        );
      if (mapped.length > 0) {
        setDiscoveredVideos(mapped);
      }
    } catch {
      // Keep existing discovered/fallback list so the hub stays populated
    } finally {
      setDiscovering(false);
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
      const [data, catalog, myRows] = await Promise.all([
        fetchHubResources('video'),
        fetchInstitutionsAndPrograms().catch(() => ({ institutions: [], programs: [] })),
        profile.role === 'student'
          ? fetchMyContributedResources(profile.id, 'video').catch(() => [])
          : Promise.resolve([]),
      ]);
      const mergedVideos =
        profile.role === 'student'
          ? [
              ...myRows.filter((r) => r.approval_status === 'pending'),
              ...data.filter((d) => !myRows.some((m) => m.id === d.id)),
            ]
          : data;
      setVideos(mergedVideos);
      setInstitutions(catalog.institutions);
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

  // Merge database videos first, then auto-discovered/fallback study links (deduped by URL)
  const combinedFeedVideos = useMemo(() => {
    const seenUrls = new Set<string>();
    const merged: Resource[] = [];

    const pushUnique = (item: Resource) => {
      const key = (item.external_url || item.media_url || item.video_url || item.id)
        .trim()
        .toLowerCase();
      if (!key || seenUrls.has(key)) return;
      seenUrls.add(key);
      merged.push(item);
    };

    visibleScopeVideos.forEach(pushUnique);
    discoveredVideos.forEach(pushUnique);
    

import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  ExternalLink,
  Film,
  Flag,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Play,
  PlaySquare,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ResourceEntitlementError,
  deleteOwnStudyResource,
  fetchHubResources,
  fetchInstitutionsAndPrograms,
  fetchMyContributedResources,
  fetchVideoPlaybackUrl,
  getFlaggedVideoReports,
  getSupabaseAccessToken,
  reportBrokenVideo,
  updateOwnStudyResource,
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
  getSavedCoursesForProfile,
  getVideoExternalUrl,
  normalizeResourceVideos,
  resourceMatchesSavedCourses,
  type Institution,
  type Profile,
  type Resource,
} from '../utils/academic';
import {
  filterVideoHubResources,
  resolveResourceInstitutionTag,
  type FileHubInstitutionFilter,
} from '../utils/fileHubSearch';
import {
  canUserManageResource,
  loadBookmarkedResourceIds,
  loadCachedBookmarkMeta,
  toggleBookmarkedResource,
} from '../utils/bookmarks';
import { formatFileSize } from '../utils/kuzipa';
import { GeneralPaymentRequestForm } from './GeneralPaymentRequestForm';
import { EditResourceModal } from './EditResourceModal';

const UploadResourceModal = lazy(() =>
  import('./UploadResourceModal').then((m) => ({ default: m.UploadResourceModal }))
);

interface VideoHubViewProps {
  profile: Profile;
  adminToken?: string | null;
}

interface VideoHubApiItem {
  id: string;
  title?: string;
  topic?: string | null;
  course_code?: string | null;
  academic_year?: number | null;
  institution_tag?: string | null;
  category?: string | null;
  item_type?: 'uploaded_video' | 'external_link' | string | null;
  external_url?: string | null;
  video_url?: string | null;
  video_storage_path?: string | null;
  thumbnail_url?: string | null;
  playlist_items_json?: unknown;
  approval_status?: 'approved' | 'pending' | 'rejected' | string | null;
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
  const rawUrl = (item.video_url || item.external_url || item.media_url || '').trim();
  if (!rawUrl) return `id:${item.id}`;
  const ytMatch = rawUrl.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{6,})/i
  );
  if (ytMatch?.[1]) return `yt:${ytMatch[1].toLowerCase()}`;
  return rawUrl.replace(/\/+$/, '').toLowerCase();
}

function resolveInstitutionTag(item: Resource, institutions: Institution[]): string {
  const direct = (item as Resource & { institution_tag?: string | null }).institution_tag;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  const resolved = resolveResourceInstitutionTag(item, institutions);
  return resolved === 'Other' ? '' : resolved;
}

function hubApiItemToResource(item: VideoHubApiItem): Resource | null {
  const rawExternal = toSafeHttpUrl(item.external_url || item.video_url);
  const rawStorage = toSafeHttpUrl(item.video_storage_path);
  const playUrl = rawStorage || rawExternal;
  if (!playUrl && !item.video_storage_path) return null;
  const normalizedStatus =
    item.approval_status === 'pending' ||
    item.approval_status === 'rejected' ||
    item.approval_status === 'approved'
      ? item.approval_status
      : item.is_published === false
        ? 'pending'
        : 'approved';

  return {
    id: `vhub-${item.id}`,
    title: (item.title ?? '').trim() || 'Study Video',
    course_code: item.course_code ?? '',
    academic_year: typeof item.academic_year === 'number' ? item.academic_year : null,
    institution_tag: item.institution_tag ?? null,
    category: item.category || item.topic || 'video_lesson',
    hub_type: 'video',
    approval_status: normalizedStatus,
    external_url: rawExternal,
    media_url: playUrl,
    video_url: playUrl,
    file_url: rawStorage,
    source_type:
      item.item_type === 'uploaded_video' || Boolean(rawStorage)
        ? 'uploaded_file'
        : 'external_link',
    thumbnail_url: toSafeHttpUrl(item.thumbnail_url),
    playlist_items_json: [],
    duration_seconds: item.duration_seconds ?? null,
    created_at: item.created_at ?? undefined,
  } as Resource;
}

function getResolvedSourceType(video: Resource): 'uploaded_file' | 'external_link' {
  if (video.source_type === 'external_link') return 'external_link';
  if (video.source_type === 'uploaded_file') return 'uploaded_file';
  const candidate = (video.external_url || video.video_url || video.media_url || '').toLowerCase();
  if (candidate.includes('/storage/v1/object/') && /\.(mp4|webm|mov|m4v|ogg)(\?.*)?$/i.test(candidate)) {
    return 'uploaded_file';
  }
  if (video.external_url && !video.external_url.includes('/storage/v1/object/')) {
    return 'external_link';
  }
  return /\.(mp4|webm|mov|m4v|ogg)(\?.*)?$/i.test(candidate) && candidate.includes('supabase.co')
    ? 'uploaded_file'
    : 'external_link';
}

function getApprovalBadgeProps(status: string | null | undefined): {
  label: string;
  className: string;
} {
  if (status === 'pending') {
    return {
      label: 'Pending Approval',
      className: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status === 'rejected') {
    return {
      label: 'Rejected',
      className: 'bg-red-50 text-red-700 border-red-200',
    };
  }
  return {
    label: 'Approved',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  };
}

export function VideoHubView({ profile, adminToken }: VideoHubViewProps) {
  const [videos, setVideos] = useState<Resource[]>([]);
  const [myContributions, setMyContributions] = useState<Resource[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [courseFilter, setCourseFilter] = useState('all');
  const [yearFilter, setYearFilter] = useState('all');
  const [institutionFilter, setInstitutionFilter] = useState<string>('All');
  const [approvalFilter, setApprovalFilter] = useState<'all' | 'approved' | 'pending' | 'rejected'>(
    'all'
  );
  const [onlyMyCourses, setOnlyMyCourses] = useState(false);
  const [onlySaved, setOnlySaved] = useState(false);
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() =>
    loadBookmarkedResourceIds(profile.id)
  );
  const [editingVideo, setEditingVideo] = useState<Resource | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [activeVideo, setActiveVideo] = useState<Resource | null>(null);
  const [signedPlaybackUrl, setSignedPlaybackUrl] = useState<string | null>(null);
  const [loadingPlayback, setLoadingPlayback] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [embedFailed, setEmbedFailed] = useState(false);
  const [unlockModalVideo, setUnlockModalVideo] = useState<Resource | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleUnlocked = (event: Event) => {
      const detail = (event as CustomEvent<{ entitlement_type?: string; target_id?: string }>).detail;
      const kind = String(detail?.entitlement_type ?? '').toLowerCase();
      const targetId = String(detail?.target_id ?? '').trim();
      if ((kind === 'paid_material' || kind === 'material') && targetId) {
        if (unlockModalVideo?.id === targetId) {
          const unlockedTitle = unlockModalVideo.title;
          setUnlockModalVideo(null);
          setAddedNotice(`"${unlockedTitle}" is now unlocked! Press play to watch immediately.`);
        }
      }
    };
    window.addEventListener('myscholar:entitlement-unlocked', handleUnlocked);
    return () => window.removeEventListener('myscholar:entitlement-unlocked', handleUnlocked);
  }, [unlockModalVideo]);

  const [reportedVideoIds, setReportedVideoIds] = useState<Record<string, boolean>>(() => {
    const existing = getFlaggedVideoReports();
    return Object.fromEntries(existing.map((r) => [r.resourceId, true]));
  });
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [addedNotice, setAddedNotice] = useState<string | null>(null);

  const canContribute = canContributeToHub(profile);
  const isImmediatePublisher = canUploadResources(profile);
  const savedCourses = useMemo(() => getSavedCoursesForProfile(profile), [profile]);

  const loadVideos = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const rawToken = await getSupabaseAccessToken().catch(() => null);
      const token = rawToken && rawToken.split('.').length === 3 ? rawToken : null;
      const [dataRes, catalogRes, myRowsRes, hubApiRes] = await Promise.allSettled([
        fetchHubResources('video'),
        fetchInstitutionsAndPrograms(),
        profile.role === 'student'
          ? fetchMyContributedResources(profile.id, 'video')
          : Promise.resolve([] as Resource[]),
        token
          ? fetch('/api/video-hub', {
              cache: 'no-store',
              headers: { Authorization: `Bearer ${token}` },
            }).then(async (res) => {
              if (!res.ok) {
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                throw new Error(body.error || `Video directory failed (HTTP ${res.status}).`);
              }
              const payload = await res.json();
              return (Array.isArray(payload) ? payload : payload?.items ?? []) as VideoHubApiItem[];
            })
          : Promise.resolve([] as VideoHubApiItem[]),
      ]);

      const loadFailures: string[] = [];
      const data = dataRes.status === 'fulfilled' ? dataRes.value : [];
      if (dataRes.status === 'rejected') {
        loadFailures.push(
          dataRes.reason instanceof Error ? dataRes.reason.message : 'video resources'
        );
      }

      if (catalogRes.status === 'fulfilled') {
        setInstitutions(catalogRes.value.institutions);
      } else {
        setInstitutions([]);
        loadFailures.push('institutions');
      }

      const myRows = myRowsRes.status === 'fulfilled' ? myRowsRes.value : [];
      if (myRowsRes.status === 'rejected') {
        loadFailures.push('your video uploads');
      }

      const hubApiItems = hubApiRes.status === 'fulfilled' ? hubApiRes.value : [];
      if (hubApiRes.status === 'rejected') {
        loadFailures.push(
          hubApiRes.reason instanceof Error ? hubApiRes.reason.message : 'video feed'
        );
      }

      if (dataRes.status === 'rejected' && hubApiRes.status === 'rejected') {
        throw dataRes.reason;
      }

      const hubMapped = hubApiItems
        .map((row) => hubApiItemToResource(row))
        .filter((r): r is Resource => r !== null);
      const mergedVideos =
        profile.role === 'student'
          ? [
              ...myRows.filter((r) => r.approval_status === 'pending' || r.approval_status === 'rejected'),
              ...data.filter((d) => !myRows.some((m) => m.id === d.id)),
              ...hubMapped,
            ]
          : [...data, ...hubMapped];

      // Deduplicate by canonical video URL while keeping Supabase resources on top
      const seen = new Set<string>();
      const deduped: Resource[] = [];
      for (const item of mergedVideos) {
        const key = canonicalVideoKey(item);
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(item);
      }

      setVideos(deduped);
      setMyContributions(myRows);

      if (loadFailures.length > 0) {
        setErrorMessage(`Some Video Hub data could not be loaded (${loadFailures.join(', ')}).`);
      }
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
  }, [profile.id, profile.program_id, profile.subscription_tier, profile.institution_name]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResourcesUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ hubType?: string }>).detail;
      if (!detail?.hubType || detail.hubType === 'video') {
        void loadVideos();
      }
    };
    window.addEventListener('myscholar:resources-updated', handleResourcesUpdated);
    return () => window.removeEventListener('myscholar:resources-updated', handleResourcesUpdated);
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

  const topicOptions = useMemo(() => {
    const base = VIDEO_HUB_CATEGORIES.filter((c) => c.value !== 'video_lesson');
    const seenValues = new Set(base.map((c) => c.value.toLowerCase()));
    const items: Array<{ value: string; label: string }> = [...base];

    visibleScopeVideos.forEach((v) => {
      const cat = (v.category ?? '').trim();
      if (cat && !seenValues.has(cat.toLowerCase())) {
        seenValues.add(cat.toLowerCase());
        items.push({ value: cat, label: formatCategoryLabel(cat) });
      }
    });

    return items;
  }, [visibleScopeVideos]);

  const courseOptions = useMemo(() => {
    const codes = new Set<string>();
    visibleScopeVideos.forEach((v) => {
      const code = (v.course_code ?? '').trim().toUpperCase();
      if (code) codes.add(code);
    });
    return Array.from(codes).sort();
  }, [visibleScopeVideos]);

  const yearOptions = useMemo(() => {
    const years = new Set<string>();
    visibleScopeVideos.forEach((v) => {
      if (v.academic_year) years.add(String(v.academic_year));
    });
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [visibleScopeVideos]);

  const institutionOptions = useMemo(() => {
    const tags = new Set<string>();
    visibleScopeVideos.forEach((v) => {
      const tag = resolveInstitutionTag(v, institutions);
      if (tag) tags.add(tag);
    });
    return Array.from(tags).sort();
  }, [visibleScopeVideos, institutions]);

  useEffect(() => {
    setBookmarkedIds(loadBookmarkedResourceIds(profile.id));
  }, [profile.id]);

  const savedVideoCount = useMemo(() => {
    const cachedMeta = loadCachedBookmarkMeta(profile.id);
    const videoIds = new Set(visibleScopeVideos.map((v) => v.id));
    return bookmarkedIds.filter((id) => videoIds.has(id) || cachedMeta[id]?.hub_type === 'video').length;
  }, [visibleScopeVideos, bookmarkedIds, profile.id]);

  const filteredVideos = useMemo(() => {
    const bookmarkedSet = new Set(bookmarkedIds);
    const baseFiltered = filterVideoHubResources(visibleScopeVideos, institutions, {
      search,
      originScope: 'all',
      institutionTag: (institutionFilter === 'All' ? 'All' : institutionFilter) as FileHubInstitutionFilter,
      category: categoryFilter,
      academicYear: yearFilter,
    });

    return baseFiltered.filter((item) => {
      if (onlySaved && !bookmarkedSet.has(item.id)) {
        return false;
      }
      if (onlyMyCourses && savedCourses.length > 0 && !resourceMatchesSavedCourses(item, savedCourses)) {
        return false;
      }
      if (courseFilter !== 'all') {
        if ((item.course_code ?? '').trim().toUpperCase() !== courseFilter) {
          return false;
        }
      }
      if (approvalFilter !== 'all') {
        const status = item.approval_status || 'approved';
        if (status !== approvalFilter) return false;
      }
      return true;
    });
  }, [
    visibleScopeVideos,
    institutions,
    search,
    categoryFilter,
    courseFilter,
    yearFilter,
    institutionFilter,
    approvalFilter,
    onlyMyCourses,
    onlySaved,
    bookmarkedIds,
    savedCourses,
  ]);

  const handleOpenVideo = async (video: Resource) => {
    setReportNotice(null);
    setPlaybackError(null);
    setSignedPlaybackUrl(null);
    setEmbedFailed(false);

    const sourceType = getResolvedSourceType(video);
    const isBackendResource = !video.id.startsWith('vhub-');

    if (video.is_paid) {
      setLoadingPlayback(true);
      setActiveVideo(video);
      try {
        const resolved = await fetchVideoPlaybackUrl(video.id);
        setSignedPlaybackUrl(resolved.signedUrl);
      } catch (err) {
        if (err instanceof ResourceEntitlementError && err.code === 'PAID_MATERIAL_REQUIRED') {
          setActiveVideo(null);
          setUnlockModalVideo(video);
        } else {
          setPlaybackError(
            err instanceof Error ? err.message : 'Unable to resolve secure playback URL.'
          );
        }
      } finally {
        setLoadingPlayback(false);
      }
      return;
    }

    setActiveVideo(video);
    if (isBackendResource && sourceType === 'uploaded_file') {
      setLoadingPlayback(true);
      try {
        const resolved = await fetchVideoPlaybackUrl(video.id);
        setSignedPlaybackUrl(resolved.signedUrl);
      } catch (err) {
        if (err instanceof ResourceEntitlementError && err.code === 'PAID_MATERIAL_REQUIRED') {
          setActiveVideo(null);
          setUnlockModalVideo(video);
        } else {
          const fallbackEntries = normalizeResourceVideos(video);
          if (fallbackEntries[0]?.playUrl) {
            setSignedPlaybackUrl(fallbackEntries[0].playUrl);
          } else {
            setPlaybackError(
              err instanceof Error ? err.message : 'Unable to resolve secure playback URL.'
            );
          }
        }
      } finally {
        setLoadingPlayback(false);
      }
    }
  };

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setCourseFilter('all');
    setYearFilter('all');
    setInstitutionFilter('All');
    setApprovalFilter('all');
    setOnlyMyCourses(false);
    setOnlySaved(false);
  };

  const hasActiveFilters = Boolean(
    search.trim() ||
      categoryFilter !== 'all' ||
      courseFilter !== 'all' ||
      yearFilter !== 'all' ||
      institutionFilter !== 'All' ||
      approvalFilter !== 'all' ||
      onlyMyCourses ||
      onlySaved
  );

  const handleToggleBookmark = (item: Resource) => {
    const next = toggleBookmarkedResource(profile.id, item);
    setBookmarkedIds(next.ids);
  };

  const handleSaveEdit = async (payload: {
    title: string;
    course_code: string;
    category: string;
    academic_year: number | null;
  }) => {
    if (!editingVideo) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await updateOwnStudyResource(editingVideo.id, payload, {
        adminToken: profile.role === 'admin' ? adminToken : null,
      });
      setVideos((prev) =>
        prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row))
      );
      setEditingVideo(null);
      setAddedNotice('Video details updated.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async (resourceId: string) => {
    setDeletingId(resourceId);
    setErrorMessage(null);
    try {
      await deleteOwnStudyResource(resourceId, {
        adminToken: profile.role === 'admin' ? adminToken : null,
      });
      setVideos((prev) => prev.filter((row) => row.id !== resourceId));
      setMyContributions((prev) => prev.filter((row) => row.id !== resourceId));
      setConfirmDeleteId(null);
      setAddedNotice('Video removed from Video Hub.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to delete video.');
    } finally {
      setDeletingId(null);
    }
  };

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
  const activeEntry = activeVideoEntries[0] ?? null;
  const effectivePlayUrl = signedPlaybackUrl || activeEntry?.playUrl || null;
  const embedInfo = effectivePlayUrl ? getEmbeddableVideoInfo(effectivePlayUrl) : null;
  const activeWatchUrl = toSafeHttpUrl(
    signedPlaybackUrl ??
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
            Uploaded lecture files (up to 50 MB) and verified external large-file study video links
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
                {isImmediatePublisher ? 'Upload Video / Link' : 'Upload Video (+2 Days)'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={loadVideos}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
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

      {/* Upload Library Filters */}
      <section
        aria-label="Filter uploaded videos"
        className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center">
          <div className="flex-1 relative">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Filter uploaded videos by title or course code"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter uploaded videos by title or course code…"
              className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-9 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear filter text"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-0.5"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              aria-pressed={onlySaved}
              onClick={() => setOnlySaved((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                onlySaved
                  ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${onlySaved ? 'fill-current' : ''}`} aria-hidden="true" />
              <span>Saved ({savedVideoCount})</span>
            </button>
            <span className="text-xs text-slate-600 tabular-nums whitespace-nowrap">
              {filteredVideos.length} {filteredVideos.length === 1 ? 'item' : 'items'}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap"
              >
                Clear Filters
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <select
            aria-label="Filter by course code"
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="all">All Courses</option>
            {courseOptions.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by topic or category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="all">All Categories</option>
            {topicOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by academic year"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="all">All Years</option>
            {yearOptions.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by institution tag"
            value={institutionFilter}
            onChange={(e) => setInstitutionFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="All">All Institutions</option>
            {institutionOptions.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by approval status"
            value={approvalFilter}
            onChange={(e) =>
              setApprovalFilter(e.target.value as 'all' | 'approved' | 'pending' | 'rejected')
            }
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="all">All Statuses</option>
            <option value="approved">Approved</option>
            <option value="pending">Pending Approval</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
        {savedCourses.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
            <span className="text-xs font-medium text-slate-500">Your Courses:</span>
            <button
              type="button"
              onClick={() => {
                setOnlyMyCourses(true);
                setCourseFilter('all');
              }}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                onlyMyCourses
                  ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              My Saved Courses ({savedCourses.length})
            </button>
            {savedCourses.map((c) => {
              const active = !onlyMyCourses && courseFilter === c.code;
              return (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => {
                    setOnlyMyCourses(false);
                    setCourseFilter(c.code);
                  }}
                  className={`rounded-md border px-2.5 py-1 text-xs font-mono transition-colors ${
                    active
                      ? 'border-[#1E3A5F] bg-[#1E3A5F]/10 text-[#1E3A5F] font-semibold'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                  title={c.title}
                >
                  {c.code}
                </button>
              );
            })}
            {(onlyMyCourses || courseFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setOnlyMyCourses(false);
                  setCourseFilter('all');
                }}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-[#1E3A5F] hover:bg-slate-50"
              >
                All Courses
              </button>
            )}
          </div>
        )}
      </section>

      {/* Student Video Contribution Status Strip */}
      {profile.role === 'student' && myContributions.length > 0 && (
        <section
          aria-label="My submitted Video Hub contributions"
          className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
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

      {/* Uploaded Videos & Playlists List */}
      <section aria-label="Video Hub list" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading && visibleScopeVideos.length === 0 ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="px-6 py-4 flex items-center justify-between gap-4">
                <div className="h-14 w-24 bg-slate-100 rounded-lg animate-pulse shrink-0" />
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
              {visibleScopeVideos.length === 0
                ? 'No uploaded videos yet'
                : 'No matching videos'}
            </p>
            <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
              {visibleScopeVideos.length === 0
                ? 'Upload a lecture video, playlist, or study video link to build the course Video Hub.'
                : 'Try adjusting your course, year, institution, category, or approval status filters.'}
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
                    {isImmediatePublisher ? 'Upload Video / Link' : 'Add Video Link (+2 Days)'}
                  </span>
                </button>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>
        ) : (
              <div className="divide-y divide-slate-100">
            {filteredVideos.map((video) => {
              const entries = normalizeResourceVideos(video);
              const sourceType = getResolvedSourceType(video);
              const isExternalLink = sourceType === 'external_link';
              const primaryUrl = toSafeHttpUrl(
                entries[0]?.externalUrl ??
                  getVideoExternalUrl(video.media_url, video.external_url, video.video_url)
              );
              const primaryEmbed = entries[0] ? getEmbeddableVideoInfo(entries[0].playUrl) : null;
              const canPlayInApp =
                sourceType === 'uploaded_file' ||
                (Boolean(entries[0]) && primaryEmbed !== null && primaryEmbed.kind !== 'external');
              const thumbnailUrl = toSafeHttpUrl(
                (video as Resource & { thumbnail_url?: string | null }).thumbnail_url
              );
              const instTag = resolveInstitutionTag(video, institutions);
              const approvalBadge = getApprovalBadgeProps(video.approval_status);
              const isPaidVideo = Boolean(video.is_paid);

              const metaParts: string[] = [];
              if (video.course_code?.trim()) {
                metaParts.push(video.course_code.trim().toUpperCase());
              }
              if (video.academic_year) {
                metaParts.push(String(video.academic_year));
              }
              if (video.category && video.category !== 'video_lesson') {
                metaParts.push(formatCategoryLabel(video.category));
              }
              if (video.duration_seconds) {
                metaParts.push(formatDurationSeconds(video.duration_seconds));
              }
              if (video.file_size_bytes && video.file_size_bytes > 0) {
                metaParts.push(formatFileSize(video.file_size_bytes));
              }

              return (
                <article
                  key={video.id}
                  className="p-4 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  {/* Thumbnail or Fallback Icon */}
                  <button
                    type="button"
                    onClick={() => (canPlayInApp ? handleOpenVideo(video) : undefined)}
                    disabled={!canPlayInApp}
                    aria-label={canPlayInApp ? `Watch ${video.title}` : video.title}
                    className="relative h-20 w-full sm:w-32 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 disabled:cursor-default"
                  >
                    {thumbnailUrl ? (
                      <img
                        src={thumbnailUrl}
                        alt=""
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <PlaySquare className="h-7 w-7 text-slate-400" aria-hidden="true" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-medium text-slate-900 leading-snug break-words">
                        {video.title}
                      </h2>
                      {isExternalLink ? (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900 shrink-0">
                          <Link2 className="h-3 w-3" aria-hidden="true" />
                          <span>External Link</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-900 shrink-0">
                          <Film className="h-3 w-3" aria-hidden="true" />
                          <span>Uploaded Video</span>
                        </span>
                      )}
                      {isPaidVideo && (
                        <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-900 shrink-0">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          <span>Paid · ZMW {Number(video.price_zmw ?? 0).toFixed(2)}</span>
                        </span>
                      )}
                      {instTag && (
                        <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 shrink-0">
                          {instTag}
                        </span>
                      )}
                      {video.approval_status && video.approval_status !== 'approved' && (
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold shrink-0 ${approvalBadge.className}`}
                        >
                          {approvalBadge.label}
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
                                idx === 0 && video.course_code?.trim()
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
                    <button
                      type="button"
                      aria-label={
                        bookmarkedIds.includes(video.id)
                          ? `Remove ${video.title} from saved`
                          : `Save ${video.title}`
                      }
                      aria-pressed={bookmarkedIds.includes(video.id)}
                      title={
                        bookmarkedIds.includes(video.id)
                          ? 'Saved for quick revisit'
                          : 'Save for quick revisit'
                      }
                      onClick={() => handleToggleBookmark(video)}
                      className={`inline-flex items-center justify-center rounded-lg border p-2 transition-colors ${
                        bookmarkedIds.includes(video.id)
                          ? 'border-[#1E3A5F] bg-[#1E3A5F]/10 text-[#1E3A5F]'
                          : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Bookmark
                        className={`h-3.5 w-3.5 ${bookmarkedIds.includes(video.id) ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    {canPlayInApp && (
                      <button
                        type="button"
                        onClick={() => handleOpenVideo(video)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
                      >
                        <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{isPaidVideo ? 'Unlock / Watch' : 'Watch'}</span>
                      </button>
                    )}
                    {isExternalLink && primaryUrl && !isPaidVideo && getResolvedSourceType(video) !== 'uploaded_file' && (
                      <a
                        href={primaryUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                          canPlayInApp
                            ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            : 'bg-[#1E3A5F] text-white hover:bg-[#162C49]'
                        }`}
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Open Link</span>
                      </a>
                    )}
                    {canUserManageResource(video, profile) && confirmDeleteId !== video.id && (
                      <>
                        <button
                          type="button"
                          aria-label={`Edit ${video.title}`}
                          title="Edit details"
                          onClick={() => {
                            setEditError(null);
                            setEditingVideo(video);
                          }}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${video.title}`}
                          title="Delete video"
                          onClick={() => setConfirmDeleteId(video.id)}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                    {canUserManageResource(video, profile) && confirmDeleteId === video.id && (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={deletingId === video.id}
                          onClick={() => void handleConfirmDelete(video.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                        >
                          {deletingId === video.id && (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          )}
                          <span>Delete</span>
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === video.id}
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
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

            <div className="aspect-video bg-slate-950 shrink-0">
              {loadingPlayback ? (
                <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-white">
                  <Loader2 className="h-7 w-7 animate-spin" aria-hidden="true" />
                  <span className="text-xs text-slate-300">Generating secure playback stream…</span>
                </div>
              ) : playbackError ? (
                <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center text-white bg-slate-900">
                  <AlertCircle className="h-7 w-7 text-amber-400 mb-2" aria-hidden="true" />
                  <p className="text-sm text-slate-200 max-w-md">{playbackError}</p>
                </div>
              ) : !embedFailed &&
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
              ) : !embedFailed &&
                effectivePlayUrl &&
                (embedInfo?.kind === 'direct' || getResolvedSourceType(activeVideo) === 'uploaded_file') ? (
                <video
                  src={effectivePlayUrl}
                  controls
                  controlsList="nodownload noplaybackrate"
                  disablePictureInPicture
                  autoPlay
                  onContextMenu={(e) => e.preventDefault()}
                  onError={() => setEmbedFailed(true)}
                  className="h-full w-full"
                />
              ) : (
                <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center text-white bg-slate-900">
                  <p className="text-sm text-slate-200 max-w-md">
                    {getResolvedSourceType(activeVideo) === 'uploaded_file'
                      ? 'This protected video is preview-only inside MyScholar and cannot be downloaded.'
                      : 'Embedding is restricted for this link. Open it directly in a new tab.'}
                  </p>
                  {activeWatchUrl && getResolvedSourceType(activeVideo) !== 'uploaded_file' && (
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
                {activeWatchUrl && getResolvedSourceType(activeVideo) !== 'uploaded_file' && (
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

      {unlockModalVideo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="unlock-video-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div>
                <h2 id="unlock-video-title" className="text-base font-semibold text-slate-900">
                  Unlock Paid Study Video
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {unlockModalVideo.title} · ZMW {Number(unlockModalVideo.price_zmw ?? 0).toFixed(2)} (unlocked separately from ZMW 30 monthly subscription)
                </p>
              </div>
              <button
                type="button"
                aria-label="Close unlock modal"
                onClick={() => setUnlockModalVideo(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 max-h-[82vh] overflow-y-auto">
              <GeneralPaymentRequestForm
                checkoutContext={{
                  payment_type: 'paid_material',
                  plan: `paid_material:${unlockModalVideo.id}`,
                  resource_type: 'video',
                  resource_id: unlockModalVideo.id,
                  title: `Paid Video Unlock: ${unlockModalVideo.title}`,
                  amount_zmw: Number(unlockModalVideo.price_zmw ?? 0),
                }}
                onSubmitted={() => {
                  setUnlockModalVideo(null);
                  setAddedNotice(
                    `Pending Manual Verification — Payment submitted for "${unlockModalVideo.title}". Playback unlocks automatically once verified.`
                  );
                }}
              />
            </div>
          </div>
        </div>
      )}

      {canContribute && uploadOpen && (
        <Suspense fallback={null}>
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

              if (hasActiveFilters) {
                resetFilters();
              }
            }
            loadVideos();
          }}
          />
        </Suspense>
      )}

      <EditResourceModal
        resource={editingVideo}
        categories={VIDEO_HUB_CATEGORIES}
        saving={savingEdit}
        error={editError}
        onClose={() => {
          if (!savingEdit) setEditingVideo(null);
        }}
        onSave={handleSaveEdit}
      />
    </div>
  );
}

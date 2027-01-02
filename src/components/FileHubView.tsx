import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Check,
  CloudDownload,
  Download,
  ExternalLink,
  File as FileIcon,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ResourceEntitlementError,
  deleteOwnStudyResource,
  fetchHubResources,
  fetchInstitutionsAndPrograms,
  fetchMyContributedResources,
  fetchResourceSignedAccess,
  getSupabaseAccessToken,
  updateOwnStudyResource,
} from '../lib/supabase';
import {
  canContributeToHub,
  canUploadResources,
  expandSeparateResourceCards,
  filterRealResourcesOnly,
  formatCategoryLabel,
  getContributionStatusBadge,
  getFileKindForPreview,
  getSavedCoursesForProfile,
  isMultiFileBundleResource,
  normalizeResourceAttachments,
  resourceMatchesSavedCourses,
  type Institution,
  type Profile,
  type Program,
  type Resource,
  type ResourceAttachment,
} from '../utils/academic';
import {
  FILE_HUB_CONTENT_TYPES,
  buildStudentCourseSearchQuery,
  classifyFileHubContentType,
  classifyFileHubSearchError,
  filterFileHubResources,
  getCategoriesForContentType,
  isLocallyUploadedResource,
  searchFileHubLive,
  type ClassifiedFileHubSearchError,
  type FileHubContentTypeFilter,
  type OpenAlexPaper,
  type OpenLibraryBook,
} from '../utils/fileHubSearch';
import {
  canUserManageResource,
  loadBookmarkedResourceIds,
  loadCachedBookmarkMeta,
  toggleBookmarkedResource,
} from '../utils/bookmarks';
import { formatFileSize } from '../utils/kuzipa';
import {
  cacheStudyResourceOffline,
  getOfflineCachedBlobUrl,
  getOfflineCachedResourceMap,
  removeOfflineCachedResource,
  type OfflineCachedResourceMeta,
} from '../utils/offlineResources';
import { notifyMeaningfulActionForPush } from '../utils/pushNotifications';
import { GeneralPaymentRequestForm } from './GeneralPaymentRequestForm';
import { EditResourceModal } from './EditResourceModal';

const UploadResourceModal = lazy(() =>
  import('./UploadResourceModal').then((m) => ({ default: m.UploadResourceModal }))
);

interface FileHubViewProps {
  profile: Profile;
  adminToken?: string | null;
}

const DEFAULT_ACADEMIC_YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018];
const FILE_HUB_PAGE_SIZE = 24;

function renderAttachmentIcon(att: ResourceAttachment) {
  if (att.is_external) {
    return <Link2 className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />;
  }
  const kind = getFileKindForPreview(att);
  if (kind === 'image') {
    return <FileImage className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />;
  }
  if (kind === 'slides') {
    return <FileSpreadsheet className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />;
  }
  if (kind === 'pdf' || kind === 'doc') {
    return <FileText className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />;
  }
  return <FileIcon className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />;
}

export function FileHubView({ profile, adminToken }: FileHubViewProps) {
  const [files, setFiles] = useState<Resource[]>([]);
  const [myContributions, setMyContributions] = useState<Resource[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [contentTypeFilter, setContentTypeFilter] =
    useState<FileHubContentTypeFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [courseCodeFilter, setCourseCodeFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('all');
  const [onlyMyCourses, setOnlyMyCourses] = useState(false);
  const [onlySaved, setOnlySaved] = useState(false);
  const [onlyOffline, setOnlyOffline] = useState(false);
  const [visibleCount, setVisibleCount] = useState(FILE_HUB_PAGE_SIZE);
  const [offlineMap, setOfflineMap] = useState<Record<string, OfflineCachedResourceMeta>>(() =>
    getOfflineCachedResourceMap()
  );
  const [cachingResourceId, setCachingResourceId] = useState<string | null>(null);
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() =>
    loadBookmarkedResourceIds(profile.id)
  );
  const [editingResource, setEditingResource] = useState<Resource | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);

  // Live catalog search (Open Library + OpenAlex) with guaranteed cleanup
  const [openLibraryBooks, setOpenLibraryBooks] = useState<OpenLibraryBook[]>([]);
  const [openAlexPapers, setOpenAlexPapers] = useState<OpenAlexPaper[]>([]);
  const [searchingExternal, setSearchingExternal] = useState(false);
  const [externalSearchError, setExternalSearchError] =
    useState<ClassifiedFileHubSearchError | null>(null);
  const externalAbortRef = useRef<AbortController | null>(null);
  const searchDebounceRef = useRef<number | null>(null);

  // Multi-file & Link Viewer Drawer
  const [viewerResource, setViewerResource] = useState<Resource | null>(null);
  const [activeAttachmentIndex, setActiveAttachmentIndex] = useState(0);
  const [unlockModalResource, setUnlockModalResource] = useState<Resource | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleUnlocked = (event: Event) => {
      const detail = (event as CustomEvent<{ entitlement_type?: string; target_id?: string }>).detail;
      const kind = String(detail?.entitlement_type ?? '').toLowerCase();
      const targetId = String(detail?.target_id ?? '').trim();
      if ((kind === 'paid_material' || kind === 'material') && targetId) {
        if (unlockModalResource?.id === targetId) {
          const unlockedTitle = unlockModalResource.title;
          setUnlockModalResource(null);
          setAccessNotice(`"${unlockedTitle}" is now unlocked! Click to open immediately.`);
        }
      }
    };
    window.addEventListener('myscholar:entitlement-unlocked', handleUnlocked);
    return () => window.removeEventListener('myscholar:entitlement-unlocked', handleUnlocked);
  }, [unlockModalResource]);
  const [checkingAccessId, setCheckingAccessId] = useState<string | null>(null);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);

  const canContribute = canContributeToHub(profile);
  const isImmediatePublisher = canUploadResources(profile);
  const savedCourses = useMemo(() => getSavedCoursesForProfile(profile), [profile]);

  const studentProgram = useMemo(
    () => programs.find((p) => p.id === profile.program_id) ?? null,
    [programs, profile.program_id]
  );

  const loadFiles = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [resourceRes, catalogRes, myRowsRes] = await Promise.allSettled([
        fetchHubResources('file'),
        fetchInstitutionsAndPrograms(),
        profile.role === 'student'
          ? fetchMyContributedResources(profile.id, 'file')
          : Promise.resolve([] as Resource[]),
      ]);

      if (resourceRes.status === 'fulfilled') {
        setFiles(resourceRes.value);
      } else {
        throw resourceRes.reason;
      }

      const loadFailures: string[] = [];
      if (catalogRes.status === 'fulfilled') {
        setInstitutions(catalogRes.value.institutions);
        setPrograms(catalogRes.value.programs);
      } else {
        setInstitutions([]);
        setPrograms([]);
        loadFailures.push('institutions catalog');
      }

      if (myRowsRes.status === 'fulfilled') {
        setMyContributions(myRowsRes.value);
      } else {
        setMyContributions([]);
        loadFailures.push('your uploads');
      }

      if (loadFailures.length > 0) {
        setErrorMessage(`Some File Hub data failed to load (${loadFailures.join(', ')}).`);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load File Hub items.'
      );
    } finally {
      setLoading(false);
    }
  };

  const loadExternalSuggestions = async (overrideQuery?: string) => {
    const rawSearch = (overrideQuery !== undefined ? overrideQuery : search).trim();
    const rawCourse = courseCodeFilter.trim();

    // External search links must ONLY appear when a user actively submits a search query
    if (!rawSearch && !rawCourse) {
      setOpenLibraryBooks([]);
      setOpenAlexPapers([]);
      setExternalSearchError(null);
      setSearchingExternal(false);
      return;
    }

    const effectiveQuery = buildStudentCourseSearchQuery({
      search: rawSearch,
      programName: studentProgram?.name,
      courseCode: rawCourse,
      fallback: '',
    }).trim();

    if (!effectiveQuery) {
      setOpenLibraryBooks([]);
      setOpenAlexPapers([]);
      setExternalSearchError(null);
      setSearchingExternal(false);
      return;
    }

    externalAbortRef.current?.abort();
    const ctrl = new AbortController();
    externalAbortRef.current = ctrl;
    setSearchingExternal(true);
    setExternalSearchError(null);

    try {
      const authToken = await getSupabaseAccessToken().catch(() => null);
      if (ctrl.signal.aborted) return;

      const result = await searchFileHubLive({
        query: effectiveQuery,
        courseCode: rawCourse || undefined,
        academicYear: yearFilter !== 'all' ? yearFilter : undefined,
        authToken,
        signal: ctrl.signal,
      });

      if (!ctrl.signal.aborted) {
        setOpenLibraryBooks(result.books);
        setOpenAlexPapers(result.papers);
        setExternalSearchError(null);
      }
    } catch (err) {
      if (
        ctrl.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      setOpenLibraryBooks([]);
      setOpenAlexPapers([]);
      setExternalSearchError(classifyFileHubSearchError(err));
    } finally {
      if (!ctrl.signal.aborted) {
        setSearchingExternal(false);
      }
    }
  };

  useEffect(() => {
    setBookmarkedIds(loadBookmarkedResourceIds(profile.id));
  }, [profile.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncOffline = () => setOfflineMap(getOfflineCachedResourceMap());
    window.addEventListener('myscholar:offline-cache-updated', syncOffline);
    return () => window.removeEventListener('myscholar:offline-cache-updated', syncOffline);
  }, []);

  useEffect(() => {
    loadFiles();
  }, [profile.id, profile.program_id, profile.subscription_tier]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResourcesUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ hubType?: string }>).detail;
      if (!detail?.hubType || detail.hubType === 'file') {
        void loadFiles();
      }
    };
    window.addEventListener('myscholar:resources-updated', handleResourcesUpdated);
    return () => window.removeEventListener('myscholar:resources-updated', handleResourcesUpdated);
  }, [profile.id, profile.program_id, profile.subscription_tier]);

  useEffect(() => {
    setVisibleCount(FILE_HUB_PAGE_SIZE);
  }, [search, contentTypeFilter, categoryFilter, courseCodeFilter, yearFilter, onlyMyCourses, onlySaved, onlyOffline]);

  useEffect(() => {
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }

    if (!search.trim() && !courseCodeFilter.trim()) {
      externalAbortRef.current?.abort();
      setOpenLibraryBooks([]);
      setOpenAlexPapers([]);
      setExternalSearchError(null);
      setSearchingExternal(false);
      return;
    }

    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = null;
      void loadExternalSuggestions();
    }, 300);

    return () => {
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      externalAbortRef.current?.abort();
    };
  }, [contentTypeFilter, search, courseCodeFilter, yearFilter]);

  useEffect(() => {
    if (!viewerResource) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewerResource(null);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [viewerResource]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      externalAbortRef.current?.abort();
    };
  }, []);

  const visibleScopeFiles = useMemo(() => {
    const live = filterRealResourcesOnly(files);
    if (!onlySaved && !onlyOffline) return live;
    // Include cached offline metadata for bookmarked or offline-cached files if the network fetch failed or excluded them
    const liveIds = new Set(live.map((item) => item.id));
    const cachedMeta = loadCachedBookmarkMeta(profile.id);
    const offlineSaved: Resource[] = [];
    for (const id of bookmarkedIds) {
      if (liveIds.has(id)) continue;
      const meta = cachedMeta[id];
      if (!meta || meta.hub_type !== 'file') continue;
      liveIds.add(meta.id);
      offlineSaved.push({
        id: meta.id,
        title: meta.title,
        hub_type: 'file',
        course_code: meta.course_code,
        category: meta.category,
        academic_year: meta.academic_year,
        media_url: meta.media_url,
        external_url: meta.external_url ?? null,
        source_type: meta.source_type ?? null,
        thumbnail_url: null,
        duration_seconds: null,
        program_id: null,
        institution_id: null,
        created_at: meta.saved_at,
      });
    }
    for (const meta of Object.values(offlineMap)) {
      if (liveIds.has(meta.id)) continue;
      liveIds.add(meta.id);
      offlineSaved.push({
        id: meta.id,
        title: meta.title,
        hub_type: 'file',
        course_code: meta.courseCode ?? null,
        category: meta.category ?? 'lecture_notes',
        academic_year: null,
        media_url: meta.url,
        external_url: null,
        source_type: 'uploaded_file',
        thumbnail_url: null,
        duration_seconds: null,
        program_id: null,
        institution_id: null,
        created_at: meta.savedAt,
      });
    }
    return [...live, ...offlineSaved];
  }, [files, onlySaved, onlyOffline, bookmarkedIds, offlineMap, profile.id]);

  const savedFileCount = useMemo(() => {
    const cachedMeta = loadCachedBookmarkMeta(profile.id);
    const fileIds = new Set(filterRealResourcesOnly(files).map((f) => f.id));
    return bookmarkedIds.filter((id) => fileIds.has(id) || cachedMeta[id]?.hub_type === 'file').length;
  }, [files, bookmarkedIds, profile.id]);

  const offlineFileCount = useMemo(() => Object.keys(offlineMap).length, [offlineMap]);

  const categoriesForDropdown = useMemo(() => {
    const base = getCategoriesForContentType(contentTypeFilter);
    const seen = new Set(base.map((b) => b.value));
    const extras: Array<{ value: string; label: string }> = [];
    visibleScopeFiles.forEach((f) => {
      if (
        f.category &&
        !seen.has(f.category) &&
        (contentTypeFilter === 'all' ||
          classifyFileHubContentType(f.category) === contentTypeFilter)
      ) {
        seen.add(f.category);
        extras.push({ value: f.category, label: formatCategoryLabel(f.category) });
      }
    });
    return [...base, ...extras];
  }, [visibleScopeFiles, contentTypeFilter]);

  const years = useMemo(() => {
    const set = new Set<number>(DEFAULT_ACADEMIC_YEARS);
    visibleScopeFiles.forEach((f) => {
      if (f.academic_year) set.add(f.academic_year);
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [visibleScopeFiles]);

  const filteredFiles = useMemo(() => {
    const bookmarkedSet = new Set(bookmarkedIds);
    const base = filterFileHubResources(visibleScopeFiles, institutions, {
      search,
      contentType: contentTypeFilter,
      originScope: 'all',
      institutionTag: 'All',
      category: categoryFilter,
      courseCode: courseCodeFilter,
      academicYear: yearFilter,
      profile,
      savedCourses,
    });
    return base.filter((item) => {
      if (onlySaved && !bookmarkedSet.has(item.id)) return false;
      if (onlyOffline && !offlineMap[item.id]) return false;
      if (onlyMyCourses && savedCourses.length > 0 && !resourceMatchesSavedCourses(item, savedCourses)) {
        return false;
      }
      return true;
    });
  }, [
    visibleScopeFiles,
    institutions,
    search,
    contentTypeFilter,
    categoryFilter,
    courseCodeFilter,
    yearFilter,
    onlyMyCourses,
    onlySaved,
    onlyOffline,
    offlineMap,
    bookmarkedIds,
    savedCourses,
    profile,
  ]);

  const handleContentTypeChange = (nextType: FileHubContentTypeFilter) => {
    setContentTypeFilter(nextType);
    setCategoryFilter('all');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    if (search.trim() || courseCodeFilter.trim()) {
      void loadExternalSuggestions();
    }
  };

  const hasActiveFilters = Boolean(
    search.trim() ||
      contentTypeFilter !== 'all' ||
      categoryFilter !== 'all' ||
      courseCodeFilter.trim() ||
      yearFilter !== 'all' ||
      onlyMyCourses ||
      onlySaved ||
      onlyOffline
  );

  const resetFilters = () => {
    setSearch('');
    setContentTypeFilter('all');
    setCategoryFilter('all');
    setCourseCodeFilter('');
    setYearFilter('all');
    setOnlyMyCourses(false);
    setOnlySaved(false);
    setOnlyOffline(false);
  };

  const handleToggleBookmark = (item: Resource) => {
    const wasSaved = bookmarkedIds.includes(item.id);
    const next = toggleBookmarkedResource(profile.id, item);
    setBookmarkedIds(next.ids);
    if (!wasSaved) {
      notifyMeaningfulActionForPush('saved study materials & exam prep');
    }
  };

  const handleToggleOfflineCache = async (item: Resource, attachmentUrl?: string | null) => {
    if (cachingResourceId === item.id) return;
    if (offlineMap[item.id]) {
      await removeOfflineCachedResource(item.id, attachmentUrl);
      setOfflineMap(getOfflineCachedResourceMap());
      setAccessNotice(`Removed "${item.title}" from offline device storage.`);
      return;
    }
    if (!attachmentUrl) {
      setErrorMessage('No downloadable file URL is attached to this material.');
      return;
    }
    setCachingResourceId(item.id);
    setErrorMessage(null);
    const res = await cacheStudyResourceOffline({
      id: item.id,
      title: item.title,
      courseCode: item.course_code,
      category: item.category,
      url: attachmentUrl,
    });
    setCachingResourceId(null);
    setOfflineMap(getOfflineCachedResourceMap());
    if (res.ok) {
      setAccessNotice(`Saved "${item.title}" for offline reading.`);
      notifyMeaningfulActionForPush('offline study materials');
    } else if (res.error) {
      setErrorMessage(res.error);
    }
  };

  const handleSaveEdit = async (payload: {
    title: string;
    course_code: string;
    category: string;
    academic_year: number | null;
  }) => {
    if (!editingResource) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await updateOwnStudyResource(editingResource.id, payload, {
        adminToken: profile.role === 'admin' ? adminToken : null,
      });
      setFiles((prev) =>
        prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row))
      );
      setEditingResource(null);
      setAccessNotice('Material details updated.');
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
      setFiles((prev) => prev.filter((row) => row.id !== resourceId));
      setMyContributions((prev) => prev.filter((row) => row.id !== resourceId));
      setConfirmDeleteId(null);
      setAccessNotice('Material removed from File Hub.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to delete material.');
    } finally {
      setDeletingId(null);
    }
  };

  const displayCards = useMemo(
    () => expandSeparateResourceCards(filteredFiles),
    [filteredFiles]
  );

  const visibleCards = useMemo(
    () => displayCards.slice(0, visibleCount),
    [displayCards, visibleCount]
  );

  const viewerAttachments = useMemo(
    () => (viewerResource ? normalizeResourceAttachments(viewerResource) : []),
    [viewerResource]
  );

  const viewerShowsMultiFileDrawer = useMemo(
    () =>
      viewerResource
        ? isMultiFileBundleResource(viewerResource) && viewerAttachments.length > 1
        : false,
    [viewerResource, viewerAttachments.length]
  );

  const activeAttachment =
    viewerAttachments[activeAttachmentIndex] ?? viewerAttachments[0] ?? null;

  const openViewer = async (resource: Resource) => {
    setAccessNotice(null);
    if (resource.is_paid) {
      setCheckingAccessId(resource.id);
      try {
        const access = await fetchResourceSignedAccess(resource.id);
        setViewerResource({
          ...resource,
          media_url: access.signedUrl,
        });
        setActiveAttachmentIndex(0);
      } catch (err) {
        if (err instanceof ResourceEntitlementError && err.code === 'PAID_MATERIAL_REQUIRED') {
          setUnlockModalResource(resource);
        } else {
          setErrorMessage(
            err instanceof Error ? err.message : 'Unable to verify paid material entitlement.'
          );
        }
      } finally {
        setCheckingAccessId(null);
      }
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine && offlineMap[resource.id]?.url) {
      const cachedBlobUrl = await getOfflineCachedBlobUrl(offlineMap[resource.id].url);
      if (cachedBlobUrl) {
        setViewerResource({
          ...resource,
          media_url: cachedBlobUrl,
        });
        setActiveAttachmentIndex(0);
        return;
      }
    }

    setViewerResource(resource);
    setActiveAttachmentIndex(0);
  };

  const showBooksSection =
    openLibraryBooks.length > 0 &&
    (contentTypeFilter === 'all' || contentTypeFilter === 'books');

  const showPapersSection =
    openAlexPapers.length > 0 &&
    (contentTypeFilter === 'all' ||
      contentTypeFilter === 'study_material' ||
      contentTypeFilter === 'past_paper');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            File Hub
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Past papers, study materials, and books
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto shrink-0">
          {canContribute && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shadow-sm shrink-0"
            >
              {isImmediatePublisher ? (
                <>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add Material / Link</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Contribute Paper / Link (+2 Days)</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              loadFiles();
              if (search.trim() || courseCodeFilter.trim()) {
                void loadExternalSuggestions();
              }
            }}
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

      {/* Content Type Tabs + Search & Filters */}
      <section
        aria-label="Filter File Hub materials"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="File Hub content types"
            className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl max-w-full overflow-x-auto"
          >
            {FILE_HUB_CONTENT_TYPES.map((ct) => {
              const active = contentTypeFilter === ct.id;
              return (
                <button
                  key={ct.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleContentTypeChange(ct.id)}
                  className={`px-3.5 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#1E3A5F] text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  {ct.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={onlySaved}
              onClick={() => setOnlySaved((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                onlySaved
                  ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${onlySaved ? 'fill-current' : ''}`} aria-hidden="true" />
              <span>Saved ({savedFileCount})</span>
            </button>
            <button
              type="button"
              aria-pressed={onlyOffline}
              onClick={() => setOnlyOffline((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                onlyOffline
                  ? 'border-emerald-700 bg-emerald-700 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Offline ({offlineFileCount})</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search past papers, study materials, and books"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title, topic, or course code (e.g. BAC1102, EC201)…"
              className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
          >
            {searchingExternal ? (
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{searchingExternal ? 'Searching…' : 'Search'}</span>
          </button>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
          <div className="sm:col-span-4">
            <label htmlFor="filehub-category-filter" className="sr-only">
              Filter by category
            </label>
            <select
              id="filehub-category-filter"
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            >
              <option value="all">All Categories</option>
              {categoriesForDropdown.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-4">
            <label htmlFor="filehub-course-filter" className="sr-only">
              Filter by course code
            </label>
            <input
              id="filehub-course-filter"
              type="text"
              aria-label="Filter by course code"
              value={courseCodeFilter}
              onChange={(e) => setCourseCodeFilter(e.target.value.toUpperCase())}
              placeholder="Course code (optional)"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          <div className="sm:col-span-4">
            <label htmlFor="filehub-year-filter" className="sr-only">
              Filter by academic year
            </label>
            <select
              id="filehub-year-filter"
              aria-label="Filter by academic year"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            >
              <option value="all">All Years</option>
              {years.map((yr) => (
                <option key={yr} value={String(yr)}>
                  {yr}
                </option>
              ))}
            </select>
          </div>
        </div>

        {savedCourses.length > 0 && (
          <div className="pt-2 flex flex-wrap items-center gap-2 border-t border-slate-100">
            <span className="text-xs font-medium text-slate-500">Your Courses:</span>
            <button
              type="button"
              onClick={() => {
                setOnlyMyCourses(true);
                setCourseCodeFilter('');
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
              const active = !onlyMyCourses && courseCodeFilter.trim().toUpperCase() === c.code;
              return (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => {
                    setOnlyMyCourses(false);
                    setCourseCodeFilter(c.code);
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
            {(onlyMyCourses || courseCodeFilter.trim()) && (
              <button
                type="button"
                onClick={() => {
                  setOnlyMyCourses(false);
                  setCourseCodeFilter('');
                }}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-[#1E3A5F] hover:bg-slate-50"
              >
                All Courses
              </button>
            )}
          </div>
        )}

        {hasActiveFilters && (
          <div className="pt-2 flex items-center justify-end border-t border-slate-100 text-xs">
            <button
              type="button"
              onClick={resetFilters}
              className="font-medium text-[#1E3A5F] hover:underline"
            >
              Clear Filters
            </button>
          </div>
        )}
      </section>

      {accessNotice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-center justify-between gap-3"
        >
          <span>{accessNotice}</span>
          <button
            type="button"
            onClick={() => setAccessNotice(null)}
            className="text-xs font-semibold text-emerald-800 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Student Contribution Status Strip */}
      {profile.role === 'student' && myContributions.length > 0 && (
        <section
          aria-label="My submitted File Hub contributions"
          className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-emerald-950 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>Your Contributions ({myContributions.length})</span>
            </p>
            <span className="text-xs text-emerald-800">
              Each approved submission awards +2 free days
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
            onClick={loadFiles}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Primary Name + Direct Link / Files List */}
      {(loading || filteredFiles.length > 0 || (!showBooksSection && !showPapersSection)) && (
        <section aria-labelledby="vault-materials-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h2
              id="vault-materials-heading"
              className="font-display text-lg font-semibold text-slate-900"
            >
              {contentTypeFilter === 'past_paper'
                ? 'Past Papers'
                : contentTypeFilter === 'study_material'
                  ? 'Study Materials'
                  : contentTypeFilter === 'books'
                    ? 'Books'
                    : 'Papers, Study Materials & Books'}
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
              {searchingExternal ? 'Searching…' : `${displayCards.length} ${displayCards.length === 1 ? 'item' : 'items'}`}
            </span>
          </div>

          {externalSearchError && (
            <div
              role="alert"
              className={`rounded-xl border px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-3 ${
                externalSearchError.kind === 'auth' ||
                externalSearchError.kind === 'subscription'
                  ? 'border-amber-200 bg-amber-50 text-amber-950'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-medium">
                    {externalSearchError.kind === 'auth'
                      ? 'Session expired — please sign in again'
                      : externalSearchError.kind === 'subscription'
                        ? 'Subscription required for full search'
                        : `Search error${externalSearchError.status ? ` (HTTP ${externalSearchError.status})` : ''}`}
                  </p>
                  <p className="text-xs opacity-90 mt-0.5">{externalSearchError.message}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadExternalSuggestions()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-current/25 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 transition-colors shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry search</span>
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading || (filteredFiles.length === 0 && searchingExternal) ? (
              <div className="divide-y divide-slate-100">
                {[1, 2, 3, 4].map((row) => (
                  <div key={row} className="px-6 py-4 flex items-center justify-between gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-64 bg-slate-100 rounded animate-pulse" />
                      <div className="h-3 w-40 bg-slate-100 rounded animate-pulse" />
                    </div>
                    <div className="h-8 w-24 bg-slate-100 rounded animate-pulse" />
                  </div>
                ))}
              </div>
            ) : filteredFiles.length === 0 && externalSearchError ? (
              <div className="px-6 py-12 text-center">
                <AlertCircle className="h-8 w-8 text-amber-500 mx-auto mb-3" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-900">
                  {externalSearchError.kind === 'auth'
                    ? 'Please sign in again to complete this search'
                    : externalSearchError.kind === 'subscription'
                      ? 'Active subscription needed for live catalog search'
                      : 'Unable to load search results right now'}
                </p>
                <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
                  {externalSearchError.message}
                </p>
                <button
                  type="button"
                  onClick={() => void loadExternalSuggestions()}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Retry Search</span>
                </button>
              </div>
            ) : filteredFiles.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <FileText className="h-8 w-8 text-slate-300 mx-auto mb-3" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-900">
                  {hasActiveFilters || search.trim() || courseCodeFilter.trim()
                    ? 'No matching items found for this search'
                    : 'No study materials uploaded yet'}
                </p>
                <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
                  {hasActiveFilters || search.trim() || courseCodeFilter.trim()
                    ? 'Try a different topic or course code, or contribute a document link.'
                    : 'Upload a file or add a study link to share with students.'}
                </p>
                {canContribute && (
                  <div className="mt-4">
                    <button
                      type="button"
                      onClick={() => setUploadOpen(true)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {isImmediatePublisher
                          ? 'Add Material / Link'
                          : 'Contribute Material (+2 Days)'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
            <div className="divide-y divide-slate-100">
              {visibleCards.map((card) => {
                const file = card.resource;
                const primaryAttachment = card.attachment;
                const showBundleDrawer = card.isBundle && card.bundleFileCount > 1;
                const isLocalUpload = isLocallyUploadedResource(file);
                const isSaved = bookmarkedIds.includes(file.id);
                const isOfflineCached = Boolean(offlineMap[file.id]);
                const canManage = canUserManageResource(file, profile);
                const isConfirmingDelete = confirmDeleteId === file.id;

                const metaParts: string[] = [];
                if (file.course_code?.trim()) {
                  metaParts.push(file.course_code.trim());
                }
                if (file.category) {
                  metaParts.push(formatCategoryLabel(file.category));
                }
                if (file.academic_year) {
                  metaParts.push(String(file.academic_year));
                }
                if (showBundleDrawer) {
                  metaParts.push(`${card.bundleFileCount} files`);
                }

                return (
                  <article
                    key={card.key}
                    className="p-4 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm sm:text-base font-medium text-slate-900 leading-snug break-words">
                          {file.title}
                        </h3>
                        {isLocalUpload ? (
                          <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-900 shrink-0">
                            <FileText className="h-3 w-3" aria-hidden="true" />
                            <span>Uploaded File</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900 shrink-0">
                            <Link2 className="h-3 w-3" aria-hidden="true" />
                            <span>External Link</span>
                          </span>
                        )}
                        {file.is_paid && (
                          <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-900 shrink-0">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            <span>Paid · ZMW {Number(file.price_zmw ?? 0).toFixed(2)}</span>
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
                                  idx === 0 && file.course_code?.trim()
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
                        aria-label={isSaved ? `Remove ${file.title} from saved` : `Save ${file.title}`}
                        aria-pressed={isSaved}
                        title={isSaved ? 'Saved for quick revisit' : 'Save for quick revisit'}
                        onClick={() => handleToggleBookmark(file)}
                        className={`inline-flex items-center justify-center rounded-lg border p-2 transition-colors ${
                          isSaved
                            ? 'border-[#1E3A5F] bg-[#1E3A5F]/10 text-[#1E3A5F]'
                            : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Bookmark className={`h-3.5 w-3.5 ${isSaved ? 'fill-current' : ''}`} aria-hidden="true" />
                      </button>

                      {isLocalUpload && primaryAttachment && !file.is_paid && (
                        <button
                          type="button"
                          disabled={cachingResourceId === file.id}
                          aria-pressed={isOfflineCached}
                          title={
                            isOfflineCached
                              ? 'Saved in browser cache for offline reading'
                              : 'Save file to device cache for offline reading'
                          }
                          onClick={() => void handleToggleOfflineCache(file, primaryAttachment.url)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                            isOfflineCached
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          {cachingResourceId === file.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : isOfflineCached ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <CloudDownload className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{isOfflineCached ? 'Offline Ready' : 'Save Offline'}</span>
                        </button>
                      )}

                      {primaryAttachment && !file.is_paid && (
                        <button
                          type="button"
                          disabled={checkingAccessId === file.id}
                          onClick={() => openViewer(file)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
                        >
                          {checkingAccessId === file.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{showBundleDrawer ? 'Open Bundle' : 'View Protected'}</span>
                        </button>
                      )}
                      {(primaryAttachment || showBundleDrawer || file.is_paid) && (
                        <button
                          type="button"
                          disabled={checkingAccessId === file.id}
                          onClick={() => openViewer(file)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                            file.is_paid
                              ? 'bg-[#1E3A5F] text-white hover:bg-[#162C49]'
                              : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {checkingAccessId === file.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : file.is_paid ? (
                            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {file.is_paid
                              ? 'Unlock / Open'
                              : showBundleDrawer
                                ? `Files (${card.bundleFileCount})`
                                : 'Preview'}
                          </span>
                        </button>
                      )}

                      {canManage && !isConfirmingDelete && (
                        <>
                          <button
                            type="button"
                            aria-label={`Edit ${file.title}`}
                            title="Edit details"
                            onClick={() => {
                              setEditError(null);
                              setEditingResource(file);
                            }}
                            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${file.title}`}
                            title="Delete item"
                            onClick={() => setConfirmDeleteId(file.id)}
                            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}

                      {canManage && isConfirmingDelete && (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === file.id}
                            onClick={() => void handleConfirmDelete(file.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                          >
                            {deletingId === file.id && (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            )}
                            <span>Delete</span>
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === file.id}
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
          </div>

          {displayCards.length > visibleCount && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
              <p className="text-xs text-slate-500">
                Showing {visibleCards.length} of {displayCards.length} materials
              </p>
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + FILE_HUB_PAGE_SIZE)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Show More Materials
              </button>
            </div>
          )}
        </section>
      )}

      {/* Clean Books List (only rendered when matching items loaded cleanly — zero error banners) */}
      {showBooksSection && (
        <section aria-labelledby="books-list-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h2
              id="books-list-heading"
              className="font-display text-lg font-semibold text-slate-900"
            >
              Books
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {openLibraryBooks.length} {openLibraryBooks.length === 1 ? 'book' : 'books'}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            {openLibraryBooks
              .filter((book) => book.linkStatus !== 'dead')
              .map((book) => (
                <div
                  key={book.id}
                  className="p-4 sm:px-6 sm:py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-medium text-slate-900 leading-snug break-words">
                        {book.title}
                      </h3>
                      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium border border-slate-200 bg-slate-50 text-slate-600">
                        Open Library
                      </span>
                      {book.linkStatus === 'verified' ? (
                        <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium border border-emerald-200 bg-emerald-50 text-emerald-800">
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium border border-slate-200 bg-white text-slate-500">
                          External
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 truncate">
                      {book.authorsLabel}
                      {book.publicationYear ? ` · ${book.publicationYear}` : ''}
                    </p>
                  </div>
                  <a
                    href={book.bookUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-[#1E3A5F] hover:bg-[#1E3A5F] hover:text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Link</span>
                  </a>
                </div>
              ))}
          </div>
        </section>
      )}

      {/* Clean Academic Papers List (only rendered when matching items loaded cleanly — zero error banners) */}
      {showPapersSection && (
        <section aria-labelledby="papers-list-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h2
              id="papers-list-heading"
              className="font-display text-lg font-semibold text-slate-900"
            >
              Reference Papers
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {openAlexPapers.filter((p) => p.linkStatus !== 'dead').length}{' '}
              {openAlexPapers.filter((p) => p.linkStatus !== 'dead').length === 1 ? 'paper' : 'papers'}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            {openAlexPapers
              .filter((paper) => paper.linkStatus !== 'dead')
              .map((paper) => (
                <div
                  key={paper.id}
                  className="p-4 sm:px-6 sm:py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-medium text-slate-900 leading-snug break-words">
                        {paper.title}
                      </h3>
                      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium border border-slate-200 bg-slate-50 text-slate-600">
                        {paper.sourceProvider === 'semantic_scholar' ? 'Semantic Scholar' : 'OpenAlex'}
                      </span>
                      {paper.linkStatus === 'verified' ? (
                        <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium border border-emerald-200 bg-emerald-50 text-emerald-800">
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium border border-slate-200 bg-white text-slate-500">
                          External
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 truncate">
                      {paper.authorsLabel}
                      {paper.publicationYear ? ` · ${paper.publicationYear}` : ''}
                    </p>
                  </div>
                  <a
                    href={paper.landingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-[#1E3A5F] hover:bg-[#1E3A5F] hover:text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Link</span>
                  </a>
                </div>
              ))}
          </div>
        </section>
      )}

      {/* Multi-File & Link In-App Viewer Modal */}
      {viewerResource && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="file-viewer-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/65"
        >
          <div className="w-full max-w-5xl bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[92vh] flex flex-col shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0 bg-slate-50">
              <div className="min-w-0">
                <h2
                  id="file-viewer-title"
                  className="font-display text-lg font-semibold text-slate-900 truncate"
                >
                  {viewerResource.title}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
                  {viewerResource.course_code?.trim() && (
                    <>
                      <span className="font-mono text-slate-700">
                        {viewerResource.course_code}
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span>{formatCategoryLabel(viewerResource.category) || 'Document'}</span>
                  {viewerResource.academic_year && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{viewerResource.academic_year}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>
                    {viewerAttachments.length}{' '}
                    {viewerAttachments.length === 1 ? 'file' : 'files'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close document viewer"
                onClick={() => setViewerResource(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-900 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className={`flex-1 overflow-y-auto grid grid-cols-1 ${viewerShowsMultiFileDrawer ? 'lg:grid-cols-12' : ''} min-h-0`}>
              {viewerShowsMultiFileDrawer && (
                <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-200 p-4 space-y-2.5 bg-slate-50/60 overflow-y-auto">
                  <p className="text-xs font-semibold text-slate-700">
                    Attached Files &amp; Links ({viewerAttachments.length})
                  </p>
                  {viewerAttachments.length === 0 ? (
                    <p className="text-sm text-slate-500 py-4">
                      No files attached to this entry yet.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {viewerAttachments.map((att, idx) => {
                        const isSelected = activeAttachment?.url === att.url;
                        return (
                          <li
                            key={`${att.url}-${idx}`}
                            className={`rounded-lg border p-3 transition-colors ${
                              isSelected
                                ? 'border-[#1E3A5F] bg-white shadow-xs'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setActiveAttachmentIndex(idx)}
                                className="min-w-0 flex-1 text-left flex items-start gap-2.5"
                              >
                                <span className="mt-0.5">{renderAttachmentIcon(att)}</span>
                                <span className="min-w-0">
                                  <span className="block text-xs font-semibold text-slate-900 break-words">
                                    {att.name}
                                  </span>
                                  {att.size_bytes > 0 && (
                                    <span className="mt-0.5 block text-[11px] text-slate-500 font-mono tabular-nums">
                                      {formatFileSize(att.size_bytes)}
                                    </span>
                                  )}
                                </span>
                              </button>
                              <a
                                href={att.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-[#1E3A5F] hover:bg-[#1E3A5F] hover:text-white transition-colors shrink-0 whitespace-nowrap"
                              >
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                <span>Open</span>
                              </a>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {viewerResource.extracted_text && (
                    <div className="pt-3 border-t border-slate-200">
                      <p className="text-xs font-semibold text-slate-700 mb-1">Notes</p>
                      <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed max-h-40 overflow-y-auto bg-white p-2.5 rounded-lg border border-slate-200">
                        {viewerResource.extracted_text}
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className={`${viewerShowsMultiFileDrawer ? 'lg:col-span-7' : ''} p-4 sm:p-5 flex flex-col min-h-[380px] bg-white`}>
                {activeAttachment ? (
                  <>
                    <div className="flex items-center justify-between gap-3 pb-3 mb-3 border-b border-slate-200">
                      <p className="text-xs font-semibold text-slate-800 truncate">
                        {activeAttachment.name}
                      </p>
                      <a
                        href={activeAttachment.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap shrink-0"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Open Link</span>
                      </a>
                    </div>

                    {(() => {
                      const kind = getFileKindForPreview(activeAttachment);
                      if (kind === 'image') {
                        return (
                          <div className="flex-1 flex items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-3 overflow-hidden">
                            <img
                              src={activeAttachment.url}
                              alt={activeAttachment.name}
                              className="max-h-[55vh] w-auto object-contain rounded"
                            />
                          </div>
                        );
                      }
                      if (kind === 'pdf') {
                        const protectedSrc = activeAttachment.url.includes('#')
                          ? `${activeAttachment.url}&toolbar=0&navpanes=0`
                          : `${activeAttachment.url}#toolbar=0&navpanes=0`;
                        return (
                          <div className="flex-1 flex flex-col gap-2" onContextMenu={(e) => e.preventDefault()}>
                            <iframe
                              title={activeAttachment.name}
                              src={protectedSrc}
                              sandbox="allow-scripts allow-same-origin"
                              className="w-full flex-1 min-h-[420px] rounded-lg border border-slate-200 bg-slate-50"
                            />
                            <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                              <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                              <span>Protected in-app reader — downloads are disabled to protect academic resources.</span>
                            </p>
                          </div>
                        );
                      }
                      return (
                        <div
                          className="flex-1 rounded-lg border border-slate-200 bg-slate-50 p-6 flex flex-col items-center justify-center text-center"
                          onContextMenu={(e) => e.preventDefault()}
                        >
                          {renderAttachmentIcon(activeAttachment)}
                          <p className="mt-3 text-sm font-semibold text-slate-900">
                            {activeAttachment.name}
                          </p>
                          <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600">
                            <Lock className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
                            <span>Protected view only — direct file downloads are disabled in MyScholar.</span>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
                    Select a file to preview it here.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {unlockModalResource && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="unlock-file-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div>
                <h2 id="unlock-file-title" className="text-base font-semibold text-slate-900">
                  Unlock Paid Study Material
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {unlockModalResource.title} · ZMW {Number(unlockModalResource.price_zmw ?? 0).toFixed(2)} (unlocked separately from ZMW 30 monthly subscription)
                </p>
              </div>
              <button
                type="button"
                aria-label="Close unlock modal"
                onClick={() => setUnlockModalResource(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 max-h-[82vh] overflow-y-auto">
              <GeneralPaymentRequestForm
                checkoutContext={{
                  payment_type: 'paid_material',
                  plan: `paid_material:${unlockModalResource.id}`,
                  resource_type: 'file',
                  resource_id: unlockModalResource.id,
                  title: `Paid Material Unlock: ${unlockModalResource.title}`,
                  amount_zmw: Number(unlockModalResource.price_zmw ?? 0),
                }}
                onSubmitted={() => {
                  setUnlockModalResource(null);
                  setAccessNotice(
                    `Pending Manual Verification — Payment submitted for "${unlockModalResource.title}". Access unlocks automatically once verified.`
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
            initialHubType="file"
            onClose={() => setUploadOpen(false)}
          onUploadedBatch={(createdList) => {
            const fileItems = createdList.filter((c) => c.hub_type === 'file');
            const pendingItems = fileItems.filter((c) => c.approval_status === 'pending');
            const liveItems = fileItems.filter((c) => c.approval_status !== 'pending');
            if (pendingItems.length > 0) {
              setMyContributions((prev) => {
                const ids = new Set(pendingItems.map((p) => p.id));
                return [...pendingItems, ...prev.filter((r) => !ids.has(r.id))];
              });
            }
            if (liveItems.length > 0) {
              setFiles((prev) => {
                const ids = new Set(liveItems.map((p) => p.id));
                return [...liveItems, ...prev.filter((r) => !ids.has(r.id))];
              });
            }
          }}
          onUploaded={(created) => {
            if (created.hub_type === 'file') {
              if (created.approval_status === 'pending') {
                setMyContributions((prev) => [
                  created,
                  ...prev.filter((r) => r.id !== created.id),
                ]);
              } else {
                setFiles((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
              }
            }
          }}
          />
        </Suspense>
      )}

      <EditResourceModal
        resource={editingResource}
        categories={categoriesForDropdown}
        saving={savingEdit}
        error={editError}
        onClose={() => {
          if (!savingEdit) setEditingResource(null);
        }}
        onSave={handleSaveEdit}
      />
    </div>
  );
}

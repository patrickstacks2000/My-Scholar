import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  Ban,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Flag,
  Globe,
  GraduationCap,
  Loader2,
  MapPin,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  adminLoginRequest,
  clearFlaggedSocialPost,
  clearFlaggedVideoReport,
  decidePaymentByAdmin,
  decideResourceBundleContribution,
  decideResourceContribution,
  deleteResourceByAdmin,
  deleteShortCourseByAdmin,
  deleteSocialPostByAdmin,
  deleteStudyGroupByAdmin,
  deleteStudyRoomByAdmin,
  extendUserSubscriptionByAdmin,
  fetchAdminOverview,
  fetchSignedCredentialUrl,
  getFeaturedContentIds,
  getFlaggedSocialPosts,
  getFlaggedVideoReports,
  getSupabaseAccessToken,
  markCommissionPaidOut,
  removeUserByAdmin,
  toggleFeaturedContentId,
  toggleUserSuspended,
  updateResourceByAdmin,
  updateShortCourseByAdmin,
  updateUserAccessByAdmin,
  verifyPaymentRequestByAdmin,
  type AdminOverviewPayload,
  type AdminPaymentRecord,
  type AdminResourceRow,
  type FlaggedSocialPostReport,
  type FlaggedVideoReport,
} from '../lib/supabase';
import {
  FILE_HUB_CATEGORIES,
  VIDEO_HUB_CATEGORIES,
  formatCategoryLabel,
  getContributionStatusBadge,
  groupResourcesByBundle,
  isMultiFileBundleResource,
  normalizeResourceAttachments,
  normalizeResourceVideos,
  type ApprovalStatus,
  type OriginScope,
  type Profile,
  type Resource,
  type UserRole,
} from '../utils/academic';
import { normalizeShortCourseModules, type ShortCourse } from '../utils/shortCourses';
import { downloadProtectedWorkbookPdf } from '../utils/courseStudioApi';
import { isSafeProofUrl, type LecturerVerificationRecord } from '../utils/lecturerOnboarding';
import { fetchAdminPendingLecturers } from '../utils/lecturerOnboardingApi';
import { computeSubscriptionState } from '../utils/subscription';
import { formatZmw } from '../utils/tuition';
import { AdminFinanceTab } from './AdminFinanceTab';
import { AdminLecturersTab } from './AdminLecturersTab';
import { AdminReadinessPanel } from './AdminReadinessPanel';
import { AdminEmailSchedulerTab } from './AdminEmailSchedulerTab';
import { LecturerCourseStudio } from './LecturerCourseStudio';

interface AdminPortalViewProps {
  profile: Profile;
  adminToken: string | null;
  onAdminAuthenticated?: (token: string) => void;
  onProfileMutated?: (updated: Profile) => void;
}

type AdminTab = 'members' | 'verification' | 'content' | 'community' | 'studio' | 'finance' | 'emails' | 'readiness';
type ContentFilter = 'all' | 'files' | 'videos' | 'courses' | 'social';

function getMemberEffectiveTierKey(profile: Profile): 'trial' | 'tier_2' | 'expired' {
  return computeSubscriptionState(profile).normalizedTier;
}

export function AdminPortalView({
  profile,
  adminToken,
  onAdminAuthenticated,
  onProfileMutated,
}: AdminPortalViewProps) {
  const [tab, setTab] = useState<AdminTab>('members');
  const [resolvedToken, setResolvedToken] = useState<string | null>(adminToken);
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [flaggedVideos, setFlaggedVideos] = useState<FlaggedVideoReport[]>([]);
  const [flaggedPosts, setFlaggedPosts] = useState<FlaggedSocialPostReport[]>([]);
  const [featuredIds, setFeaturedIds] = useState<string[]>(() => getFeaturedContentIds());

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  // Unlock fallback if needed
  const [unlockUsername, setUnlockUsername] = useState('Admin');
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  // Tab 1: Members filters & state
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | UserRole>('all');
  const [userTierFilter, setUserTierFilter] = useState<'all' | 'trial' | 'tier_2' | 'expired'>('all');
  const [actingId, setActingId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  // Tab 2: Pending lecturer count for top KPI & tab badge
  const [pendingLecturersQueue, setPendingLecturersQueue] = useState<LecturerVerificationRecord[]>(
    []
  );

  // Tab 3: Content & Hub Management
  const [contentFilter, setContentFilter] = useState<ContentFilter>('all');
  const [contentStatusFilter, setContentStatusFilter] = useState<
    'all' | 'pending' | 'approved' | 'rejected'
  >('all');
  const [onlyLecturerResources, setOnlyLecturerResources] = useState(false);
  const [contentSearch, setContentSearch] = useState('');
  const [confirmDeleteContentId, setConfirmDeleteContentId] = useState<string | null>(null);
  const [docPreview, setDocPreview] = useState<{ title: string; url: string } | null>(null);
  const [openingDocKey, setOpeningDocKey] = useState<string | null>(null);
  const [inspectingCourse, setInspectingCourse] = useState<ShortCourse | null>(null);
  const [downloadingCourseId, setDownloadingCourseId] = useState<string | null>(null);

  const [editingResource, setEditingResource] = useState<AdminResourceRow | null>(null);
  const [editResTitle, setEditResTitle] = useState('');
  const [editResCourse, setEditResCourse] = useState('');
  const [editResCategory, setEditResCategory] = useState('');
  const [editResYear, setEditResYear] = useState('');
  const [editResOriginScope, setEditResOriginScope] = useState<OriginScope>('local');
  const [editResApprovalStatus, setEditResApprovalStatus] = useState<ApprovalStatus>('approved');
  const [editResIsPaid, setEditResIsPaid] = useState(false);
  const [editResPriceZmw, setEditResPriceZmw] = useState('');

  const [editingCourse, setEditingCourse] = useState<ShortCourse | null>(null);
  const [editCourseTitle, setEditCourseTitle] = useState('');
  const [editCourseSummary, setEditCourseSummary] = useState('');
  const [editCourseCategory, setEditCourseCategory] = useState('');
  const [editCoursePrice, setEditCoursePrice] = useState('');
  const [editCourseInstructor, setEditCourseInstructor] = useState('');

  // Tab 4: Finance payout & payment busy IDs
  const [actingPayoutId, setActingPayoutId] = useState<string | null>(null);
  const [actingPaymentId, setActingPaymentId] = useState<string | null>(null);

  const getTokenForRequest = useCallback(async (): Promise<string | null> => {
    if (adminToken) return adminToken;
    if (resolvedToken) return resolvedToken;
    const tok = await getSupabaseAccessToken();
    if (tok) setResolvedToken(tok);
    return tok;
  }, [adminToken, resolvedToken]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const tok = await getTokenForRequest();
      if (!tok) {
        setResolvedToken(null);
        setLoading(false);
        return;
      }
      setResolvedToken(tok);
      const [overviewRes, pendingRes] = await Promise.allSettled([
        fetchAdminOverview(tok),
        fetchAdminPendingLecturers(tok),
      ]);
      if (overviewRes.status === 'fulfilled') {
        setOverview(overviewRes.value);
      } else {
        throw overviewRes.reason;
      }
      if (pendingRes.status === 'fulfilled') {
        setPendingLecturersQueue(pendingRes.value.pendingLecturers);
      } else {
        setPendingLecturersQueue([]);
        setErrorMessage(
          pendingRes.reason instanceof Error
            ? pendingRes.reason.message
            : 'Unable to load pending lecturer applications.'
        );
      }
      setFlaggedVideos(getFlaggedVideoReports());
      setFlaggedPosts(getFlaggedSocialPosts());
      setFeaturedIds(getFeaturedContentIds());
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load Admin Portal data.');
    } finally {
      setLoading(false);
    }
  }, [getTokenForRequest]);

  useEffect(() => {
    setResolvedToken(adminToken);
  }, [adminToken]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResourcesUpdated = () => {
      void loadOverview();
    };
    window.addEventListener('myscholar:resources-updated', handleResourcesUpdated);
    return () => window.removeEventListener('myscholar:resources-updated', handleResourcesUpdated);
  }, [loadOverview]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlocking(true);
    setErrorMessage(null);
    try {
      const res = await adminLoginRequest(unlockUsername, unlockPassword);
      setUnlockPassword('');
      setResolvedToken(res.token);
      onAdminAuthenticated?.(res.token);
      await loadOverview();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Admin authentication failed.');
    } finally {
      setUnlocking(false);
    }
  };

  // Filtered Members
  const filteredMembers = useMemo(() => {
    const list = overview?.profiles ?? [];
    const q = userSearch.trim().toLowerCase();
    return list.filter((u) => {
      if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
      const tierKey = getMemberEffectiveTierKey(u);
      if (userTierFilter !== 'all' && tierKey !== userTierFilter) return false;
      if (!q) return true;
      const hay = [
        u.full_name ?? '',
        u.username,
        u.email ?? '',
        u.correspondence_email ?? '',
        u.institution_name ?? '',
        u.is_self_employed ? 'self-employed' : '',
        u.role,
        tierKey,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [overview, userSearch, userRoleFilter, userTierFilter]);

  // Content lists
  const allResources: AdminResourceRow[] = overview?.resources ?? [];
  const allShortCourses = overview?.finance?.shortCourses ?? [];
  const allSocialPosts = overview?.socialPosts ?? [];
  const allStudyRooms = overview?.studyRooms ?? [];
  const allStudyGroups = overview?.studyGroups ?? [];

  const handleDeleteStudyRoom = async (roomId: string, title: string) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(`room:${roomId}`);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await deleteStudyRoomByAdmin(tok, roomId);
      await loadOverview();
      setNoticeMessage(`Removed study room "${title}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to remove study room.');
    } finally {
      setActingId(null);
    }
  };

  const handleDeleteStudyGroup = async (groupId: string, name: string) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(`group:${groupId}`);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await deleteStudyGroupByAdmin(tok, groupId);
      await loadOverview();
      setNoticeMessage(`Removed study group "${name}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to remove study group.');
    } finally {
      setActingId(null);
    }
  };

  const pendingContributions = useMemo(
    () => allResources.filter((r) => r.approval_status === 'pending'),
    [allResources]
  );

  const pendingContributionGroups = useMemo(
    () => groupResourcesByBundle(pendingContributions),
    [pendingContributions]
  );

  const duplicateSha256Set = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of allResources) {
      if (r.approval_status === 'rejected') continue;
      const hash = (r.file_sha256 ?? '').trim().toLowerCase();
      if (/^[a-f0-9]{64}$/.test(hash)) {
        counts.set(hash, (counts.get(hash) ?? 0) + 1);
      }
    }
    const dups = new Set<string>();
    for (const [hash, count] of counts.entries()) {
      if (count > 1) dups.add(hash);
    }
    return dups;
  }, [allResources]);

  const lecturerResourcesCount = useMemo(
    () =>
      allResources.filter(
        (r) => r.submitted_by_role === 'lecturer' || r.contributor?.role === 'lecturer'
      ).length,
    [allResources]
  );

  const filteredResources = useMemo(() => {
    const q = contentSearch.trim().toLowerCase();
    return allResources.filter((r) => {
      if (contentFilter === 'files' && r.hub_type !== 'file') return false;
      if (contentFilter === 'videos' && r.hub_type !== 'video') return false;
      if (contentFilter === 'courses' || contentFilter === 'social') return false;
      const isLecturerUpload =
        r.submitted_by_role === 'lecturer' || r.contributor?.role === 'lecturer';
      if (onlyLecturerResources && !isLecturerUpload) return false;
      const status = (r.approval_status ?? 'approved') as 'pending' | 'approved' | 'rejected';
      if (contentStatusFilter !== 'all' && status !== contentStatusFilter) return false;
      if (!q) return true;
      return [
        r.title,
        r.course_code ?? '',
        r.category ?? '',
        r.institution_tag ?? '',
        r.origin_scope ?? '',
        r.bundle_id ?? '',
        r.upload_mode ?? '',
        r.file_sha256 ?? '',
        r.contributor?.username ?? '',
        r.contributor?.full_name ?? '',
        r.contributor?.role ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [allResources, contentFilter, contentStatusFilter, onlyLecturerResources, contentSearch]);

  const filteredResourceGroups = useMemo(
    () => groupResourcesByBundle(filteredResources),
    [filteredResources]
  );

  const filteredShortCourses = useMemo(() => {
    if (contentFilter === 'files' || contentFilter === 'videos' || contentFilter === 'social') {
      return [];
    }
    const q = contentSearch.trim().toLowerCase();
    return allShortCourses.filter((c) => {
      if (!q) return true;
      return [c.title, c.category, c.instructor_display_name, c.summary]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [allShortCourses, contentFilter, contentSearch]);

  const filteredSocialPosts = useMemo(() => {
    if (contentFilter === 'files' || contentFilter === 'videos' || contentFilter === 'courses') {
      return [];
    }
    const q = contentSearch.trim().toLowerCase();
    return allSocialPosts.filter((p) => {
      if (!q) return true;
      return [p.body, p.course_code ?? '', p.author?.full_name ?? '', p.author?.username ?? '']
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [allSocialPosts, contentFilter, contentSearch]);

  const tier2Count = useMemo(() => {
    return (overview?.profiles ?? []).filter(
      (p) => getMemberEffectiveTierKey(p) === 'tier_2'
    ).length;
  }, [overview]);

  const totalFlaggedCount = flaggedPosts.length + flaggedVideos.length;
  const pendingPaymentsCount = (overview?.payments ?? []).filter(
    (p) => (p.status || 'pending').toLowerCase() === 'pending'
  ).length;

  // Actions: Tab 1
  const handleUpdateUserTier = async (
    target: Profile,
    nextTier: 'trial' | 'tier_2'
  ) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(target.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updated = await updateUserAccessByAdmin(tok, target.id, {
        subscription_tier: nextTier,
      });
      onProfileMutated?.(updated);
      await loadOverview();
      const label =
        nextTier === 'tier_2'
          ? 'Monthly Plan (ZMW 30/mo)'
          : '7-Day Free Trial';
      setNoticeMessage(`Updated @${target.username} to ${label}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update subscription tier.');
    } finally {
      setActingId(null);
    }
  };

  const handleUpdateUserRole = async (target: Profile, nextRole: UserRole) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(target.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updated = await updateUserAccessByAdmin(tok, target.id, { role: nextRole });
      onProfileMutated?.(updated);
      await loadOverview();
      setNoticeMessage(`Changed @${target.username}'s role to ${nextRole}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update user role.');
    } finally {
      setActingId(null);
    }
  };

  const handleSuspendToggle = async (target: Profile) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    const nextSuspend = !target.is_suspended;
    setActingId(target.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updated = await toggleUserSuspended(tok, target.id, nextSuspend);
      onProfileMutated?.(updated);
      await loadOverview();
      setNoticeMessage(
        nextSuspend ? `Suspended @${target.username}.` : `Reinstated @${target.username}.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update suspension status.');
    } finally {
      setActingId(null);
    }
  };

  const handleDeleteUser = async (target: Profile) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(target.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await removeUserByAdmin(tok, target.id);
      setConfirmDeleteUserId(null);
      await loadOverview();
      setNoticeMessage(`Deleted user @${target.username}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to delete user.');
    } finally {
      setActingId(null);
    }
  };

  // Actions: Tab 3
  const handleContributionDecision = async (
    resource: AdminResourceRow,
    decision: 'approve' | 'reject'
  ) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(resource.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const result = await decideResourceContribution(tok, resource.id, decision);
      if (result.rewardedProfile) {
        onProfileMutated?.(result.rewardedProfile);
      }
      await loadOverview();
      const contributorHandle = resource.contributor?.username
        ? `@${resource.contributor.username}`
        : 'contributor';
      if (decision === 'approve') {
        setNoticeMessage(
          result.daysAwarded > 0
            ? `Approved "${resource.title}" — +${result.daysAwarded} days rewarded to ${contributorHandle}.`
            : result.bundleAlreadyRewarded
              ? `Approved "${resource.title}" (bundle reward already granted once).`
              : `Approved "${resource.title}" and published it to the hub.`
        );
      } else {
        setNoticeMessage(`Rejected contribution "${resource.title}".`);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to process contribution decision.'
      );
    } finally {
      setActingId(null);
    }
  };

  const handleBundleDecision = async (
    bundleId: string,
    items: AdminResourceRow[],
    decision: 'approve' | 'reject'
  ) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(`bundle:${bundleId}`);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const result = await decideResourceBundleContribution(tok, bundleId, decision);
      if (result.rewardedProfile) {
        onProfileMutated?.(result.rewardedProfile);
      }
      await loadOverview();
      const contributorHandle = items[0]?.contributor?.username
        ? `@${items[0].contributor.username}`
        : 'contributor';
      if (decision === 'approve') {
        setNoticeMessage(
          result.daysAwarded > 0
            ? `Approved all ${items.length} entries in bundle (${bundleId.slice(0, 14)}) — +${result.daysAwarded} days rewarded once to ${contributorHandle}.`
            : `Approved all ${items.length} entries in bundle (${bundleId.slice(0, 14)}).`
        );
      } else {
        setNoticeMessage(`Rejected bundle (${bundleId.slice(0, 14)}).`);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to process bundle decision.'
      );
    } finally {
      setActingId(null);
    }
  };

  const handleToggleFeatured = (id: string, title: string) => {
    const next = toggleFeaturedContentId(id);
    setFeaturedIds(next);
    setNoticeMessage(
      next.includes(id)
        ? `Featured "${title}" on hub listings.`
        : `Removed featured status from "${title}".`
    );
  };

  const openEditResource = (resource: AdminResourceRow) => {
    setEditingResource(resource);
    setEditResTitle(resource.title);
    setEditResCourse(resource.course_code ?? '');
    setEditResCategory(
      resource.category ?? (resource.hub_type === 'video' ? 'lecture_recording' : 'past_paper')
    );
    setEditResYear(resource.academic_year ? String(resource.academic_year) : '');
    setEditResOriginScope(resource.origin_scope === 'international' ? 'international' : 'local');
    setEditResApprovalStatus(
      resource.approval_status === 'pending' || resource.approval_status === 'rejected'
        ? resource.approval_status
        : 'approved'
    );
    setEditResIsPaid(Boolean(resource.is_paid));
    setEditResPriceZmw(
      resource.is_paid && Number(resource.price_zmw ?? 0) > 0
        ? String(Number(resource.price_zmw))
        : ''
    );
  };

  const handleSaveResourceEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingResource) return;
    const tok = await getTokenForRequest();
    if (!tok) return;
    let parsedPrice: number = 0;
    if (editResIsPaid) {
      const p = Number(editResPriceZmw.trim());
      if (!Number.isFinite(p) || p < 1 || p > 5000) {
        setErrorMessage('Enter a paid material unlock price between ZMW 1 and ZMW 5,000.');
        return;
      }
      parsedPrice = Math.round(p * 100) / 100;
    }
    setActingId(editingResource.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const parsedYear = editResYear.trim() ? Number(editResYear.trim()) : null;
      await updateResourceByAdmin(tok, editingResource.id, {
        title: editResTitle.trim(),
        course_code: editResCourse.trim().toUpperCase(),
        category: editResCategory.trim(),
        academic_year: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
        origin_scope: editResOriginScope,
        approval_status: editResApprovalStatus,
        is_paid: editResIsPaid,
        price_zmw: editResIsPaid ? parsedPrice : 0,
      });
      setEditingResource(null);
      await loadOverview();
      setNoticeMessage(`Updated "${editResTitle.trim()}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save resource changes.');
    } finally {
      setActingId(null);
    }
  };

  const handleDeleteResource = async (resource: Resource) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(resource.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await deleteResourceByAdmin(tok, resource.id);
      setConfirmDeleteContentId(null);
      await loadOverview();
      setNoticeMessage(`Removed "${resource.title}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to remove study resource.');
    } finally {
      setActingId(null);
    }
  };

  const openEditCourse = (course: ShortCourse) => {
    setEditingCourse(course);
    setEditCourseTitle(course.title ?? '');
    setEditCourseSummary(course.summary ?? '');
    setEditCourseCategory(course.category ?? '');
    setEditCoursePrice(String(course.price_zmw ?? 25));
    setEditCourseInstructor(course.instructor_display_name ?? '');
  };

  const handleSaveCourseEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCourse) return;
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(editingCourse.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await updateShortCourseByAdmin(tok, editingCourse.id, {
        title: editCourseTitle.trim(),
        summary: editCourseSummary.trim(),
        category: editCourseCategory.trim(),
        price_zmw: Number(editCoursePrice),
        instructor_display_name: editCourseInstructor.trim(),
      });
      setEditingCourse(null);
      await loadOverview();
      setNoticeMessage(`Updated short course "${editCourseTitle.trim()}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update short course.');
    } finally {
      setActingId(null);
    }
  };

  const handleDeleteCourse = async (course: ShortCourse) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(course.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await deleteShortCourseByAdmin(tok, course.id);
      setConfirmDeleteContentId(null);
      await loadOverview();
      setNoticeMessage(`Removed short course "${course.title}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to remove short course.');
    } finally {
      setActingId(null);
    }
  };

  const openAdminDocument = useCallback(
    async (
      rawUrlOrPath: string,
      title: string,
      preferredBucket: 'scholar-files' | 'social-hub-files' | 'lecturer-credentials' = 'scholar-files',
      docKey?: string
    ) => {
      const cleaned = rawUrlOrPath.trim();
      if (!cleaned || !isSafeProofUrl(cleaned)) {
        setErrorMessage('This document link is unavailable or unsupported.');
        return;
      }
      setErrorMessage(null);
      const isSupabaseStorage = /\/storage\/v1\/object\//i.test(cleaned);
      if (/^https?:\/\//i.test(cleaned) && !isSupabaseStorage) {
        setDocPreview({ title, url: cleaned });
        return;
      }
      const tok = await getTokenForRequest();
      if (!tok) return;
      if (docKey) setOpeningDocKey(docKey);
      try {
        const signed = await fetchSignedCredentialUrl(tok, cleaned, preferredBucket);
        setDocPreview({ title, url: signed });
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to open document right now.'
        );
      } finally {
        if (docKey) setOpeningDocKey(null);
      }
    },
    [getTokenForRequest]
  );

  const handleDownloadCourseWorkbook = async (course: ShortCourse) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setDownloadingCourseId(course.id);
    setErrorMessage(null);
    try {
      await downloadProtectedWorkbookPdf(course.id, undefined, tok);
      setNoticeMessage(`Downloaded workbook PDF for "${course.title}".`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to download short course workbook PDF.'
      );
    } finally {
      setDownloadingCourseId(null);
    }
  };

  const handleDeleteSocialPost = async (postId: string, label: string) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(postId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await deleteSocialPostByAdmin(tok, postId);
      setFlaggedPosts(clearFlaggedSocialPost(postId));
      setConfirmDeleteContentId(null);
      await loadOverview();
      setNoticeMessage(`Removed Social Hub post (${label}).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to remove social post.');
    } finally {
      setActingId(null);
    }
  };

  // Actions: Tab 4
  const handleTogglePayoutStatus = async (
    ledgerId: string,
    nextStatus: 'paid_out' | 'ready_for_payout'
  ) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingPayoutId(ledgerId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await markCommissionPaidOut(tok, ledgerId, nextStatus);
      await loadOverview();
      setNoticeMessage(
        nextStatus === 'paid_out'
          ? 'Marked commission payout as paid out.'
          : 'Reverted commission payout status to ready for payout.'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to update commission payout status.'
      );
    } finally {
      setActingPayoutId(null);
    }
  };

  const handlePaymentDecision = async (
    payment: AdminPaymentRecord,
    decision: 'approve' | 'reject' | 'refund' | 'cancel' | 'chargeback',
    auditNote?: string
  ) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingPaymentId(payment.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const action = decision === 'approve' ? 'verify' : decision;
      const result = await verifyPaymentRequestByAdmin(tok, payment.id, action, auditNote);
      setOverview((prev) => {
        if (!prev) return prev;
        const nextPayments = result.payment
          ? (prev.payments ?? []).map((p) =>
              p.id === payment.id
                ? {
                    ...p,
                    ...result.payment,
                    payer: p.payer,
                  }
                : p
            )
          : prev.payments;
        const nextProfiles = result.updatedProfile
          ? prev.profiles.map((prof) =>
              prof.id === result.updatedProfile!.id ? { ...prof, ...result.updatedProfile! } : prof
            )
          : prev.profiles;
        return {
          ...prev,
          payments: nextPayments,
          profiles: nextProfiles,
        };
      });
      if (result.updatedProfile) {
        onProfileMutated?.(result.updatedProfile);
      }
      await loadOverview();
      const refLabel =
        payment.reference_code ?? payment.payment_reference ?? payment.payment_purpose ?? payment.id.slice(0, 8);
      const isTuition =
        String(payment.payment_category || '').toLowerCase() === 'tuition' ||
        String(payment.plan || '').startsWith('tuition_booking');
      setNoticeMessage(
        decision === 'approve'
          ? isTuition
            ? `Verified tuition booking payment (${refLabel}) — only the linked booking was unlocked.`
            : `Verified payment (${refLabel}) and activated entitlement.`
          : decision === 'refund' || decision === 'cancel' || decision === 'chargeback'
            ? `Marked payment (${refLabel}) as ${decision} and revoked linked entitlement.`
            : isTuition
              ? `Rejected tuition booking payment (${refLabel}) and cancelled the linked booking.`
              : `Rejected payment request (${refLabel}).`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to process payment decision.'
      );
    } finally {
      setActingPaymentId(null);
    }
  };

  const handleExtendSubscription = async (target: Profile, days: number) => {
    const tok = await getTokenForRequest();
    if (!tok) return;
    setActingId(target.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const result = await extendUserSubscriptionByAdmin(tok, target.id, days);
      onProfileMutated?.(result.profile);
      await loadOverview();
      setNoticeMessage(`Extended @${target.username}'s access by +${result.daysExtended} days.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to extend member access.'
      );
    } finally {
      setActingId(null);
    }
  };

  if (profile.role !== 'admin') {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
        <p className="text-sm font-medium text-slate-900">Administrator access required.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="admin-portal-view">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-wider text-[#1E3A5F]">
              Administrator Console · Full Access
            </span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-slate-900">
            Admin Portal
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage member access tiers &amp; roles, verify lecturer credentials, moderate hubs, and reconcile revenue.
          </p>
        </div>

        <button
          type="button"
          onClick={loadOverview}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Data</span>
        </button>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs sm:text-sm text-red-800"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="font-semibold underline hover:no-underline"
            >
              Retry
            </button>
            <button type="button" onClick={() => setErrorMessage(null)} aria-label="Dismiss error" className="text-red-700">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {overview?.warnings && overview.warnings.length > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 space-y-1"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span>Admin data warnings ({overview.warnings.length})</span>
          </div>
          <ul className="list-disc pl-6 space-y-0.5 text-amber-900">
            {overview.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {noticeMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm text-emerald-950"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>{noticeMessage}</span>
          </div>
          <button type="button" onClick={() => setNoticeMessage(null)} className="text-emerald-700">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {!resolvedToken && !loading ? (
        <div className="mx-auto max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Confirm Administrator Credentials
          </h2>
          <p className="text-xs text-slate-600">
            Your administrator session token expired. Enter your admin credentials to unlock management controls.
          </p>
          <form onSubmit={handleUnlockSubmit} className="space-y-3">
            <input
              type="text"
              value={unlockUsername}
              onChange={(e) => setUnlockUsername(e.target.value)}
              placeholder="Admin"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            <input
              type="password"
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              placeholder="Administrator password"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            <button
              type="submit"
              disabled={unlocking}
              className="w-full rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60"
            >
              {unlocking ? 'Verifying…' : 'Unlock Admin Portal'}
            </button>
          </form>
        </div>
      ) : (
        <>
          {overview && !overview.usingServiceRole && (
            <div
              role="note"
              className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
            >
              Note: Server cross-user administrator elevation is currently running in limited permissions mode.
            </div>
          )}

          {/* KPI Summary Strip */}
          <section
            aria-label="Platform oversight summary"
            className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3"
          >
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Total Members</p>
              <p className="mt-1 font-display text-2xl font-semibold text-slate-900 tabular-nums">
                {overview?.profiles.length ?? 0}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Subscribed Users</p>
              <p className="mt-1 font-display text-2xl font-semibold text-[#1E3A5F] tabular-nums">
                {tier2Count}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Marketplace</p>
              <p className="mt-1 font-display text-2xl font-semibold text-emerald-700 tabular-nums">
                {overview?.counts.totalMarketplacePlayers ?? 0}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Peer Links</p>
              <p className="mt-1 font-display text-2xl font-semibold text-indigo-700 tabular-nums">
                {overview?.counts.totalPeerConnections ?? 0}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Pending Lecturers</p>
              <p className="mt-1 font-display text-2xl font-semibold text-amber-700 tabular-nums">
                {pendingLecturersQueue.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Hub Resources</p>
              <p className="mt-1 font-display text-2xl font-semibold text-slate-900 tabular-nums">
                {overview?.counts.totalResources ?? allResources.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Short Courses</p>
              <p className="mt-1 font-display text-2xl font-semibold text-slate-900 tabular-nums">
                {overview?.counts.totalShortCourses ?? allShortCourses.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Flagged Items</p>
              <p className="mt-1 font-display text-2xl font-semibold text-red-700 tabular-nums">
                {totalFlaggedCount}
              </p>
            </div>
          </section>

          {/* Admin Management Tabs (horizontally scrollable on phone) */}
          <div
            role="tablist"
            aria-label="Admin management tabs"
            className="flex flex-nowrap sm:flex-wrap gap-1.5 p-1 bg-slate-200/75 rounded-xl max-w-full overflow-x-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'members'}
              onClick={() => setTab('members')}
              className={`shrink-0 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === 'members'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              Members ({overview?.profiles.length ?? 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'verification'}
              onClick={() => setTab('verification')}
              className={`shrink-0 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === 'verification'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <span>Lecturers</span>
              {pendingLecturersQueue.length > 0 && (
                <span className="ml-1.5 inline-flex items-center rounded-md bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 tabular-nums">
                  {pendingLecturersQueue.length} pending
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'content'}
              onClick={() => setTab('content')}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === 'content'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <span>
                Content ({allResources.length + allShortCourses.length + allSocialPosts.length})
              </span>
              {pendingContributions.length > 0 && (
                <span className="inline-flex items-center rounded-md bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 tabular-nums">
                  {pendingContributions.length} pending
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'community'}
              onClick={() => setTab('community')}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === 'community'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <span>Rooms &amp; Groups ({allStudyRooms.length + allStudyGroups.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'finance'}
              onClick={() => setTab('finance')}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === 'finance'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <span>Finance</span>
              {pendingPaymentsCount > 0 && (
                <span className="inline-flex items-center rounded-md bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 tabular-nums">
                  {pendingPaymentsCount} pending
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'studio'}
              onClick={() => setTab('studio')}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === 'studio'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <span>Course Studio</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'emails'}
              onClick={() => setTab('emails')}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === 'emails'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <span>Email Scheduler</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'readiness'}
              onClick={() => setTab('readiness')}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === 'readiness'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <span>System Readiness</span>
            </button>
          </div>

          {loading && !overview ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-[#1E3A5F] mx-auto" aria-hidden="true" />
              <p className="mt-2 text-sm text-slate-600">Loading Admin Portal workspace…</p>
            </div>
          ) : (
            <>
              {/* TAB 1: MEMBERS & ACCESS CONTROL */}
              {tab === 'members' && (
                <section className="space-y-4" data-testid="admin-members-tab">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row gap-3">
                    <div className="flex-1 relative">
                      <Search
                        className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="Search by full name, @username, email, or institution…"
                        aria-label="Search registered members"
                        className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <select
                        aria-label="Filter members by role"
                        value={userRoleFilter}
                        onChange={(e) => setUserRoleFilter(e.target.value as 'all' | UserRole)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none"
                      >
                        <option value="all">All Roles</option>
                        <option value="student">Students</option>
                        <option value="lecturer">Lecturers</option>
                        <option value="admin">Admins</option>
                      </select>

                      <select
                        aria-label="Filter members by subscription plan"
                        value={userTierFilter}
                        onChange={(e) =>
                          setUserTierFilter(
                            e.target.value as 'all' | 'trial' | 'tier_2' | 'expired'
                          )
                        }
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none"
                      >
                        <option value="all">All Plans</option>
                        <option value="trial">7-Day Trial</option>
                        <option value="tier_2">Active — ZMW 30/mo</option>
                        <option value="expired">Expired / Revoked</option>
                      </select>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                          <tr>
                            <th className="px-4 py-3 whitespace-nowrap">Member</th>
                            <th className="px-4 py-3 whitespace-nowrap">Email</th>
                            <th className="px-4 py-3 whitespace-nowrap">Institution</th>
                            <th className="px-4 py-3 whitespace-nowrap">Role</th>
                            <th className="px-4 py-3 whitespace-nowrap">Marketplace / Peers</th>
                            <th className="px-4 py-3 whitespace-nowrap">Subscription Tier</th>
                            <th className="px-4 py-3 whitespace-nowrap">Status</th>
                            <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredMembers.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">
                                No registered members match the current filter.
                              </td>
                            </tr>
                          ) : (
                            filteredMembers.map((u) => {
                              const busy = actingId === u.id;
                              const isConfirming = confirmDeleteUserId === u.id;
                              const memberSubState = computeSubscriptionState(u);
                              const currentTier =
                                memberSubState.normalizedTier === 'tier_2' ? 'tier_2' : 'trial';
                              const memberEmail = u.email || u.correspondence_email || '—';
                              const institution = u.is_self_employed
                                ? 'Self-Employed'
                                : u.institution_name || '—';

                              return (
                                <tr key={u.id} className="hover:bg-slate-50/70">
                                  <td className="px-4 py-3 whitespace-nowrap">
                                    <p className="font-medium text-slate-900">
                                      {u.full_name || u.username}
                                    </p>
                                    <p className="text-xs font-mono text-slate-500">
                                      @{u.username}
                                    </p>
                                  </td>
                                  <td className="px-4 py-3 text-xs text-slate-700 max-w-[200px] truncate" title={memberEmail}>
                                    {memberEmail}
                                  </td>
                                  <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                                    {institution}
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap">
                                    <select
                                      aria-label={`Change role for ${u.username}`}
                                      disabled={busy}
                                      value={u.role}
                                      onChange={(e) =>
                                        handleUpdateUserRole(u, e.target.value as UserRole)
                                      }
                                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:border-[#1E3A5F] focus:outline-none disabled:opacity-60"
                                    >
                                      <option value="student">Student</option>
                                      <option value="lecturer">Lecturer</option>
                                      <option value="admin">Admin</option>
                                    </select>
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {(u as { is_marketplace_player?: boolean }).is_marketplace_player ? (
                                        <span className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                                          Player
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                                          —
                                        </span>
                                      )}
                                      <span className="inline-flex items-center rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-medium text-indigo-800 tabular-nums">
                                        {Number((u as { peer_count?: number }).peer_count ?? 0)} peers
                                      </span>
                                      <span
                                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                          u.startup_tour_dismissed_at || u.tour_dismissed
                                            ? 'bg-slate-50 border-slate-200 text-slate-600'
                                            : 'bg-amber-50 border-amber-200 text-amber-800'
                                        }`}
                                      >
                                        {u.startup_tour_dismissed_at || u.tour_dismissed
                                          ? 'Tour seen'
                                          : 'Tour pending'}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap">
                                    <div className="flex items-center gap-2">
                                      <select
                                        aria-label={`Change subscription plan for ${u.username}`}
                                        disabled={busy || u.role === 'admin'}
                                        value={currentTier}
                                        onChange={(e) =>
                                          handleUpdateUserTier(
                                            u,
                                            e.target.value as 'trial' | 'tier_2'
                                          )
                                        }
                                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:border-[#1E3A5F] focus:outline-none disabled:opacity-60"
                                      >
                                        <option value="trial">7-Day Trial</option>
                                        <option value="tier_2">Subscribed — ZMW 30/mo</option>
                                      </select>

                                      {currentTier !== 'tier_2' && u.role !== 'admin' && (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => handleUpdateUserTier(u, 'tier_2')}
                                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                                        >
                                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                                          <span>Activate ZMW 30/mo</span>
                                        </button>
                                      )}

                                      {u.role !== 'admin' && (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => handleExtendSubscription(u, 30)}
                                          title="Extend access by 30 days"
                                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                                        >
                                          +30d
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap">
                                    <span
                                      className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium ${
                                        u.is_suspended
                                          ? 'bg-red-50 text-red-700 border border-red-200'
                                          : memberSubState.isAccessExpired && u.role !== 'admin'
                                            ? 'bg-red-50 text-red-700 border border-red-200'
                                            : u.role === 'lecturer' && !u.lecturer_verified
                                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                      }`}
                                    >
                                      {u.is_suspended
                                        ? 'Suspended'
                                        : memberSubState.isAccessExpired && u.role !== 'admin'
                                          ? memberSubState.isRevoked
                                            ? 'Revoked'
                                            : 'Expired / Renew'
                                          : u.role === 'lecturer' && !u.lecturer_verified
                                            ? 'Pending Lecturer'
                                            : 'Active'}
                                    </span>
                                  </td>
                                  <td className="px-4 py-3 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center justify-end gap-1.5">
                                      {u.role === 'lecturer' && isSafeProofUrl(u.qualification_doc_url) && (
                                        <button
                                          type="button"
                                          disabled={openingDocKey === `member-doc-${u.id}`}
                                          onClick={() =>
                                            void openAdminDocument(
                                              u.qualification_doc_url!,
                                              `${u.full_name || u.username} — ${u.qualification_doc_name || 'Lecturer Proof'}`,
                                              'lecturer-credentials',
                                              `member-doc-${u.id}`
                                            )
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                                        >
                                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                          <span>Proof Doc</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={busy || u.id === profile.id}
                                        onClick={() => handleSuspendToggle(u)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                                      >
                                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                                        <span>{u.is_suspended ? 'Reinstate' : 'Suspend'}</span>
                                      </button>

                                      {isConfirming ? (
                                        <div className="inline-flex items-center gap-1">
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => handleDeleteUser(u)}
                                            className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
                                          >
                                            Confirm
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteUserId(null)}
                                            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-600"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={busy || u.id === profile.id}
                                          onClick={() => setConfirmDeleteUserId(u.id)}
                                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                          <span>Delete</span>
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </section>
              )}

              {/* TAB 2: LECTURERS DIRECTORY & APPROVAL QUEUE */}
              {tab === 'verification' && (
                <AdminLecturersTab
                  getToken={getTokenForRequest}
                  initialPendingCount={pendingLecturersQueue.length}
                  onChanged={async (updatedProfile) => {
                    if (updatedProfile) onProfileMutated?.(updatedProfile);
                    await loadOverview();
                  }}
                  onError={(msg) => setErrorMessage(msg)}
                  onNotice={(msg) => setNoticeMessage(msg)}
                />
              )}

              {/* TAB: COMMUNITY OVERSIGHT (STUDY ROOMS, STUDY GROUPS & PUBLIC HUBS — NO PRIVATE DMs) */}
              {tab === 'community' && (
                <section className="space-y-5" data-testid="admin-community-tab">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs text-slate-700">
                      <ShieldCheck className="h-4 w-4 text-[#1E3A5F] shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <p className="font-semibold text-slate-900">Community Oversight (Privacy Protected)</p>
                        <p className="mt-0.5 text-slate-600">
                          Admins can oversee public Study Rooms, Study Groups, and Social Hub posts. Private Direct Messages (DMs) between users are strictly excluded and never accessible here.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setContentFilter('social');
                        setTab('content');
                      }}
                      className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E3A5F] hover:bg-slate-100"
                    >
                      View Social Posts ({allSocialPosts.length})
                    </button>
                  </div>

                  {/* Study Rooms */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                      <h2 className="font-display text-sm font-semibold text-slate-900">
                        Study Rooms ({allStudyRooms.length})
                      </h2>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {allStudyRooms.length === 0 ? (
                        <p className="px-5 py-8 text-center text-sm text-slate-500">
                          No study rooms found yet.
                        </p>
                      ) : (
                        allStudyRooms.map((room) => {
                          const title = room.room_name || room.title || room.topic || 'Untitled Room';
                          const busy = actingId === `room:${room.id}`;
                          return (
                            <div
                              key={room.id}
                              className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-sm text-slate-900">{title}</span>
                                  {room.course_code && (
                                    <span className="font-mono text-xs text-[#1E3A5F] bg-[#1E3A5F]/5 rounded px-2 py-0.5">
                                      {room.course_code}
                                    </span>
                                  )}
                                  {room.status && (
                                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 capitalize">
                                      {room.status}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500">
                                  Host: {room.host_name || 'Scholar'} · Participants: {room.participants_count ?? 0}
                                  {room.max_participants ? ` / ${room.max_participants}` : ''}
                                  {room.scheduled_time ? ` · Scheduled: ${new Date(room.scheduled_time).toLocaleString()}` : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDeleteStudyRoom(room.id, title)}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 shrink-0 self-start sm:self-auto"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{busy ? 'Removing…' : 'Remove'}</span>
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Study Groups */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                      <h2 className="font-display text-sm font-semibold text-slate-900">
                        Study Groups ({allStudyGroups.length})
                      </h2>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {allStudyGroups.length === 0 ? (
                        <p className="px-5 py-8 text-center text-sm text-slate-500">
                          No study groups found yet.
                        </p>
                      ) : (
                        allStudyGroups.map((group) => {
                          const groupName = group.name || group.title || 'Untitled Group';
                          const busy = actingId === `group:${group.id}`;
                          return (
                            <div
                              key={group.id}
                              className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-sm text-slate-900">{groupName}</span>
                                  {group.course_code && (
                                    <span className="font-mono text-xs text-[#1E3A5F] bg-[#1E3A5F]/5 rounded px-2 py-0.5">
                                      {group.course_code}
                                    </span>
                                  )}
                                  {group.is_private && (
                                    <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                      Invite Only
                                    </span>
                                  )}
                                </div>
                                {group.description && (
                                  <p className="text-xs text-slate-600 line-clamp-2">{group.description}</p>
                                )}
                                <p className="text-xs text-slate-500">
                                  Created by: {group.creator_name || 'Scholar'}
                                  {typeof group.members_count === 'number' ? ` · Members: ${group.members_count}` : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDeleteStudyGroup(group.id, groupName)}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 shrink-0 self-start sm:self-auto"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{busy ? 'Removing…' : 'Remove'}</span>
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </section>
              )}

              {/* TAB 3: CONTENT & HUB MANAGEMENT */}
              {tab === 'content' && (
                <section className="space-y-6" data-testid="admin-content-tab">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: 'All Hubs' },
                          { id: 'files', label: 'File Hub' },
                          { id: 'videos', label: 'Video Hub' },
                          { id: 'courses', label: 'Short Courses' },
                          { id: 'social', label: `Social Hub (${allSocialPosts.length})${totalFlaggedCount > 0 ? ` · ${totalFlaggedCount} flagged` : ''}` },
                        ] as Array<{ id: ContentFilter; label: string }>
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setContentFilter(item.id)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            contentFilter === item.id
                              ? 'bg-[#1E3A5F] text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>

                    <div className="relative w-full lg:w-72">
                      <Search
                        className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={contentSearch}
                        onChange={(e) => setContentSearch(e.target.value)}
                        placeholder="Search materials, courses, or posts…"
                        aria-label="Search platform content"
                        className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Flagged Social Posts & Flagged Videos Queue */}
                  {(contentFilter === 'all' || contentFilter === 'social') &&
                    totalFlaggedCount > 0 && (
                      <div className="bg-white border border-red-200 rounded-xl p-5 space-y-3">
                        <div className="flex items-center gap-2">
                          <Flag className="h-4 w-4 text-red-600" aria-hidden="true" />
                          <h2 className="font-display text-base font-semibold text-slate-900">
                            Flagged Content Queue ({totalFlaggedCount})
                          </h2>
                        </div>

                        {flaggedPosts.map((report) => (
                          <div
                            key={`post-${report.postId}`}
                            className="rounded-lg border border-slate-200 bg-red-50/40 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-red-800 uppercase tracking-wide">
                                Flagged Social Post · {report.authorName}
                                {report.courseCode ? ` · ${report.courseCode}` : ''}
                              </p>
                              <p className="mt-1 text-sm text-slate-900 line-clamp-2">
                                {report.excerpt}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-600">
                                {report.reason} · Reported by {report.reportedBy}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setFlaggedPosts(clearFlaggedSocialPost(report.postId))
                                }
                                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Dismiss Flag
                              </button>
                              <button
                                type="button"
                                disabled={actingId === report.postId}
                                onClick={() =>
                                  handleDeleteSocialPost(report.postId, report.authorName)
                                }
                                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                              >
                                Delete Post
                              </button>
                            </div>
                          </div>
                        ))}

                        {flaggedVideos.map((report) => (
                          <div
                            key={`video-${report.resourceId}`}
                            className="rounded-lg border border-slate-200 bg-red-50/40 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-red-800 uppercase tracking-wide">
                                Flagged Video Lesson
                              </p>
                              <p className="mt-0.5 font-medium text-sm text-slate-900 truncate">
                                {report.courseCode ? `${report.courseCode} · ` : ''}
                                {report.title}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-600">
                                {report.reason} · Reported by {report.reportedBy}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {report.mediaUrl && (
                                <a
                                  href={report.mediaUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <span>Inspect</span>
                                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setFlaggedVideos(clearFlaggedVideoReport(report.resourceId))
                                }
                                className="rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49]"
                              >
                                Resolve
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                  {/* Pending Student Contributions Moderation Queue (+2 Days Reward) */}
                  {(contentFilter === 'all' || contentFilter === 'files' || contentFilter === 'videos') && (
                    <div
                      className="bg-white border border-amber-200 rounded-xl p-5 space-y-3"
                      data-testid="admin-pending-contributions-queue"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Award className="h-4 w-4 text-amber-700" aria-hidden="true" />
                          <h2 className="font-display text-base font-semibold text-slate-900">
                            Pending Student Contributions ({pendingContributions.length})
                          </h2>
                        </div>
                        <p className="text-xs text-slate-600">
                          Approving a File Hub or Video Hub submission automatically adds +2 free days to the contributor&apos;s account.
                        </p>
                      </div>

                      {pendingContributions.length === 0 ? (
                        <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-4 text-xs text-slate-600">
                          No pending student contributions waiting for approval right now.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {pendingContributionGroups.map((group) => {
                            const bundleBusy =
                              group.bundleId !== null && actingId === `bundle:${group.bundleId}`;
                            const isMultiRowBundle = Boolean(group.bundleId && group.items.length > 1);

                            const renderPendingCard = (item: AdminResourceRow, insideGroup = false) => {
                              const busy = actingId === item.id || bundleBusy;
                              const isInternational = item.origin_scope === 'international';
                              const isBundleRow = isMultiFileBundleResource(item);
                              const attachedCount = Math.max(
                                item.file_count ?? 1,
                                normalizeResourceAttachments(item).length || 1
                              );
                              const previewItems =
                                item.hub_type === 'video'
                                  ? normalizeResourceVideos(item).map((v) => ({
                                      label: v.label,
                                      href: v.externalUrl || v.playUrl,
                                    }))
                                  : normalizeResourceAttachments(item).map((a) => ({
                                      label: a.name,
                                      href: a.url,
                                    }));
                              const safePreviewItems = previewItems.filter((p) =>
                                isSafeProofUrl(p.href)
                              );
                              const contributorDisplay = item.contributor
                                ? `${item.contributor.full_name || item.contributor.username} (@${item.contributor.username})`
                                : item.submitted_by_role === 'lecturer'
                                  ? 'Lecturer contributor'
                                  : 'Student contributor';

                              return (
                                <article
                                  key={`pending-${item.id}`}
                                  className={`rounded-xl border p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 ${
                                    insideGroup
                                      ? 'border-slate-200 bg-white'
                                      : 'border-amber-200 bg-amber-50/40'
                                  }`}
                                >
                                  <div className="min-w-0 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="inline-flex items-center gap-1 rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-800">
                                        {item.hub_type === 'video' ? (
                                          <Film className="h-3 w-3 text-[#1E3A5F]" aria-hidden="true" />
                                        ) : (
                                          <FileText className="h-3 w-3 text-[#1E3A5F]" aria-hidden="true" />
                                        )}
                                        <span>{item.hub_type === 'video' ? 'Video Hub' : 'File Hub'}</span>
                                      </span>

                                      {isBundleRow ? (
                                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-semibold text-indigo-900">
                                          <span>Bundle ({attachedCount} file{attachedCount === 1 ? '' : 's'})</span>
                                          {item.bundle_id && (
                                            <span className="font-mono text-[10px] text-indigo-700">
                                              {item.bundle_id.slice(0, 14)}
                                            </span>
                                          )}
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                          Separate file
                                        </span>
                                      )}

                                      <span
                                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                          isInternational
                                            ? 'bg-sky-50 border border-sky-200 text-sky-900'
                                            : 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                                        }`}
                                      >
                                        {isInternational ? (
                                          <Globe className="h-3 w-3" aria-hidden="true" />
                                        ) : (
                                          <MapPin className="h-3 w-3" aria-hidden="true" />
                                        )}
                                        <span>{isInternational ? 'International' : 'Local (Zambian)'}</span>
                                      </span>

                                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                                        <span>
                                          {isBundleRow
                                            ? 'Pending — +2 Days Total for Bundle'
                                            : 'Pending Admin Approval — +2 Days Reward on Approval'}
                                        </span>
                                      </span>

                                      {item.course_code && (
                                        <span className="font-mono text-xs font-semibold text-[#1E3A5F]">
                                          {item.course_code}
                                        </span>
                                      )}
                                    </div>

                                    <h3 className="font-medium text-sm text-slate-900">
                                      {item.title}
                                    </h3>

                                    <p className="text-xs text-slate-600">
                                      Submitted by <span className="font-medium text-slate-800">{contributorDisplay}</span>
                                      {' · '}
                                      {formatCategoryLabel(item.category)}
                                      {item.academic_year ? ` · ${item.academic_year}` : ''}
                                      {item.institution_tag ? ` · ${item.institution_tag}` : ''}
                                    </p>

                                    {item.file_sha256 && (
                                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                        <span className="inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-600">
                                          SHA-256: {item.file_sha256.slice(0, 12)}
                                        </span>
                                        {duplicateSha256Set.has(item.file_sha256.trim().toLowerCase()) && (
                                          <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                                            <AlertCircle className="h-3 w-3" aria-hidden="true" />
                                            <span>Duplicate Hash</span>
                                          </span>
                                        )}
                                      </div>
                                    )}

                                    {safePreviewItems.length > 0 && (
                                      <div className={isBundleRow ? 'flex flex-wrap gap-2 pt-1' : 'space-y-1.5 pt-1'}>
                                        {safePreviewItems.map((link, idx) => {
                                          const docKey = `pending-${item.id}-${idx}`;
                                          return (
                                            <button
                                              key={docKey}
                                              type="button"
                                              disabled={openingDocKey === docKey}
                                              onClick={() =>
                                                void openAdminDocument(
                                                  link.href,
                                                  `${item.title} — ${link.label}`,
                                                  item.hub_type === 'video' ? 'social-hub-files' : 'scholar-files',
                                                  docKey
                                                )
                                              }
                                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E3A5F] hover:bg-slate-50 disabled:opacity-60 mr-2"
                                            >
                                              <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                                              <span className="max-w-[200px] truncate">{link.label}</span>
                                              <span className="text-[10px] text-slate-500">· Open / Download</span>
                                              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleContributionDecision(item, 'reject')}
                                      className="rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 whitespace-nowrap"
                                    >
                                      Reject
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleContributionDecision(item, 'approve')}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                                    >
                                      {busy ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                      ) : (
                                        <Award className="h-3.5 w-3.5" aria-hidden="true" />
                                      )}
                                      <span>
                                        {insideGroup ? 'Approve File' : 'Approve (+2 Days Reward)'}
                                      </span>
                                    </button>
                                  </div>
                                </article>
                              );
                            };

                            if (!isMultiRowBundle || !group.bundleId) {
                              return renderPendingCard(group.items[0], false);
                            }

                            return (
                              <div
                                key={group.key}
                                className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-2.5"
                              >
                                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 px-1">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="inline-flex items-center rounded-md bg-indigo-700 px-2 py-0.5 font-semibold text-white">
                                      Bundle · {group.items.length} entries
                                    </span>
                                    <span className="font-mono text-[11px] text-indigo-900">
                                      {group.bundleId}
                                    </span>
                                    <span className="text-indigo-800">
                                      Single +2 day reward for this bundle
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      disabled={bundleBusy}
                                      onClick={() =>
                                        handleBundleDecision(group.bundleId!, group.items, 'reject')
                                      }
                                      className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 whitespace-nowrap"
                                    >
                                      Reject Bundle
                                    </button>
                                    <button
                                      type="button"
                                      disabled={bundleBusy}
                                      onClick={() =>
                                        handleBundleDecision(group.bundleId!, group.items, 'approve')
                                      }
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-800 disabled:opacity-60 whitespace-nowrap"
                                    >
                                      {bundleBusy ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                      ) : (
                                        <Award className="h-3.5 w-3.5" aria-hidden="true" />
                                      )}
                                      <span>Approve All in Bundle (+2 Days)</span>
                                    </button>
                                  </div>
                                </div>
                                <div className="space-y-2">
                                  {group.items.map((item) => renderPendingCard(item, true))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* File Hub & Video Hub Resources */}
                  {contentFilter !== 'courses' && contentFilter !== 'social' && (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                        <div className="flex items-center gap-2">
                          <BookOpen className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                          <h2 className="font-display text-sm font-semibold text-slate-900">
                            File Hub &amp; Video Hub Materials ({filteredResources.length})
                          </h2>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter materials by approval status">
                          <button
                            type="button"
                            onClick={() => setOnlyLecturerResources((prev) => !prev)}
                            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap border ${
                              onlyLecturerResources
                                ? 'border-emerald-700 bg-emerald-700 text-white'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            Lecturer Uploads ({lecturerResourcesCount})
                          </button>
                          {(
                            [
                              { id: 'all', label: 'All Statuses' },
                              { id: 'pending', label: 'Pending' },
                              { id: 'approved', label: 'Approved' },
                              { id: 'rejected', label: 'Rejected' },
                            ] as const
                          ).map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => setContentStatusFilter(st.id)}
                              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                                contentStatusFilter === st.id
                                  ? 'bg-[#1E3A5F] text-white'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {filteredResourceGroups.length === 0 ? (
                          <p className="px-5 py-8 text-center text-sm text-slate-500">
                            No study materials or video lessons match your filter.
                          </p>
                        ) : (
                          filteredResourceGroups.map((group) => {
                            const isMultiRowBundle = Boolean(group.bundleId && group.items.length > 1);
                            const hasPendingInBundle = group.items.some(
                              (r) => (r.approval_status ?? 'approved') === 'pending'
                            );
                            const bundleBusy =
                              group.bundleId !== null && actingId === `bundle:${group.bundleId}`;

                            const renderResourceRow = (res: AdminResourceRow) => {
                              const isFeatured = featuredIds.includes(res.id);
                              const busy = actingId === res.id || bundleBusy;
                              const isConfirming = confirmDeleteContentId === res.id;
                              const isInternational = res.origin_scope === 'international';
                              const status = res.approval_status ?? 'approved';
                              const isBundleRow = isMultiFileBundleResource(res);
                              const attachedCount = Math.max(
                                res.file_count ?? 1,
                                normalizeResourceAttachments(res).length || 1
                              );
                              const isLecturerUpload =
                                res.submitted_by_role === 'lecturer' ||
                                res.contributor?.role === 'lecturer';
                              const cleanHash = (res.file_sha256 ?? '').trim().toLowerCase();
                              const isDuplicateHash =
                                /^[a-f0-9]{64}$/.test(cleanHash) && duplicateSha256Set.has(cleanHash);
                              const docLinks =
                                res.hub_type === 'video'
                                  ? normalizeResourceVideos(res)
                                      .map((v) => ({
                                        label: v.label || 'Open Video',
                                        href: v.externalUrl || v.playUrl,
                                      }))
                                      .filter((d) => isSafeProofUrl(d.href))
                                  : normalizeResourceAttachments(res)
                                      .map((a) => ({
                                        label: a.name || 'Open Document',
                                        href: a.url,
                                      }))
                                      .filter((d) => isSafeProofUrl(d.href));
                              return (
                                <div
                                  key={res.id}
                                  className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 hover:bg-slate-50/70"
                                >
                                  <div className="min-w-0 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      {res.hub_type === 'video' ? (
                                        <Film className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                                      ) : (
                                        <FileText className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                                      )}
                                      <span className="font-medium text-sm text-slate-900 truncate">
                                        {res.title}
                                      </span>
                                      {isBundleRow && (
                                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-medium text-indigo-900">
                                          <span>Bundle ({attachedCount} file{attachedCount === 1 ? '' : 's'})</span>
                                          {res.bundle_id && (
                                            <span className="font-mono text-[10px] text-indigo-700">
                                              {res.bundle_id.slice(0, 12)}
                                            </span>
                                          )}
                                        </span>
                                      )}
                                      {isLecturerUpload && (
                                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-medium text-indigo-800">
                                          <GraduationCap className="h-3 w-3" aria-hidden="true" />
                                          <span>Lecturer Post</span>
                                        </span>
                                      )}
                                      {res.is_paid && (
                                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-semibold text-indigo-900 tabular-nums">
                                          <span>Paid · ZMW {Number(res.price_zmw ?? 0).toFixed(2)}</span>
                                        </span>
                                      )}
                                      <span
                                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                          isInternational
                                            ? 'bg-sky-50 border border-sky-200 text-sky-900'
                                            : 'bg-slate-100 text-slate-700'
                                        }`}
                                      >
                                        {isInternational ? 'International' : 'Local'}
                                      </span>
                                      {(status !== 'approved' ||
                                        res.reward_granted === true ||
                                        res.submitted_by_role === 'student') && (
                                        <span
                                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                            status === 'pending'
                                              ? 'bg-amber-50 border border-amber-200 text-amber-800'
                                              : status === 'rejected'
                                                ? 'bg-red-50 border border-red-200 text-red-700'
                                                : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                                          }`}
                                        >
                                          {status === 'pending' ? (
                                            <Clock className="h-3 w-3" aria-hidden="true" />
                                          ) : status === 'approved' ? (
                                            <Award className="h-3 w-3" aria-hidden="true" />
                                          ) : null}
                                          <span>{getContributionStatusBadge(res).label}</span>
                                        </span>
                                      )}
                                      {cleanHash && (
                                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                                          SHA-256: {cleanHash.slice(0, 8)}
                                        </span>
                                      )}
                                      {isDuplicateHash && (
                                        <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                                          <AlertCircle className="h-3 w-3" aria-hidden="true" />
                                          <span>Duplicate Hash</span>
                                        </span>
                                      )}
                                      {isFeatured && (
                                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                          <Star className="h-3 w-3 fill-amber-500 text-amber-500" aria-hidden="true" />
                                          <span>Featured</span>
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-xs text-slate-600">
                                      <span className="font-mono font-medium text-slate-800">
                                        {res.course_code || 'NO CODE'}
                                      </span>
                                      {' · '}
                                      {res.hub_type === 'video' ? 'Video Hub' : 'File Hub'}
                                      {' · '}
                                      {formatCategoryLabel(res.category)}
                                      {res.academic_year ? ` · ${res.academic_year}` : ''}
                                      {res.institution_tag ? ` · ${res.institution_tag}` : ''}
                                      {res.contributor
                                        ? ` · ${res.contributor.full_name || `@${res.contributor.username}`}`
                                        : ''}
                                    </p>
                                    {docLinks.length > 0 && (
                                      <div className={isBundleRow ? 'flex flex-wrap gap-1.5 pt-0.5' : 'space-y-1 pt-0.5'}>
                                        {docLinks.map((doc, idx) => {
                                          const docKey = `res-${res.id}-doc-${idx}`;
                                          const isBusyDoc = openingDocKey === docKey;
                                          return (
                                            <button
                                              key={docKey}
                                              type="button"
                                              disabled={isBusyDoc}
                                              onClick={() =>
                                                void openAdminDocument(
                                                  doc.href,
                                                  `${res.title} — ${doc.label}`,
                                                  res.hub_type === 'video' ? 'social-hub-files' : 'scholar-files',
                                                  docKey
                                                )
                                              }
                                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E3A5F] hover:bg-slate-50 disabled:opacity-60 mr-1.5"
                                            >
                                              {isBusyDoc ? (
                                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                              ) : (
                                                <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                                              )}
                                              <span className="max-w-[210px] truncate">{doc.label}</span>
                                              <span className="text-[10px] text-slate-500">· Open / Download</span>
                                              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleToggleFeatured(res.id, res.title)}
                                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                                        isFeatured
                                          ? 'border-amber-300 bg-amber-50 text-amber-900'
                                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                      }`}
                                    >
                                      <Star className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>{isFeatured ? 'Featured' : 'Feature'}</span>
                                    </button>

                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => openEditResource(res)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Edit</span>
                                    </button>

                                    {isConfirming ? (
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => handleDeleteResource(res)}
                                          className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                                        >
                                          Confirm Delete
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteContentId(null)}
                                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-600"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => setConfirmDeleteContentId(res.id)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                        <span>Remove</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            };

                            if (!isMultiRowBundle || !group.bundleId) {
                              return renderResourceRow(group.items[0]);
                            }

                            return (
                              <div key={group.key} className="bg-indigo-50/40">
                                <div className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="inline-flex items-center rounded-md bg-indigo-700 px-2 py-0.5 font-semibold text-white">
                                      Bundle · {group.items.length} entries
                                    </span>
                                    <span className="font-mono text-[11px] text-indigo-900">
                                      {group.bundleId}
                                    </span>
                                  </div>
                                  {hasPendingInBundle && (
                                    <button
                                      type="button"
                                      disabled={bundleBusy}
                                      onClick={() =>
                                        handleBundleDecision(group.bundleId!, group.items, 'approve')
                                      }
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-800 disabled:opacity-60 whitespace-nowrap"
                                    >
                                      {bundleBusy ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                      ) : (
                                        <Award className="h-3.5 w-3.5" aria-hidden="true" />
                                      )}
                                      <span>Approve All in Bundle</span>
                                    </button>
                                  )}
                                </div>
                                <div className="divide-y divide-indigo-100">
                                  {group.items.map((item) => renderResourceRow(item))}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}

                  {/* Short Courses */}
                  {(contentFilter === 'all' || contentFilter === 'courses') && (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                        <GraduationCap className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                        <h2 className="font-display text-sm font-semibold text-slate-900">
                          Short Courses ({filteredShortCourses.length})
                        </h2>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {filteredShortCourses.length === 0 ? (
                          <p className="px-5 py-8 text-center text-sm text-slate-500">
                            No short courses match your filter.
                          </p>
                        ) : (
                          filteredShortCourses.map((course) => {
                            const isFeatured = featuredIds.includes(course.id);
                            const busy = actingId === course.id;
                            const isConfirming = confirmDeleteContentId === course.id;

                            return (
                              <div
                                key={course.id}
                                className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 hover:bg-slate-50/70"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium text-sm text-slate-900 truncate">
                                      {course.title}
                                    </span>
                                    {(course.lecturer_id || course.instructor_type === 'lecturer') && (
                                      <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-medium text-indigo-800">
                                        <GraduationCap className="h-3 w-3" aria-hidden="true" />
                                        <span>Lecturer Course</span>
                                      </span>
                                    )}
                                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-mono text-slate-800">
                                      {formatZmw(course.price_zmw)}
                                    </span>
                                    {isFeatured && (
                                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" aria-hidden="true" />
                                        <span>Featured</span>
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-slate-600">
                                    {course.instructor_display_name} · {course.category}
                                  </p>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setInspectingCourse(course)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-slate-50 whitespace-nowrap"
                                  >
                                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Inspect Content</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={downloadingCourseId === course.id}
                                    onClick={() => void handleDownloadCourseWorkbook(course)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                                  >
                                    {downloadingCourseId === course.id ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                    )}
                                    <span>Workbook PDF</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleToggleFeatured(course.id, course.title)}
                                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                                      isFeatured
                                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    <Star className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>{isFeatured ? 'Featured' : 'Feature'}</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => openEditCourse(course)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Edit</span>
                                  </button>

                                  {isConfirming ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handleDeleteCourse(course)}
                                        className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                                      >
                                        Confirm Delete
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteContentId(null)}
                                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-600"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => setConfirmDeleteContentId(course.id)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Remove</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}

                  {/* Social Hub Posts */}
                  {(contentFilter === 'all' || contentFilter === 'social') && (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                        <MessageSquare className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                        <h2 className="font-display text-sm font-semibold text-slate-900">
                          Social Hub Posts ({filteredSocialPosts.length})
                        </h2>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {filteredSocialPosts.length === 0 ? (
                          <p className="px-5 py-8 text-center text-sm text-slate-500">
                            No Social Hub posts match your filter.
                          </p>
                        ) : (
                          filteredSocialPosts.map((post) => {
                            const authorName =
                              post.author?.full_name || post.author?.username || 'Scholar';
                            const isFlagged = flaggedPosts.some((f) => f.postId === post.id);
                            const busy = actingId === post.id;
                            const isConfirming = confirmDeleteContentId === post.id;

                            return (
                              <div
                                key={post.id}
                                className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 hover:bg-slate-50/70"
                              >
                                <div className="min-w-0 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium text-sm text-slate-900">
                                      {authorName}
                                    </span>
                                    {post.author?.role === 'lecturer' && (
                                      <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-medium text-indigo-800">
                                        <GraduationCap className="h-3 w-3" aria-hidden="true" />
                                        <span>Lecturer</span>
                                      </span>
                                    )}
                                    {post.course_code && (
                                      <span className="font-mono text-xs text-[#1E3A5F] bg-[#1E3A5F]/5 rounded px-2 py-0.5">
                                        {post.course_code}
                                      </span>
                                    )}
                                    {isFlagged && (
                                      <span className="rounded-md bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-medium text-red-700">
                                        Flagged
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-slate-700 line-clamp-2">{post.body}</p>
                                  {(isSafeProofUrl(post.attachment_url) || isSafeProofUrl(post.shared_url)) && (
                                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                                      {isSafeProofUrl(post.attachment_url) && (
                                        <button
                                          type="button"
                                          disabled={openingDocKey === `post-att-${post.id}`}
                                          onClick={() =>
                                            void openAdminDocument(
                                              post.attachment_url!,
                                              `${authorName} — ${post.attachment_name || 'Post Attachment'}`,
                                              'scholar-files',
                                              `post-att-${post.id}`
                                            )
                                          }
                                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E3A5F] hover:bg-slate-50"
                                        >
                                          <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                                          <span className="max-w-[200px] truncate">
                                            {post.attachment_name || 'Open Attachment'}
                                          </span>
                                          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                        </button>
                                      )}
                                      {isSafeProofUrl(post.shared_url) && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void openAdminDocument(
                                              post.shared_url!,
                                              `${authorName} — Shared Link`,
                                              'scholar-files'
                                            )
                                          }
                                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                        >
                                          <span>Open Shared Link</span>
                                          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  {isConfirming ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handleDeleteSocialPost(post.id, authorName)}
                                        className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                                      >
                                        Confirm Remove
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteContentId(null)}
                                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-600"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => setConfirmDeleteContentId(post.id)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Remove Post</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* TAB 4: FINANCE & REVENUE LEDGER */}
              {tab === 'finance' && overview && (
                <AdminFinanceTab
                  overview={overview}
                  actingPayoutId={actingPayoutId}
                  actingPaymentId={actingPaymentId}
                  onMarkPaidOut={handleTogglePayoutStatus}
                  onPaymentDecision={handlePaymentDecision}
                />
              )}

              {/* TAB: COURSE STUDIO */}
              {tab === 'studio' && (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <LecturerCourseStudio profile={profile} />
                </div>
              )}

              {/* TAB 5: EMAIL SCHEDULER */}
              {tab === 'emails' && (
                <AdminEmailSchedulerTab
                  adminToken={resolvedToken || adminToken}
                  members={overview?.profiles ?? []}
                />
              )}

              {/* TAB 6: SYSTEM READINESS CHECKLIST */}
              {tab === 'readiness' && (
                <AdminReadinessPanel adminToken={resolvedToken || adminToken} />
              )}
            </>
          )}
        </>
      )}

      {/* Edit Resource Modal */}
      {editingResource && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Study Resource"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Edit {editingResource.hub_type === 'video' ? 'Video Lesson' : 'Study Material'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingResource(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveResourceEdit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={editResTitle}
                  onChange={(e) => setEditResTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Course Code</label>
                  <input
                    type="text"
                    required
                    value={editResCourse}
                    onChange={(e) => setEditResCourse(e.target.value.toUpperCase())}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Academic Year</label>
                  <input
                    type="number"
                    min={1990}
                    max={2035}
                    value={editResYear}
                    onChange={(e) => setEditResYear(e.target.value)}
                    placeholder="2025"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={editResCategory}
                    onChange={(e) => setEditResCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  >
                    {(editingResource.hub_type === 'video'
                      ? VIDEO_HUB_CATEGORIES
                      : FILE_HUB_CATEGORIES
                    ).map((cat) => (
                      <option key={cat.value} value={cat.value}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Origin Scope
                  </label>
                  <select
                    value={editResOriginScope}
                    onChange={(e) => setEditResOriginScope(e.target.value as OriginScope)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="local">Local (Zambian)</option>
                    <option value="international">International</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Approval Status
                  </label>
                  <select
                    value={editResApprovalStatus}
                    onChange={(e) => setEditResApprovalStatus(e.target.value as ApprovalStatus)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="approved">Approved</option>
                    <option value="pending">Pending Review</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-3 space-y-2.5">
                <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editResIsPaid}
                    onChange={(e) => setEditResIsPaid(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
                  />
                  <span>Mark as Paid Material (separately unlocked)</span>
                </label>
                {editResIsPaid && (
                  <div className="max-w-xs">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Material Unlock Price (ZMW)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      step="0.5"
                      value={editResPriceZmw}
                      onChange={(e) => setEditResPriceZmw(e.target.value)}
                      placeholder="e.g. 25"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono text-slate-900"
                    />
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingResource(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actingId === editingResource.id}
                  className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-60"
                >
                  {actingId === editingResource.id ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Short Course Modal */}
      {editingCourse && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Short Course"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Edit Short Course
              </h3>
              <button
                type="button"
                onClick={() => setEditingCourse(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCourseEdit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Course Title</label>
                <input
                  type="text"
                  required
                  value={editCourseTitle}
                  onChange={(e) => setEditCourseTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <input
                    type="text"
                    required
                    value={editCourseCategory}
                    onChange={(e) => setEditCourseCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Price (ZMW)</label>
                  <input
                    type="number"
                    required
                    min={25}
                    max={100}
                    value={editCoursePrice}
                    onChange={(e) => setEditCoursePrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Instructor Display Name</label>
                <input
                  type="text"
                  required
                  value={editCourseInstructor}
                  onChange={(e) => setEditCourseInstructor(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Summary</label>
                <textarea
                  rows={3}
                  required
                  value={editCourseSummary}
                  onChange={(e) => setEditCourseSummary(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingCourse(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actingId === editingCourse.id}
                  className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-60"
                >
                  {actingId === editingCourse.id ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Document Preview & Download Modal */}
      {docPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Document Preview"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75"
        >
          <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
              <h3 className="font-display text-sm font-semibold text-slate-900 truncate">
                {docPreview.title}
              </h3>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={docPreview.url}
                  download
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download</span>
                </a>
                <a
                  href={docPreview.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49]"
                >
                  <span>Open Tab</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => setDocPreview(null)}
                  aria-label="Close document preview"
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 min-h-[440px] overflow-auto flex items-center justify-center">
              {/\.(png|jpe?g|webp|gif)(\?|$)/i.test(docPreview.url) ? (
                <img
                  src={docPreview.url}
                  alt={docPreview.title}
                  className="max-w-full max-h-[74vh] object-contain p-4"
                />
              ) : (
                <iframe
                  title={docPreview.title}
                  src={docPreview.url}
                  className="w-full h-full min-h-[480px] border-0"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Short Course Content Inspector Modal */}
      {inspectingCourse && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Inspect Short Course Content"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75"
        >
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="font-display text-base font-semibold text-slate-900 truncate">
                  {inspectingCourse.title}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  {inspectingCourse.instructor_display_name} · {inspectingCourse.category} ·{' '}
                  {formatZmw(inspectingCourse.price_zmw)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={downloadingCourseId === inspectingCourse.id}
                  onClick={() => void handleDownloadCourseWorkbook(inspectingCourse)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download Workbook PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectingCourse(null)}
                  aria-label="Close course content inspector"
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <p className="text-xs text-slate-700 leading-relaxed">{inspectingCourse.summary}</p>
              {(() => {
                const units = normalizeShortCourseModules(inspectingCourse.modules_json);
                if (units.length === 0) {
                  return (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                      No structured units are attached to this course record yet. Use Download Workbook PDF above to export any catalog curriculum.
                    </div>
                  );
                }
                return units.map((unit, uIdx) => (
                  <div
                    key={unit.id || `unit-${uIdx}`}
                    className="rounded-xl border border-slate-200 p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-semibold text-sm text-slate-900">
                        Unit {uIdx + 1}: {unit.title}
                      </h4>
                      <span className="text-[11px] font-mono text-slate-500">
                        {unit.slides?.length ?? 0} slides
                      </span>
                    </div>
                    {unit.slides && unit.slides.length > 0 ? (
                      <div className="space-y-2">
                        {unit.slides.map((slide, sIdx) => (
                          <div
                            key={slide.id || `slide-${uIdx}-${sIdx}`}
                            className="rounded-lg bg-slate-50 border border-slate-200/80 p-3 space-y-1"
                          >
                            <p className="text-xs font-semibold text-slate-900">
                              Slide {sIdx + 1}: {slide.title}
                            </p>
                            <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                              {slide.body}
                            </p>
                            {slide.speakerNotes && (
                              <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200/70">
                                <span className="font-medium">Lecturer Notes:</span>{' '}
                                {slide.speakerNotes}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-1.5 text-xs text-slate-700 whitespace-pre-wrap">
                        <p>{unit.content || 'Unit summary recorded.'}</p>
                        {unit.keyTakeaways && (
                          <p className="text-[11px] text-slate-600">
                            <span className="font-medium">Key Takeaways:</span> {unit.keyTakeaways}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

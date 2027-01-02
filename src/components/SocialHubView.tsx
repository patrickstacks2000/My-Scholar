import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileText,
  Flag,
  GraduationCap,
  Image as ImageIcon,
  Loader2,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { usePermissionPrompt } from './PermissionRequestModal';
import {
  ADMIN_SESSION_PROFILE_ID,
  createSocialComment,
  createSocialPost,
  createStudyGroup,
  deleteSocialComment,
  toggleSocialPostReaction,
  fetchDirectoryProfiles,
  fetchSocialComments,
  fetchSocialPosts,
  fetchStudyGroups,
  getEffectiveAdminSessionToken,
  getSupabaseUserAccessToken,
  isQueryableUserUuid,
  joinStudyGroup,
  leaveStudyGroup,
  reportFlaggedSocialPost,
  uploadSocialHubFile,
  supabase,
  type DirectoryProfile,
  type PeerConnection,
} from '../lib/supabase';
import {
  DISCOVERABLE_LIMIT,
  usePeerConnectionsStore,
} from '../stores/usePeerConnectionsStore';
import {
  derivePeerRelationshipStatus,
  type PeerRelationshipStatus,
} from '../utils/fileTypes';
import type { Profile } from '../utils/academic';
import {
  validateSocialPostForm,
  validateStudyGroupForm,
  validateSocialAttachment,
  canMessageDirectoryPeer,
  FRIEND_REQUEST_DM_REQUIRED_MESSAGE,
  type PostType,
  type SocialComment,
  type SocialPost,
  type StudyGroup,
} from '../utils/social';
import { getSafeExternalHttpUrl } from '../utils/tuition';
import { InitialsAvatar } from './InitialsAvatar';
import { SocialHubInbox } from './SocialHubInbox';
import { PeerStudyRoomsView } from './PeerStudyRoomsView';

interface SocialHubViewProps {
  profile: Profile;
}

type SocialSubTab = 'feed' | 'groups' | 'directory' | 'inbox' | 'study_rooms';
type PostTypeFilter = 'all' | PostType;

async function getSocialHubAccessToken(preferAdminPortal = false): Promise<string | null> {
  if (preferAdminPortal) {
    const adminTok = getEffectiveAdminSessionToken();
    if (adminTok) return adminTok;
  }
  const userTok = await getSupabaseUserAccessToken();
  if (userTok) return userTok;
  return getEffectiveAdminSessionToken();
}

export function SocialHubView({ profile }: SocialHubViewProps) {
  const [subTab, setSubTab] = useState<SocialSubTab>('feed');
  const [dmUnreadCount, setDmUnreadCount] = useState(0);
  const [targetPeerIdForDm, setTargetPeerIdForDm] = useState<string | null>(null);
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [studyGroups, setStudyGroups] = useState<StudyGroup[]>([]);
  const [studyRoomCount, setStudyRoomCount] = useState<number | null>(null);
  const [peers, setPeers] = useState<DirectoryProfile[]>([]);
  const peerConnections = usePeerConnectionsStore((s) => s.connections);
  const storeUserId = usePeerConnectionsStore((s) => s.currentUserId);
  const storePeers = usePeerConnectionsStore((s) => s.peers);
  const storeIncomingRequests = usePeerConnectionsStore((s) => s.incomingRequests);
  const discoverableUsers = usePeerConnectionsStore((s) => s.discoverableUsers);
  const discoverableLoading = usePeerConnectionsStore((s) => s.discoverableLoading);
  const discoverableLoadingMore = usePeerConnectionsStore((s) => s.discoverableLoadingMore);
  const discoverableHasMore = usePeerConnectionsStore((s) => s.discoverableHasMore);
  const bindPeerUser = usePeerConnectionsStore((s) => s.bindUser);
  const refreshPeerStore = usePeerConnectionsStore((s) => s.refreshAll);
  const refreshDiscoverable = usePeerConnectionsStore((s) => s.refreshDiscoverable);
  const loadMoreDiscoverable = usePeerConnectionsStore((s) => s.loadMoreDiscoverable);
  const sendPeerRequestViaStore = usePeerConnectionsStore((s) => s.sendRequestById);
  const acceptPeerRequestViaStore = usePeerConnectionsStore((s) => s.acceptRequest);
  const declinePeerRequestViaStore = usePeerConnectionsStore((s) => s.declineRequest);
  const cancelPeerRequestViaStore = usePeerConnectionsStore((s) => s.cancelRequest);
  const [directorySubTab, setDirectorySubTab] = useState<'all' | 'friends'>('all');
  const [directorySearch, setDirectorySearch] = useState('');
  const [peerActionId, setPeerActionId] = useState<string | null>(null);
  const [blockedUserIds, setBlockedUserIds] = useState<Record<string, boolean>>({});
  const [reportingUser, setReportingUser] = useState<{ id: string; username: string } | null>(null);
  const [reportUserReason, setReportUserReason] = useState('');
  const [submittingUserReport, setSubmittingUserReport] = useState(false);
  const [loading, setLoading] = useState(true);
  const [feedHasMore, setFeedHasMore] = useState(false);
  const [loadingMoreFeed, setLoadingMoreFeed] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const FEED_PAGE_SIZE = 20;

  // Filters
  const [postTypeFilter, setPostTypeFilter] = useState<PostTypeFilter>('all');
  const [courseFilter, setCourseFilter] = useState('');

  // Composer modal state
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerBody, setComposerBody] = useState('');
  const [composerType, setComposerType] = useState<PostType>('discussion');
  const [composerCourse, setComposerCourse] = useState('');
  const [composerUrl, setComposerUrl] = useState('');
  const [composerContact, setComposerContact] = useState('');
  const [composerFile, setComposerFile] = useState<File | null>(null);
  const [composerFileError, setComposerFileError] = useState<string | null>(null);
  const [submittingPost, setSubmittingPost] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Group modal state
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupCourse, setGroupCourse] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupMeeting, setGroupMeeting] = useState('');
  const [submittingGroup, setSubmittingGroup] = useState(false);

  // Expanded comments state: map of postId -> comments array
  const [expandedPostId, setExpandedPostId] = useState<string | null>(null);
  const [commentsMap, setCommentsMap] = useState<Record<string, SocialComment[]>>({});
  const [loadingCommentsMap, setLoadingCommentsMap] = useState<Record<string, boolean>>({});
  const [commentBodies, setCommentBodies] = useState<Record<string, string>>({});
  const [submittingCommentId, setSubmittingCommentId] = useState<string | null>(null);
  const [reportedPostIds, setReportedPostIds] = useState<Record<string, boolean>>({});
  const { ensurePermission, permissionModal } = usePermissionPrompt();

  const isVerifiedLecturerOrAdmin =
    profile.role === 'admin' ||
    (profile.role === 'lecturer' &&
      profile.lecturer_verified === true &&
      profile.verification_status === 'approved');

  const getInboxAccessToken = useCallback(
    () => getSocialHubAccessToken(profile.id === ADMIN_SESSION_PROFILE_ID),
    [profile.id]
  );

  const syncDmUnreadBadge = async () => {
    try {
      const token = await getInboxAccessToken();
      if (!token) return;
      const res = await fetch('/api/social/dm/threads', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const payload = (await res.json().catch(() => ({}))) as { totalUnread?: number };
      const unread = Number(payload.totalUnread) || 0;
      setDmUnreadCount(unread);
      window.dispatchEvent(
        new CustomEvent('myscholar:dm-unread-updated', { detail: { totalUnread: unread } })
      );
    } catch {
      // Ignore silent DM unread badge check failures
    }
  };

  const loadData = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const peerSyncTask = isQueryableUserUuid(profile.id)
        ? storeUserId === profile.id
          ? refreshPeerStore()
          : bindPeerUser(profile.id)
        : Promise.resolve();
      const blocksTask = isQueryableUserUuid(profile.id)
        ? supabase
            .from('dm_blocks')
            .select('blocked_id')
            .eq('blocker_id', profile.id)
        : Promise.resolve({ data: [], error: null });

      const [postsRes, groupsRes, directoryRes, blocksRes, peerSyncRes] =
        await Promise.allSettled([
          fetchSocialPosts({ limit: FEED_PAGE_SIZE }),
          fetchStudyGroups(profile.id),
          fetchDirectoryProfiles(profile.id),
          blocksTask,
          peerSyncTask,
        ]);

      const loadFailures: string[] = [];

      if (postsRes.status === 'fulfilled') {
        setPosts(postsRes.value);
        setFeedHasMore(postsRes.value.length >= FEED_PAGE_SIZE);
      } else {
        setPosts([]);
        setFeedHasMore(false);
        loadFailures.push(
          postsRes.reason instanceof Error ? postsRes.reason.message : 'Unable to load social posts.'
        );
      }

      if (groupsRes.status === 'fulfilled') {
        setStudyGroups(groupsRes.value);
      } else {
        setStudyGroups([]);
        loadFailures.push(
          groupsRes.reason instanceof Error ? groupsRes.reason.message : 'Unable to load study groups.'
        );
      }

      if (directoryRes.status === 'fulfilled') {
        setPeers(directoryRes.value);
      } else {
        setPeers([]);
        loadFailures.push(
          directoryRes.reason instanceof Error ? directoryRes.reason.message : 'Unable to load peer directory.'
        );
      }

      if (blocksRes.status === 'fulfilled') {
        if (blocksRes.value.error) {
          loadFailures.push(blocksRes.value.error.message);
        } else if (Array.isArray(blocksRes.value.data)) {
          const nextBlocked: Record<string, boolean> = {};
          for (const row of blocksRes.value.data as Array<{ blocked_id?: string | null }>) {
            if (row.blocked_id) nextBlocked[String(row.blocked_id)] = true;
          }
          setBlockedUserIds(nextBlocked);
        }
      } else {
        loadFailures.push(
          blocksRes.reason instanceof Error ? blocksRes.reason.message : 'Unable to load block list.'
        );
      }

      if (peerSyncRes.status === 'rejected') {
        loadFailures.push(
          peerSyncRes.reason instanceof Error
            ? peerSyncRes.reason.message
            : 'Unable to sync friend requests.'
        );
      }

      if (loadFailures.length > 0) {
        setErrorMessage(loadFailures[0]);
      }

      void syncDmUnreadBadge();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load Social Hub data.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLoadMoreFeed = async () => {
    if (loadingMoreFeed || !feedHasMore || posts.length === 0) return;
    const oldest = posts[posts.length - 1]?.created_at;
    if (!oldest) {
      setFeedHasMore(false);
      return;
    }
    setLoadingMoreFeed(true);
    try {
      const olderRows = await fetchSocialPosts({
        limit: FEED_PAGE_SIZE,
        beforeCreatedAt: oldest,
      });
      setPosts((prev) => {
        const existing = new Set(prev.map((p) => p.id));
        const filtered = olderRows.filter((row) => !existing.has(row.id));
        return [...prev, ...filtered];
      });
      setFeedHasMore(olderRows.length >= FEED_PAGE_SIZE);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load older posts.');
    } finally {
      setLoadingMoreFeed(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [profile.id]);

  const filteredPosts = useMemo(() => {
    return posts.filter((p) => {
      if (postTypeFilter !== 'all' && p.post_type !== postTypeFilter) return false;
      if (courseFilter.trim()) {
        const q = courseFilter.trim().toUpperCase();
        const code = (p.course_code ?? '').toUpperCase();
        if (!code.includes(q)) return false;
      }
      return true;
    });
  }, [posts, postTypeFilter, courseFilter]);

  const recommendedGroups = useMemo(() => {
    return studyGroups.filter((g) => {
      if (!g.course_code) return false;
      return true;
    });
  }, [studyGroups]);

  const connectionByPeerId = useMemo(() => {
    const map = new Map<string, PeerConnection>();
    for (const conn of peerConnections) {
      const otherId = conn.requester_id === profile.id ? conn.addressee_id : conn.requester_id;
      if (!otherId || conn.status === 'declined') continue;
      map.set(otherId, conn);
    }
    return map;
  }, [peerConnections, profile.id]);

  const directoryProfileById = useMemo(() => {
    const map = new Map<string, DirectoryProfile>();
    for (const p of peers) {
      if (p.id && p.id !== profile.id) map.set(p.id, p);
    }
    const upsertFromPeerProfile = (u: {
      id: string;
      username: string;
      avatarUrl: string | null;
      fullName?: string | null;
      role?: string | null;
      institutionName?: string | null;
      programName?: string | null;
      qualifications?: string | null;
      lecturerVerified?: boolean;
      isMarketplacePlayer?: boolean;
    }) => {
      if (!u.id || u.id === profile.id) return;
      const existing = map.get(u.id);
      map.set(u.id, {
        ...(existing ?? {
          id: u.id,
          username: u.username || 'scholar',
          full_name: u.fullName ?? null,
          avatar_url: u.avatarUrl ?? null,
          role: (u.role as DirectoryProfile['role']) || 'student',
          institution_name: u.institutionName ?? null,
          program_name: u.programName ?? null,
          qualifications: u.qualifications ?? null,
          lecturer_verified: u.lecturerVerified === true,
          verification_status: u.lecturerVerified ? 'approved' : 'unverified',
          is_marketplace_player: u.isMarketplacePlayer === true,
          updated_at: null,
          created_at: null,
          correspondence_email: null,
        }),
        id: u.id,
        username: existing?.username || u.username || 'scholar',
        full_name: existing?.full_name ?? u.fullName ?? null,
        avatar_url: existing?.avatar_url ?? u.avatarUrl ?? null,
        role: existing?.role || (u.role as DirectoryProfile['role']) || 'student',
        institution_name: existing?.institution_name ?? u.institutionName ?? null,
        program_name: existing?.program_name ?? u.programName ?? null,
        qualifications: existing?.qualifications ?? u.qualifications ?? null,
        lecturer_verified: existing?.lecturer_verified === true || u.lecturerVerified === true,
        is_marketplace_player:
          existing?.is_marketplace_player === true || u.isMarketplacePlayer === true,
      } as DirectoryProfile);
    };
    for (const u of storePeers) upsertFromPeerProfile(u);
    for (const req of storeIncomingRequests) upsertFromPeerProfile(req.from);
    for (const u of discoverableUsers) upsertFromPeerProfile(u);
    return map;
  }, [peers, storePeers, storeIncomingRequests, discoverableUsers, profile.id]);

  const peerStatusByUserId = useMemo(() => {
    const statusMap: Record<string, PeerRelationshipStatus> = {};
    for (const peerId of directoryProfileById.keys()) {
      statusMap[peerId] = derivePeerRelationshipStatus(peerConnections, profile.id, peerId);
    }
    for (const conn of peerConnections) {
      const otherId = conn.requester_id === profile.id ? conn.addressee_id : conn.requester_id;
      if (!otherId || statusMap[otherId]) continue;
      statusMap[otherId] = derivePeerRelationshipStatus(peerConnections, profile.id, otherId);
    }
    return statusMap;
  }, [directoryProfileById, peerConnections, profile.id]);

  const acceptedPeers = useMemo(() => {
    return Array.from(directoryProfileById.values())
      .filter((peer) => peerStatusByUserId[peer.id] === 'accepted')
      .sort((a, b) => (a.full_name || a.username).localeCompare(b.full_name || b.username));
  }, [directoryProfileById, peerStatusByUserId]);

  const incomingRequests = useMemo(() => {
    const entries: Array<{ peer: DirectoryProfile; connection: PeerConnection }> = [];
    const seen = new Set<string>();
    for (const [peerId, conn] of connectionByPeerId.entries()) {
      if (conn.status !== 'pending' || conn.addressee_id !== profile.id) continue;
      const peer = directoryProfileById.get(peerId);
      if (!peer) continue;
      seen.add(peerId);
      entries.push({ peer, connection: conn });
    }
    for (const req of storeIncomingRequests) {
      if (seen.has(req.from.id)) continue;
      const peer = directoryProfileById.get(req.from.id);
      if (!peer) continue;
      seen.add(req.from.id);
      entries.push({
        peer,
        connection: {
          id: req.id,
          requester_id: req.from.id,
          addressee_id: profile.id,
          status: 'pending',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      });
    }
    return entries;
  }, [connectionByPeerId, directoryProfileById, profile.id, storeIncomingRequests]);

  const sentPendingPeers = useMemo(() => {
    const entries: Array<{ peer: DirectoryProfile; connection: PeerConnection }> = [];
    for (const [peerId, conn] of connectionByPeerId.entries()) {
      if (conn.status !== 'pending' || conn.requester_id !== profile.id) continue;
      const peer = directoryProfileById.get(peerId);
      if (!peer) continue;
      entries.push({ peer, connection: conn });
    }
    return entries.sort((a, b) =>
      (a.peer.full_name || a.peer.username).localeCompare(b.peer.full_name || b.peer.username)
    );
  }, [connectionByPeerId, directoryProfileById, profile.id]);

  useEffect(() => {
    if (subTab !== 'directory') return;
    if (!isQueryableUserUuid(profile.id)) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        if (storeUserId !== profile.id) {
          await bindPeerUser(profile.id);
        }
        await refreshDiscoverable(directorySearch);
      })();
    }, directorySearch.trim() ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [subTab, directorySearch, profile.id, storeUserId, bindPeerUser, refreshDiscoverable]);

  const unifiedDirectoryMembers = useMemo(() => {
    const byId = new Map<
      string,
      {
        id: string;
        username: string;
        fullName: string | null;
        avatarUrl: string | null;
        role: string | null;
        institutionName: string | null;
        programName: string | null;
        qualifications: string | null;
        lecturerVerified: boolean;
        isMarketplacePlayer: boolean;
      }
    >();

    for (const p of peers) {
      if (!p.id || p.id === profile.id) continue;
      byId.set(p.id, {
        id: p.id,
        username: p.username || 'scholar',
        fullName: p.full_name ?? null,
        avatarUrl: p.avatar_url ?? null,
        role: p.role ?? null,
        institutionName: p.institution_name ?? null,
        programName: p.program_name ?? null,
        qualifications: p.qualifications ?? null,
        lecturerVerified: p.lecturer_verified === true || p.verification_status === 'approved',
        isMarketplacePlayer: p.is_marketplace_player === true,
      });
    }

    for (const u of discoverableUsers) {
      if (!u.id || u.id === profile.id) continue;
      const existing = byId.get(u.id);
      byId.set(u.id, {
        id: u.id,
        username: u.username || existing?.username || 'scholar',
        fullName: u.fullName ?? existing?.fullName ?? null,
        avatarUrl: u.avatarUrl ?? existing?.avatarUrl ?? null,
        role: u.role ?? existing?.role ?? null,
        institutionName: u.institutionName ?? existing?.institutionName ?? null,
        programName: u.programName ?? existing?.programName ?? null,
        qualifications: u.qualifications ?? existing?.qualifications ?? null,
        lecturerVerified: u.lecturerVerified === true || existing?.lecturerVerified === true,
        isMarketplacePlayer: u.isMarketplacePlayer === true || existing?.isMarketplacePlayer === true,
      });
    }

    const q = directorySearch.trim().replace(/^@+/, '').toLowerCase();
    const list = Array.from(byId.values()).sort((a, b) =>
      (a.fullName || a.username).localeCompare(b.fullName || b.username)
    );
    if (!q) return list;
    return list.filter((m) =>
      [
        m.fullName ?? '',
        m.username ?? '',
        m.institutionName ?? '',
        m.programName ?? '',
        m.qualifications ?? '',
        m.role ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [peers, discoverableUsers, directorySearch, profile.id]);

  const recipientProfilesById = useMemo(() => {
    const map: Record<string, { fullName: string; role: string; avatarUrl: string | null }> = {};
    for (const m of unifiedDirectoryMembers) {
      map[m.id] = {
        fullName: m.fullName || m.username || 'Scholar',
        role: m.role || 'student',
        avatarUrl: m.avatarUrl ?? null,
      };
    }
    return map;
  }, [unifiedDirectoryMembers]);

  const allDirectoryCount = Math.max(peers.length, unifiedDirectoryMembers.length);

  const handleSendPeerRequest = async (peerId: string) => {
    setPeerActionId(peerId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      if (storeUserId !== profile.id && isQueryableUserUuid(profile.id)) {
        await bindPeerUser(profile.id);
      }
      await sendPeerRequestViaStore(peerId);
      setNoticeMessage('Peer request sent.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to send peer request.');
    } finally {
      setPeerActionId(null);
    }
  };

  const handleRespondPeerRequest = async (
    connectionId: string,
    peerId: string,
    status: 'accepted' | 'declined'
  ) => {
    setPeerActionId(peerId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      if (status === 'accepted') {
        await acceptPeerRequestViaStore(connectionId);
      } else {
        await declinePeerRequestViaStore(connectionId);
      }
      setNoticeMessage(status === 'accepted' ? 'Peer request accepted.' : 'Peer request declined.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update peer request.');
    } finally {
      setPeerActionId(null);
    }
  };

  const handleCancelPeerRequest = async (peerId: string) => {
    setPeerActionId(peerId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      if (storeUserId !== profile.id && isQueryableUserUuid(profile.id)) {
        await bindPeerUser(profile.id);
      }
      await cancelPeerRequestViaStore(peerId);
      setNoticeMessage('Friend request cancelled.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to cancel friend request.');
    } finally {
      setPeerActionId(null);
    }
  };

  const handleToggleBlockPeer = async (targetUserId: string, label: string) => {
    const currentlyBlocked = Boolean(blockedUserIds[targetUserId]);
    const action = currentlyBlocked ? 'unblock' : 'block';
    setPeerActionId(targetUserId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const token = await getInboxAccessToken();
      if (!token) throw new Error('Sign in again to update safety controls.');
      const res = await fetch('/api/social/dm/block', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ targetUserId, action }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'Unable to update block setting.');
      setBlockedUserIds((prev) => ({ ...prev, [targetUserId]: action === 'block' }));
      setNoticeMessage(action === 'block' ? `Blocked @${label}.` : `Unblocked @${label}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update block setting.');
    } finally {
      setPeerActionId(null);
    }
  };

  const handleSubmitUserReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingUser || submittingUserReport) return;
    const reason = reportUserReason.trim();
    if (reason.length < 3 || reason.length > 500) {
      setErrorMessage('Please enter a brief report reason (3–500 characters).');
      return;
    }
    setSubmittingUserReport(true);
    setErrorMessage(null);
    try {
      const token = await getInboxAccessToken();
      if (!token) throw new Error('Sign in again to submit a safety report.');
      const res = await fetch('/api/social/dm/report', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reportedUserId: reportingUser.id,
          reason,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'Unable to submit report.');
      setNoticeMessage(`Report submitted for @${reportingUser.username}.`);
      setReportingUser(null);
      setReportUserReason('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to submit user report.');
    } finally {
      setSubmittingUserReport(false);
    }
  };

  const handleSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setComposerFileError(null);
    const validation = validateSocialAttachment(file);
    if (!validation.ok) {
      setComposerFileError(validation.error || 'Invalid file format or size.');
      setComposerFile(null);
      return;
    }

    setComposerFile(file);
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setComposerFileError(null);

    const err = validateSocialPostForm({
      body: composerBody,
      postType: composerType,
      sharedUrl: composerUrl,
      userRole: profile.role,
      lecturerVerified: profile.lecturer_verified ?? false,
      verificationStatus: profile.verification_status ?? undefined,
    });
    if (err) {
      setErrorMessage(err);
      return;
    }

    let attachmentUrl: string | null = null;
    let attachmentName: string | null = null;
    let attachmentType: string | null = null;

    if (composerFile) {
      const v = validateSocialAttachment(composerFile);
      if (!v.ok) {
        setComposerFileError(v.error || 'Invalid file attachment.');
        setComposerFile(null);
        return;
      }
      try {
        const uploaded = await uploadSocialHubFile(composerFile, profile.id);
        attachmentUrl = uploaded.url;
        attachmentName = uploaded.name;
        attachmentType = uploaded.type;
      } catch (ex) {
        setErrorMessage(ex instanceof Error ? ex.message : 'Unable to upload file to storage.');
        return;
      }
    }

    setSubmittingPost(true);
    try {
      const created = await createSocialPost({
        userId: profile.id,
        body: composerBody,
        postType: composerType,
        courseCode: composerCourse || null,
        sharedUrl: composerUrl || null,
        contactHandleOrNote: composerContact || null,
        attachmentUrl,
        attachmentName,
        attachmentType,
      });
      setPosts((prev) => [created, ...prev]);
      setComposerOpen(false);
      setComposerBody('');
      setComposerType('discussion');
      setComposerCourse('');
      setComposerUrl('');
      setComposerContact('');
      setComposerFile(null);
      setComposerFileError(null);
      setNoticeMessage('Published successfully to Social Feed.');
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to publish post.');
    } finally {
      setSubmittingPost(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    const err = validateStudyGroupForm({
      name: groupName,
      courseCode: groupCourse,
      description: groupDesc,
    });
    if (err) {
      setErrorMessage(err);
      return;
    }

    setSubmittingGroup(true);
    try {
      const created = await createStudyGroup({
        userId: profile.id,
        name: groupName,
        courseCode: groupCourse.trim() || 'GENERAL',
        subject: groupName.trim() || 'GENERAL',
        description: groupDesc,
        meetingLinkOrNote: groupMeeting || null,
      });
      setStudyGroups((prev) => [created, ...prev]);
      setGroupModalOpen(false);
      setGroupName('');
      setGroupCourse('');
      setGroupDesc('');
      setGroupMeeting('');
      setNoticeMessage(`Created study group "${created.name}".`);
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to create study group.');
    } finally {
      setSubmittingGroup(false);
    }
  };

  const handleToggleMembership = async (group: StudyGroup) => {
    setErrorMessage(null);
    try {
      if (group.is_member) {
        if (group.my_role === 'host') {
          setErrorMessage('Group hosts cannot leave their own study group.');
          return;
        }
        await leaveStudyGroup(group.id, profile.id);
        setStudyGroups((prev) =>
          prev.map((g) =>
            g.id === group.id
              ? { ...g, is_member: false, my_role: null, member_count: Math.max(1, (g.member_count ?? 2) - 1) }
              : g
          )
        );
      } else {
        await joinStudyGroup(group.id, profile.id);
        setStudyGroups((prev) =>
          prev.map((g) =>
            g.id === group.id
              ? { ...g, is_member: true, my_role: 'member', member_count: (g.member_count ?? 1) + 1 }
              : g
          )
        );
      }
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to update group membership.');
    }
  };

  const handleToggleComments = async (postId: string) => {
    if (expandedPostId === postId) {
      setExpandedPostId(null);
      return;
    }
    setExpandedPostId(postId);
    if (!commentsMap[postId]) {
      setLoadingCommentsMap((prev) => ({ ...prev, [postId]: true }));
      try {
        const comments = await fetchSocialComments(postId);
        setCommentsMap((prev) => ({ ...prev, [postId]: comments }));
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load comments for this post.');
      } finally {
        setLoadingCommentsMap((prev) => ({ ...prev, [postId]: false }));
      }
    }
  };

  const handleAddComment = async (postId: string) => {
    const text = (commentBodies[postId] ?? '').trim();
    if (!text) return;

    setSubmittingCommentId(postId);
    try {
      const created = await createSocialComment({
        postId,
        userId: profile.id,
        body: text,
      });
      setCommentsMap((prev) => ({
        ...prev,
        [postId]: [...(prev[postId] ?? []), created],
      }));
      setCommentBodies((prev) => ({ ...prev, [postId]: '' }));
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to post comment.');
    } finally {
      setSubmittingCommentId(null);
    }
  };

  const handleDeleteComment = async (postId: string, commentId: string) => {
    try {
      await deleteSocialComment(commentId, profile.id);
      setCommentsMap((prev) => ({
        ...prev,
        [postId]: (prev[postId] ?? []).filter((c) => c.id !== commentId),
      }));
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to delete comment.');
    }
  };

  const AVAILABLE_REACTIONS = [
    { type: 'helpful', label: 'Helpful', emoji: '👍' },
    { type: 'interesting', label: 'Interesting', emoji: '💡' },
    { type: 'question', label: 'Question', emoji: '❓' },
    { type: 'heart', label: 'Heart', emoji: '❤️' },
  ];

  const handleToggleReaction = async (postId: string, reactionType: string) => {
    try {
      const updatedReactions = await toggleSocialPostReaction({
        postId,
        userId: profile.id,
        reactionType,
      });
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, reactions: updatedReactions } : p))
      );
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Unable to update reaction.');
    }
  };

  const prefillPostWithPeer = (peer: Profile) => {
    setComposerBody(
      `Connecting with peers for study sessions! Reach me at ${peer.correspondence_email || peer.username}.`
    );
    setComposerType('peer_link');
    setComposerContact(peer.correspondence_email || `@${peer.username}`);
    setComposerOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Social Hub &amp; Study Groups
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Connect with peers, share study links and past-paper resources, and join course study groups.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C49]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Publish Post</span>
          </button>
        </div>
      </section>

      {/* Notice & Error Banners */}
      {errorMessage && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              className="font-semibold underline hover:no-underline"
            >
              Retry
            </button>
            <button type="button" onClick={() => setErrorMessage(null)} aria-label="Dismiss error" className="text-red-700 hover:text-red-900">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {noticeMessage && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>{noticeMessage}</span>
          </div>
          <button type="button" onClick={() => setNoticeMessage(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Sub-Tab Bar */}
      <div className="flex overflow-x-auto border-b border-slate-200 gap-6">
        <button
          type="button"
          onClick={() => setSubTab('feed')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'feed'
              ? 'border-[#1E3A5F] text-[#1E3A5F]'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Feed &amp; Shared Links
        </button>
        <button
          type="button"
          onClick={() => setSubTab('groups')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'groups'
              ? 'border-[#1E3A5F] text-[#1E3A5F]'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Study Groups ({studyGroups.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('study_rooms')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'study_rooms'
              ? 'border-[#1E3A5F] text-[#1E3A5F]'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Study Rooms &amp; Battles{studyRoomCount !== null ? ` (${studyRoomCount})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('directory')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            subTab === 'directory'
              ? 'border-[#1E3A5F] text-[#1E3A5F]'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <span>Peer &amp; Lecturer Directory ({allDirectoryCount})</span>
          {incomingRequests.length > 0 && (
            <span className="rounded-md bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white leading-none">
              {incomingRequests.length}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('inbox')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            subTab === 'inbox'
              ? 'border-[#1E3A5F] text-[#1E3A5F]'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <MessageSquare className="h-4 w-4" />
          <span>Direct Inbox</span>
          {dmUnreadCount > 0 && (
            <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white leading-none">
              {dmUnreadCount}
            </span>
          )}
        </button>
      </div>

      {subTab === 'study_rooms' && (
        <PeerStudyRoomsView
          currentUserId={profile.id}
          currentUserName={profile.full_name || profile.username || 'You'}
          onRoomCountChange={setStudyRoomCount}
        />
      )}

      {/* Sub-Tab 1: Feed & Shared Links */}
      {subTab === 'feed' && (
        <div className="space-y-6">
          {/* Filters Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-700">Filter Type:</span>
              {(['all', 'discussion', 'shared_link', 'peer_link', 'lecturer_promo'] as PostTypeFilter[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setPostTypeFilter(type)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    postTypeFilter === type
                      ? 'bg-[#1E3A5F] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {type === 'all' ? 'All Posts' : type.replace(/_/g, ' ')}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                type="text"
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                placeholder="Filter by course (e.g. EC201)"
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>
          </div>

          {loading ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="bg-white border border-slate-200 rounded-xl p-6 h-36 animate-pulse" />
              ))}
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <MessageSquare className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
              <h3 className="text-sm font-medium text-slate-900">No posts found in feed</h3>
              <p className="mt-1 text-xs text-slate-600 max-w-sm mx-auto">
                Share a study link, ask a question about course material, or start a peer discussion.
              </p>
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="mt-4 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C49]"
              >
                Publish First Post
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredPosts.map((post) => {
                const author = post.author;
                const authorName = author?.full_name || author?.username || 'Scholar';
                const isLecturerAuthor = author?.role === 'lecturer';
                const safeUrl = getSafeExternalHttpUrl(post.shared_url);
                const comments = commentsMap[post.id] ?? [];
                const isExpanded = expandedPostId === post.id;
                const commentText = commentBodies[post.id] ?? '';

                return (
                  <article
                    key={post.id}
                    className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex min-w-0 items-start gap-3">
                        <InitialsAvatar
                          name={authorName}
                          id={author?.id || post.user_id}
                          size="lg"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-display text-base font-semibold text-slate-900">
                              {authorName}
                            </h3>
                            <span className="font-mono text-xs text-slate-500">
                              @{author?.username ?? 'scholar'}
                            </span>
                            {isLecturerAuthor ? (
                              author?.lecturer_verified === true ||
                              author?.verification_status === 'approved' ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-medium text-emerald-800">
                                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                  <span>Verified Lecturer</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs font-medium text-amber-800">
                                  Lecturer (Pending Review)
                                </span>
                              )
                            ) : (
                              <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">
                                Student
                              </span>
                            )}
                            {post.course_code && (
                              <span className="font-mono text-xs font-semibold text-[#1E3A5F] bg-[#1E3A5F]/5 rounded px-2 py-0.5">
                                {post.course_code}
                              </span>
                            )}
                            {post.user_id !== profile.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTargetPeerIdForDm(post.user_id);
                                  setSubTab('inbox');
                                }}
                                title={`Send direct message to @${author?.username ?? 'scholar'}`}
                                className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100 transition-colors"
                              >
                                <MessageSquare className="h-3 w-3" />
                                <span>Message</span>
                              </button>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 tabular-nums">
                            {post.created_at ? new Date(post.created_at).toLocaleString() : 'Recently'}
                          </p>
                        </div>
                      </div>

                      <span className="text-xs font-medium uppercase tracking-wider text-slate-400 bg-slate-50 border border-slate-200 rounded-md px-2 py-1">
                        {post.post_type.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                      {post.body}
                    </p>

                    {/* Attachment preview / download */}
                    {post.attachment_url && (
                      <div className="mt-3">
                        {post.attachment_type?.startsWith('image/') ? (
                          <div
                            className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50 max-w-md select-none"
                            onContextMenu={(e) => e.preventDefault()}
                          >
                            <img
                              src={post.attachment_url}
                              alt={post.attachment_name || 'Attached image'}
                              draggable={false}
                              className="w-full h-auto max-h-80 object-cover"
                            />
                            <div className="px-3.5 py-2.5 bg-white border-t border-slate-200 flex items-center justify-between text-xs text-slate-700">
                              <span className="truncate font-medium">{post.attachment_name || 'Attached Image'}</span>
                              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 shrink-0">
                                <Lock className="h-3 w-3 text-[#1E3A5F]" aria-hidden="true" />
                                <span>Preview Only</span>
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-xl border border-slate-200 bg-[#F8F9FB] px-4 py-3 flex items-center justify-between gap-3 max-w-md">
                            <div className="flex items-center gap-3 min-w-0">
                              <FileText className="h-5 w-5 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-900 truncate">
                                  {post.attachment_name || 'Study Document'}
                                </p>
                                <p className="text-[11px] text-slate-500 uppercase tracking-wide">
                                  {post.attachment_type?.split('/').pop() || 'File'}
                                </p>
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 whitespace-nowrap shrink-0">
                              <Lock className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
                              <span>View Only</span>
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {safeUrl && (
                      <div className="rounded-lg border border-slate-200 bg-[#F8F9FB] px-4 py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-700">Shared Resource Link</p>
                          <p className="text-xs text-slate-500 truncate">{safeUrl}</p>
                        </div>
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap shrink-0"
                        >
                          <span>Open Link</span>
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    )}

                    {post.contact_handle_or_note && (
                      <p className="text-xs text-slate-600 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                        <span className="font-medium text-blue-900">Contact / Handle:</span>{' '}
                        {post.contact_handle_or_note}
                      </p>
                    )}

                    {/* Emoji Reactions Bar */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      {AVAILABLE_REACTIONS.map((item) => {
                        const postReactions = post.reactions ?? [];
                        const count = postReactions.filter((r) => r.reaction_type === item.type).length;
                        const hasReacted = postReactions.some(
                          (r) => r.reaction_type === item.type && r.user_id === profile.id
                        );

                        return (
                          <button
                            key={item.type}
                            type="button"
                            onClick={() => handleToggleReaction(post.id, item.type)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                              hasReacted
                                ? 'bg-[#1E3A5F] text-white border border-[#1E3A5F]'
                                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            <span>{item.emoji}</span>
                            <span>{item.label}</span>
                            {count > 0 && <span className="ml-0.5 font-mono text-[11px] tabular-nums">({count})</span>}
                          </button>
                        );
                      })}
                    </div>

                    {/* Comments & Report section */}
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => handleToggleComments(post.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
                      >
                        {loadingCommentsMap[post.id] ? (
                          <Loader2 className="h-4 w-4 animate-spin text-[#1E3A5F]" aria-hidden="true" />
                        ) : (
                          <MessageSquare className="h-4 w-4" aria-hidden="true" />
                        )}
                        <span>
                          {loadingCommentsMap[post.id]
                            ? 'Loading comments...'
                            : commentsMap[post.id] !== undefined
                            ? `${commentsMap[post.id].length} Comments`
                            : 'Comments'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(reportedPostIds[post.id])}
                        onClick={() => {
                          reportFlaggedSocialPost({
                            postId: post.id,
                            authorName,
                            courseCode: post.course_code,
                            excerpt: post.body,
                            reportedBy: profile.full_name || `@${profile.username}`,
                          });
                          setReportedPostIds((prev) => ({ ...prev, [post.id]: true }));
                          setNoticeMessage('Post flagged for Administrator review.');
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-700 disabled:text-red-700 disabled:opacity-75"
                      >
                        <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{reportedPostIds[post.id] ? 'Flagged' : 'Flag Post'}</span>
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="pt-3 space-y-3 bg-slate-50/70 border border-slate-200 rounded-xl p-4">
                        {loadingCommentsMap[post.id] ? (
                          <div className="flex items-center justify-center gap-2 py-5 text-xs font-medium text-slate-500">
                            <Loader2 className="h-4 w-4 animate-spin text-[#1E3A5F]" />
                            <span>Loading discussion replies...</span>
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {comments.length === 0 ? (
                              <p className="text-xs text-slate-500">No comments yet. Be the first to reply!</p>
                            ) : (
                              comments.map((c) => {
                              const isCommentAuthor = c.user_id === profile.id;
                              return (
                                <div key={c.id} className="bg-white border border-slate-200 rounded-lg p-3 space-y-1">
                                  <div className="flex items-start justify-between gap-2 text-xs">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <InitialsAvatar
                                        name={c.author?.full_name || c.author?.username || 'Scholar'}
                                        id={c.author?.id || c.user_id}
                                        size="sm"
                                      />
                                      <div className="min-w-0">
                                        <span className="font-semibold text-slate-900">
                                          {c.author?.full_name || c.author?.username || 'Scholar'}
                                        </span>
                                        {c.author?.role === 'lecturer' && (
                                          <span className="ml-1 text-[11px] text-slate-400">· Faculty</span>
                                        )}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-3">
                                      <span className="text-slate-400 tabular-nums">
                                        {c.created_at ? new Date(c.created_at).toLocaleString() : ''}
                                      </span>
                                      {isCommentAuthor && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteComment(post.id, c.id)}
                                          title="Delete comment"
                                          className="text-red-500 hover:text-red-700 p-0.5 rounded"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">{c.body}</p>
                                </div>
                              );
                            })
                          )}
                          </div>
                        )}

                        <div className="flex items-center gap-2 pt-2">
                          <input
                            type="text"
                            value={commentText}
                            onChange={(e) =>
                              setCommentBodies((prev) => ({ ...prev, [post.id]: e.target.value }))
                            }
                            placeholder="Write a constructive comment or answer..."
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={submittingCommentId === post.id || !commentText.trim()}
                            onClick={() => handleAddComment(post.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-50 whitespace-nowrap"
                          >
                            {submittingCommentId === post.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>Post Comment</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
              {feedHasMore && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={loadingMoreFeed}
                    onClick={() => void handleLoadMoreFeed()}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {loadingMoreFeed && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                    <span>{loadingMoreFeed ? 'Loading older posts…' : 'Load Older Posts'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 2: Study Groups */}
      {subTab === 'groups' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl p-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Course Study Groups
              </h2>
              <p className="text-xs text-slate-600">
                Join or host student study circles for collaborative exam prep and homework problem sessions.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setGroupModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create Study Group</span>
            </button>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2].map((i) => (
                <div key={i} className="bg-white border border-slate-200 rounded-xl p-6 h-40 animate-pulse" />
              ))}
            </div>
          ) : studyGroups.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <Users className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
              <h3 className="text-sm font-medium text-slate-900">No study groups created yet</h3>
              <p className="mt-1 text-xs text-slate-600 max-w-sm mx-auto">
                Be the first to start a study circle for your course code or degree program.
              </p>
              <button
                type="button"
                onClick={() => setGroupModalOpen(true)}
                className="mt-4 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C49]"
              >
                Create First Study Group
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {studyGroups.map((group) => {
                const isRecommended = Boolean(group.course_code);

                return (
                  <article
                    key={group.id}
                    className={`bg-white border rounded-xl p-6 flex flex-col justify-between gap-5 shadow-xs ${
                      isRecommended ? 'border-[#1E3A5F]/45' : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-3">
                      {isRecommended && (
                        <p className="text-xs font-medium text-[#1E3A5F]">
                          Recommended for Your Course / Campus
                        </p>
                      )}

                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="font-display text-lg font-semibold text-slate-900">
                            {group.name}
                          </h3>
                          {group.course_code && (
                            <span className="inline-block mt-1 font-mono text-xs font-semibold text-[#1E3A5F] bg-[#1E3A5F]/5 rounded px-2 py-0.5">
                              {group.course_code}
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-mono text-slate-500 tabular-nums bg-slate-100 rounded-md px-2 py-1">
                          {group.member_count ?? 1} members
                        </span>
                      </div>

                      <p className="text-sm text-slate-700 leading-relaxed">
                        {group.description}
                      </p>

                      {group.meeting_link_or_note && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                          <span className="font-medium text-slate-900">Meeting Info:</span>{' '}
                          {group.meeting_link_or_note}
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                      <span className="text-xs text-slate-500">
                        {group.my_role === 'host' ? 'Hosted by You' : group.is_member ? 'Member' : 'Open Group'}
                      </span>

                      <button
                        type="button"
                        onClick={() => handleToggleMembership(group)}
                        className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                          group.is_member
                            ? group.my_role === 'host'
                              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              : 'border border-red-200 text-red-700 hover:bg-red-50'
                            : 'bg-[#1E3A5F] text-white hover:bg-[#162C49]'
                        }`}
                      >
                        {group.is_member
                          ? group.my_role === 'host'
                            ? 'Group Host'
                            : 'Leave Group'
                          : 'Join Group'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 3: Peer & Lecturer Directory */}
      {subTab === 'directory' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Peer &amp; Lecturer Directory
                </h2>
                <p className="text-xs text-slate-600">
                  Browse registered students and lecturers on My Scholar. Connect as friends first before sending a direct message.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setDirectorySubTab('all')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      directorySubTab === 'all'
                        ? 'bg-white text-[#1E3A5F] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All Members ({allDirectoryCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectorySubTab('friends')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      directorySubTab === 'friends'
                        ? 'bg-white text-[#1E3A5F] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>
                      Friends &amp; Requests ({acceptedPeers.length} · {incomingRequests.length + sentPendingPeers.length})
                    </span>
                    {incomingRequests.length > 0 && (
                      <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white leading-none">
                        {incomingRequests.length} incoming
                      </span>
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    void loadData();
                    void refreshDiscoverable(directorySearch);
                  }}
                  disabled={discoverableLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 shrink-0 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${discoverableLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {directorySubTab === 'all' && (
              <div className="relative">
                <Search
                  className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={directorySearch}
                  onChange={(e) => setDirectorySearch(e.target.value)}
                  placeholder="Search by name, @username, institution, or program…"
                  className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>
            )}
          </div>

          {directorySubTab === 'all' && incomingRequests.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3">
              <p className="text-xs font-medium text-amber-950">
                You have <span className="font-semibold">{incomingRequests.length}</span> incoming friend{' '}
                {incomingRequests.length === 1 ? 'request' : 'requests'} waiting for review.
              </p>
              <button
                type="button"
                onClick={() => setDirectorySubTab('friends')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
              >
                <span>Review Requests</span>
              </button>
            </div>
          )}

          {directorySubTab === 'friends' ? (
            <div className="space-y-6">
              {/* Section 1: Incoming Friend Requests */}
              <section aria-labelledby="incoming-requests-heading" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3
                    id="incoming-requests-heading"
                    className="text-xs font-semibold uppercase tracking-wide text-slate-700"
                  >
                    Incoming Friend Requests ({incomingRequests.length})
                  </h3>
                </div>
                {incomingRequests.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-5 text-xs text-slate-500">
                    No incoming friend requests waiting right now.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                    {incomingRequests.map(({ peer, connection }) => {
                      const displayName = peer.full_name || peer.username;
                      const isLect = peer.role === 'lecturer';
                      const busy = peerActionId === peer.id;
                      return (
                        <div
                          key={connection.id}
                          className="min-w-0 bg-amber-50/60 border border-amber-200 rounded-xl p-4 flex flex-col justify-between gap-3.5"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <InitialsAvatar
                              name={displayName}
                              id={peer.id}
                              avatarUrl={peer.avatar_url}
                              size="md"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <h4 className="font-display text-sm font-semibold text-slate-900 truncate max-w-full">
                                  {displayName}
                                </h4>
                                {isLect ? (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-white border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-emerald-800 shrink-0">
                                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                    <span>{peer.lecturer_verified ? 'Verified Lecturer' : 'Lecturer'}</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 shrink-0">
                                    {peer.role === 'admin' ? 'Admin' : 'Student'}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-slate-600 truncate">
                                <span className="font-mono">@{peer.username}</span>
                                {peer.institution_name ? ` · ${peer.institution_name}` : ''}
                                {peer.program_name ? ` · ${peer.program_name}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-amber-200/70">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRespondPeerRequest(connection.id, peer.id, 'accepted')}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap"
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>Accept</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRespondPeerRequest(connection.id, peer.id, 'declined')}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                            >
                              <span>Decline</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Section 2: Sent Friend Requests */}
              <section aria-labelledby="sent-requests-heading" className="space-y-2.5">
                <div>
                  <h3
                    id="sent-requests-heading"
                    className="text-xs font-semibold uppercase tracking-wide text-slate-700"
                  >
                    Sent Friend Requests ({sentPendingPeers.length})
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Requests you sent. Only the recipient can accept or decline them — use Incoming Friend Requests above to respond to requests sent to you.
                  </p>
                </div>
                {sentPendingPeers.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-5 text-xs text-slate-500">
                    No sent friend requests pending acceptance.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                    {sentPendingPeers.map(({ peer, connection }) => {
                      const displayName = peer.full_name || peer.username;
                      const isLect = peer.role === 'lecturer';
                      const busy = peerActionId === peer.id;
                      return (
                        <div
                          key={connection.id}
                          className="min-w-0 bg-slate-50/80 border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3.5"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <InitialsAvatar
                              name={displayName}
                              id={peer.id}
                              avatarUrl={peer.avatar_url}
                              size="md"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <h4 className="font-display text-sm font-semibold text-slate-900 truncate max-w-full">
                                  {displayName}
                                </h4>
                                {isLect ? (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-white border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-emerald-800 shrink-0">
                                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                    <span>{peer.lecturer_verified ? 'Verified Lecturer' : 'Lecturer'}</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 shrink-0">
                                    {peer.role === 'admin' ? 'Admin' : 'Student'}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-slate-600 truncate">
                                <span className="font-mono">@{peer.username}</span>
                                {peer.institution_name ? ` · ${peer.institution_name}` : ''}
                                {peer.program_name ? ` · ${peer.program_name}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/80">
                            <span className="inline-flex shrink-0 items-center rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-medium text-amber-800 whitespace-nowrap">
                              Sent · Awaiting response
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCancelPeerRequest(peer.id)}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-60 whitespace-nowrap"
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>Cancel Request</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Section 3: Accepted Friends */}
              <section aria-labelledby="accepted-friends-heading" className="space-y-2.5">
                <h3
                  id="accepted-friends-heading"
                  className="text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Accepted Friends ({acceptedPeers.length})
                </h3>
                {acceptedPeers.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                    <Users className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
                    <h4 className="text-sm font-medium text-slate-900">
                      {incomingRequests.length > 0 || sentPendingPeers.length > 0
                        ? 'No accepted friends yet'
                        : 'No connected friends or peers yet'}
                    </h4>
                    <p className="mt-1 text-xs text-slate-600">
                      Switch to All Members to browse everyone on My Scholar and send friend requests.
                    </p>
                    <button
                      type="button"
                      onClick={() => setDirectorySubTab('all')}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#162C49]"
                    >
                      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Browse All Members</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                    {acceptedPeers.map((peer) => {
                      const displayName = peer.full_name || peer.username;
                      const isLect = peer.role === 'lecturer';
                      const isBlocked = Boolean(blockedUserIds[peer.id]);
                      return (
                        <div
                          key={peer.id}
                          className="min-w-0 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3.5 shadow-xs"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <InitialsAvatar
                              name={displayName}
                              id={peer.id}
                              avatarUrl={peer.avatar_url}
                              size="md"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <h4 className="font-display text-base font-semibold text-slate-900 truncate max-w-full">
                                  {displayName}
                                </h4>
                                {isLect ? (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-medium text-emerald-800 shrink-0">
                                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                    <span>{peer.lecturer_verified ? 'Verified Lecturer' : 'Lecturer'}</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 shrink-0">
                                    {peer.role === 'admin' ? 'Admin' : 'Student'}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-medium text-emerald-800 shrink-0">
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Friends</span>
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-slate-600 truncate">
                                <span className="font-mono">@{peer.username}</span>
                                {peer.institution_name ? ` · ${peer.institution_name}` : ''}
                                {peer.program_name ? ` · ${peer.program_name}` : ''}
                                {peer.qualifications ? ` · ${peer.qualifications}` : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                            <button
                              type="button"
                              disabled={isBlocked}
                              title={isBlocked ? 'Unblock user before messaging' : 'Send direct message'}
                              onClick={() => {
                                setTargetPeerIdForDm(peer.id);
                                setSubTab('inbox');
                              }}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-blue-600 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                            >
                              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Message</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => prefillPostWithPeer(peer)}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Share</span>
                            </button>
                            <button
                              type="button"
                              disabled={peerActionId === peer.id}
                              onClick={() => void handleToggleBlockPeer(peer.id, peer.username)}
                              title={isBlocked ? 'Unblock user' : 'Block user'}
                              className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                                isBlocked
                                  ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{isBlocked ? 'Blocked' : 'Block'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReportUserReason('');
                                setReportingUser({ id: peer.id, username: peer.username });
                              }}
                              title={`Report @${peer.username}`}
                              aria-label={`Report @${peer.username}`}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 whitespace-nowrap"
                            >
                              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          ) : (loading || discoverableLoading) && unifiedDirectoryMembers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <Loader2 className="h-6 w-6 text-[#1E3A5F] mx-auto mb-2 animate-spin" aria-hidden="true" />
              <p className="text-xs text-slate-600">Loading students and lecturers…</p>
            </div>
          ) : unifiedDirectoryMembers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <Users className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
              <h3 className="text-sm font-medium text-slate-900">
                {directorySearch.trim()
                  ? 'No members match your search'
                  : 'No other registered members found yet'}
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                {directorySearch.trim()
                  ? 'Try searching a different name, @username, institution, or program.'
                  : 'New students and lecturers who sign up on My Scholar will appear here automatically.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {unifiedDirectoryMembers.map((user) => {
                const displayName = user.fullName || user.username;
                const isLect = user.role === 'lecturer';
                const busy = peerActionId === user.id;
                const relStatus = peerStatusByUserId[user.id] ?? 'none';
                const conn = connectionByPeerId.get(user.id);
                const isBlocked = Boolean(blockedUserIds[user.id]);
                const isAdminCaller = profile.role === 'admin';
                const canMessage = canMessageDirectoryPeer(relStatus, isBlocked, isAdminCaller, user.role);

                return (
                  <div
                    key={user.id}
                    data-testid="discoverable-user"
                    className="min-w-0 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3.5 shadow-xs"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <InitialsAvatar
                        name={displayName}
                        id={user.id}
                        avatarUrl={user.avatarUrl}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <h3 className="font-display text-base font-semibold text-slate-900 truncate max-w-full">
                            {displayName}
                          </h3>
                          {isLect ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-medium text-emerald-800 shrink-0">
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              <span>{user.lecturerVerified ? 'Verified Lecturer' : 'Lecturer'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 shrink-0">
                              {user.role === 'admin' ? 'Admin' : 'Student'}
                            </span>
                          )}
                          {user.isMarketplacePlayer && (
                            <span className="inline-flex items-center rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-xs font-medium text-blue-800 shrink-0">
                              Marketplace Player
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-600 truncate">
                          <span className="font-mono">@{user.username}</span>
                          {user.institutionName ? ` · ${user.institutionName}` : ''}
                          {user.programName ? ` · ${user.programName}` : ''}
                          {user.qualifications ? ` · ${user.qualifications}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                      {relStatus === 'accepted' ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 whitespace-nowrap">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Friends</span>
                        </span>
                      ) : relStatus === 'pending_sent' ? (
                        <>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 whitespace-nowrap">
                            <span>Pending</span>
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCancelPeerRequest(user.id)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 whitespace-nowrap"
                          >
                            <span>Cancel</span>
                          </button>
                        </>
                      ) : relStatus === 'pending_received' && conn ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRespondPeerRequest(conn.id, user.id, 'accepted')}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Accept</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRespondPeerRequest(conn.id, user.id, 'declined')}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                          >
                            <span>Decline</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy || isBlocked}
                          onClick={() => void handleSendPeerRequest(user.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1E3A5F] px-3 py-2 text-xs font-semibold text-white hover:bg-[#162C49] disabled:opacity-50 whitespace-nowrap"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{isBlocked ? 'Blocked' : 'Add Friend'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!canMessage}
                        aria-disabled={!canMessage}
                        title={
                          isBlocked
                            ? 'Unblock user before messaging'
                            : canMessage
                              ? 'Send direct message'
                              : FRIEND_REQUEST_DM_REQUIRED_MESSAGE
                        }
                        onClick={() => {
                          if (!canMessage) return;
                          setTargetPeerIdForDm(user.id);
                          setSubTab('inbox');
                        }}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-nowrap ${
                          canMessage
                            ? 'border-blue-600 bg-blue-50 text-blue-700 hover:bg-blue-100'
                            : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Message</span>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleBlockPeer(user.id, user.username)}
                        title={isBlocked ? 'Unblock user' : 'Block user'}
                        aria-label={isBlocked ? `Unblock @${user.username}` : `Block @${user.username}`}
                        className={`inline-flex shrink-0 items-center justify-center rounded-lg border p-2 text-xs transition-colors ${
                          isBlocked
                            ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
                            : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReportUserReason('');
                          setReportingUser({ id: user.id, username: user.username });
                        }}
                        title={`Report @${user.username}`}
                        aria-label={`Report @${user.username}`}
                        className="inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 transition-colors"
                      >
                        <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}

              <div className="xl:col-span-2 flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-200">
                <p className="text-xs text-slate-500">
                  Showing {unifiedDirectoryMembers.length} members ({DISCOVERABLE_LIMIT} per server page)
                </p>
                {discoverableHasMore && (
                  <button
                    type="button"
                    disabled={discoverableLoadingMore}
                    onClick={() => void loadMoreDiscoverable()}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {discoverableLoadingMore && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    )}
                    <span>{discoverableLoadingMore ? 'Loading more…' : 'Load More Members'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 4: Direct Inbox */}
      {subTab === 'inbox' && (
        <SocialHubInbox
          currentUserId={profile.id}
          isAdmin={profile.role === 'admin'}
          getAccessToken={getInboxAccessToken}
          initialRecipientId={targetPeerIdForDm ?? undefined}
          peerStatusByUserId={peerStatusByUserId}
          recipientProfilesById={recipientProfilesById}
          onSendPeerRequest={handleSendPeerRequest}
          onUnreadChange={setDmUnreadCount}
        />
      )}

      {/* Publish Post Modal */}
      {composerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="publish-post-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 id="publish-post-title" className="font-display text-base font-semibold text-slate-900">
                Publish Post to Social Hub
              </h3>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreatePost} className="p-6 space-y-4 overflow-y-auto flex-1">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Post Type
                </label>
                <select
                  value={composerType}
                  onChange={(e) => setComposerType(e.target.value as PostType)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                >
                  <option value="discussion">Discussion / Question</option>
                  <option value="shared_link">Shared Link / Resource</option>
                  <option value="peer_link">Contact / Peer Study Link</option>
                  {isVerifiedLecturerOrAdmin && (
                    <option value="lecturer_promo">Lecturer Promo (Verified Faculty)</option>
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Course Code <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={composerCourse}
                    onChange={(e) => setComposerCourse(e.target.value.toUpperCase())}
                    placeholder="e.g. EC201"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    WhatsApp / Contact / Note <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={composerContact}
                    onChange={(e) => setComposerContact(e.target.value)}
                    placeholder="+260977... or study group handle"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Shared URL <span className="text-slate-400 font-normal">(optional https://)</span>
                </label>
                <input
                  type="text"
                  value={composerUrl}
                  onChange={(e) => setComposerUrl(e.target.value)}
                  placeholder="https://meet.google.com/... or resource link"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Post Content / Question
                </label>
                <textarea
                  rows={4}
                  value={composerBody}
                  onChange={(e) => setComposerBody(e.target.value)}
                  placeholder="Share notes, ask about past paper answers, or invite peers for a review session..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>

              {/* File Attachment Control */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">
                  Attach File <span className="text-slate-400 font-normal">(PDF, Images, Word, Text · Max 10 MB)</span>
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt"
                  onChange={handleSelectFile}
                  className="hidden"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void (async () => {
                        const granted = await ensurePermission('files');
                        if (granted) fileInputRef.current?.click();
                      })();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Select File</span>
                  </button>
                  {composerFile && (
                    <div className="flex items-center gap-2 bg-slate-100 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-800">
                      <span className="truncate max-w-[200px] font-medium">{composerFile.name}</span>
                      <span className="text-slate-400 text-[10px]">
                        ({(composerFile.size / (1024 * 1024)).toFixed(1)} MB)
                      </span>
                      <button
                        type="button"
                        onClick={() => setComposerFile(null)}
                        className="text-slate-500 hover:text-slate-900"
                        title="Remove attachment"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                {composerFileError && (
                  <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2.5">
                    {composerFileError}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPost}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-50"
                >
                  {submittingPost && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>Publish Post</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Study Group Modal */}
      {groupModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-group-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="create-group-title" className="font-display text-base font-semibold text-slate-900">
                Create Course Study Group
              </h3>
              <button
                type="button"
                onClick={() => setGroupModalOpen(false)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateGroup} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Study Group Name
                </label>
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g. UNZA Macroeconomics Squad"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Course Code <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={groupCourse}
                  onChange={(e) => setGroupCourse(e.target.value.toUpperCase())}
                  placeholder="e.g. EC201"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description &amp; Goals
                </label>
                <textarea
                  rows={3}
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Meeting schedule, exam prep goals, or study focus..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Meeting Link / Location Note <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={groupMeeting}
                  onChange={(e) => setGroupMeeting(e.target.value)}
                  placeholder="e.g. Google Meet link or Library Room 3"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setGroupModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingGroup}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-50"
                >
                  {submittingGroup && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>Create Group</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {reportingUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-user-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="report-user-title" className="font-display text-base font-semibold text-slate-900">
                Report @{reportingUser.username}
              </h3>
              <button
                type="button"
                onClick={() => setReportingUser(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitUserReport} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reason for report
                </label>
                <textarea
                  rows={3}
                  value={reportUserReason}
                  onChange={(e) => setReportUserReason(e.target.value)}
                  placeholder="Describe spam, impersonation, or unsafe behaviour..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReportingUser(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingUserReport}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                >
                  {submittingUserReport && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>Submit Report</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {permissionModal}
    </div>
  );
}

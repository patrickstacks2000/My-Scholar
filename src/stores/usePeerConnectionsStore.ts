import { create } from 'zustand';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  isQueryableUserUuid,
  sanitizeFilterIds,
  supabase,
  type PeerConnection,
} from '../lib/supabase';
import { resolveMediaUrl } from '../lib/scholarMedia';
import {
  filterDiscoverablePeerRows,
  normalizePeerDiscoveryQuery,
} from '../utils/fileTypes';

export interface PeerProfile {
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
}

export interface PeerRequest {
  id: string;
  from: PeerProfile;
  status: 'pending' | 'accepted';
}

interface RawProfileRow {
  id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  role?: string | null;
  is_admin?: boolean | null;
  institution_name?: string | null;
  program_name?: string | null;
  qualifications?: string | null;
  lecturer_verified?: boolean | null;
  is_marketplace_player?: boolean | null;
}

interface PeerState {
  currentUserId: string | null;
  connections: PeerConnection[];
  peers: PeerProfile[];
  incomingRequests: PeerRequest[];
  sentRequestIds: string[];
  discoverableUsers: PeerProfile[];
  discoverableLoading: boolean;
  discoverableLoadingMore: boolean;
  discoverableHasMore: boolean;
  discoverableOffset: number;
  discoverableQuery: string;
  loading: boolean;
  realtimeStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
  channels: RealtimeChannel[];
  retryCount: number;
  lastError: string | null;
}

interface PeerActions {
  bindUser: (userId: string | null) => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshDiscoverable: (query?: string) => Promise<void>;
  loadMoreDiscoverable: () => Promise<void>;
  searchByUsername: (query: string) => Promise<PeerProfile[]>;
  sendRequestByUsername: (username: string) => Promise<void>;
  sendRequestById: (peerId: string) => Promise<PeerConnection | null>;
  acceptRequest: (requestId: string) => Promise<void>;
  declineRequest: (requestId: string) => Promise<void>;
  removePeer: (peerId: string) => Promise<void>;
  isAcceptedPeer: (targetUserId: string) => boolean;
  startRealtime: () => Promise<void>;
  stopRealtime: () => void;
}

const MAX_RETRIES = 3;
export const DISCOVERABLE_LIMIT = 24;
const PEER_CONNECTION_SELECT = 'id, requester_id, addressee_id, status, created_at, updated_at';
const PROFILE_EXTENDED_SELECT =
  'id, username, full_name, avatar_url, role, is_admin, institution_name, program_name, qualifications, lecturer_verified, is_marketplace_player';
const PROFILE_BASE_SELECT =
  'id, username, full_name, avatar_url, role, institution_name, program_name, qualifications, lecturer_verified';
const PROFILE_MINIMAL_SELECT = 'id, username, avatar_url, role';

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function isMissingColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    /column .* does not exist|could not find the .* column/i.test(String(err.message ?? ''))
  );
}

function isMissingPeerTableError(
  err: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = String(err.message ?? '').toLowerCase();
  return msg.includes('does not exist') || msg.includes('could not find the table');
}

async function mapProfileRowsToPeerProfiles(
  rows: ReadonlyArray<RawProfileRow>,
  marketplaceUserIds?: ReadonlySet<string>
): Promise<PeerProfile[]> {
  return Promise.all(
    rows.map(async (p) => ({
      id: p.id,
      username: (p.username ?? '').trim() || 'scholar',
      avatarUrl: await resolveMediaUrl(p.avatar_url),
      fullName: p.full_name ?? null,
      role: p.role ?? null,
      institutionName: p.institution_name ?? null,
      programName: p.program_name ?? null,
      qualifications: p.qualifications ?? null,
      lecturerVerified: p.lecturer_verified === true,
      isMarketplacePlayer:
        p.is_marketplace_player === true || (marketplaceUserIds?.has(p.id) ?? false),
    }))
  );
}

let realtimeGeneration = 0;
let discoverableRequestId = 0;
let profileSelectTier: 'extended' | 'base' | 'minimal' = 'extended';

function getCurrentProfileSelect(): string {
  if (profileSelectTier === 'extended') return PROFILE_EXTENDED_SELECT;
  if (profileSelectTier === 'base') return PROFILE_BASE_SELECT;
  return PROFILE_MINIMAL_SELECT;
}

function degradeProfileSelectTier(): boolean {
  if (profileSelectTier === 'extended') {
    profileSelectTier = 'base';
    return true;
  }
  if (profileSelectTier === 'base') {
    profileSelectTier = 'minimal';
    return true;
  }
  return false;
}

async function fetchDiscoverableRows(
  userId: string,
  cleanQuery: string,
  offset = 0
): Promise<{ rows: RawProfileRow[]; hasMore: boolean }> {
  const safeOffset = Math.max(0, Math.floor(offset));
  const buildQuery = (selectCols: string) => {
    let q = supabase
      .from('profiles')
      .select(selectCols)
      .neq('id', userId)
      .or('role.is.null,role.neq.admin')
      .order('username', { ascending: true, nullsFirst: false })
      .range(safeOffset, safeOffset + DISCOVERABLE_LIMIT);

    if (cleanQuery) {
      const escaped = escapeLikePattern(cleanQuery);
      if (selectCols.includes('full_name')) {
        q = q.or(
          `username.ilike.%${escaped}%,full_name.ilike.%${escaped}%,institution_name.ilike.%${escaped}%,program_name.ilike.%${escaped}%`
        );
      } else {
        q = q.ilike('username', `%${escaped}%`);
      }
    }
    return q;
  };

  while (true) {
    const selectCols = getCurrentProfileSelect();
    const { data, error } = await buildQuery(selectCols);
    if (!error) {
      const fetched = (data ?? []) as unknown as RawProfileRow[];
      const hasMore = fetched.length > DISCOVERABLE_LIMIT;
      return {
        rows: hasMore ? fetched.slice(0, DISCOVERABLE_LIMIT) : fetched,
        hasMore,
      };
    }
    if (isMissingColumnError(error) && degradeProfileSelectTier()) {
      continue;
    }
    throw error;
  }
}

export const usePeerConnectionsStore = create<PeerState & PeerActions>((set, get) => ({
  currentUserId: null,
  connections: [],
  peers: [],
  incomingRequests: [],
  sentRequestIds: [],
  discoverableUsers: [],
  discoverableLoading: false,
  discoverableLoadingMore: false,
  discoverableHasMore: false,
  discoverableOffset: 0,
  discoverableQuery: '',
  loading: false,
  realtimeStatus: 'disconnected',
  channels: [],
  retryCount: 0,
  lastError: null,

  isAcceptedPeer: (targetUserId) => get().peers.some((p) => p.id === targetUserId),

  bindUser: async (userId) => {
    const cleanUserId = userId && isQueryableUserUuid(userId) ? userId.trim() : null;
    if (get().currentUserId === cleanUserId) return;

    get().stopRealtime();
    discoverableRequestId += 1;

    if (!cleanUserId) {
      set({
        currentUserId: null,
        connections: [],
        peers: [],
        incomingRequests: [],
        sentRequestIds: [],
        discoverableUsers: [],
        discoverableLoading: false,
        discoverableLoadingMore: false,
        discoverableHasMore: false,
        discoverableOffset: 0,
        discoverableQuery: '',
        loading: false,
        retryCount: 0,
        lastError: null,
      });
      return;
    }

    set({ currentUserId: cleanUserId, retryCount: 0, lastError: null });
    await get().refreshAll();
    if (get().currentUserId === cleanUserId) {
      await get().startRealtime();
    }
  },

  refreshAll: async () => {
    const userId = get().currentUserId;
    if (!userId || !isQueryableUserUuid(userId)) return;

    set({ loading: true });
    try {
      const { data: connRows, error: connErr } = await supabase
        .from('peer_connections')
        .select(PEER_CONNECTION_SELECT)
        .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
        .order('updated_at', { ascending: false });

      if (connErr) {
        if (isMissingPeerTableError(connErr)) {
          if (get().currentUserId === userId) {
            set({
              connections: [],
              peers: [],
              incomingRequests: [],
              sentRequestIds: [],
              lastError: null,
            });
            await get().refreshDiscoverable();
          }
          return;
        }
        throw connErr;
      }

      if (get().currentUserId !== userId) return;

      const allConnections = (connRows ?? []) as PeerConnection[];
      const acceptedRows = allConnections.filter((r) => r.status === 'accepted');
      const incomingRows = allConnections.filter(
        (r) => r.status === 'pending' && r.addressee_id === userId
      );
      const sentRows = allConnections.filter(
        (r) => r.status === 'pending' && r.requester_id === userId
      );

      const peerIds = sanitizeFilterIds(
        acceptedRows.map((r) => (r.requester_id === userId ? r.addressee_id : r.requester_id)),
        { uuidOnly: true }
      );
      const incomingIds = sanitizeFilterIds(
        incomingRows.map((r) => r.requester_id),
        { uuidOnly: true }
      );
      const profileIds = sanitizeFilterIds([...peerIds, ...incomingIds], { uuidOnly: true });

      const profileMap = new Map<string, PeerProfile>();
      if (profileIds.length > 0) {
        const { data: profiles, error: profErr } = await supabase
          .from('profiles')
          .select('id, username, avatar_url')
          .in('id', profileIds);

        if (profErr) throw profErr;

        await Promise.all(
          ((profiles ?? []) as Array<{
            id: string;
            username?: string | null;
            avatar_url?: string | null;
          }>).map(async (p) => {
            const avatarUrl = await resolveMediaUrl(p.avatar_url);
            profileMap.set(p.id, {
              id: p.id,
              username: (p.username ?? '').trim() || 'scholar',
              avatarUrl,
            });
          })
        );
      }

      if (get().currentUserId !== userId) return;

      const peers = peerIds
        .map((id) => profileMap.get(id))
        .filter((p): p is PeerProfile => Boolean(p));

      const incomingRequests: PeerRequest[] = [];
      for (const r of incomingRows) {
        const from = profileMap.get(r.requester_id);
        if (!from) continue;
        incomingRequests.push({ id: r.id, from, status: 'pending' });
      }

      set({
        connections: allConnections,
        peers,
        incomingRequests,
        sentRequestIds: sentRows.map((r) => r.addressee_id),
        lastError: null,
      });

      await get().refreshDiscoverable();
    } catch (err) {
      if (get().currentUserId === userId) {
        set({
          lastError: err instanceof Error ? err.message : 'Failed to sync peer connections',
        });
      }
    } finally {
      if (get().currentUserId === userId) {
        set({ loading: false });
      }
    }
  },

  refreshDiscoverable: async (query = '') => {
    const userId = get().currentUserId;
    if (!userId || !isQueryableUserUuid(userId)) return;

    const clean = normalizePeerDiscoveryQuery(query);
    const reqId = ++discoverableRequestId;
    set({
      discoverableLoading: true,
      discoverableLoadingMore: false,
      discoverableOffset: 0,
      discoverableQuery: clean,
    });

    try {
      const [page, marketplaceRes] = await Promise.all([
        fetchDiscoverableRows(userId, clean, 0),
        supabase
          .from('marketplace_profiles')
          .select('user_id, is_active')
          .eq('is_active', true),
      ]);

      if (reqId !== discoverableRequestId || get().currentUserId !== userId) return;

      const marketplaceUserIds = new Set<string>();
      if (!marketplaceRes.error && marketplaceRes.data) {
        for (const row of marketplaceRes.data as Array<{ user_id?: string | null }>) {
          if (row.user_id) marketplaceUserIds.add(String(row.user_id));
        }
      }

      const excluded = new Set<string>([
        ...get().peers.map((p) => p.id),
        ...get().incomingRequests.map((r) => r.from.id),
        ...get().sentRequestIds,
      ]);

      const filtered = filterDiscoverablePeerRows(page.rows, userId, excluded, clean);
      const results = await mapProfileRowsToPeerProfiles(filtered, marketplaceUserIds);

      if (reqId !== discoverableRequestId || get().currentUserId !== userId) return;
      set({
        discoverableUsers: results,
        discoverableHasMore: page.hasMore,
        discoverableOffset: page.rows.length,
      });
    } catch (err) {
      if (reqId === discoverableRequestId && get().currentUserId === userId) {
        set({
          lastError: err instanceof Error ? err.message : 'Unable to load discoverable users',
        });
      }
    } finally {
      if (reqId === discoverableRequestId && get().currentUserId === userId) {
        set({ discoverableLoading: false });
      }
    }
  },

  loadMoreDiscoverable: async () => {
    const userId = get().currentUserId;
    if (!userId || !isQueryableUserUuid(userId)) return;
    if (get().discoverableLoading || get().discoverableLoadingMore || !get().discoverableHasMore) {
      return;
    }

    const reqId = ++discoverableRequestId;
    const clean = get().discoverableQuery;
    const nextOffset = get().discoverableOffset;
    set({ discoverableLoadingMore: true });

    try {
      const [page, marketplaceRes] = await Promise.all([
        fetchDiscoverableRows(userId, clean, nextOffset),
        supabase
          .from('marketplace_profiles')
          .select('user_id, is_active')
          .eq('is_active', true),
      ]);

      if (reqId !== discoverableRequestId || get().currentUserId !== userId) return;

      const marketplaceUserIds = new Set<string>();
      if (!marketplaceRes.error && marketplaceRes.data) {
        for (const row of marketplaceRes.data as Array<{ user_id?: string | null }>) {
          if (row.user_id) marketplaceUserIds.add(String(row.user_id));
        }
      }

      const existingIds = new Set(get().discoverableUsers.map((u) => u.id));
      const excluded = new Set<string>([
        ...get().peers.map((p) => p.id),
        ...get().incomingRequests.map((r) => r.from.id),
        ...get().sentRequestIds,
      ]);

      const filtered = filterDiscoverablePeerRows(page.rows, userId, excluded, clean);
      const nextResults = (await mapProfileRowsToPeerProfiles(filtered, marketplaceUserIds)).filter(
        (u) => !existingIds.has(u.id)
      );

      if (reqId !== discoverableRequestId || get().currentUserId !== userId) return;
      set((s) => ({
        discoverableUsers: [...s.discoverableUsers, ...nextResults],
        discoverableHasMore: page.hasMore,
        discoverableOffset: nextOffset + page.rows.length,
      }));
    } catch (err) {
      if (reqId === discoverableRequestId && get().currentUserId === userId) {
        set({
          lastError: err instanceof Error ? err.message : 'Unable to load more discoverable users',
        });
      }
    } finally {
      if (reqId === discoverableRequestId && get().currentUserId === userId) {
        set({ discoverableLoadingMore: false });
      }
    }
  },

  searchByUsername: async (query) => {
    const userId = get().currentUserId;
    if (!userId || !isQueryableUserUuid(userId)) return [];

    await get().refreshDiscoverable(query);
    return get().discoverableUsers;
  },

  sendRequestById: async (peerId) => {
    const userId = get().currentUserId;
    const targetId = peerId.trim();
    if (!userId || !isQueryableUserUuid(userId) || !isQueryableUserUuid(targetId)) {
      return null;
    }
    if (targetId === userId) return null;

    const nowIso = new Date().toISOString();
    const existing = get().connections.find(
      (c) =>
        (c.requester_id === userId && c.addressee_id === targetId) ||
        (c.requester_id === targetId && c.addressee_id === userId)
    );

    if (existing?.status === 'accepted' || existing?.status === 'pending') {
      set((s) => ({
        discoverableUsers: s.discoverableUsers.filter((u) => u.id !== targetId),
      }));
      return existing;
    }

    let saved: PeerConnection | null = null;
    if (existing?.status === 'declined') {
      if (existing.requester_id === userId) {
        const { data, error } = await supabase
          .from('peer_connections')
          .update({ status: 'pending', updated_at: nowIso })
          .eq('id', existing.id)
          .eq('requester_id', userId)
          .select(PEER_CONNECTION_SELECT)
          .single();
        if (error) throw error;
        saved = data as PeerConnection;
      } else {
        const { error: delErr } = await supabase
          .from('peer_connections')
          .delete()
          .eq('id', existing.id);
        if (delErr) throw delErr;
      }
    }

    if (!saved) {
      const { data, error } = await supabase
        .from('peer_connections')
        .insert({
          requester_id: userId,
          addressee_id: targetId,
          status: 'pending',
        })
        .select(PEER_CONNECTION_SELECT)
        .single();

      if (error) throw error;
      saved = data as PeerConnection;
    }

    if (get().currentUserId === userId && saved) {
      const savedRow = saved;
      set((s) => ({
        connections: [savedRow, ...s.connections.filter((c) => c.id !== savedRow.id)],
        sentRequestIds: s.sentRequestIds.includes(targetId)
          ? s.sentRequestIds
          : [...s.sentRequestIds, targetId],
        discoverableUsers: s.discoverableUsers.filter((u) => u.id !== targetId),
        lastError: null,
      }));
    }

    return saved;
  },

  sendRequestByUsername: async (username) => {
    const userId = get().currentUserId;
    const clean = username.trim().replace(/^@+/, '');
    if (!userId || !isQueryableUserUuid(userId) || !clean) return;

    const { data: target, error: findErr } = await supabase
      .from('profiles')
      .select('id')
      .ilike('username', escapeLikePattern(clean))
      .or('role.is.null,role.neq.admin')
      .maybeSingle();

    if (findErr) throw findErr;
    if (!target?.id || target.id === userId) return;

    await get().sendRequestById(target.id);
  },

  acceptRequest: async (requestId) => {
    const userId = get().currentUserId;
    if (!userId || !isQueryableUserUuid(userId)) return;

    const { error } = await supabase
      .from('peer_connections')
      .update({ status: 'accepted', updated_at: new Date().toISOString() })
      .eq('id', requestId)
      .eq('addressee_id', userId);

    if (error) throw error;
    await get().refreshAll();
  },

  declineRequest: async (requestId) => {
    const userId = get().currentUserId;
    if (!userId || !isQueryableUserUuid(userId)) return;

    const { error } = await supabase
      .from('peer_connections')
      .delete()
      .eq('id', requestId)
      .eq('addressee_id', userId);

    if (error) throw error;
    await get().refreshAll();
  },

  removePeer: async (peerId) => {
    const userId = get().currentUserId;
    const targetId = peerId.trim();
    if (!userId || !isQueryableUserUuid(userId) || !isQueryableUserUuid(targetId)) return;

    const { error } = await supabase
      .from('peer_connections')
      .delete()
      .or(
        `and(requester_id.eq.${userId},addressee_id.eq.${targetId}),and(requester_id.eq.${targetId},addressee_id.eq.${userId})`
      );

    if (error) throw error;
    if (get().currentUserId === userId) {
      set((s) => ({
        peers: s.peers.filter((p) => p.id !== targetId),
        sentRequestIds: s.sentRequestIds.filter((id) => id !== targetId),
        connections: s.connections.filter(
          (c) =>
            !(
              (c.requester_id === userId && c.addressee_id === targetId) ||
              (c.requester_id === targetId && c.addressee_id === userId)
            )
        ),
        lastError: null,
      }));
      await get().refreshDiscoverable();
    }
  },

  startRealtime: async () => {
    const userId = get().currentUserId;
    if (!userId || !isQueryableUserUuid(userId)) return;

    const { retryCount } = get();
    if (retryCount >= MAX_RETRIES) {
      set({ realtimeStatus: 'error', lastError: 'Peer realtime retry limit reached' });
      return;
    }

    get().stopRealtime();
    const myGeneration = realtimeGeneration;
    set({ realtimeStatus: 'connecting', retryCount: retryCount + 1, lastError: null });

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session?.access_token) {
        await supabase.realtime.setAuth(session.access_token);
      }
    } catch {
      // Proceed cleanly; channel status callback reports any auth/network error.
    }

    if (realtimeGeneration !== myGeneration || get().currentUserId !== userId) {
      return;
    }

    const incomingCh = supabase
      .channel(`peer-incoming-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'peer_connections',
          filter: `addressee_id=eq.${userId}`,
        },
        () => {
          if (realtimeGeneration === myGeneration && get().currentUserId === userId) {
            void get().refreshAll();
          }
        }
      )
      .subscribe((status, err) => {
        if (realtimeGeneration !== myGeneration || get().currentUserId !== userId) return;
        if (status === 'SUBSCRIBED') {
          set({ realtimeStatus: 'connected', retryCount: 0, lastError: null });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          set({
            realtimeStatus: 'error',
            lastError: err?.message ?? 'Peer channel error',
          });
        }
      });

    const outgoingCh = supabase
      .channel(`peer-outgoing-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'peer_connections',
          filter: `requester_id=eq.${userId}`,
        },
        () => {
          if (realtimeGeneration === myGeneration && get().currentUserId === userId) {
            void get().refreshAll();
          }
        }
      )
      .subscribe();

    set({ channels: [incomingCh, outgoingCh] });
  },

  stopRealtime: () => {
    realtimeGeneration += 1;
    const activeChannels = get().channels;
    for (const ch of activeChannels) {
      void supabase.removeChannel(ch);
    }
    set({ channels: [], realtimeStatus: 'disconnected' });
  },
}));

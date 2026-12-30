import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { APP_RESUME_EVENT } from '../lib/nativeLifecycle';
import {
  getNotificationPermissionState,
  isPushNotificationSupported,
  registerPushSubscription,
  unsubscribeBrowserFromPush,
} from '../lib/pushNotifications';
import { NotificationBell } from './NotificationBell';
import {
  NotificationsDrawer,
  type InAppNotificationRow,
  type NotificationCategoryTabId,
} from './NotificationsDrawer';

export type { InAppNotificationRow } from './NotificationsDrawer';

interface NotificationsBellDrawerProps {
  userId?: string | null;
  accessToken: string | null;
  onNavigateSection: (section: string) => void;
  onNavigateUrl?: (url: string) => void;
}

export function NotificationsBellDrawer({
  userId,
  accessToken,
  onNavigateSection,
  onNavigateUrl,
}: NotificationsBellDrawerProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<NotificationCategoryTabId>('all');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<InAppNotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [actingRequestId, setActingRequestId] = useState<string | null>(null);
  const [resolvedRequests, setResolvedRequests] = useState<
    Record<string, 'accepted' | 'declined'>
  >({});
  const [realtimeEpoch, setRealtimeEpoch] = useState(0);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermissionState()
  );

  const containerRef = useRef<HTMLDivElement | null>(null);

  const fetchNotifications = useCallback(async () => {
    if (!accessToken) {
      setNotifications([]);
      setUnreadCount(0);
      setErrorMessage(null);
      return;
    }
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/notifications?limit=50', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Unable to load alerts (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as {
        notifications?: InAppNotificationRow[];
        unreadCount?: number;
        vapidPublicKey?: string | null;
      };
      const rows = Array.isArray(data.notifications) ? data.notifications : [];
      setNotifications(rows);
      setUnreadCount(rows.filter((n) => !n.read_at).length);
      setVapidPublicKey(data.vapidPublicKey ?? null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void fetchNotifications();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchNotifications();
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [fetchNotifications]);

  // Re-fetch and re-subscribe Supabase Realtime after iOS/Android foreground resume
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResume = () => {
      void fetchNotifications();
      setRealtimeEpoch((epoch) => epoch + 1);
    };
    const handleForegroundPush = () => {
      void fetchNotifications();
    };
    window.addEventListener(APP_RESUME_EVENT, handleResume);
    window.addEventListener('myscholar:notification-received', handleForegroundPush);
    return () => {
      window.removeEventListener(APP_RESUME_EVENT, handleResume);
      window.removeEventListener('myscholar:notification-received', handleForegroundPush);
    };
  }, [fetchNotifications]);

  // Supabase Realtime subscription on public.notifications filtered by current user
  useEffect(() => {
    if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return;

    const channel = supabase
      .channel(`notifications:${userId}:${realtimeEpoch}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as Record<string, unknown>;
          if (!row?.id) return;
          const mapped: InAppNotificationRow = {
            id: String(row.id),
            title: String(row.title ?? ''),
            body: String(row.body ?? ''),
            category: String(row.category ?? 'system'),
            action_url: typeof row.action_url === 'string' ? row.action_url : null,
            link_section:
              typeof row.action_url === 'string' && row.action_url.startsWith('/')
                ? row.action_url.slice(1).split(/[/?#]/)[0] || null
                : null,
            metadata: (row.metadata ?? {}) as Record<string, unknown>,
            read_at: typeof row.read_at === 'string' ? row.read_at : null,
            created_at: String(row.created_at ?? new Date().toISOString()),
          };
          setNotifications((prev) => {
            if (prev.some((item) => item.id === mapped.id)) return prev;
            const next = [mapped, ...prev].slice(0, 60);
            setUnreadCount(next.filter((n) => !n.read_at).length);
            return next;
          });
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as Record<string, unknown>;
          if (!row?.id) return;
          setNotifications((prev) => {
            const next = prev.map((item) =>
              item.id === String(row.id)
                ? {
                    ...item,
                    read_at: typeof row.read_at === 'string' ? row.read_at : null,
                  }
                : item
            );
            setUnreadCount(next.filter((n) => !n.read_at).length);
            return next;
          });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, realtimeEpoch]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const handleToggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      setPermission(getNotificationPermissionState());
      void fetchNotifications();
    }
  };

  const handleMarkAllRead = async () => {
    if (!accessToken || unreadCount === 0) return;
    const nowIso = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((item) => (item.read_at ? item : { ...item, read_at: nowIso }))
    );
    setUnreadCount(0);
    try {
      await fetch('/api/notifications/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ markAll: true }),
      });
    } catch {
      // Ignore network errors
    }
  };

  const handleToggleItemRead = async (
    event: React.MouseEvent,
    item: InAppNotificationRow
  ) => {
    event.stopPropagation();
    if (!accessToken) return;
    const markUnread = Boolean(item.read_at);
    const nextReadAt = markUnread ? null : new Date().toISOString();
    setNotifications((prev) => {
      const next = prev.map((n) => (n.id === item.id ? { ...n, read_at: nextReadAt } : n));
      setUnreadCount(next.filter((n) => !n.read_at).length);
      return next;
    });
    void fetch('/api/notifications/read', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ ids: [item.id], unread: markUnread }),
    }).catch(() => undefined);
  };

  const handleOpenNotification = async (item: InAppNotificationRow) => {
    if (!item.read_at && accessToken) {
      setNotifications((prev) => {
        const next = prev.map((n) =>
          n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n
        );
        setUnreadCount(next.filter((n) => !n.read_at).length);
        return next;
      });
      void fetch('/api/notifications/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ ids: [item.id] }),
      }).catch(() => undefined);
    }

    if (item.action_url && onNavigateUrl) {
      onNavigateUrl(item.action_url);
      setOpen(false);
    } else if (item.link_section) {
      onNavigateSection(item.link_section);
      setOpen(false);
    }
  };

  const handlePeerRequestDecision = async (
    event: React.MouseEvent,
    item: InAppNotificationRow,
    decision: 'accepted' | 'declined'
  ) => {
    event.stopPropagation();
    const connectionId = String(item.metadata?.connection_id ?? '').trim();
    if (!connectionId || actingRequestId) return;

    setActingRequestId(item.id);
    setErrorMessage(null);
    try {
      const { error } = await supabase
        .from('peer_connections')
        .update({ status: decision, updated_at: new Date().toISOString() })
        .eq('id', connectionId);
      if (error) {
        throw new Error(error.message || 'Unable to update peer request.');
      }
      setResolvedRequests((prev) => ({ ...prev, [item.id]: decision }));
      const nowIso = new Date().toISOString();
      setNotifications((prev) => {
        const next = prev.map((n) => (n.id === item.id ? { ...n, read_at: nowIso } : n));
        setUnreadCount(next.filter((n) => !n.read_at).length);
        return next;
      });
      if (accessToken) {
        void fetch('/api/notifications/read', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ ids: [item.id] }),
        }).catch(() => undefined);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to respond to request.');
    } finally {
      setActingRequestId(null);
    }
  };

  const handleTogglePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushStatusMsg(null);
    try {
      if (permission === 'granted') {
        await unsubscribeBrowserFromPush(accessToken);
        setPushStatusMsg('Device unsubscribed from push alerts.');
      } else {
        const res = await registerPushSubscription({
          accessToken,
          vapidPublicKey,
        });
        setPermission(res.permission);
        setPushStatusMsg(res.message);
      }
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <NotificationBell unreadCount={unreadCount} open={open} onClick={handleToggleOpen} />
      <NotificationsDrawer
        open={open}
        onClose={() => setOpen(false)}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        notifications={notifications}
        unreadCount={unreadCount}
        loading={loading}
        errorMessage={errorMessage}
        onRetry={() => void fetchNotifications()}
        onMarkAllRead={() => void handleMarkAllRead()}
        onToggleItemRead={(e, item) => void handleToggleItemRead(e, item)}
        onOpenNotification={(item) => void handleOpenNotification(item)}
        onPeerRequestDecision={(e, item, decision) =>
          void handlePeerRequestDecision(e, item, decision)
        }
        actingRequestId={actingRequestId}
        resolvedRequests={resolvedRequests}
        pushSupported={isPushNotificationSupported()}
        permission={permission}
        pushBusy={pushBusy}
        pushStatusMsg={pushStatusMsg}
        onTogglePush={() => void handleTogglePush()}
      />
    </div>
  );
}

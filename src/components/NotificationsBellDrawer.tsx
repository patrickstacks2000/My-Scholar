import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellRing, CheckCheck, X, ExternalLink, Loader2 } from 'lucide-react';
import {
  getNotificationPermissionState,
  isPushNotificationSupported,
  subscribeBrowserToPush,
  unsubscribeBrowserFromPush,
} from '../utils/pushNotifications';

export interface InAppNotificationRow {
  id: string;
  title: string;
  body: string;
  category: string;
  link_section: string | null;
  read_at: string | null;
  created_at: string;
}

interface NotificationsBellDrawerProps {
  accessToken: string | null;
  onNavigateSection: (section: string) => void;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function NotificationsBellDrawer({
  accessToken,
  onNavigateSection,
}: NotificationsBellDrawerProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notifications, setNotifications] = useState<InAppNotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermissionState()
  );

  const containerRef = useRef<HTMLDivElement | null>(null);

  const fetchNotifications = useCallback(async () => {
    if (!accessToken) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/notifications?limit=25', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        notifications?: InAppNotificationRow[];
        unreadCount?: number;
        vapidPublicKey?: string | null;
      };
      setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
      setUnreadCount(Number(data.unreadCount ?? 0));
      setVapidPublicKey(data.vapidPublicKey ?? null);
    } catch {
      // Quietly ignore offline polling issues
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

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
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
    setNotifications((prev) =>
      prev.map((item) => (item.read_at ? item : { ...item, read_at: new Date().toISOString() }))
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

  const handleOpenNotification = async (item: InAppNotificationRow) => {
    if (!item.read_at && accessToken) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      void fetch('/api/notifications/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ ids: [item.id] }),
      }).catch(() => undefined);
    }

    if (item.link_section) {
      onNavigateSection(item.link_section);
      setOpen(false);
    }
  };

  const handleTogglePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushStatusMsg(null);
    try {
      if (permission === 'granted') {
        await unsubscribeBrowserFromPush(accessToken);
        setPushStatusMsg('Device unsubscribed from push notifications.');
      } else {
        const res = await subscribeBrowserToPush({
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

  const pushSupported = isPushNotificationSupported();

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggleOpen}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={open}
        className="relative inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 z-50 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 bg-slate-50/70">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Alerts &amp; Updates</h2>
              <p className="text-[11px] text-slate-500">
                Payments, verification status &amp; academic updates
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#1E3A5F] hover:bg-blue-50"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Mark read</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {pushSupported && (
            <div className="px-4 py-2.5 border-b border-slate-100 bg-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-800">
                  {permission === 'granted' ? 'Device Push Alerts Active' : 'Enable Push Notifications'}
                </p>
                <p className="text-[11px] text-slate-500 truncate">
                  {pushStatusMsg ||
                    (permission === 'denied'
                      ? 'Blocked in browser settings'
                      : 'Get instant receipt & study reminders')}
                </p>
              </div>
              <button
                type="button"
                disabled={pushBusy || permission === 'denied'}
                onClick={handleTogglePush}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium shrink-0 transition-colors disabled:opacity-50 ${
                  permission === 'granted'
                    ? 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    : 'bg-[#1E3A5F] text-white hover:bg-[#162C49]'
                }`}
              >
                {pushBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{permission === 'granted' ? 'Mute Device' : 'Enable'}</span>
              </button>
            </div>
          )}

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {loading && notifications.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Loading alerts…</span>
              </div>
            ) : notifications.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500">
                No notifications yet. Payment verifications, course approvals, and messages will appear here.
              </div>
            ) : (
              notifications.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleOpenNotification(item)}
                  className={`w-full text-left px-4 py-3 transition-colors hover:bg-slate-50 flex items-start justify-between gap-2.5 ${
                    item.read_at ? 'bg-white' : 'bg-blue-50/40'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {!item.read_at && (
                        <span className="h-2 w-2 rounded-full bg-[#1E3A5F] shrink-0" aria-hidden="true" />
                      )}
                      <p className="text-xs font-semibold text-slate-900 truncate">{item.title}</p>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">{item.body}</p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {formatRelativeTime(item.created_at)}
                    </p>
                  </div>
                  {item.link_section && (
                    <ExternalLink className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

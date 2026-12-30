import { useMemo } from 'react';
import {
  AlertCircle,
  BellRing,
  Check,
  CheckCheck,
  ExternalLink,
  Loader2,
  Smartphone,
  X,
} from 'lucide-react';
import { isIosSafariNotInstalled } from '../lib/pushNotifications';

export interface InAppNotificationRow {
  id: string;
  title: string;
  body: string;
  category: string;
  action_url?: string | null;
  link_section: string | null;
  metadata?: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

export type NotificationCategoryTabId = 'all' | 'peer_request' | 'message' | 'course' | 'admin';

const CATEGORY_TABS: Array<{ id: NotificationCategoryTabId; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'peer_request', label: 'Requests' },
  { id: 'message', label: 'Messages' },
  { id: 'course', label: 'Courses' },
  { id: 'admin', label: 'Admin' },
];

const CATEGORY_BADGE_LABELS: Record<string, string> = {
  peer_request: 'Request',
  message: 'Message',
  course: 'Course',
  admin: 'Admin',
  system: 'System',
};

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

interface NotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTab: NotificationCategoryTabId;
  onSelectTab: (tab: NotificationCategoryTabId) => void;
  notifications: InAppNotificationRow[];
  unreadCount: number;
  loading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  onMarkAllRead: () => void;
  onToggleItemRead: (event: React.MouseEvent, item: InAppNotificationRow) => void;
  onOpenNotification: (item: InAppNotificationRow) => void;
  onPeerRequestDecision: (
    event: React.MouseEvent,
    item: InAppNotificationRow,
    decision: 'accepted' | 'declined'
  ) => void;
  actingRequestId: string | null;
  resolvedRequests: Record<string, 'accepted' | 'declined'>;
  pushSupported: boolean;
  permission: NotificationPermission | 'unsupported';
  pushBusy: boolean;
  pushStatusMsg: string | null;
  onTogglePush: () => void;
}

export function NotificationsDrawer({
  open,
  onClose,
  activeTab,
  onSelectTab,
  notifications,
  unreadCount,
  loading,
  errorMessage,
  onRetry,
  onMarkAllRead,
  onToggleItemRead,
  onOpenNotification,
  onPeerRequestDecision,
  actingRequestId,
  resolvedRequests,
  pushSupported,
  permission,
  pushBusy,
  pushStatusMsg,
  onTogglePush,
}: NotificationsDrawerProps) {
  const filteredNotifications = useMemo(() => {
    if (activeTab === 'all') return notifications;
    return notifications.filter((item) => item.category === activeTab);
  }, [notifications, activeTab]);

  if (!open) return null;

  const showIosPwaTip = isIosSafariNotInstalled();

  return (
    <div
      role="dialog"
      aria-label="Notifications"
      aria-modal="false"
      data-testid="notifications-drawer"
      className="fixed inset-x-2 top-[max(3.75rem,calc(env(safe-area-inset-top)+3.25rem))] bottom-auto z-50 flex max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-5rem)] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 sm:max-h-[560px]"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-slate-900">Notifications</h2>
          <p className="truncate text-[11px] text-slate-500">
            Requests, messages, courses &amp; admin alerts
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex min-h-[44px] sm:min-h-[32px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[#1E3A5F] hover:bg-blue-50 whitespace-nowrap"
            >
              <CheckCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Mark all read</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 hover:text-slate-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Category tabs */}
      <div
        role="tablist"
        aria-label="Notification categories"
        className="flex shrink-0 items-center gap-1 overflow-x-auto no-scrollbar border-b border-slate-100 bg-white px-3 py-2"
      >
        {CATEGORY_TABS.map((tab) => {
          const count =
            tab.id === 'all'
              ? notifications.filter((n) => !n.read_at).length
              : notifications.filter((n) => n.category === tab.id && !n.read_at).length;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => onSelectTab(tab.id)}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#1E3A5F] text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span>{tab.label}</span>
              {count > 0 && (
                <span
                  className={`rounded-full px-1.5 text-[10px] tabular-nums ${
                    activeTab === tab.id
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {showIosPwaTip ? (
        <div className="flex shrink-0 items-start gap-2 border-b border-blue-100 bg-blue-50/60 px-4 py-2.5 text-[11px] text-slate-700">
          <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
          <span className="min-w-0 leading-relaxed">
            On iPhone Safari, tap <strong>Share → Add to Home Screen</strong> to enable push alerts.
          </span>
        </div>
      ) : (
        pushSupported && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 bg-white px-4 py-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-slate-800">
                {permission === 'granted' ? 'Device Push Alerts Active' : 'Enable Push on This Device'}
              </p>
              <p className="truncate text-[11px] text-slate-500">
                {pushStatusMsg ||
                  (permission === 'denied'
                    ? 'Blocked in browser/device settings'
                    : 'Instant alerts for messages & courses')}
              </p>
            </div>
            <button
              type="button"
              disabled={pushBusy || permission === 'denied'}
              onClick={onTogglePush}
              className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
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
              <span>{permission === 'granted' ? 'Mute' : 'Enable'}</span>
            </button>
          </div>
        )
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
            <span className="truncate">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[32px] shrink-0 px-1 font-semibold underline hover:no-underline"
          >
            Retry
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-slate-100 pb-[env(safe-area-inset-bottom)]">
        {loading && filteredNotifications.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading alerts…</span>
          </div>
        ) : !errorMessage && filteredNotifications.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-slate-500">
            No {activeTab === 'all' ? '' : `${CATEGORY_BADGE_LABELS[activeTab]?.toLowerCase() ?? ''} `}
            notifications yet.
          </div>
        ) : (
          filteredNotifications.map((item) => {
            const isPendingPeerRequest =
              item.category === 'peer_request' &&
              String(item.metadata?.status ?? '').toLowerCase() === 'pending' &&
              Boolean(item.metadata?.connection_id) &&
              !resolvedRequests[item.id];
            const decided = resolvedRequests[item.id];

            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                onClick={() => onOpenNotification(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenNotification(item);
                  }
                }}
                className={`w-full cursor-pointer px-4 py-3 text-left transition-colors hover:bg-slate-50 ${
                  item.read_at ? 'bg-white' : 'bg-blue-50/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!item.read_at && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-[#1E3A5F]"
                          aria-hidden="true"
                        />
                      )}
                      <p className="text-xs font-semibold text-slate-900 break-words">
                        {item.title}
                      </p>
                      <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                        {CATEGORY_BADGE_LABELS[item.category] || 'Update'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 break-words">
                      {item.body}
                    </p>

                    {isPendingPeerRequest && (
                      <div className="mt-2.5 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={actingRequestId === item.id}
                          onClick={(e) => onPeerRequestDecision(e, item, 'accepted')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {actingRequestId === item.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          disabled={actingRequestId === item.id}
                          onClick={(e) => onPeerRequestDecision(e, item, 'declined')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <span>Decline</span>
                        </button>
                      </div>
                    )}
                    {decided && (
                      <p className="mt-1.5 text-[11px] font-medium text-emerald-700">
                        Request {decided}.
                      </p>
                    )}

                    <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-400">
                      <span>{formatRelativeTime(item.created_at)}</span>
                      <button
                        type="button"
                        onClick={(e) => onToggleItemRead(e, item)}
                        className="min-h-[28px] px-1 font-medium text-[#1E3A5F] hover:underline"
                      >
                        {item.read_at ? 'Mark unread' : 'Mark read'}
                      </button>
                    </div>
                  </div>
                  {(item.action_url || item.link_section) && (
                    <ExternalLink
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400"
                      aria-hidden="true"
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

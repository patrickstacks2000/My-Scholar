import { Bell } from 'lucide-react';

interface NotificationBellProps {
  unreadCount: number;
  open: boolean;
  onClick: () => void;
}

export function NotificationBell({ unreadCount, open, onClick }: NotificationBellProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
      aria-expanded={open}
      aria-haspopup="dialog"
      data-testid="notification-bell-button"
      className="relative inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
    >
      <Bell className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
      {unreadCount > 0 && (
        <span
          data-testid="notification-unread-badge"
          className="absolute -top-1 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white tabular-nums"
        >
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
}

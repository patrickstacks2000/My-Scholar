import { useEffect, useState } from 'react';
import { WifiOff, FolderDown } from 'lucide-react';
import { getOfflineCachedResourcesList } from '../utils/offlineResources';

interface OfflineBannerProps {
  onOpenOfflineLibrary?: () => void;
}

export function OfflineBanner({ onOpenOfflineLibrary }: OfflineBannerProps) {
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );
  const [cachedCount, setCachedCount] = useState<number>(() => getOfflineCachedResourcesList().length);

  useEffect(() => {
    const updateOnlineState = () => {
      setIsOffline(navigator.onLine === false);
    };
    const updateCachedCount = () => {
      setCachedCount(getOfflineCachedResourcesList().length);
    };

    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);
    window.addEventListener('myscholar:offline-cache-updated', updateCachedCount);

    return () => {
      window.removeEventListener('online', updateOnlineState);
      window.removeEventListener('offline', updateOnlineState);
      window.removeEventListener('myscholar:offline-cache-updated', updateCachedCount);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-amber-950 text-amber-50 px-4 py-2.5 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 border-b border-amber-800"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <WifiOff className="h-4 w-4 text-amber-300 shrink-0" aria-hidden="true" />
        <span className="truncate">
          Offline mode — network sync paused.{' '}
          {cachedCount > 0
            ? `${cachedCount} saved study ${cachedCount === 1 ? 'file is' : 'files are'} available offline.`
            : 'Save past papers or slides in File Hub to read without internet.'}
        </span>
      </div>
      {onOpenOfflineLibrary && (
        <button
          type="button"
          onClick={onOpenOfflineLibrary}
          className="inline-flex items-center gap-1.5 rounded-md bg-amber-800/80 hover:bg-amber-700 px-3 py-1 text-xs font-medium text-white shrink-0"
        >
          <FolderDown className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Saved Offline ({cachedCount})</span>
        </button>
      )}
    </div>
  );
}

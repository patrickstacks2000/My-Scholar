import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppPermissionStatus } from '../utils/permissions';

export interface PermissionExplainer {
  title: string;
  description: string;
  bullets?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
}

interface UsePermissionRequestOptions {
  /** Reads the current state without triggering a browser prompt. */
  readStatus: () => AppPermissionStatus | Promise<AppPermissionStatus>;
  /** Triggers the real browser/device prompt — only runs after the user confirms. */
  request: () => Promise<AppPermissionStatus>;
  explainer: PermissionExplainer;
}

export interface PermissionRequestController {
  status: AppPermissionStatus;
  pending: boolean;
  explanationOpen: boolean;
  explainer: PermissionExplainer;
  refresh: () => Promise<AppPermissionStatus>;
  /**
   * Resolves once the permission has been settled. Shows the in-app explanation
   * first when the browser has not asked yet; never triggers a prompt on its own
   * before the user confirms.
   */
  requestPermission: () => Promise<AppPermissionStatus>;
  confirmExplanation: () => Promise<AppPermissionStatus>;
  cancelExplanation: () => void;
}

/**
 * Tracks a permission (`prompt` / `granted` / `denied` / `unsupported`) and gates the
 * browser prompt behind a short in-app explanation. Nothing runs on mount except a
 * passive status read, so it is safe to use anywhere without blocking startup.
 */
export function usePermissionRequest({
  readStatus,
  request,
  explainer,
}: UsePermissionRequestOptions): PermissionRequestController {
  const [status, setStatus] = useState<AppPermissionStatus>('prompt');
  const [pending, setPending] = useState(false);
  const [explanationOpen, setExplanationOpen] = useState(false);

  const optionsRef = useRef({ readStatus, request, explainer });
  optionsRef.current = { readStatus, request, explainer };
  const resolverRef = useRef<((next: AppPermissionStatus) => void) | null>(null);

  const refresh = useCallback(async () => {
    const next = await optionsRef.current.readStatus();
    setStatus(next);
    return next;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const requestPermission = useCallback(async (): Promise<AppPermissionStatus> => {
    const current = await optionsRef.current.readStatus();
    setStatus(current);
    if (current !== 'prompt') return current;

    setExplanationOpen(true);
    return new Promise<AppPermissionStatus>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const confirmExplanation = useCallback(async (): Promise<AppPermissionStatus> => {
    setExplanationOpen(false);
    setPending(true);
    try {
      const next = await optionsRef.current.request();
      setStatus(next);
      resolverRef.current?.(next);
      return next;
    } catch {
      setStatus('denied');
      resolverRef.current?.('denied');
      return 'denied';
    } finally {
      resolverRef.current = null;
      setPending(false);
    }
  }, []);

  const cancelExplanation = useCallback(() => {
    setExplanationOpen(false);
    resolverRef.current?.('prompt');
    resolverRef.current = null;
  }, []);

  return {
    status,
    pending,
    explanationOpen,
    explainer: optionsRef.current.explainer,
    refresh,
    requestPermission,
    confirmExplanation,
    cancelExplanation,
  };
}

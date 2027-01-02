import React, { useCallback, useRef, useState } from 'react';
import { AlertCircle, Bell, FolderOpen, Mic, RefreshCw, ShieldCheck, X } from 'lucide-react';
import {
  PERMISSION_META,
  queryDevicePermissionState,
  requestDevicePermission,
  setStoredPermissionConsent,
  type DevicePermissionKind,
} from '../utils/devicePermissions';

interface PermissionRequestModalProps {
  open: boolean;
  kind: DevicePermissionKind;
  denied: boolean;
  busy?: boolean;
  onAllow: () => void;
  onClose: () => void;
}

export function PermissionRequestModal({
  open,
  kind,
  denied,
  busy = false,
  onAllow,
  onClose,
}: PermissionRequestModalProps) {
  if (!open) return null;
  const meta = PERMISSION_META[kind];
  const Icon =
    kind === 'microphone' ? Mic : kind === 'notifications' ? Bell : FolderOpen;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="permission-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#1E3A5F]/10 text-[#1E3A5F]">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="permission-modal-title"
                className="font-display text-lg font-semibold text-slate-900"
              >
                {meta.title}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
                {meta.description}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close permission dialog"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{meta.privacyNote}</span>
        </div>

        {denied && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>{meta.deniedHelp}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Not Now
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onAllow}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#162C49] disabled:opacity-60"
          >
            {denied && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            <span>{denied ? 'Try Again' : meta.allowLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function usePermissionPrompt() {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<DevicePermissionKind>('files');
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const resolverRef = useRef<((granted: boolean) => void) | null>(null);

  const settle = useCallback((granted: boolean) => {
    setOpen(false);
    setBusy(false);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    if (resolve) resolve(granted);
  }, []);

  const ensurePermission = useCallback(
    async (target: DevicePermissionKind): Promise<boolean> => {
      const current = await queryDevicePermissionState(target);
      if (current === 'granted') {
        return true;
      }

      setKind(target);
      setDenied(current === 'denied');
      setOpen(true);

      return new Promise<boolean>((resolve) => {
        resolverRef.current = resolve;
      });
    },
    []
  );

  const handleAllow = useCallback(async () => {
    setBusy(true);
    const result = await requestDevicePermission(kind);
    if (result === 'granted') {
      settle(true);
      return;
    }
    setBusy(false);
    if (result === 'unsupported') {
      settle(false);
      return;
    }
    setStoredPermissionConsent(kind, 'denied');
    setDenied(true);
  }, [kind, settle]);

  const handleClose = useCallback(() => {
    settle(false);
  }, [settle]);

  const permissionModal = (
    <PermissionRequestModal
      open={open}
      kind={kind}
      denied={denied}
      busy={busy}
      onAllow={() => void handleAllow()}
      onClose={handleClose}
    />
  );

  return { ensurePermission, permissionModal };
}

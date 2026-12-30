import React from 'react';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import type { PermissionExplainer } from '../hooks/usePermissionRequest';

interface PermissionExplanationModalProps {
  open: boolean;
  explainer: PermissionExplainer;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Short, contextual explanation shown before the browser/device permission prompt.
 * Never rendered on app startup — only when the user triggers the action that needs it.
 */
export function PermissionExplanationModal({
  open,
  explainer,
  pending = false,
  onConfirm,
  onCancel,
}: PermissionExplanationModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !pending) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="permission-explainer-title"
        aria-describedby="permission-explainer-description"
        className="w-full max-w-md rounded-t-2xl border border-slate-200 bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1E3A5F]/10 text-[#1E3A5F]">
              <ShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="permission-explainer-title"
                className="font-display text-base font-semibold text-slate-900"
              >
                {explainer.title}
              </h2>
              <p
                id="permission-explainer-description"
                className="mt-1 text-sm leading-relaxed text-slate-600"
              >
                {explainer.description}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            aria-label="Close permission explanation"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {explainer.bullets && explainer.bullets.length > 0 && (
          <ul className="mt-3 space-y-1.5 pl-1 text-xs text-slate-600">
            {explainer.bullets.map((bullet) => (
              <li key={bullet} className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-400" aria-hidden="true" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {explainer.cancelLabel ?? 'Not now'}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60"
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            <span>{explainer.confirmLabel ?? 'Continue'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

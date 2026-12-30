import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Database,
  HardDrive,
} from 'lucide-react';

type CheckStatus = 'pass' | 'warn' | 'fail';

interface ReadinessCheck {
  id: string;
  category: 'security' | 'database' | 'storage' | 'mobile';
  label: string;
  status: CheckStatus;
  detail: string;
  fixHint?: string;
}

interface ReadinessResponse {
  ok: boolean;
  checkedAt: string;
  summary: { passed: number; warnings: number; failed: number };
  checks: ReadinessCheck[];
}

interface AdminReadinessPanelProps {
  adminToken: string | null;
}

function CategoryIcon({ category }: { category: ReadinessCheck['category'] }) {
  if (category === 'security') return <ShieldCheck className="h-4 w-4 text-slate-500" aria-hidden="true" />;
  if (category === 'database') return <Database className="h-4 w-4 text-slate-500" aria-hidden="true" />;
  if (category === 'storage') return <HardDrive className="h-4 w-4 text-slate-500" aria-hidden="true" />;
  return <Smartphone className="h-4 w-4 text-slate-500" aria-hidden="true" />;
}

export function AdminReadinessPanel({ adminToken }: AdminReadinessPanelProps) {
  const [data, setData] = useState<ReadinessResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCheck = async () => {
    setLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = {};
      if (adminToken) {
        headers.Authorization = `Bearer ${adminToken}`;
      }
      const res = await fetch('/api/admin/readiness', { headers });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Unable to run readiness checks (HTTP ${res.status}).`);
      }
      const payload = (await res.json()) as ReadinessResponse;
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run readiness checks.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runCheck();
  }, [adminToken]);

  return (
    <section className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            System Readiness Checklist
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Read-only verification of payment RPC lockdown, core tables, iPhone upload limits, and Android APK links.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void runCheck()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Run Checks</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs sm:text-sm text-red-800 flex items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void runCheck()}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-[#1E3A5F]" aria-hidden="true" />
          <span>Running readiness checks…</span>
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-emerald-200 rounded-xl px-4 py-3 flex items-center justify-between">
              <span className="text-xs font-medium text-emerald-800">Passed</span>
              <span className="text-lg font-semibold text-emerald-900 tabular-nums">
                {data.summary.passed}
              </span>
            </div>
            <div className="bg-white border border-amber-200 rounded-xl px-4 py-3 flex items-center justify-between">
              <span className="text-xs font-medium text-amber-800">Warnings</span>
              <span className="text-lg font-semibold text-amber-900 tabular-nums">
                {data.summary.warnings}
              </span>
            </div>
            <div className="bg-white border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
              <span className="text-xs font-medium text-red-800">Action Required</span>
              <span className="text-lg font-semibold text-red-900 tabular-nums">
                {data.summary.failed}
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            {data.checks.map((item) => {
              const badgeClasses =
                item.status === 'pass'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : item.status === 'warn'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-red-200 bg-red-50 text-red-800';
              return (
                <div key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    <CategoryIcon category={item.category} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-slate-900">{item.label}</p>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${badgeClasses}`}
                      >
                        {item.status === 'pass' ? (
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ) : item.status === 'warn' ? (
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>
                          {item.status === 'pass'
                            ? 'Pass'
                            : item.status === 'warn'
                              ? 'Warning'
                              : 'Fail'}
                        </span>
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{item.detail}</p>
                    {item.fixHint && (
                      <p className="text-xs font-medium text-[#1E3A5F] bg-[#1E3A5F]/5 rounded-lg px-2.5 py-1.5">
                        Fix: {item.fixHint}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500 text-right">
            Last checked: {new Date(data.checkedAt).toLocaleString()}
          </p>
        </>
      ) : null}
    </section>
  );
}

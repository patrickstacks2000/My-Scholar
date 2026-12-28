import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';

interface ReadinessSummary {
  passed: number;
  warnings: number;
  failed: number;
}

interface AdminDashboardSummaryCardProps {
  adminToken: string | null;
  onOpenAdmin: () => void;
}

export function AdminDashboardSummaryCard({
  adminToken,
  onOpenAdmin,
}: AdminDashboardSummaryCardProps) {
  const [summary, setSummary] = useState<ReadinessSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(false);
      try {
        const headers: Record<string, string> = {};
        if (adminToken) {
          headers.Authorization = `Bearer ${adminToken}`;
        }
        const res = await fetch('/api/admin/readiness', { headers });
        if (!res.ok) throw new Error('Unable to load readiness summary.');
        const payload = (await res.json()) as { summary?: ReadinessSummary };
        if (active && payload.summary) {
          setSummary(payload.summary);
        }
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [adminToken]);

  const hasFailures = Boolean(summary && summary.failed > 0);
  const hasWarnings = Boolean(summary && summary.warnings > 0);

  return (
    <section
      aria-label="Admin readiness summary"
      className={`rounded-xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
        hasFailures
          ? 'border-red-200 bg-red-50/70 text-red-950'
          : hasWarnings
            ? 'border-amber-200 bg-amber-50/70 text-amber-950'
            : 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
      }`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="mt-0.5 shrink-0">
          {loading ? (
            <Loader2 className="h-5 w-5 animate-spin text-slate-600" aria-hidden="true" />
          ) : hasFailures ? (
            <ShieldAlert className="h-5 w-5 text-red-600" aria-hidden="true" />
          ) : hasWarnings ? (
            <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" />
          ) : error ? (
            <ShieldCheck className="h-5 w-5 text-slate-500" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-semibold">
            {loading
              ? 'Checking system readiness…'
              : error
                ? 'Admin Console & Readiness Checklist'
                : hasFailures
                  ? `${summary!.failed} critical check${summary!.failed === 1 ? '' : 's'} need attention`
                  : hasWarnings
                    ? `System healthy with ${summary!.warnings} warning${summary!.warnings === 1 ? '' : 's'}`
                    : 'All system readiness checks passed'}
          </p>
          <p className="text-xs opacity-90 tabular-nums">
            {summary
              ? `${summary.passed} passed · ${summary.warnings} warnings · ${summary.failed} failed`
              : 'Open Admin Portal to review pending uploads, payments, and database health.'}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenAdmin}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
      >
        <span>Open Admin Portal</span>
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </section>
  );
}

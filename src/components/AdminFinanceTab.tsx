import React, { useMemo, useState } from 'react';
import {
  Banknote,
  BookOpen,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Loader2,
  Percent,
  Search,
  Sparkles,
  TrendingUp,
  Wallet,
  XCircle,
} from 'lucide-react';
import type { AdminOverviewPayload, AdminPaymentRecord } from '../lib/supabase';
import {
  buildAdminFinanceReport,
  filterAdminFinanceRows,
  formatFinanceStatusLabel,
  type FinanceSourceFilter,
} from '../utils/adminFinance';
import { formatZmw } from '../utils/tuition';

interface AdminFinanceTabProps {
  overview: AdminOverviewPayload;
  actingPayoutId: string | null;
  actingPaymentId?: string | null;
  onMarkPaidOut: (ledgerId: string, nextStatus: 'paid_out' | 'ready_for_payout') => void;
  onPaymentDecision?: (
    payment: AdminPaymentRecord,
    decision: 'approve' | 'reject' | 'refund' | 'cancel' | 'chargeback',
    auditNote?: string
  ) => void;
}

const SOURCE_FILTERS: Array<{ id: FinanceSourceFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'tuition', label: 'Tuition Bookings' },
  { id: 'short_courses', label: 'Short Courses' },
  { id: 'paid_materials', label: 'Paid Materials' },
  { id: 'subscriptions', label: 'Subscriptions' },
];

export function AdminFinanceTab({
  overview,
  actingPayoutId,
  actingPaymentId,
  onMarkPaidOut,
  onPaymentDecision,
}: AdminFinanceTabProps) {
  const [sourceFilter, setSourceFilter] = useState<FinanceSourceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [auditNotesById, setAuditNotesById] = useState<Record<string, string>>({});

  const paymentsList = overview.payments ?? [];
  const pendingPayments = useMemo(
    () =>
      paymentsList.filter((p) => {
        const st = String(p.status || 'pending').toLowerCase();
        const vst = String(p.verification_status || '').toLowerCase();
        return (
          (st === 'pending' || vst === 'pending_verification') &&
          st !== 'approved' &&
          st !== 'completed' &&
          st !== 'rejected' &&
          st !== 'refunded' &&
          st !== 'cancelled' &&
          st !== 'chargeback' &&
          vst !== 'verified' &&
          vst !== 'rejected' &&
          vst !== 'refunded' &&
          vst !== 'cancelled' &&
          vst !== 'chargeback'
        );
      }),
    [paymentsList]
  );

  const report = useMemo(
    () =>
      buildAdminFinanceReport({
        adminTransactions: overview.finance?.adminTransactions ?? [],
        commissionLedger: overview.finance?.commissionLedger ?? [],
        bookings: overview.finance?.bookings ?? [],
        enrollments: overview.finance?.enrollments ?? [],
        shortCourses: overview.finance?.shortCourses ?? [],
        profiles: overview.profiles ?? [],
        payments: overview.payments ?? [],
      }),
    [overview]
  );

  const filteredRows = useMemo(
    () => filterAdminFinanceRows(report.rows, sourceFilter, searchQuery),
    [report.rows, sourceFilter, searchQuery]
  );

  const { summary } = report;

  return (
    <div className="space-y-6" data-testid="admin-finance-tab">
      {/* 0. General Payment Verification Queue */}
      <section
        aria-label="General Payment Verification Requests Queue"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
        data-testid="admin-payments-queue"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Payment Verification Requests ({pendingPayments.length} pending)
            </h3>
          </div>
          <p className="text-xs text-slate-600">
            Review submitted ZMW amounts, payment categories, purposes, and mandatory Reference / SMS codes before approving or rejecting.
          </p>
        </div>

        {paymentsList.length === 0 ? (
          <p className="px-5 py-6 text-xs text-slate-500">
            No payment verification requests recorded yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {paymentsList.slice(0, 40).map((payment) => {
              const statusLower = String(payment.status || 'pending').toLowerCase();
              const verLower = String(payment.verification_status || '').toLowerCase();
              const isRevoked =
                statusLower === 'refunded' ||
                statusLower === 'cancelled' ||
                statusLower === 'chargeback' ||
                verLower === 'refunded' ||
                verLower === 'cancelled' ||
                verLower === 'chargeback';
              const isRejected = !isRevoked && (statusLower === 'rejected' || verLower === 'rejected');
              const isVerified =
                !isRevoked &&
                !isRejected &&
                (statusLower === 'approved' ||
                  statusLower === 'completed' ||
                  verLower === 'verified');
              const isPending = !isVerified && !isRejected && !isRevoked;
              const busy = actingPaymentId === payment.id;

              const payerLabel = payment.payer
                ? `${payment.payer.full_name || payment.payer.username} (@${payment.payer.username})`
                : `User ${String(payment.user_id || '').slice(0, 8)}`;

              const planText = typeof payment.plan === 'string' ? payment.plan : '';
              const rawCat = String(payment.payment_category || '').trim().toLowerCase();
              const isTuitionPayment =
                rawCat === 'tuition' ||
                planText === 'tuition_booking' ||
                planText.startsWith('tuition_booking:');
              const fallbackPurpose = isTuitionPayment
                ? `Tuition Booking (${planText.startsWith('tuition_booking:') ? planText.slice('tuition_booking:'.length).slice(0, 8) + '…' : 'session'})`
                : planText.startsWith('short_course:')
                  ? `Short Course (${planText.slice('short_course:'.length).slice(0, 8)}…)`
                  : planText.startsWith('paid_material:') || planText.startsWith('paper:')
                    ? `Paid Material (${(planText.startsWith('paid_material:') ? planText.slice('paid_material:'.length) : planText.slice('paper:'.length)).slice(0, 8)}…)`
                    : planText === 'tier_2' || planText === 'tier_1' || planText === 'monthly'
                      ? 'Monthly Subscription (ZMW 30/mo)'
                      : 'General Payment Request';
              const purposeText = payment.payment_purpose?.trim() || fallbackPurpose;
              const categoryText = isTuitionPayment
                ? 'ZMW Tuition'
                : (
                    payment.payment_category ||
                    (planText.startsWith('short_course:')
                      ? 'short_course'
                      : planText.startsWith('paid_material:') || planText.startsWith('paper:')
                        ? 'paid_material'
                        : planText
                          ? 'subscription'
                          : 'general')
                  ).replace(/_/g, ' ');
              const refText =
                payment.reference_code?.trim() || payment.payment_reference?.trim() || null;

              const linkedTargetLabel =
                payment.target_label?.trim() ||
                payment.target_title?.trim() ||
                (payment.metadata &&
                typeof payment.metadata.target_title === 'string' &&
                payment.metadata.target_title.trim()
                  ? payment.metadata.target_title.trim()
                  : '') ||
                purposeText;

              return (
                <div
                  key={payment.id}
                  className={`px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 ${
                    isPending ? 'bg-amber-50/40' : ''
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm text-slate-900">{payerLabel}</span>
                      <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {formatZmw(payment.amount_zmw)}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          isTuitionPayment
                            ? 'bg-blue-50 text-[#1E3A5F] border border-blue-200'
                            : 'bg-slate-100 capitalize text-slate-700'
                        }`}
                      >
                        {categoryText}
                      </span>
                      {refText ? (
                        <span className="font-mono text-xs font-semibold text-[#1E3A5F] bg-[#1E3A5F]/5 rounded px-2 py-0.5">
                          Ref: {refText}
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded px-2 py-0.5">
                          Missing Ref Code
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          isVerified
                            ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                            : isRejected || isRevoked
                              ? 'bg-red-50 border border-red-200 text-red-700'
                              : 'bg-amber-100 border border-amber-300 text-amber-900'
                        }`}
                      >
                        {isPending && <Clock className="h-3 w-3" aria-hidden="true" />}
                        <span className="capitalize">
                          {isRevoked
                            ? statusLower || verLower
                            : isVerified
                              ? 'Verified'
                              : isRejected
                                ? 'Rejected'
                                : 'Pending Verification'}
                        </span>
                      </span>
                    </div>
                    <p className="text-xs font-medium text-slate-800">
                      Linked Target:{' '}
                      <span className="font-semibold text-[#1E3A5F]">{linkedTargetLabel}</span>
                      {isTuitionPayment && (
                        <span className="ml-2 text-[11px] text-[#1E3A5F]">
                          (Verifying unlocks only this tuition booking)
                        </span>
                      )}
                    </p>
                    {purposeText !== linkedTargetLabel && (
                      <p className="text-xs text-slate-600">
                        Purpose: <span>{purposeText}</span>
                      </p>
                    )}
                    <p className="text-xs text-slate-500">
                      {payment.payer?.email ? `${payment.payer.email} · ` : ''}
                      {payment.payer_phone ? `Phone: ${payment.payer_phone} · ` : ''}
                      {payment.created_at
                        ? `Submitted ${new Date(payment.created_at).toLocaleString()}`
                        : ''}
                    </p>
                    {(payment.admin_notes ||
                      payment.rejection_reason ||
                      (payment.metadata &&
                        typeof payment.metadata.admin_audit_note === 'string' &&
                        payment.metadata.admin_audit_note)) && (
                      <p className="text-xs text-slate-700 bg-slate-100 rounded px-2.5 py-1">
                        Audit Note:{' '}
                        {payment.admin_notes ||
                          payment.rejection_reason ||
                          String(payment.metadata?.admin_audit_note)}
                        {payment.reviewed_by ? ` (by ${payment.reviewed_by})` : ''}
                      </p>
                    )}
                  </div>

                  {isPending && onPaymentDecision && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={auditNotesById[payment.id] ?? ''}
                        onChange={(e) =>
                          setAuditNotesById((prev) => ({
                            ...prev,
                            [payment.id]: e.target.value,
                          }))
                        }
                        placeholder="Optional audit note…"
                        aria-label={`Audit note for payment ${refText || payment.id}`}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none w-full sm:w-44"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onPaymentDecision(payment, 'reject', auditNotesById[payment.id])
                        }
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 whitespace-nowrap"
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reject</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onPaymentDecision(payment, 'approve', auditNotesById[payment.id])
                        }
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Approve &amp; Verify</span>
                      </button>
                    </div>
                  )}

                  {isVerified && onPaymentDecision && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={auditNotesById[payment.id] ?? ''}
                        onChange={(e) =>
                          setAuditNotesById((prev) => ({
                            ...prev,
                            [payment.id]: e.target.value,
                          }))
                        }
                        placeholder="Revocation / refund reason…"
                        aria-label={`Revocation audit note for payment ${refText || payment.id}`}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none w-full sm:w-44"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onPaymentDecision(payment, 'refund', auditNotesById[payment.id])
                        }
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 whitespace-nowrap"
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Refund &amp; Revoke</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 1. Top Summary Cards (All in ZMW) */}
      <section aria-label="Platform financial summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium uppercase tracking-wider">
              Net App Revenue
            </span>
            <TrendingUp className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          </div>
          <p
            data-testid="finance-net-revenue"
            className="mt-2 font-display text-2xl font-semibold text-emerald-700 tabular-nums"
          >
            {formatZmw(summary.totalAppNetRevenueZmw)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Total money app is making across streams
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium uppercase tracking-wider">
              Gross Volume Processed
            </span>
            <Banknote className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
          </div>
          <p
            data-testid="finance-gross-volume"
            className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums"
          >
            {formatZmw(summary.totalGrossVolumeZmw)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Across {report.rows.length}{' '}
            {report.rows.length === 1 ? 'transaction' : 'transactions'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium uppercase tracking-wider">
              Commissions Earned
            </span>
            <Percent className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
          </div>
          <p
            data-testid="finance-commissions-earned"
            className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums"
          >
            {formatZmw(summary.totalCommissionsEarnedZmw)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            30% platform cut on tuition &amp; lecturer courses
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium uppercase tracking-wider">
              Creator Payouts
            </span>
            <Wallet className="h-4 w-4 text-slate-500" aria-hidden="true" />
          </div>
          <p
            data-testid="finance-creator-payouts"
            className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums"
          >
            {formatZmw(summary.totalCreatorPayoutsZmw)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Total lecturer &amp; course creator share
          </p>
        </div>
      </section>

      {/* 2. Revenue Breakdown by Stream */}
      <section aria-label="Revenue breakdown by stream" className="bg-white border border-slate-200 rounded-xl p-5">
        <h3 className="font-display text-sm font-semibold text-slate-900">
          Revenue Breakdown by Stream
        </h3>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="rounded-lg border border-slate-200 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                Tuition Sessions (30% commission)
              </span>
              <BookOpen className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-lg font-semibold text-slate-900 tabular-nums">
              {formatZmw(summary.tuitionSessions.appEarningsZmw)}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              Gross {formatZmw(summary.tuitionSessions.grossZmw)} · {summary.tuitionSessions.count}{' '}
              {summary.tuitionSessions.count === 1 ? 'session' : 'sessions'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                Kuzipa AI Short Courses (ZMW 25–100)
              </span>
              <Sparkles className="h-3.5 w-3.5 text-[#1E3A5F] shrink-0" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-lg font-semibold text-slate-900 tabular-nums">
              {formatZmw(summary.kuzipaShortCourses.appEarningsZmw)}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              100% platform · {summary.kuzipaShortCourses.count}{' '}
              {summary.kuzipaShortCourses.count === 1 ? 'enrollment' : 'enrollments'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                Lecturer-Led Short Courses (30% commission)
              </span>
              <Percent className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-lg font-semibold text-slate-900 tabular-nums">
              {formatZmw(summary.lecturerShortCourses.appEarningsZmw)}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              Gross {formatZmw(summary.lecturerShortCourses.grossZmw)} · Creator{' '}
              {formatZmw(summary.lecturerShortCourses.creatorPayoutZmw)}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                Paid Files &amp; Materials
              </span>
              <FileText className="h-3.5 w-3.5 text-indigo-700 shrink-0" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-lg font-semibold text-slate-900 tabular-nums">
              {formatZmw(summary.paidMaterials.appEarningsZmw)}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              Gross {formatZmw(summary.paidMaterials.grossZmw)} · {summary.paidMaterials.count}{' '}
              {summary.paidMaterials.count === 1 ? 'unlock' : 'unlocks'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                Subscriptions (ZMW 30/mo)
              </span>
              <CreditCard className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-lg font-semibold text-slate-900 tabular-nums">
              {formatZmw(summary.subscriptions.appEarningsZmw)}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              {summary.subscriptions.count} active{' '}
              {summary.subscriptions.count === 1 ? 'subscriber' : 'subscribers'}
            </p>
          </div>
        </div>
      </section>

      {/* 3. Full Transactions & Commission Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 sm:px-6 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter transactions by source">
            {SOURCE_FILTERS.map((filter) => (
              <button
                key={filter.id}
                type="button"
                onClick={() => setSourceFilter(filter.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sourceFilter === filter.id
                    ? 'bg-[#1E3A5F] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {filter.label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student, lecturer, or course…"
              aria-label="Search financial transactions"
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">Date</th>
                <th className="px-4 py-3 whitespace-nowrap">Type</th>
                <th className="px-4 py-3 whitespace-nowrap">Item / Course</th>
                <th className="px-4 py-3 whitespace-nowrap">Student / Payer</th>
                <th className="px-4 py-3 whitespace-nowrap">Lecturer / Instructor</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Gross (ZMW)</th>
                <th className="px-4 py-3 whitespace-nowrap">Commission % / Rate</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">App Earnings (ZMW)</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Creator Share (ZMW)</th>
                <th className="px-4 py-3 whitespace-nowrap">Status</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Payout Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-sm text-slate-500">
                    No financial transactions match the current filter.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const busy = Boolean(
                    row.commissionLedgerId && actingPayoutId === row.commissionLedgerId
                  );
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 text-slate-600 tabular-nums whitespace-nowrap">
                        {row.createdAt ? new Date(row.createdAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">
                        {row.typeLabel}
                      </td>
                      <td className="px-4 py-3 text-slate-900 max-w-[200px] truncate" title={row.itemTitle}>
                        {row.itemTitle}
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        {row.payerName}
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        {row.creatorName}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {formatZmw(row.grossAmountZmw)}
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        {row.commissionRateLabel}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium text-emerald-700 tabular-nums whitespace-nowrap">
                        {formatZmw(row.appNetEarningsZmw)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-800 tabular-nums whitespace-nowrap">
                        {formatZmw(row.creatorPayoutZmw)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium ${
                            row.status === 'paid_out' ||
                            row.status === 'completed' ||
                            row.status === 'active' ||
                            row.status === 'verified'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : row.status === 'ready_for_payout'
                              ? 'bg-blue-50 text-[#1E3A5F] border border-blue-200'
                              : 'bg-amber-50 text-amber-900 border border-amber-200'
                          }`}
                        >
                          {formatFinanceStatusLabel(row.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {row.canMarkPaidOut && row.commissionLedgerId ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onMarkPaidOut(row.commissionLedgerId!, 'paid_out')}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1E3A5F] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                          >
                            {busy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>{busy ? 'Updating…' : 'Mark Paid Out'}</span>
                          </button>
                        ) : row.status === 'paid_out' && row.commissionLedgerId ? (
                          <div className="inline-flex items-center gap-2">
                            <span className="text-xs text-emerald-700 font-medium">Disbursed</span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                onMarkPaidOut(row.commissionLedgerId!, 'ready_for_payout')
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                            >
                              {busy ? 'Updating…' : 'Mark Pending'}
                            </button>
                          </div>
                        ) : row.status === 'paid_out' ? (
                          <span className="text-xs text-emerald-700 font-medium">Disbursed</span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

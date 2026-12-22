import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { fetchActiveUserEntitlements, fetchMyPaymentRequests, fetchProfile } from '../lib/supabase';
import type { Profile } from '../utils/academic';
import type { UserEntitlement } from '../utils/entitlements';
import {
  computeSubscriptionState,
  type GeneralPaymentRequest,
} from '../utils/subscription';
import { GeneralPaymentRequestForm } from './GeneralPaymentRequestForm';

interface PaymentsViewProps {
  profile: Profile;
  entitlements?: ReadonlyArray<UserEntitlement> | null;
  onEntitlementsRefreshed?: (next: UserEntitlement[] | null) => void;
  onProfileRefreshed?: (updated: Profile) => void;
}

export function PaymentsView({
  profile,
  entitlements,
  onEntitlementsRefreshed,
  onProfileRefreshed,
}: PaymentsViewProps) {
  const [requests, setRequests] = useState<GeneralPaymentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [pendingNotice, setPendingNotice] = useState<string | null>(null);

  const subState = computeSubscriptionState(profile, Date.now(), entitlements);

  const loadRequests = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const list = await fetchMyPaymentRequests();
      setRequests(list);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load payment request history.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRequests();
  }, [profile.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePaymentUpdated = () => {
      void loadRequests();
    };
    window.addEventListener('myscholar:payment-updated', handlePaymentUpdated);
    window.addEventListener('myscholar:entitlement-unlocked', handlePaymentUpdated);
    return () => {
      window.removeEventListener('myscholar:payment-updated', handlePaymentUpdated);
      window.removeEventListener('myscholar:entitlement-unlocked', handlePaymentUpdated);
    };
  }, [profile.id]);

  const handleRefreshAccess = async () => {
    setRefreshingStatus(true);
    try {
      const [, updated, nextEntitlements] = await Promise.all([
        loadRequests(),
        fetchProfile(profile.id),
        fetchActiveUserEntitlements(profile.id),
      ]);
      if (updated) {
        onProfileRefreshed?.(updated);
      }
      onEntitlementsRefreshed?.(nextEntitlements);
    } catch {
      // ignore transient errors during refresh
    } finally {
      setRefreshingStatus(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="payments-checkout-view">
      {/* Header Summary */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-900">
              Payments &amp; Manual Verification
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Submit any ZMW payment for subscriptions, short courses, exam unlocks, or general requests. Admin reviews and activates access once verified.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800">
            {subState.detailLabel}
          </span>
          <button
            type="button"
            disabled={refreshingStatus}
            onClick={handleRefreshAccess}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshingStatus ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh Status</span>
          </button>
        </div>
      </section>

      {pendingNotice && (
        <div
          role="status"
          data-testid="renewal-pending-banner"
          className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-950"
        >
          <Clock className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
          <span>{pendingNotice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-6 items-start">
        {/* New Payment Request Form */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Submit Payment Verification Request
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Enter the ZMW amount paid, category, purpose, and your Airtel Money Reference / SMS Code (required). Monthly ZMW 30 covers standard hubs; short courses &amp; paid materials are unlocked separately.
            </p>
          </div>

          <GeneralPaymentRequestForm
            defaultAmountZmw={30}
            defaultCategory="subscription"
            defaultPurpose="MyScholar Monthly Subscription"
            planHint="subscription"
            defaultPhone={profile.phone_number}
            idPrefix="checkout-tab"
            onSubmitted={(created) => {
              setRequests((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
              setPendingNotice(
                `Pending Manual Verification — Ref ${created.reference_code ?? created.payment_reference ?? 'submitted'}. Access unlocks automatically once approved.`
              );
            }}
          />
        </section>

        {/* User Request History */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-slate-900">
              My Payment Requests
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {requests.length} {requests.length === 1 ? 'request' : 'requests'}
            </span>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="m-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {loading ? (
            <div className="p-8 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading payment requests…</span>
            </div>
          ) : requests.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No payment verification requests submitted yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {requests.map((reqItem) => {
                const verStatus = String(
                  reqItem.verification_status || reqItem.status || 'pending_verification'
                ).toLowerCase();
                const payStatus = String(reqItem.status || '').toLowerCase();
                const isRevoked =
                  payStatus === 'refunded' ||
                  payStatus === 'cancelled' ||
                  payStatus === 'chargeback' ||
                  verStatus === 'refunded' ||
                  verStatus === 'cancelled' ||
                  verStatus === 'chargeback';
                const isRejected = !isRevoked && (verStatus === 'rejected' || payStatus === 'rejected');
                const isVerified =
                  !isRevoked &&
                  !isRejected &&
                  (verStatus === 'verified' ||
                    verStatus === 'approved' ||
                    verStatus === 'completed' ||
                    payStatus === 'approved' ||
                    payStatus === 'completed');
                const refDisplay = reqItem.reference_code ?? reqItem.payment_reference;

                return (
                  <div key={reqItem.id} className="p-4 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        ZMW {Number(reqItem.amount_zmw).toFixed(2)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                          isVerified
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : isRejected || isRevoked
                              ? 'border-red-200 bg-red-50 text-red-700'
                              : 'border-amber-300 bg-amber-50 text-amber-900'
                        }`}
                      >
                        {isVerified ? (
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ) : isRejected || isRevoked ? (
                          <XCircle className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Clock className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span className="capitalize">
                          {isRevoked
                            ? payStatus || verStatus
                            : isVerified
                              ? 'Verified'
                              : isRejected
                                ? 'Rejected'
                                : 'Pending Admin Verification'}
                        </span>
                      </span>
                    </div>

                    <p className="text-sm font-medium text-slate-800">
                      {reqItem.payment_purpose || reqItem.plan || 'General Payment'}
                    </p>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 capitalize text-slate-700">
                        {String(reqItem.payment_category || 'general').replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono font-medium text-[#1E3A5F] bg-[#1E3A5F]/5 rounded px-1.5 py-0.5">
                        Ref: {refDisplay || 'Not recorded'}
                      </span>
                      {reqItem.created_at && (
                        <span>{new Date(reqItem.created_at).toLocaleString()}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

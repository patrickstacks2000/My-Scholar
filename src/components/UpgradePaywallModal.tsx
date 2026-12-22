import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Lock,
  LogOut,
  RefreshCw,
  X,
} from 'lucide-react';
import { fetchActiveUserEntitlements, fetchProfile } from '../lib/supabase';
import type { Profile } from '../utils/academic';
import type { UserEntitlement } from '../utils/entitlements';
import {
  computeSubscriptionState,
  formatPendingVerificationReceipt,
  getPlanOption,
  SUBSCRIPTION_PLANS,
  WHATSAPP_PAYMENT_SUPPORT_NUMBER,
  type SubscriptionPlanId,
} from '../utils/subscription';
import { GeneralPaymentRequestForm } from './GeneralPaymentRequestForm';

interface UpgradePaywallModalProps {
  open: boolean;
  forced: boolean;
  profile: Profile;
  entitlements?: ReadonlyArray<UserEntitlement> | null;
  defaultPlan?: SubscriptionPlanId;
  onClose: () => void;
  onPaymentSubmitted: (paymentReference: string) => void;
  onUpgraded: (
    updatedProfile: Profile,
    planId: SubscriptionPlanId,
    nextEntitlements?: UserEntitlement[] | null
  ) => void;
  onSignOut: () => void;
}

export function UpgradePaywallModal({
  open,
  forced,
  profile,
  entitlements,
  defaultPlan = 'tier_2',
  onClose,
  onPaymentSubmitted,
  onUpgraded,
  onSignOut,
}: UpgradePaywallModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanId>(defaultPlan);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [submittedInfo, setSubmittedInfo] = useState<{
    amountZmw: number;
    purpose: string;
    referenceCode: string | null;
  } | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedPlan(defaultPlan);
    setSubmittedInfo(null);
    setStatusNote(null);
    setErrorMessage(null);
  }, [open, defaultPlan]);

  useEffect(() => {
    if (!open || forced) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, forced, onClose]);

  if (!open) return null;

  const activePlan = getPlanOption(selectedPlan);
  const subState = computeSubscriptionState(profile, Date.now(), entitlements);

  const handleCheckVerificationStatus = async () => {
    setCheckingStatus(true);
    setErrorMessage(null);
    setStatusNote(null);
    try {
      const [refreshed, nextEntitlements] = await Promise.all([
        fetchProfile(profile.id),
        fetchActiveUserEntitlements(profile.id),
      ]);
      const targetProfile = refreshed ?? profile;
      const nextState = computeSubscriptionState(targetProfile, Date.now(), nextEntitlements);
      if (!nextState.isAccessExpired) {
        onUpgraded(targetProfile, selectedPlan, nextEntitlements);
        return;
      }
      setStatusNote(
        `Your payment request is still Pending Admin Verification. WhatsApp support: ${WHATSAPP_PAYMENT_SUPPORT_NUMBER}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to check verification status right now.'
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/65"
      onClick={(e) => {
        if (!forced && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl">
        {/* Modal Header */}
        <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {forced && (
                <Lock className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
              )}
              <h2
                id="upgrade-modal-title"
                className="font-display text-lg sm:text-xl font-semibold text-slate-900"
              >
                {forced
                  ? subState.isRevoked
                    ? 'Subscription Revoked — Renew to Restore Access'
                    : subState.hasExpiredSubscription
                      ? 'Subscription Expired — Renew to Continue'
                      : 'Your 7-Day Free Trial Has Ended'
                  : 'MyScholar Monthly Subscription'}
              </h2>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {forced
                ? 'Submit a payment verification request below to renew standard hub access. Any short courses, paid materials, or tuition you already purchased remain unlocked.'
                : 'Submit your payment request for manual admin verification to activate 30 days of standard hub access.'}
            </p>
          </div>

          {forced ? (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              aria-label="Close upgrade modal"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {submittedInfo ? (
          <div className="p-6 space-y-5">
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              <Clock className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">Pending Admin Verification</p>
                <p className="text-xs sm:text-sm leading-relaxed">
                  {formatPendingVerificationReceipt(
                    submittedInfo.amountZmw,
                    submittedInfo.purpose,
                    submittedInfo.referenceCode
                  )}
                </p>
                <p className="text-xs text-amber-900/90">
                  Keep your confirmation message handy until your access activates.
                </p>
              </div>
            </div>

            {statusNote && (
              <p role="status" className="text-sm text-amber-800">
                {statusNote}
              </p>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setSubmittedInfo(null);
                  setStatusNote(null);
                  setErrorMessage(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Submit Another Request
              </button>
              <button
                type="button"
                disabled={checkingStatus}
                onClick={handleCheckVerificationStatus}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-4 w-4 ${checkingStatus ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh Access Status</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 space-y-6">
            {/* 1. Plan Summary */}
            <fieldset className="space-y-2.5">
              <legend className="text-sm font-medium text-slate-800">
                1. Subscription Plan
              </legend>
              <div className="grid grid-cols-1 gap-4">
                {SUBSCRIPTION_PLANS.map((plan) => (
                  <div
                    key={plan.id}
                    className="flex flex-col justify-between text-left rounded-xl border border-[#1E3A5F] bg-[#1E3A5F]/[0.04] ring-1 ring-[#1E3A5F] p-5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-display text-base font-semibold text-slate-900">
                            {plan.name}
                          </span>
                          <p className="mt-0.5 text-xs font-medium text-[#1E3A5F]">
                            7-day free trial included for new accounts
                          </p>
                        </div>
                        <span
                          className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[#1E3A5F] bg-[#1E3A5F] text-white"
                          aria-hidden="true"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      </div>

                      <p className="mt-3 font-display text-2xl font-bold text-slate-900 tabular-nums">
                        {plan.billingLabel}
                      </p>

                      <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                        {plan.summary}
                      </p>
                    </div>

                    <ul className="mt-4 pt-3.5 border-t border-slate-200/80 space-y-2 text-xs text-slate-700">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check
                            className="h-3.5 w-3.5 text-[#1E3A5F] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </fieldset>

            {/* 2. General Payment Request Form */}
            <div className="space-y-2.5">
              <p className="text-sm font-medium text-slate-800">
                2. Submit Payment Verification Request
              </p>
              <GeneralPaymentRequestForm
                defaultAmountZmw={activePlan.priceZmw}
                defaultCategory="subscription"
                defaultPurpose="MyScholar Monthly Subscription (30 days)"
                planHint="tier_2"
                defaultPhone={profile.phone_number}
                submitLabel="Submit Payment Request"
                idPrefix="upgrade"
                onCancel={!forced ? onClose : undefined}
                onSubmitted={(req) => {
                  const refLabel = req.reference_code ?? req.payment_reference ?? 'Manual Verification';
                  setSubmittedInfo({
                    amountZmw: Number(req.amount_zmw),
                    purpose: req.payment_purpose || 'MyScholar Monthly Subscription',
                    referenceCode: req.reference_code ?? req.payment_reference ?? null,
                  });
                  onPaymentSubmitted(refLabel);
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  fetchProfile,
  upgradeSubscriptionViaPayment,
} from '../lib/supabase';
import type { Profile } from '../utils/academic';
import {
  computeSubscriptionState,
  ENABLED_PAYMENT_METHODS,
  formatPaymentSubmittedBanner,
  getPlanOption,
  normalizeZambianPhoneInput,
  SUBSCRIPTION_PLANS,
  validateUpgradePaymentInput,
  WHATSAPP_PAYMENT_SUPPORT_NUMBER,
  type PaymentMethodId,
  type SubscriptionPlanId,
} from '../utils/subscription';
import { MobileMoneyCheckoutSection } from './MobileMoneyCheckoutSection';

interface UpgradePaywallModalProps {
  open: boolean;
  forced: boolean;
  profile: Profile;
  defaultPlan?: SubscriptionPlanId;
  onClose: () => void;
  onPaymentSubmitted: (paymentReference: string) => void;
  onUpgraded: (updatedProfile: Profile, planId: SubscriptionPlanId) => void;
  onSignOut: () => void;
}

export function UpgradePaywallModal({
  open,
  forced,
  profile,
  defaultPlan = 'tier_2',
  onClose,
  onPaymentSubmitted,
  onUpgraded,
  onSignOut,
}: UpgradePaywallModalProps) {
  const defaultMethodId = ENABLED_PAYMENT_METHODS[0]?.id ?? 'airtel_money';
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanId>(defaultPlan);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>(defaultMethodId);
  const [payerPhone, setPayerPhone] = useState<string>(
    normalizeZambianPhoneInput(profile.phone_number)
  );
  const [paymentReference, setPaymentReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedPlan(defaultPlan);
    setPaymentMethod(ENABLED_PAYMENT_METHODS[0]?.id ?? 'airtel_money');
    setPayerPhone(normalizeZambianPhoneInput(profile.phone_number));
    setPaymentReference('');
    setSubmittedRef(null);
    setStatusNote(null);
    setErrorMessage(null);
  }, [open, defaultPlan, profile.phone_number]);

  useEffect(() => {
    if (!open || forced) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, forced, submitting, onClose]);

  if (!open) return null;

  const activePlan = getPlanOption(selectedPlan);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const validationError = validateUpgradePaymentInput({
      plan: selectedPlan,
      paymentMethod,
      payerPhone,
      paymentReference,
    });
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setStatusNote(null);
    try {
      const result = await upgradeSubscriptionViaPayment({
        userId: profile.id,
        plan: selectedPlan,
        paymentMethod,
        payerPhone,
        paymentReference,
      });
      setSubmittedRef(result.paymentReference);
      onPaymentSubmitted(result.paymentReference);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Payment could not be submitted. Please check your reference and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerificationStatus = async () => {
    setCheckingStatus(true);
    setErrorMessage(null);
    setStatusNote(null);
    try {
      const refreshed = await fetchProfile(profile.id);
      if (refreshed) {
        const nextState = computeSubscriptionState(refreshed);
        if (!nextState.isAccessExpired) {
          onUpgraded(refreshed, selectedPlan);
          return;
        }
      }
      setStatusNote(
        `Your payment (Ref: ${submittedRef ?? paymentReference}) is still awaiting verification. Need help? WhatsApp ${WHATSAPP_PAYMENT_SUPPORT_NUMBER}.`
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
        if (!forced && !submitting && e.target === e.currentTarget) {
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
                  ? 'Your 7-Day Free Trial Has Ended'
                  : 'MyScholar Monthly Subscription'}
              </h2>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {forced
                ? 'Pay ZMW 30/month via Airtel Money (Send Money) to restore full study access.'
                : 'Subscribe for ZMW 30/month via Airtel Money (Send Money) for 30 days of unlimited access.'}
            </p>
          </div>

          {forced ? (
            <button
              type="button"
              onClick={onSignOut}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              aria-label="Close upgrade modal"
              disabled={submitting}
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {submittedRef ? (
          <div className="p-6 space-y-5">
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950"
            >
              <CheckCircle2
                className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-semibold">
                  {formatPaymentSubmittedBanner(submittedRef)}
                </p>
                <p className="text-xs text-emerald-800">
                  Keep your Airtel Money confirmation SMS handy until access is activated.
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
                <AlertCircle
                  className="h-4 w-4 shrink-0 mt-0.5 text-red-600"
                  aria-hidden="true"
                />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setSubmittedRef(null);
                  setPaymentReference('');
                  setStatusNote(null);
                  setErrorMessage(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Submit Another Reference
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
          <form onSubmit={handleSubmit} noValidate className="p-6 space-y-6">
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
              >
                <AlertCircle
                  className="h-4 w-4 shrink-0 mt-0.5 text-red-600"
                  aria-hidden="true"
                />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Single Monthly Plan Card */}
            <fieldset className="space-y-2.5">
              <legend className="text-sm font-medium text-slate-800">
                1. Subscription Plan
              </legend>
              <div className="grid grid-cols-1 gap-4">
                {SUBSCRIPTION_PLANS.map((plan) => {
                  const isSelected = selectedPlan === plan.id;
                  return (
                    <div
                      key={plan.id}
                      className={`flex flex-col justify-between text-left rounded-xl border p-5 transition-colors ${
                        isSelected
                          ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.04] ring-1 ring-[#1E3A5F]'
                          : 'border-slate-200 bg-white'
                      }`}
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
                  );
                })}
              </div>
            </fieldset>

            {/* 2. Airtel Money Checkout Instructions & Inputs */}
            <div className="space-y-2.5">
              <p className="text-sm font-medium text-slate-800">
                2. Mobile Money Transfer &amp; Verification
              </p>
              <MobileMoneyCheckoutSection
                amountZmw={activePlan.priceZmw}
                purposeLabel="Unlimited Monthly Subscription"
                paymentMethod={paymentMethod}
                onSelectMethod={(next) => {
                  setPaymentMethod(next);
                  setErrorMessage(null);
                }}
                payerPhone={payerPhone}
                onChangePhone={setPayerPhone}
                paymentReference={paymentReference}
                onChangeReference={setPaymentReference}
                idPrefix="upgrade"
                disabled={submitting}
              />
            </div>

            {/* Footer Summary & Submit */}
            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-sm text-slate-600">
                Total due:{' '}
                <span className="font-display font-semibold text-slate-900 tabular-nums">
                  ZMW {activePlan.priceZmw}
                </span>{' '}
                <span className="text-xs text-slate-500">(30 days access once verified)</span>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                {!forced && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onClose}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] focus-visible:ring-offset-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Submitting Payment…</span>
                    </>
                  ) : (
                    <span>
                      Submit ZMW {activePlan.priceZmw} Payment
                    </span>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

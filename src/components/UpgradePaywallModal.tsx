import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CreditCard,
  Loader2,
  Lock,
  LogOut,
  Smartphone,
  X,
} from 'lucide-react';
import { upgradeSubscriptionViaPayment } from '../lib/supabase';
import type { Profile } from '../utils/academic';
import {
  getPlanOption,
  normalizeZambianPhoneInput,
  PAYMENT_METHODS,
  SUBSCRIPTION_PLANS,
  validateUpgradePaymentInput,
  type PaymentMethodId,
  type SubscriptionPlanId,
} from '../utils/subscription';

interface UpgradePaywallModalProps {
  open: boolean;
  forced: boolean;
  profile: Profile;
  defaultPlan?: SubscriptionPlanId;
  onClose: () => void;
  onUpgraded: (updatedProfile: Profile, planId: SubscriptionPlanId) => void;
  onSignOut: () => void;
}

export function UpgradePaywallModal({
  open,
  forced,
  profile,
  defaultPlan = 'tier_2',
  onClose,
  onUpgraded,
  onSignOut,
}: UpgradePaywallModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanId>(defaultPlan);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>('mtn_momo');
  const [payerPhone, setPayerPhone] = useState<string>(
    normalizeZambianPhoneInput(profile.phone_number)
  );
  const [paymentReference, setPaymentReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedPlan(defaultPlan);
    setPayerPhone(normalizeZambianPhoneInput(profile.phone_number));
    setPaymentReference('');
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
    });
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const { profile: updatedProfile } = await upgradeSubscriptionViaPayment({
        userId: profile.id,
        plan: selectedPlan,
        paymentMethod,
        payerPhone,
        paymentReference,
      });
      onUpgraded(updatedProfile, selectedPlan);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Payment could not be completed. Please try again.'
      );
    } finally {
      setSubmitting(false);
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
                  : 'Upgrade Your MyScholar Plan'}
              </h2>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {forced
                ? 'Choose Tier 1 or Tier 2 Pro and pay via Mobile Money or Card to continue studying.'
                : 'Select your monthly plan and activate instant 30-day access.'}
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

          {/* Side-by-Side Plan Cards */}
          <fieldset className="space-y-2.5">
            <legend className="text-sm font-medium text-slate-800">
              1. Select Monthly Plan
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {SUBSCRIPTION_PLANS.map((plan) => {
                const isSelected = selectedPlan === plan.id;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedPlan(plan.id);
                      setErrorMessage(null);
                    }}
                    className={`flex flex-col justify-between text-left rounded-xl border p-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                      isSelected
                        ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.04] ring-1 ring-[#1E3A5F]'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-display text-base font-semibold text-slate-900">
                          {plan.name}
                        </span>
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                            isSelected
                              ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                              : 'border-slate-300 bg-white text-transparent'
                          }`}
                          aria-hidden="true"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      </div>

                      <p className="mt-2 font-display text-2xl font-bold text-slate-900 tabular-nums">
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
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Payment Method Selector */}
          <fieldset className="space-y-2.5">
            <legend className="text-sm font-medium text-slate-800">
              2. Payment Method
            </legend>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {PAYMENT_METHODS.map((method) => {
                const isSelected = paymentMethod === method.id;
                const Icon = method.id === 'card' ? CreditCard : Smartphone;
                return (
                  <button
                    key={method.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setPaymentMethod(method.id);
                      setErrorMessage(null);
                    }}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                      isSelected
                        ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{method.label}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Phone & Optional Payment Reference */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="upgrade-payer-phone"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                {paymentMethod === 'card'
                  ? 'Billing Phone Number'
                  : 'Mobile Money Number'}
              </label>
              <input
                id="upgrade-payer-phone"
                type="tel"
                value={payerPhone}
                onChange={(e) => setPayerPhone(e.target.value)}
                placeholder="+260977123456"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
              <p className="mt-1 text-xs text-slate-500">
                {PAYMENT_METHODS.find((m) => m.id === paymentMethod)?.hint}
              </p>
            </div>

            <div>
              <label
                htmlFor="upgrade-payment-ref"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Payment Reference <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <input
                id="upgrade-payment-ref"
                type="text"
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g. MOMO-884210"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
              <p className="mt-1 text-xs text-slate-500">
                Optional transaction ID or receipt reference.
              </p>
            </div>
          </div>

          {/* Footer Summary & Submit */}
          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-sm text-slate-600">
              Total due today:{' '}
              <span className="font-display font-semibold text-slate-900 tabular-nums">
                ZMW {activePlan.priceZmw}
              </span>{' '}
              <span className="text-xs text-slate-500">(30 days access)</span>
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
                    <span>Activating {activePlan.shortTitle}…</span>
                  </>
                ) : (
                  <span>
                    Pay ZMW {activePlan.priceZmw} &amp; Activate {activePlan.shortTitle}
                  </span>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

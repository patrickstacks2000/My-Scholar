import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  MessageCircle,
  Smartphone,
} from 'lucide-react';
import {
  ensurePendingShortCourseEnrollment,
  submitGeneralPaymentRequest,
  supabase,
} from '../lib/supabase';
import {
  formatPendingVerificationReceipt,
  PAYMENT_CATEGORIES,
  PAYMENT_METHODS,
  validateGeneralPaymentRequest,
  WHATSAPP_PAYMENT_SUPPORT_NUMBER,
  type CheckoutContext,
  type GeneralPaymentRequest,
  type PaymentCategory,
} from '../utils/subscription';

interface GeneralPaymentRequestFormProps {
  checkoutContext?: CheckoutContext;
  defaultAmountZmw?: number;
  defaultCategory?: PaymentCategory;
  defaultPurpose?: string;
  planHint?: string;
  resourceIdHint?: string;
  resourceTypeHint?: string;
  courseIdHint?: string;
  enrollmentIdHint?: string;
  lecturerIdHint?: string;
  defaultPhone?: string | null;
  submitLabel?: string;
  idPrefix?: string;
  lockCategory?: boolean;
  onSubmitted?: (request: GeneralPaymentRequest) => void;
  onCancel?: () => void;
}

export function GeneralPaymentRequestForm({
  checkoutContext,
  defaultAmountZmw = 30,
  defaultCategory = 'general',
  defaultPurpose = '',
  planHint,
  resourceIdHint,
  resourceTypeHint,
  courseIdHint,
  enrollmentIdHint,
  lecturerIdHint,
  defaultPhone,
  submitLabel = 'Submit Payment Request',
  idPrefix = 'general-pay',
  lockCategory = false,
  onSubmitted,
  onCancel,
}: GeneralPaymentRequestFormProps) {
  const airtel = PAYMENT_METHODS.airtel_money;
  const isContextLocked = Boolean(checkoutContext);
  const resolvedDefaultAmount = checkoutContext ? checkoutContext.amount_zmw : defaultAmountZmw;
  const resolvedDefaultCategory: PaymentCategory = checkoutContext
    ? checkoutContext.payment_type
    : defaultCategory;
  const resolvedDefaultPurpose = checkoutContext ? checkoutContext.title : defaultPurpose;

  const [amountInput, setAmountInput] = useState<string>(
    resolvedDefaultAmount > 0 ? String(resolvedDefaultAmount) : '30'
  );
  const [paymentCategory, setPaymentCategory] = useState<PaymentCategory>(resolvedDefaultCategory);
  const [paymentPurpose, setPaymentPurpose] = useState<string>(resolvedDefaultPurpose);
  const [referenceCode, setReferenceCode] = useState<string>('');
  const [payerPhone, setPayerPhone] = useState<string>(defaultPhone ?? '');
  const [copiedNumber, setCopiedNumber] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<GeneralPaymentRequest | null>(null);

  useEffect(() => {
    setAmountInput(resolvedDefaultAmount > 0 ? String(resolvedDefaultAmount) : '30');
  }, [resolvedDefaultAmount]);

  useEffect(() => {
    setPaymentCategory(resolvedDefaultCategory);
  }, [resolvedDefaultCategory]);

  useEffect(() => {
    setPaymentPurpose(resolvedDefaultPurpose);
  }, [resolvedDefaultPurpose]);

  const handleCopyNumber = async () => {
    try {
      await navigator.clipboard.writeText(airtel.number);
      setCopiedNumber(true);
      window.setTimeout(() => setCopiedNumber(false), 2000);
    } catch {
      setCopiedNumber(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedRef = referenceCode.trim();
    const effectiveAmount = checkoutContext ? checkoutContext.amount_zmw : Number(amountInput);
    const effectiveCategory: PaymentCategory = checkoutContext
      ? checkoutContext.payment_type
      : paymentCategory;
    const effectivePurpose = checkoutContext ? checkoutContext.title : paymentPurpose;

    const validationErr = validateGeneralPaymentRequest({
      amountZmw: effectiveAmount,
      paymentPurpose: effectivePurpose,
      paymentCategory: effectiveCategory,
      referenceCode: trimmedRef,
    });
    if (validationErr) {
      setErrorMessage(validationErr);
      return;
    }

    const effectivePlan =
      effectiveCategory === 'short_course'
        ? 'short_course'
        : effectiveCategory === 'paid_material'
          ? 'paid_material'
          : checkoutContext?.plan ??
            planHint ??
            (effectiveCategory === 'subscription' ? 'subscription' : effectiveCategory);

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const targetCourseId = checkoutContext?.course_id ?? courseIdHint;
      let resolvedEnrollmentId = checkoutContext?.enrollment_id ?? enrollmentIdHint ?? undefined;

      if (effectiveCategory === 'short_course' && targetCourseId && !resolvedEnrollmentId) {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user?.id) {
          const pending = await ensurePendingShortCourseEnrollment({
            userId: user.id,
            courseId: targetCourseId,
            amountZmw: effectiveAmount,
          });
          if (pending?.id) {
            resolvedEnrollmentId = pending.id;
          }
        }
      }

      const request = await submitGeneralPaymentRequest({
        amountZmw: effectiveAmount,
        paymentPurpose: effectivePurpose,
        paymentCategory: effectiveCategory,
        paymentType: effectiveCategory,
        referenceCode: trimmedRef,
        plan: effectivePlan,
        resourceType: checkoutContext?.resource_type ?? resourceTypeHint,
        resourceId: checkoutContext?.resource_id ?? resourceIdHint,
        courseId: targetCourseId,
        enrollmentId: resolvedEnrollmentId,
        lecturerId: checkoutContext?.lecturer_id ?? lecturerIdHint,
        targetTitle: checkoutContext?.title ?? effectivePurpose,
        payerPhone: payerPhone.trim() || undefined,
      });
      setSubmittedRequest(request);
      onSubmitted?.(request);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to submit payment request right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedRequest) {
    const confirmedRef =
      submittedRequest.reference_code ?? submittedRequest.payment_reference ?? referenceCode.trim();
    return (
      <div className="space-y-4" data-testid={`${idPrefix}-pending-receipt`}>
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-2"
        >
          <div className="flex items-start gap-2.5">
            <Clock className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5">
              <p className="font-semibold">Pending Admin Verification</p>
              <p className="text-xs sm:text-sm leading-relaxed">
                {formatPendingVerificationReceipt(
                  Number(submittedRequest.amount_zmw),
                  submittedRequest.payment_purpose || paymentPurpose,
                  confirmedRef
                )}
              </p>
              {confirmedRef && (
                <p className="text-xs font-mono font-semibold text-amber-950">
                  Reference / SMS Code: {confirmedRef}
                </p>
              )}
              <p className="text-xs text-amber-900/90">
                WhatsApp confirmation support: {WHATSAPP_PAYMENT_SUPPORT_NUMBER}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={() => {
              setSubmittedRequest(null);
              setReferenceCode('');
              setErrorMessage(null);
            }}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Submit Another Request
          </button>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49]"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Done</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Airtel Money Send Money Instructions */}
      <div className="rounded-xl border border-slate-200 bg-[#F8F9FB] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Smartphone className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
            <span>Send Money via Airtel Money</span>
          </div>
          <span className="text-[11px] font-medium text-slate-500">Manual Admin Verification</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] text-slate-500 uppercase tracking-wide">Airtel Number</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums">{airtel.number}</p>
            </div>
            <button
              type="button"
              onClick={handleCopyNumber}
              aria-label="Copy Airtel Money number"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 shrink-0"
            >
              {copiedNumber ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500 uppercase tracking-wide">Account Name</p>
            <p className="font-medium text-slate-900">{airtel.accountName}</p>
          </div>
        </div>

        <p className="text-xs text-slate-600 flex items-center gap-1.5">
          <MessageCircle className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
          <span>
            Send any ZMW amount above, then log your request below. Support WhatsApp:{' '}
            <span className="font-mono font-medium text-slate-900">
              {WHATSAPP_PAYMENT_SUPPORT_NUMBER}
            </span>
          </span>
        </p>
      </div>

      {isContextLocked && checkoutContext && (
        <div
          data-testid={`${idPrefix}-locked-context`}
          className="rounded-lg border border-[#1E3A5F]/20 bg-[#1E3A5F]/5 px-3.5 py-2.5 text-xs text-[#1E3A5F]"
        >
          <span className="font-semibold">Locked checkout target:</span>{' '}
          <span>{checkoutContext.title}</span>
        </div>
      )}

      {/* General Payment Request Fields */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor={`${idPrefix}-amount`}
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Amount Paid (ZMW)
          </label>
          <input
            id={`${idPrefix}-amount`}
            type="number"
            min="0.01"
            step="0.01"
            required
            disabled={submitting || isContextLocked}
            readOnly={isContextLocked}
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder="e.g. 30"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
          />
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-category`}
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Payment Category
          </label>
          <select
            id={`${idPrefix}-category`}
            disabled={submitting || lockCategory || isContextLocked}
            value={paymentCategory}
            onChange={(e) => setPaymentCategory(e.target.value as PaymentCategory)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
          >
            {PAYMENT_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label
          htmlFor={`${idPrefix}-purpose`}
          className="block text-xs font-medium text-slate-700 mb-1.5"
        >
          What are you paying for? <span className="text-red-600">*</span>
        </label>
        <input
          id={`${idPrefix}-purpose`}
          type="text"
          required
          disabled={submitting || isContextLocked}
          readOnly={isContextLocked}
          value={paymentPurpose}
          onChange={(e) => setPaymentPurpose(e.target.value)}
          placeholder="e.g. MyScholar Monthly Subscription, FIN-101 Short Course, or Custom Support"
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor={`${idPrefix}-reference`}
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Reference / SMS Code (Required) <span className="text-red-600">*</span>
          </label>
          <input
            id={`${idPrefix}-reference`}
            type="text"
            required
            disabled={submitting}
            value={referenceCode}
            onChange={(e) => setReferenceCode(e.target.value)}
            placeholder="e.g. PP261219.1200.A12345"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Enter the Transaction ID or SMS confirmation code from Airtel Money.
          </p>
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-phone`}
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Sender Phone Number (Optional)
          </label>
          <input
            id={`${idPrefix}-phone`}
            type="tel"
            disabled={submitting}
            value={payerPhone}
            onChange={(e) => setPayerPhone(e.target.value)}
            placeholder="e.g. 0977123456"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
        </div>
      </div>

      <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200">
        {onCancel && (
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 whitespace-nowrap"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Submitting Request…</span>
            </>
          ) : (
            <span>{submitLabel}</span>
          )}
        </button>
      </div>
    </form>
  );
}

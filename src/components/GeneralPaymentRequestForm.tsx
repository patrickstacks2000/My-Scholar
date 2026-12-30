import React, { useEffect, useMemo, useState } from 'react';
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
  checkActiveEntitlementLedger,
  ensurePendingShortCourseEnrollment,
  fetchTypedCheckoutTargets,
  submitGeneralPaymentRequest,
  supabase,
  type TypedCheckoutCatalog,
  type TypedCheckoutTargetItem,
} from '../lib/supabase';
import {
  isStrictUuid,
  normalizeCheckoutItemType,
  resolveTypedCheckoutPayload,
  TYPED_CHECKOUT_OPTIONS,
  validateCheckoutPreInsertGuard,
  type CheckoutBillingMode,
  type TypedCheckoutItemType,
} from '../utils/paymentCheckout';
import {
  formatPendingVerificationReceipt,
  MONTHLY_SUBSCRIPTION_PRICE_ZMW,
  PAYMENT_METHODS,
  validateGeneralPaymentRequest,
  WHATSAPP_PAYMENT_SUPPORT_NUMBER,
  type CheckoutContext,
  type GeneralPaymentRequest,
  type PaymentCategory,
} from '../utils/subscription';
import { reportPaymentCorrelationError } from '../utils/telemetry';
import { getClientPlatform, isStoreNativePlatform } from '../lib/platform';
import { StoreNativeCheckoutPanel } from './StoreNativeCheckoutPanel';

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

function mapCategoryToTypedOption(category?: PaymentCategory | string | null): TypedCheckoutItemType {
  const normalized = normalizeCheckoutItemType(category);
  if (normalized) return normalized;
  if (category === 'paid_material') return 'paper';
  if (category === 'short_course') return 'short_course';
  return 'subscription';
}

function mapTypedOptionToCategory(itemType: TypedCheckoutItemType): PaymentCategory {
  if (itemType === 'paper') return 'paper';
  if (itemType === 'course') return 'course';
  if (itemType === 'short_course') return 'short_course';
  return 'subscription';
}

export function GeneralPaymentRequestForm({
  checkoutContext,
  defaultAmountZmw = MONTHLY_SUBSCRIPTION_PRICE_ZMW,
  defaultCategory = 'subscription',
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
  const resolvedDefaultPurpose = checkoutContext
    ? checkoutContext.title
    : defaultPurpose || 'MyScholar Monthly Subscription';

  const initialTypedOption = mapCategoryToTypedOption(resolvedDefaultCategory);
  const initialLockedUuid =
    checkoutContext?.course_id ??
    courseIdHint ??
    checkoutContext?.resource_id ??
    resourceIdHint ??
    '';

  const [selectedItemType, setSelectedItemType] = useState<TypedCheckoutItemType>(initialTypedOption);
  const [selectedTargetUuid, setSelectedTargetUuid] = useState<string>(initialLockedUuid);
  const [manualUuidInput, setManualUuidInput] = useState<string>('');
  const [useManualUuid, setUseManualUuid] = useState<boolean>(false);
  const [catalog, setCatalog] = useState<TypedCheckoutCatalog>({
    courses: [],
    shortCourses: [],
    papers: [],
  });
  const [loadingCatalog, setLoadingCatalog] = useState<boolean>(false);
  const [advanceRenewalConfirmed, setAdvanceRenewalConfirmed] = useState<boolean>(false);
  const [periods, setPeriods] = useState<number>(1);

  const [amountInput, setAmountInput] = useState<string>(
    resolvedDefaultAmount > 0 ? String(resolvedDefaultAmount) : String(MONTHLY_SUBSCRIPTION_PRICE_ZMW)
  );
  const [paymentPurpose, setPaymentPurpose] = useState<string>(resolvedDefaultPurpose);
  const [referenceCode, setReferenceCode] = useState<string>('');
  const [payerPhone, setPayerPhone] = useState<string>(defaultPhone ?? '');
  const [copiedNumber, setCopiedNumber] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<GeneralPaymentRequest | null>(null);

  useEffect(() => {
    setAmountInput(
      resolvedDefaultAmount > 0 ? String(resolvedDefaultAmount) : String(MONTHLY_SUBSCRIPTION_PRICE_ZMW)
    );
  }, [resolvedDefaultAmount]);

  useEffect(() => {
    setSelectedItemType(mapCategoryToTypedOption(resolvedDefaultCategory));
  }, [resolvedDefaultCategory]);

  useEffect(() => {
    setPaymentPurpose(resolvedDefaultPurpose);
  }, [resolvedDefaultPurpose]);

  useEffect(() => {
    if (isContextLocked) return;
    let active = true;
    setLoadingCatalog(true);
    fetchTypedCheckoutTargets()
      .then((res) => {
        if (!active) return;
        setCatalog(res);
      })
      .catch(() => {
        // Catalog stays empty and manual UUID fallback remains available
      })
      .finally(() => {
        if (active) setLoadingCatalog(false);
      });
    return () => {
      active = false;
    };
  }, [isContextLocked]);

  const currentTargetOptions = useMemo<TypedCheckoutTargetItem[]>(() => {
    if (selectedItemType === 'course') return catalog.courses;
    if (selectedItemType === 'short_course') return catalog.shortCourses;
    if (selectedItemType === 'paper') return catalog.papers;
    return [];
  }, [catalog, selectedItemType]);

  const effectiveTargetUuid = useMemo(() => {
    if (isContextLocked) {
      return (
        checkoutContext?.course_id ??
        courseIdHint ??
        checkoutContext?.resource_id ??
        resourceIdHint ??
        ''
      ).trim();
    }
    if (selectedItemType === 'subscription') return '';
    return (useManualUuid ? manualUuidInput : selectedTargetUuid).trim();
  }, [
    isContextLocked,
    checkoutContext,
    courseIdHint,
    resourceIdHint,
    selectedItemType,
    useManualUuid,
    manualUuidInput,
    selectedTargetUuid,
  ]);

  const effectiveBillingMode: CheckoutBillingMode = advanceRenewalConfirmed ? 'advance' : 'standard';
  const effectivePeriods = advanceRenewalConfirmed ? periods : 1;

  const handleItemTypeChange = (nextType: TypedCheckoutItemType) => {
    setSelectedItemType(nextType);
    setErrorMessage(null);
    setUseManualUuid(false);
    setManualUuidInput('');

    if (nextType === 'subscription') {
      setSelectedTargetUuid('');
      setPaymentPurpose('MyScholar Monthly Subscription');
      setAmountInput(String(MONTHLY_SUBSCRIPTION_PRICE_ZMW * (advanceRenewalConfirmed ? periods : 1)));
      return;
    }

    const list =
      nextType === 'course'
        ? catalog.courses
        : nextType === 'short_course'
          ? catalog.shortCourses
          : catalog.papers;
    const first = list[0];
    if (first) {
      setSelectedTargetUuid(first.id);
      setPaymentPurpose(first.title);
      setAmountInput(String(first.priceZmw));
    } else {
      setSelectedTargetUuid('');
      setUseManualUuid(true);
      const label =
        nextType === 'course'
          ? 'Course Enrollment'
          : nextType === 'short_course'
            ? 'Short Course Purchase'
            : 'Past Paper / Study Material Unlock';
      setPaymentPurpose(label);
    }
  };

  const handleTargetSelectionChange = (nextUuid: string) => {
    if (nextUuid === '__manual__') {
      setUseManualUuid(true);
      setSelectedTargetUuid('');
      return;
    }
    setUseManualUuid(false);
    setSelectedTargetUuid(nextUuid);
    const chosen = currentTargetOptions.find((item) => item.id === nextUuid);
    if (chosen) {
      setPaymentPurpose(chosen.title);
      setAmountInput(String(chosen.priceZmw));
    }
  };

  const handleToggleAdvanceRenewal = (checked: boolean) => {
    setAdvanceRenewalConfirmed(checked);
    const nextPeriods = checked ? periods : 1;
    if (!checked) {
      setPeriods(1);
    }
    if (!isContextLocked && selectedItemType === 'subscription') {
      setAmountInput(String(MONTHLY_SUBSCRIPTION_PRICE_ZMW * nextPeriods));
    }
  };

  const handlePeriodsChange = (nextPeriods: number) => {
    const safe = Number.isInteger(nextPeriods) && nextPeriods >= 1 && nextPeriods <= 12 ? nextPeriods : 1;
    setPeriods(safe);
    if (!isContextLocked && selectedItemType === 'subscription' && advanceRenewalConfirmed) {
      setAmountInput(String(MONTHLY_SUBSCRIPTION_PRICE_ZMW * safe));
    }
  };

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
    const activeItemType: TypedCheckoutItemType = isContextLocked
      ? mapCategoryToTypedOption(checkoutContext?.payment_type ?? resolvedDefaultCategory)
      : selectedItemType;

    const effectiveCategory: PaymentCategory = checkoutContext
      ? checkoutContext.payment_type
      : mapTypedOptionToCategory(activeItemType);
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

    const useTypedGuard =
      !isContextLocked ||
      activeItemType === 'subscription' ||
      activeItemType === 'course' ||
      activeItemType === 'short_course' ||
      activeItemType === 'paper';

    const resolvedCheckout = resolveTypedCheckoutPayload({
      itemType: activeItemType,
      targetUuid: effectiveTargetUuid,
      billingMode: effectiveBillingMode,
      advanceRenewalConfirmed,
      periods: effectivePeriods,
    });

    if (useTypedGuard && !resolvedCheckout.ok) {
      setErrorMessage(resolvedCheckout.error);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (useTypedGuard && resolvedCheckout.ok && user?.id) {
        const ledgerCheck = await checkActiveEntitlementLedger(
          user.id,
          resolvedCheckout.payload.item_key
        );
        const guard = validateCheckoutPreInsertGuard({
          itemType: activeItemType,
          targetUuid: effectiveTargetUuid,
          billingMode: effectiveBillingMode,
          advanceRenewalConfirmed,
          periods: effectivePeriods,
          hasActiveEntitlement: ledgerCheck.active,
          activeExpiresAt: ledgerCheck.expiresAt,
        });
        if (!guard.ok) {
          setErrorMessage(guard.error);
          setSubmitting(false);
          return;
        }
      }

      const targetShortCourseId =
        activeItemType === 'short_course' && isStrictUuid(effectiveTargetUuid)
          ? effectiveTargetUuid
          : checkoutContext?.course_id ?? courseIdHint ?? null;

      let resolvedEnrollmentId = checkoutContext?.enrollment_id ?? enrollmentIdHint ?? undefined;
      if (activeItemType === 'short_course' && targetShortCourseId && !resolvedEnrollmentId && user?.id) {
        const pending = await ensurePendingShortCourseEnrollment({
          userId: user.id,
          courseId: targetShortCourseId,
          amountZmw: effectiveAmount,
        });
        if (pending?.id) {
          resolvedEnrollmentId = pending.id;
        }
      }

      const payload = resolvedCheckout.ok ? resolvedCheckout.payload : null;
      const effectivePlan =
        payload?.item_type === 'short_course' && payload.short_course_id
          ? `short_course:${payload.short_course_id}`
          : payload?.item_type === 'paper' && payload.paper_id
            ? `paid_material:${payload.paper_id}`
            : payload?.item_type === 'course' && payload.course_id
              ? `course:${payload.course_id}`
              : checkoutContext?.plan ??
                planHint ??
                (effectiveCategory === 'subscription' ? 'subscription' : effectiveCategory);

      const request = await submitGeneralPaymentRequest({
        amountZmw: effectiveAmount,
        paymentPurpose: effectivePurpose,
        paymentCategory: effectiveCategory,
        paymentType: effectiveCategory,
        itemType: payload?.item_type,
        itemKey: payload?.item_key,
        billingMode: payload?.billing_mode ?? 'standard',
        periods: payload?.periods ?? 1,
        referenceCode: trimmedRef,
        plan: effectivePlan,
        resourceType:
          payload?.item_type === 'paper'
            ? checkoutContext?.resource_type ?? resourceTypeHint ?? 'paper'
            : checkoutContext?.resource_type ?? resourceTypeHint,
        resourceId: payload?.paper_id ?? checkoutContext?.resource_id ?? resourceIdHint ?? undefined,
        courseId: payload ? payload.course_id : targetShortCourseId,
        shortCourseId: payload ? payload.short_course_id : null,
        paperId: payload ? payload.paper_id : null,
        enrollmentId: resolvedEnrollmentId,
        lecturerId: checkoutContext?.lecturer_id ?? lecturerIdHint,
        targetTitle: checkoutContext?.title ?? effectivePurpose,
        payerPhone: payerPhone.trim() || undefined,
      });
      setSubmittedRequest(request);
      onSubmitted?.(request);
    } catch (err) {
      const fallbackItemKey =
        resolvedCheckout.ok
          ? resolvedCheckout.payload.item_key
          : effectiveTargetUuid
            ? `${activeItemType}:${effectiveTargetUuid}`
            : activeItemType === 'subscription'
              ? 'subscription:30d'
              : activeItemType;
      const correlatedMsg = reportPaymentCorrelationError(err, {
        itemKey: fallbackItemKey,
        route: '/payments/checkout',
        stage: 'submit_payment',
      });
      setErrorMessage(
        correlatedMsg || 'Unable to submit payment request right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // App Store / Google Play rules: digital unlocks inside native builds must use store IAP,
  // never external mobile-money checkout.
  const clientPlatform = getClientPlatform();
  if (isStoreNativePlatform(clientPlatform)) {
    const nativeItemKey = checkoutContext
      ? checkoutContext.course_id
        ? `short_course:${checkoutContext.course_id}`
        : checkoutContext.resource_id
          ? `paper:${checkoutContext.resource_id}`
          : `${checkoutContext.payment_type}`
      : 'subscription:30d';
    return (
      <StoreNativeCheckoutPanel
        platform={clientPlatform}
        itemKey={nativeItemKey}
        itemTitle={checkoutContext?.title || resolvedDefaultPurpose}
        amountZmw={resolvedDefaultAmount}
        onCancel={onCancel}
      />
    );
  }

  if (submittedRequest) {
    const confirmedRef =
      submittedRequest.reference_code ?? submittedRequest.payment_reference ?? referenceCode.trim();
    const receiptItemKey = submittedRequest.item_key || '—';
    const receiptItemType = submittedRequest.item_type || submittedRequest.payment_category || '—';
    const receiptCourseId = submittedRequest.course_id ?? null;
    const receiptShortCourseId = submittedRequest.short_course_id ?? null;
    const receiptPaperId = submittedRequest.paper_id ?? null;
    const receiptBillingMode = submittedRequest.billing_mode || 'standard';
    const receiptPeriods = submittedRequest.periods ?? 1;

    return (
      <div className="space-y-4" data-testid={`${idPrefix}-pending-receipt`}>
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <Clock className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-2 w-full">
              <p className="font-semibold">Pending Admin Verification</p>
              <p className="text-xs sm:text-sm leading-relaxed">
                {formatPendingVerificationReceipt(
                  Number(submittedRequest.amount_zmw),
                  submittedRequest.payment_purpose || paymentPurpose,
                  confirmedRef
                )}
              </p>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-amber-200 bg-white/80 p-2.5 text-xs">
                <div>
                  <dt className="text-amber-800/80">Receipt ID</dt>
                  <dd className="font-mono font-medium text-amber-950 break-all">
                    {submittedRequest.id}
                  </dd>
                </div>
                <div>
                  <dt className="text-amber-800/80">Status</dt>
                  <dd className="font-mono font-semibold uppercase text-amber-950">
                    {submittedRequest.status}
                  </dd>
                </div>
                <div>
                  <dt className="text-amber-800/80">Item Type / Key</dt>
                  <dd className="font-mono font-medium text-amber-950 break-all">
                    {receiptItemType} · {receiptItemKey}
                  </dd>
                </div>
                <div>
                  <dt className="text-amber-800/80">Billing Mode</dt>
                  <dd className="font-mono font-medium text-amber-950">
                    {receiptBillingMode} ({receiptPeriods} {receiptPeriods === 1 ? 'period' : 'periods'})
                  </dd>
                </div>
                {receiptCourseId && (
                  <div className="sm:col-span-2">
                    <dt className="text-amber-800/80">course_id</dt>
                    <dd className="font-mono font-medium text-amber-950 break-all">{receiptCourseId}</dd>
                  </div>
                )}
                {receiptShortCourseId && (
                  <div className="sm:col-span-2">
                    <dt className="text-amber-800/80">short_course_id</dt>
                    <dd className="font-mono font-medium text-amber-950 break-all">
                      {receiptShortCourseId}
                    </dd>
                  </div>
                )}
                {receiptPaperId && (
                  <div className="sm:col-span-2">
                    <dt className="text-amber-800/80">paper_id</dt>
                    <dd className="font-mono font-medium text-amber-950 break-all">{receiptPaperId}</dd>
                  </div>
                )}
              </dl>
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
          className="rounded-lg border border-[#1E3A5F]/20 bg-[#1E3A5F]/5 px-3.5 py-2.5 text-xs text-[#1E3A5F] space-y-0.5"
        >
          <div>
            <span className="font-semibold">Locked checkout target:</span>{' '}
            <span>{checkoutContext.title}</span>
          </div>
          {effectiveTargetUuid && (
            <div className="font-mono text-[11px] text-[#1E3A5F]/80">
              item_key: {selectedItemType}:{effectiveTargetUuid}
            </div>
          )}
        </div>
      )}

      {/* Typed Checkout Option & Amount */}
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
            Checkout Target Type
          </label>
          <select
            id={`${idPrefix}-category`}
            disabled={submitting || lockCategory || isContextLocked}
            value={selectedItemType}
            onChange={(e) => handleItemTypeChange(e.target.value as TypedCheckoutItemType)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
          >
            {TYPED_CHECKOUT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Typed UUID Target Selector when not context-locked and non-subscription */}
      {!isContextLocked && selectedItemType !== 'subscription' && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-target-select`}
              className="block text-xs font-medium text-slate-700"
            >
              Select{' '}
              {selectedItemType === 'course'
                ? 'Course'
                : selectedItemType === 'short_course'
                  ? 'Short Course'
                  : 'Past Paper / Material'}{' '}
              Target <span className="text-red-600">*</span>
            </label>
            {loadingCatalog && (
              <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Loading catalog…
              </span>
            )}
          </div>

          <select
            id={`${idPrefix}-target-select`}
            disabled={submitting}
            value={useManualUuid ? '__manual__' : selectedTargetUuid}
            onChange={(e) => handleTargetSelectionChange(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="">
              {currentTargetOptions.length > 0
                ? '— Choose an item (binds target UUID) —'
                : '— No catalog rows loaded; enter UUID below —'}
            </option>
            {currentTargetOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
                {item.subtitle ? ` (${item.subtitle})` : ''} — ZMW {item.priceZmw}
              </option>
            ))}
            <option value="__manual__">Enter Target UUID Manually…</option>
          </select>

          {useManualUuid && (
            <div>
              <label
                htmlFor={`${idPrefix}-manual-uuid`}
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                Target UUID ({selectedItemType === 'course'
                  ? 'course_id'
                  : selectedItemType === 'short_course'
                    ? 'short_course_id'
                    : 'paper_id'})
              </label>
              <input
                id={`${idPrefix}-manual-uuid`}
                type="text"
                disabled={submitting}
                value={manualUuidInput}
                onChange={(e) => setManualUuidInput(e.target.value)}
                placeholder="e.g. 550e8400-e29b-41d4-a716-446655440000"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>
          )}

          {isStrictUuid(effectiveTargetUuid) && (
            <p className="text-[11px] font-mono text-slate-600 break-all">
              Bound target: item_key={selectedItemType}:{effectiveTargetUuid}
            </p>
          )}
        </div>
      )}

      {!isContextLocked && selectedItemType === 'subscription' && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[11px] font-mono text-slate-700">
          item_key: subscription:30d · course_id: null · short_course_id: null · paper_id: null
        </div>
      )}

      {/* Explicit Advance Renewal Option */}
      <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-3 space-y-2">
        <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={advanceRenewalConfirmed}
            disabled={submitting}
            onChange={(e) => handleToggleAdvanceRenewal(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
          />
          <span>
            <span className="font-semibold">Advance Renewal (billing_mode: advance)</span>
            <span className="block text-[11px] text-slate-500 mt-0.5">
              Leave unchecked for standard checkout (blocks duplicate payment if you already have an active entitlement for this item). Check only to explicitly stack extra periods onto an active plan.
            </span>
          </span>
        </label>

        {advanceRenewalConfirmed && (
          <div className="pl-6 flex items-center gap-3">
            <label
              htmlFor={`${idPrefix}-periods`}
              className="text-xs font-medium text-slate-700"
            >
              Periods (30 days each):
            </label>
            <select
              id={`${idPrefix}-periods`}
              disabled={submitting}
              value={periods}
              onChange={(e) => handlePeriodsChange(Number(e.target.value))}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono text-slate-900"
            >
              {[1, 2, 3, 4, 6, 12].map((p) => (
                <option key={p} value={p}>
                  {p} {p === 1 ? 'period (30d)' : `periods (${p * 30}d)`}
                </option>
              ))}
            </select>
          </div>
        )}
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
          placeholder="e.g. MyScholar Monthly Subscription, FIN-101 Short Course"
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

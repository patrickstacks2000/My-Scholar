import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  MapPin,
  ShieldCheck,
  Smartphone,
  Video,
  X,
} from 'lucide-react';
import type { Profile } from '../utils/academic';
import {
  formatTeachingModeLabel,
  normalizeAvailabilityText,
  normalizeCoursesTaughtTags,
  normalizeTeachingMode,
} from '../utils/lecturerOnboarding';
import {
  DISABLED_PAYMENT_METHODS_NOTE,
  ENABLED_PAYMENT_METHODS,
  PAYMENT_METHODS,
} from '../utils/subscription';
import { formatZmw, type RankedLecturer, type SessionMode } from '../utils/tuition';
import {
  submitTuitionBookingRequest,
  type TuitionBookingExtended,
} from '../utils/tuitionApi';

interface BookTuitionModalProps {
  open: boolean;
  entry: RankedLecturer | null;
  studentProfile: Profile;
  onClose: () => void;
  onBooked: (booking: TuitionBookingExtended, topicNote: string) => void;
}

const HOUR_OPTIONS = [0.5, 1, 1.5, 2, 3, 4] as const;

function getDefaultDateTimeLocal(): string {
  const dt = new Date(Date.now() + 24 * 3_600_000);
  dt.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}`;
}

export function BookTuitionModal({
  open,
  entry,
  studentProfile,
  onClose,
  onBooked,
}: BookTuitionModalProps) {
  const [courseCode, setCourseCode] = useState('');
  const [customCourse, setCustomCourse] = useState('');
  const [topicNote, setTopicNote] = useState('');
  const [sessionDateTime, setSessionDateTime] = useState(getDefaultDateTimeLocal);
  const [hours, setHours] = useState<number>(1);
  const [sessionMode, setSessionMode] = useState<SessionMode>('online');
  const [makeOffer, setMakeOffer] = useState(false);
  const [offeredRateZmw, setOfferedRateZmw] = useState('');
  const [offerNote, setOfferNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<string>('airtel_money');
  const [payerPhone, setPayerPhone] = useState(studentProfile.phone_number ?? '');
  const [referenceCode, setReferenceCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const courseOptions = useMemo(() => {
    if (!entry) return [];
    const seen = new Set<string>();
    const options: Array<{ value: string; label: string }> = [];

    for (const c of entry.courses) {
      const code = c.course_code.trim();
      if (!code) continue;
      const key = code.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        options.push({
          value: code,
          label: c.course_title ? `${code} — ${c.course_title}` : code,
        });
      }
    }

    const taughtTags = normalizeCoursesTaughtTags(
      entry.lecturer.courses_taught ?? entry.lecturer.teachable_courses
    );
    for (const tag of taughtTags) {
      const key = tag.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        options.push({ value: tag, label: tag });
      }
    }

    return options;
  }, [entry]);

  const lecturerMode = normalizeTeachingMode(entry?.lecturer.teaching_mode ?? 'online');
  const allowsOnline = lecturerMode === 'online' || lecturerMode === 'both';
  const allowsInPerson = lecturerMode === 'in_person' || lecturerMode === 'both';

  useEffect(() => {
    if (!open || !entry) return;
    setCourseCode(courseOptions[0]?.value ?? '');
    setCustomCourse('');
    setTopicNote('');
    setSessionDateTime(getDefaultDateTimeLocal());
    setHours(1);
    const mode = normalizeTeachingMode(entry.lecturer.teaching_mode ?? 'online');
    setSessionMode(mode === 'in_person' ? 'in_person' : 'online');
    setPaymentMethod('airtel_money');
    setPayerPhone(studentProfile.phone_number ?? '');
    setReferenceCode('');
    setMakeOffer(false);
    setOfferedRateZmw('');
    setOfferNote('');
    setErrorMessage(null);
  }, [open, entry, courseOptions, studentProfile.phone_number]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, submitting, onClose]);

  if (!open || !entry) return null;

  const { lecturer } = entry;
  const lecturerName = lecturer.full_name || lecturer.username;
  const baseDurHours = Math.max(0.5, (entry.defaultDurationMins || 60) / 60);
  const listedHourlyRate =
    entry.sessionRateZmw > 0 ? Math.round((entry.sessionRateZmw / baseDurHours) * 100) / 100 : 0;
  const parsedOffer = offeredRateZmw.trim() !== '' ? Number(offeredRateZmw) : NaN;
  const effectiveHourlyRate =
    makeOffer && Number.isFinite(parsedOffer) ? Math.max(0, Math.min(500, parsedOffer)) : listedHourlyRate;
  const totalFeeZmw = Math.round(effectiveHourlyRate * hours * 100) / 100;
  const airtelConfig = PAYMENT_METHODS.airtel_money;

  const resolvedCourseCode =
    courseCode === '__other__' ? customCourse.trim() : courseCode.trim() || customCourse.trim();

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!resolvedCourseCode || resolvedCourseCode.length < 2) {
      setErrorMessage('Select or enter a course or subject for this session.');
      return;
    }
    if (!sessionDateTime.trim() || !Number.isFinite(Date.parse(sessionDateTime))) {
      setErrorMessage('Choose a valid preferred date and time.');
      return;
    }
    if (lecturerMode === 'online' && sessionMode === 'in_person') {
      setErrorMessage('This lecturer only offers Online sessions.');
      return;
    }
    if (lecturerMode === 'in_person' && sessionMode === 'online') {
      setErrorMessage('This lecturer only offers In-Person sessions.');
      return;
    }
    if (makeOffer) {
      if (offeredRateZmw.trim() === '' || !Number.isFinite(parsedOffer) || parsedOffer < 0 || parsedOffer > 500) {
        setErrorMessage('Enter a custom offer between ZMW 0 (free) and ZMW 500 per hour.');
        return;
      }
    }
    if (totalFeeZmw > 0 && referenceCode.trim().length < 4) {
      setErrorMessage(
        'Enter your Airtel Money Transaction / Reference SMS Code (at least 4 characters).'
      );
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const isoDate = new Date(sessionDateTime).toISOString();
      const result = await submitTuitionBookingRequest({
        lecturerId: lecturer.id,
        courseCode: resolvedCourseCode,
        topicNote: topicNote.trim(),
        sessionDateIso: isoDate,
        hours,
        sessionMode,
        paymentMethod: totalFeeZmw > 0 ? paymentMethod : 'free',
        payerPhone: totalFeeZmw > 0 ? payerPhone.trim() || undefined : undefined,
        referenceCode: totalFeeZmw > 0 ? referenceCode.trim() : '',
        offeredRateZmw: makeOffer ? Math.round(parsedOffer * 100) / 100 : null,
        offerNote: makeOffer ? offerNote.trim() : undefined,
      });
      onBooked(result.booking, topicNote.trim());
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to submit tuition booking request.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="book-session-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/60"
      onClick={(e) => {
        if (!submitting && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="book-session-title"
              className="font-display text-lg font-semibold text-slate-900"
            >
              Book Tuition Session with {lecturerName}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Verified Lecturer</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>{entry.institutionDisplay}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums font-medium text-slate-800">
                {effectiveHourlyRate > 0 ? `${formatZmw(effectiveHourlyRate)} / hr` : 'Rate TBD'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatTeachingModeLabel(lecturerMode)}</span>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close booking modal"
            disabled={submitting}
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="p-6 space-y-5">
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

          {/* Step 1: Session Details */}
          <div className="space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              1. Session Details
            </h3>

            {/* Course / Subject */}
            <div>
              <label
                htmlFor="booking-course-code"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Course / Subject
              </label>
              {courseOptions.length > 0 ? (
                <div className="space-y-2">
                  <select
                    id="booking-course-code"
                    value={courseCode}
                    onChange={(e) => setCourseCode(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                  >
                    {courseOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                    <option value="__other__">Other course / topic…</option>
                  </select>
                  {courseCode === '__other__' && (
                    <input
                      type="text"
                      value={customCourse}
                      onChange={(e) => setCustomCourse(e.target.value)}
                      placeholder="Enter course code or subject name (e.g. EC201)"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                  )}
                </div>
              ) : (
                <input
                  id="booking-course-code"
                  type="text"
                  value={customCourse}
                  onChange={(e) => setCustomCourse(e.target.value)}
                  placeholder="e.g. EC201 — Macroeconomics"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              )}
            </div>

            {/* Session Format (strictly restricted to lecturer's teaching_mode) */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-sm font-medium text-slate-800">Session Format</span>
                <span className="text-[11px] text-slate-500">
                  Lecturer supports: {formatTeachingModeLabel(lecturerMode)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Session format">
                <button
                  type="button"
                  disabled={!allowsOnline}
                  onClick={() => setSessionMode('online')}
                  className={`flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                    !allowsOnline
                      ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                      : sessionMode === 'online'
                        ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 text-[#1E3A5F]'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Video className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Online Session</span>
                </button>
                <button
                  type="button"
                  disabled={!allowsInPerson}
                  onClick={() => setSessionMode('in_person')}
                  className={`flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                    !allowsInPerson
                      ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                      : sessionMode === 'in_person'
                        ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 text-[#1E3A5F]'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>In-Person Session</span>
                </button>
              </div>
            </div>

            {/* Preferred Date/Time & Duration */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="booking-session-date"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Preferred Date &amp; Time
                </label>
                <input
                  id="booking-session-date"
                  type="datetime-local"
                  value={sessionDateTime}
                  onChange={(e) => setSessionDateTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="booking-duration"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Duration
                </label>
                <select
                  id="booking-duration"
                  value={String(hours)}
                  onChange={(e) => setHours(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                >
                  {HOUR_OPTIONS.map((h) => (
                    <option key={h} value={String(h)}>
                      {h === 0.5 ? '30 mins (0.5 hr)' : `${h} hour${h === 1 ? '' : 's'}`} —{' '}
                      {formatZmw(Math.round(effectiveHourlyRate * h * 100) / 100)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Lecturer Weekly Availability Callout */}
            {normalizeAvailabilityText(lecturer.availability) && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-slate-700">
                <CalendarClock className="h-4 w-4 text-[#1E3A5F] shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <span className="font-semibold text-slate-900">Lecturer Availability:</span>{' '}
                  {normalizeAvailabilityText(lecturer.availability)}
                </div>
              </div>
            )}

            {/* Topic / Questions */}
            <div>
              <label
                htmlFor="booking-topic-note"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Topic / Questions to Cover
              </label>
              <textarea
                id="booking-topic-note"
                rows={3}
                value={topicNote}
                onChange={(e) => setTopicNote(e.target.value)}
                placeholder="Share chapters, assignments, past-paper questions, or concepts you want help with…"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </div>

          {/* Optional Student Custom Offer */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={makeOffer}
                onChange={(e) => {
                  setMakeOffer(e.target.checked);
                  if (e.target.checked && !offeredRateZmw) {
                    setOfferedRateZmw(String(Math.min(500, listedHourlyRate || 0)));
                  }
                }}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
              />
              <div>
                <span className="text-sm font-semibold text-slate-900">
                  Propose a custom offer to this lecturer
                </span>
                <p className="text-xs text-slate-600">
                  Suggest your preferred hourly rate (ZMW 0 for a free request, up to ZMW 500/hr).
                </p>
              </div>
            </label>
            {makeOffer && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label htmlFor="booking-offer-rate" className="block text-xs font-medium text-slate-700 mb-1">
                    Your Offer (ZMW / hr)
                  </label>
                  <input
                    id="booking-offer-rate"
                    type="number"
                    min={0}
                    max={500}
                    step={5}
                    value={offeredRateZmw}
                    onChange={(e) => setOfferedRateZmw(e.target.value)}
                    placeholder="0 – 500"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="booking-offer-note" className="block text-xs font-medium text-slate-700 mb-1">
                    Offer Note <span className="text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="booking-offer-note"
                    type="text"
                    value={offerNote}
                    onChange={(e) => setOfferNote(e.target.value)}
                    placeholder="e.g. Exam revision bundle"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Fee Summary */}
          <div className="rounded-xl border border-[#1E3A5F]/20 bg-[#1E3A5F]/5 px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="text-sm text-slate-700 flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
              <span>
                {makeOffer ? 'Proposed Offer Total' : 'Total Tuition Fee'} ({hours} hr
                {hours === 1 ? '' : 's'} ×{' '}
                {effectiveHourlyRate === 0 ? 'Free' : `${formatZmw(effectiveHourlyRate)}/hr`})
              </span>
            </div>
            <span
              data-testid="booking-total-fee"
              className="font-display text-xl font-bold text-[#1E3A5F] tabular-nums"
            >
              {totalFeeZmw === 0 ? 'Free (ZMW 0)' : formatZmw(totalFeeZmw)}
            </span>
          </div>

          {/* Step 2: Manual Mobile Money Payment (skipped for free sessions/offers) */}
          {totalFeeZmw > 0 ? (
          <div className="space-y-4 pt-1 border-t border-slate-200">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>2. Mobile Money Payment</span>
              </h3>
              <span className="text-[11px] font-medium text-amber-800">
                Separate from ZMW 30 monthly subscription &amp; short courses
              </span>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-2.5 text-xs text-slate-800">
              <div className="flex items-start gap-2.5">
                <Smartphone className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900">
                    Send {formatZmw(totalFeeZmw)} via {airtelConfig.label}
                  </p>
                  <p>
                    Number:{' '}
                    <span className="font-mono font-bold text-slate-900 text-sm">
                      {airtelConfig.number}
                    </span>{' '}
                    · Account Name:{' '}
                    <span className="font-semibold">{airtelConfig.accountName}</span>
                  </p>
                  <p className="text-slate-600">{DISABLED_PAYMENT_METHODS_NOTE}</p>
                </div>
              </div>
              <p className="text-[11px] text-amber-950 border-t border-amber-200 pt-2">
                After sending payment, paste your confirmation SMS Reference Code below. Once an admin verifies this payment, your booking moves to <strong>Payment Verified · Awaiting Lecturer</strong>.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="booking-payment-method"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Payment Method
                </label>
                <select
                  id="booking-payment-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                >
                  {ENABLED_PAYMENT_METHODS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  <option value="mtn_momo" disabled>
                    MTN MoMo (Coming Soon)
                  </option>
                  <option value="zamtel_money" disabled>
                    Zamtel Kwacha (Coming Soon)
                  </option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="booking-payer-phone"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Your Mobile Money Phone <span className="text-slate-400">(optional)</span>
                </label>
                <input
                  id="booking-payer-phone"
                  type="tel"
                  value={payerPhone}
                  onChange={(e) => setPayerPhone(e.target.value)}
                  placeholder="0977123456"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="booking-reference-code"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Transaction Reference / SMS Code <span className="text-red-600">*</span>
              </label>
              <input
                id="booking-reference-code"
                type="text"
                required
                value={referenceCode}
                onChange={(e) => setReferenceCode(e.target.value)}
                placeholder="e.g. MP241220.1432.A12345"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
              No Mobile Money payment is required for a <strong>Free (ZMW 0)</strong> session or request. Your booking will be sent directly to the lecturer for confirmation.
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {totalFeeZmw === 0
                  ? 'Free request — awaiting lecturer confirmation'
                  : 'Lecturer contact unlocks once paid & confirmed'}
              </span>
            </span>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Submitting…</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {totalFeeZmw === 0
                        ? makeOffer
                          ? 'Send Free Offer'
                          : 'Request Free Session'
                        : makeOffer
                          ? 'Submit Offer & Payment Ref'
                          : 'Submit Booking & Payment Ref'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

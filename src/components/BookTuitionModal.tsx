import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react';
import { createTuitionBooking } from '../lib/supabase';
import type { Profile } from '../utils/academic';
import {
  ALLOWED_SESSION_DURATIONS,
  calculateSessionFeeZmw,
  formatZmw,
  validateTuitionBookingForm,
  type RankedLecturer,
  type SessionMode,
  type TuitionBooking,
} from '../utils/tuition';

interface BookTuitionModalProps {
  open: boolean;
  entry: RankedLecturer | null;
  studentProfile: Profile;
  onClose: () => void;
  onBooked: (booking: TuitionBooking, topicNote: string) => void;
}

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
  const [sessionDateTime, setSessionDateTime] = useState(getDefaultDateTimeLocal);
  const [durationMins, setDurationMins] = useState<number>(60);
  const [sessionMode, setSessionMode] = useState<SessionMode>('online');
  const [topicNote, setTopicNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !entry) return;
    setCourseCode(entry.courses[0]?.course_code ?? '');
    setSessionDateTime(getDefaultDateTimeLocal());
    setDurationMins(
      ALLOWED_SESSION_DURATIONS.includes(entry.defaultDurationMins as 30 | 45 | 60 | 90 | 120)
        ? entry.defaultDurationMins
        : 60
    );
    setSessionMode('online');
    setTopicNote('');
    setErrorMessage(null);
  }, [open, entry]);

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

  const { lecturer, courses } = entry;
  const lecturerName = lecturer.full_name || lecturer.username;
  const computedFee = calculateSessionFeeZmw(
    entry.sessionRateZmw,
    entry.defaultDurationMins,
    durationMins
  );

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const validationError = validateTuitionBookingForm({
      courseCode,
      sessionDateTime,
      durationMins,
      sessionMode,
    });
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const isoDate = new Date(sessionDateTime).toISOString();
      const created = await createTuitionBooking({
        studentId: studentProfile.id,
        lecturerId: lecturer.id,
        courseCode,
        sessionDateIso: isoDate,
        durationMins,
        grossAmountZmw: computedFee,
        sessionMode,
      });
      onBooked(
        {
          ...created,
          lecturer: {
            id: lecturer.id,
            full_name: lecturer.full_name,
            username: lecturer.username,
          },
        },
        topicNote.trim()
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to book tuition session.'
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
      <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="book-session-title"
              className="font-display text-lg font-semibold text-slate-900"
            >
              Book Tuition Session with {lecturerName}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
              {lecturer.lecturer_verified ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Verified Lecturer</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pending Verification</span>
                </span>
              )}
              {entry.institution && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{entry.institution.short_code || entry.institution.name}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Base rate: {formatZmw(entry.sessionRateZmw)} / {entry.defaultDurationMins} mins
              </span>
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

          {/* Course Selection */}
          <div>
            <label
              htmlFor="booking-course-code"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Course Code
            </label>
            {courses.length > 0 ? (
              <select
                id="booking-course-code"
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              >
                <option value="">Select eligible course</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.course_code}>
                    {c.course_code} — {c.course_title}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="booking-course-code"
                type="text"
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
                placeholder="e.g. EC201"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            )}
          </div>

          {/* Session Mode Selector */}
          <div>
            <span className="block text-sm font-medium text-slate-800 mb-1.5">
              Session Format
            </span>
            <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Session format">
              <button
                type="button"
                onClick={() => setSessionMode('online')}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  sessionMode === 'online'
                    ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 text-[#1E3A5F]'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Video className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Online Session</span>
              </button>
              <button
                type="button"
                onClick={() => setSessionMode('in_person')}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  sessionMode === 'in_person'
                    ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 text-[#1E3A5F]'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>In-Person Session</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="booking-session-date"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Preferred Date &amp; Time
              </label>
              <div className="relative">
                <input
                  id="booking-session-date"
                  type="datetime-local"
                  value={sessionDateTime}
                  onChange={(e) => setSessionDateTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="booking-duration"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Session Duration
              </label>
              <select
                id="booking-duration"
                value={String(durationMins)}
                onChange={(e) => setDurationMins(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              >
                {ALLOWED_SESSION_DURATIONS.map((mins) => (
                  <option key={mins} value={String(mins)}>
                    {mins} mins
                    {mins === entry.defaultDurationMins ? ' (Default)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="booking-topic-note"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Topic or Study Goal <span className="text-slate-400 font-normal">(optional)</span>
            </label>
            <textarea
              id="booking-topic-note"
              rows={3}
              value={topicNote}
              onChange={(e) => setTopicNote(e.target.value)}
              placeholder="Share specific chapters, past-paper questions, or concepts you want to review..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          {/* Fee Summary */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="text-sm text-slate-600 flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
              <span>
                Total Session Fee ({durationMins} mins)
              </span>
            </div>
            <span
              data-testid="booking-total-fee"
              className="font-display text-xl font-bold text-slate-900 tabular-nums"
            >
              {formatZmw(computedFee)}
            </span>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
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
                  <span>Sending Request…</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Confirm Booking Request</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

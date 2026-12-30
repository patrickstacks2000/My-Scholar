import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Loader2,
  MessageSquare,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  createExamCountdown,
  createReminderQueueItem,
  createWeeklyStudyTopic,
  deleteExamCountdown,
  deleteReminderQueueItem,
  deleteWeeklyStudyTopic,
  fetchExamCountdowns,
  fetchReminderQueue,
  fetchWeeklyStudyTopics,
  updateExamCountdown,
  updateProfilePhoneNumber,
  updateWeeklyStudyTopic,
} from '../lib/supabase';
import type { Profile } from '../utils/academic';
import {
  buildDefaultExamAlertScheduleIso,
  buildWhatsAppReminderLink,
  computeExamCountdown,
  formatWeekRangeLabel,
  getWeekStartIso,
  shiftWeekIso,
  summarizeWeeklyTopics,
  validateExamCountdownForm,
  validateReminderForm,
  validateWeeklyTopicForm,
  type ExamCountdown,
  type ReminderChannel,
  type ReminderQueueItem,
  type ReminderType,
  type WeeklyStudyTopic,
} from '../utils/studyCalendar';
import type { WorkspaceSection } from './AppShell';

interface StudyCalendarViewProps {
  profile: Profile;
  onProfileUpdated: (updated: Profile) => void;
  onNavigate: (section: WorkspaceSection) => void;
}

function toLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function StudyCalendarView({
  profile,
  onProfileUpdated,
  onNavigate,
}: StudyCalendarViewProps) {
  const [countdowns, setCountdowns] = useState<ExamCountdown[]>([]);
  const [weekStartIso, setWeekStartIso] = useState<string>(() => getWeekStartIso());
  const [topics, setTopics] = useState<WeeklyStudyTopic[]>([]);
  const [reminders, setReminders] = useState<ReminderQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [editingCountdownId, setEditingCountdownId] = useState<string | null>(null);
  const [examCourseCode, setExamCourseCode] = useState('');
  const [examTitle, setExamTitle] = useState('');
  const [examDate, setExamDate] = useState('');
  const [examNotes, setExamNotes] = useState('');
  const [savingExam, setSavingExam] = useState(false);

  const [topicCourseCode, setTopicCourseCode] = useState('');
  const [topicTitle, setTopicTitle] = useState('');
  const [topicTargetSessions, setTopicTargetSessions] = useState('3');
  const [savingTopic, setSavingTopic] = useState(false);

  const channelPrefKey = `myscholar_reminder_channel_${profile.id}`;
  const [channelPreference, setChannelPreference] = useState<ReminderChannel>(() => {
    try {
      const saved = window.localStorage.getItem(channelPrefKey);
      if (saved === 'push' || saved === 'whatsapp' || saved === 'both') return saved;
    } catch {
      // ignore storage errors
    }
    return 'whatsapp';
  });

  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneInput, setPhoneInput] = useState(profile.phone_number ?? '');
  const [savingPhone, setSavingPhone] = useState(false);

  const [reminderType, setReminderType] = useState<ReminderType>('custom');
  const [reminderChannel, setReminderChannel] = useState<ReminderChannel>(channelPreference);
  const [reminderScheduledFor, setReminderScheduledFor] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');
  const [savingReminder, setSavingReminder] = useState(false);
  const [copiedReminderId, setCopiedReminderId] = useState<string | null>(null);

  const loadAll = async (targetWeek: string) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [examRows, topicRows, reminderRows] = await Promise.all([
        fetchExamCountdowns(profile.id),
        fetchWeeklyStudyTopics(profile.id, targetWeek),
        fetchReminderQueue(profile.id),
      ]);
      setCountdowns(examRows);
      setTopics(topicRows);
      setReminders(reminderRows);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load Study Calendar.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll(weekStartIso);
  }, [profile.id]);

  useEffect(() => {
    setPhoneInput(profile.phone_number ?? '');
  }, [profile.phone_number]);

  const handleWeekChange = async (nextWeekIso: string) => {
    setWeekStartIso(nextWeekIso);
    setTopicsLoading(true);
    try {
      const rows = await fetchWeeklyStudyTopics(profile.id, nextWeekIso);
      setTopics(rows);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load topics for selected week.'
      );
    } finally {
      setTopicsLoading(false);
    }
  };

  const handleChannelPreferenceChange = (pref: ReminderChannel) => {
    setChannelPreference(pref);
    setReminderChannel(pref);
    try {
      window.localStorage.setItem(channelPrefKey, pref);
    } catch {
      // ignore storage errors
    }
  };

  const resetExamForm = () => {
    setEditingCountdownId(null);
    setExamCourseCode('');
    setExamTitle('');
    setExamDate('');
    setExamNotes('');
  };

  const handleSaveExamCountdown = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusNotice(null);

    const validationError = validateExamCountdownForm({
      courseCode: examCourseCode,
      examTitle,
      examDate,
    });
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSavingExam(true);
    try {
      const examDateIso = new Date(examDate).toISOString();
      if (editingCountdownId) {
        const updated = await updateExamCountdown({
          id: editingCountdownId,
          courseCode: examCourseCode,
          examTitle,
          examDateIso,
          venueOrNotes: examNotes,
        });
        setCountdowns((prev) =>
          prev
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((a, b) => a.exam_date.localeCompare(b.exam_date))
        );
        setStatusNotice(`Updated countdown for ${updated.course_code}.`);
      } else {
        const created = await createExamCountdown({
          userId: profile.id,
          courseCode: examCourseCode,
          examTitle,
          examDateIso,
          venueOrNotes: examNotes,
        });
        setCountdowns((prev) =>
          [...prev, created].sort((a, b) => a.exam_date.localeCompare(b.exam_date))
        );
        setStatusNotice(`Added countdown for ${created.course_code}.`);
      }
      resetExamForm();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to save exam countdown.'
      );
    } finally {
      setSavingExam(false);
    }
  };

  const handleEditCountdown = (item: ExamCountdown) => {
    setEditingCountdownId(item.id);
    setExamCourseCode(item.course_code);
    setExamTitle(item.exam_title);
    setExamDate(toLocalDateTimeInput(item.exam_date));
    setExamNotes(item.venue_or_notes ?? '');
  };

  const handleDeleteCountdown = async (id: string) => {
    setErrorMessage(null);
    try {
      await deleteExamCountdown(id);
      setCountdowns((prev) => prev.filter((item) => item.id !== id));
      if (editingCountdownId === id) resetExamForm();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to delete exam countdown.'
      );
    }
  };

  const handleScheduleExamWhatsAppAlert = async (exam: ExamCountdown) => {
    setErrorMessage(null);
    setStatusNotice(null);
    const phone = (profile.phone_number ?? '').trim();
    if (!phone) {
      setErrorMessage(
        'Add your WhatsApp phone number in the Reminders section below before scheduling WhatsApp alerts.'
      );
      return;
    }

    const countdown = computeExamCountdown(exam.exam_date);
    const messageBody = `MyScholar Exam Alert: ${exam.course_code} (${exam.exam_title}) on ${new Date(
      exam.exam_date
    ).toLocaleString()}${exam.venue_or_notes ? ` · ${exam.venue_or_notes}` : ''} (${countdown.label}).`;

    try {
      const queued = await createReminderQueueItem({
        userId: profile.id,
        reminderType: 'exam_countdown',
        channel: channelPreference === 'push' ? 'whatsapp' : channelPreference,
        scheduledForIso: buildDefaultExamAlertScheduleIso(exam.exam_date),
        messageBody,
        recipientPhone: phone,
      });
      setReminders((prev) =>
        [...prev, queued].sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for))
      );
      setStatusNotice(`WhatsApp alert queued for ${exam.course_code}.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to schedule WhatsApp alert.'
      );
    }
  };

  const handleAddTopic = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusNotice(null);

    const targetNum = Number(topicTargetSessions);
    const validationError = validateWeeklyTopicForm({
      courseCode: topicCourseCode,
      topicTitle,
      targetSessions: targetNum,
    });
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSavingTopic(true);
    try {
      const created = await createWeeklyStudyTopic({
        userId: profile.id,
        courseCode: topicCourseCode,
        topicTitle,
        weekStartDate: weekStartIso,
        targetSessions: Math.round(targetNum),
      });
      setTopics((prev) => [...prev, created]);
      setTopicCourseCode('');
      setTopicTitle('');
      setTopicTargetSessions('3');
      setStatusNotice(`Added "${created.topic_title}" to this week's calendar.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to add weekly study topic.'
      );
    } finally {
      setSavingTopic(false);
    }
  };

  const handleIncrementTopicSession = async (topic: WeeklyStudyTopic) => {
    setErrorMessage(null);
    const nextSessions = topic.completed_sessions + 1;
    const nextCompleted = topic.is_completed || nextSessions >= topic.target_sessions;
    try {
      const updated = await updateWeeklyStudyTopic({
        id: topic.id,
        completedSessions: nextSessions,
        isCompleted: nextCompleted,
      });
      setTopics((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to update session count.'
      );
    }
  };

  const handleToggleTopicCompleted = async (topic: WeeklyStudyTopic) => {
    setErrorMessage(null);
    try {
      const updated = await updateWeeklyStudyTopic({
        id: topic.id,
        completedSessions: topic.completed_sessions,
        isCompleted: !topic.is_completed,
      });
      setTopics((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to toggle topic completion.'
      );
    }
  };

  const handleDeleteTopic = async (id: string) => {
    setErrorMessage(null);
    try {
      await deleteWeeklyStudyTopic(id);
      setTopics((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to delete topic.'
      );
    }
  };

  const handleSavePhone = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!phoneInput.trim()) {
      setErrorMessage('Enter a phone number with country code (e.g. +260971234567).');
      return;
    }
    setSavingPhone(true);
    setErrorMessage(null);
    try {
      const updated = await updateProfilePhoneNumber(profile.id, phoneInput);
      onProfileUpdated(updated);
      setEditingPhone(false);
      setStatusNotice('WhatsApp phone number updated.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to update phone number.'
      );
    } finally {
      setSavingPhone(false);
    }
  };

  const handleCreateReminder = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusNotice(null);

    const validationError = validateReminderForm({
      scheduledFor: reminderScheduledFor,
      messageBody: reminderMessage,
      channel: reminderChannel,
      phoneNumber: profile.phone_number,
    });
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSavingReminder(true);
    try {
      const created = await createReminderQueueItem({
        userId: profile.id,
        reminderType,
        channel: reminderChannel,
        scheduledForIso: new Date(reminderScheduledFor).toISOString(),
        messageBody: reminderMessage,
        recipientPhone:
          reminderChannel === 'whatsapp' || reminderChannel === 'both'
            ? profile.phone_number ?? null
            : null,
      });
      setReminders((prev) =>
        [...prev, created].sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for))
      );
      setReminderScheduledFor('');
      setReminderMessage('');
      setStatusNotice('Study reminder queued.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to schedule study reminder.'
      );
    } finally {
      setSavingReminder(false);
    }
  };

  const handleCopyWhatsAppLink = async (item: ReminderQueueItem) => {
    const link = buildWhatsAppReminderLink(
      item.recipient_phone || profile.phone_number,
      item.message_body
    );
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const el = document.createElement('textarea');
        el.value = link;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        copied = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedReminderId(item.id);
      setStatusNotice('WhatsApp reminder link copied to clipboard.');
      window.setTimeout(() => {
        setCopiedReminderId((curr) => (curr === item.id ? null : curr));
      }, 2500);
    } else {
      setStatusNotice(`WhatsApp reminder link ready: ${link}`);
    }
  };

  const handleDeleteReminder = async (id: string) => {
    setErrorMessage(null);
    try {
      await deleteReminderQueueItem(id);
      setReminders((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to remove reminder.'
      );
    }
  };

  const weeklySummary = useMemo(() => summarizeWeeklyTopics(topics), [topics]);

  return (
    <div className="space-y-8">
      <section className="border-b border-slate-200 pb-5">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
          Study Calendar
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Track live exam countdowns, manage weekly topic goals, and queue Push or WhatsApp study reminders.
        </p>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAll(weekStartIso)}
            className="text-xs font-semibold underline hover:no-underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
          <span className="break-all">{statusNotice}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-3 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-[#1E3A5F]" aria-hidden="true" />
          <span>Loading your Study Calendar…</span>
        </div>
      ) : (
        <>
          {/* Section A: Exam Countdowns */}
          <section
            aria-labelledby="exam-countdowns-heading"
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-200 pb-4">
              <div className="flex items-center gap-2.5">
                <CalendarClock className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
                <div>
                  <h2
                    id="exam-countdowns-heading"
                    className="font-display text-lg font-semibold text-slate-900"
                  >
                    Exam Countdowns
                  </h2>
                  <p className="text-xs text-slate-500">
                    Exams within 7 days are highlighted so you can prioritize revision.
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {countdowns.length} {countdowns.length === 1 ? 'exam' : 'exams'}
              </span>
            </div>

            <form
              onSubmit={handleSaveExamCountdown}
              noValidate
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
            >
              <div>
                <label
                  htmlFor="countdown-course"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Course Code
                </label>
                <input
                  id="countdown-course"
                  type="text"
                  value={examCourseCode}
                  onChange={(e) => setExamCourseCode(e.target.value.toUpperCase())}
                  placeholder="EC201"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="countdown-title"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Exam Title
                </label>
                <input
                  id="countdown-title"
                  type="text"
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  placeholder="Final Macroeconomics Exam"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="countdown-date"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Exam Date &amp; Time
                </label>
                <input
                  id="countdown-date"
                  type="datetime-local"
                  value={examDate}
                  onChange={(e) => setExamDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="countdown-notes"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Venue or Notes
                </label>
                <input
                  id="countdown-notes"
                  type="text"
                  value={examNotes}
                  onChange={(e) => setExamNotes(e.target.value)}
                  placeholder="New Exam Hall B"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex items-end gap-2">
                <button
                  type="submit"
                  disabled={savingExam}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{editingCountdownId ? 'Update Exam' : 'Add Exam'}</span>
                </button>
                {editingCountdownId && (
                  <button
                    type="button"
                    onClick={resetExamForm}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>

            {countdowns.length === 0 ? (
              <p className="text-sm text-slate-600 py-2">
                No exam countdowns added yet. Add your upcoming tests or final exams above.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {countdowns.map((exam) => {
                  const status = computeExamCountdown(exam.exam_date);
                  return (
                    <article
                      key={exam.id}
                      data-testid={`exam-countdown-card-${exam.course_code}`}
                      className={`rounded-xl border p-5 flex flex-col justify-between gap-4 ${
                        status.isUrgent
                          ? 'border-amber-300 bg-amber-50/70'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-mono font-semibold text-slate-900">
                            {exam.course_code}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                              status.isUrgent
                                ? 'border border-amber-300 bg-amber-100 text-amber-950'
                                : status.isPast
                                ? 'border border-slate-200 bg-slate-100 text-slate-600'
                                : 'border border-emerald-200 bg-emerald-50 text-emerald-900'
                            }`}
                          >
                            {status.isUrgent ? `Urgent · ${status.label}` : status.label}
                          </span>
                        </div>

                        <h3 className="mt-2.5 font-display text-base font-semibold text-slate-900">
                          {exam.exam_title}
                        </h3>
                        <p className="mt-1 text-xs text-slate-600 tabular-nums">
                          {new Date(exam.exam_date).toLocaleString()}
                        </p>
                        {exam.venue_or_notes && (
                          <p className="mt-1 text-xs text-slate-700">{exam.venue_or_notes}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
                        <button
                          type="button"
                          onClick={() => handleScheduleExamWhatsAppAlert(exam)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap"
                        >
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Schedule WhatsApp Alert</span>
                        </button>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Edit ${exam.course_code} ${exam.exam_title}`}
                            onClick={() => handleEditCountdown(exam)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${exam.course_code} ${exam.exam_title}`}
                            onClick={() => handleDeleteCountdown(exam.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section B: Weekly Topic Calendar */}
          <section
            aria-labelledby="weekly-topic-heading"
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2
                  id="weekly-topic-heading"
                  className="font-display text-lg font-semibold text-slate-900"
                >
                  Weekly Topic Calendar
                </h2>
                <p className="text-xs text-slate-500">
                  Plan target study sessions per course topic and log completed study blocks.
                </p>
              </div>

              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  aria-label="Previous week"
                  onClick={() => handleWeekChange(shiftWeekIso(weekStartIso, -1))}
                  className="rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <span
                  data-testid="weekly-calendar-range"
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-900 whitespace-nowrap tabular-nums"
                >
                  {formatWeekRangeLabel(weekStartIso)}
                </span>
                <button
                  type="button"
                  onClick={() => handleWeekChange(getWeekStartIso())}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  This Week
                </button>
                <button
                  type="button"
                  aria-label="Next week"
                  onClick={() => handleWeekChange(shiftWeekIso(weekStartIso, 1))}
                  className="rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-700 tabular-nums">
                <span>
                  Weekly Progress: {weeklySummary.totalSessionsCompleted} /{' '}
                  {weeklySummary.totalSessionsTarget} sessions ({weeklySummary.completedTopics} /{' '}
                  {weeklySummary.totalTopics} topics completed)
                </span>
                <span data-testid="weekly-progress-percent">{weeklySummary.percentComplete}%</span>
              </div>
              <div className="h-2.5 w-full rounded-md bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-[#1E3A5F] transition-all"
                  style={{ width: `${weeklySummary.percentComplete}%` }}
                />
              </div>
            </div>

            <form
              onSubmit={handleAddTopic}
              noValidate
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
            >
              <div>
                <label
                  htmlFor="topic-course"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Course Code
                </label>
                <input
                  id="topic-course"
                  type="text"
                  value={topicCourseCode}
                  onChange={(e) => setTopicCourseCode(e.target.value.toUpperCase())}
                  placeholder="CS110"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="topic-title"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Study Topic
                </label>
                <input
                  id="topic-title"
                  type="text"
                  value={topicTitle}
                  onChange={(e) => setTopicTitle(e.target.value)}
                  placeholder="Monetary Policy & IS-LM Curves"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex items-end gap-2">
                <div className="w-24 shrink-0">
                  <label
                    htmlFor="topic-target-sessions"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Target
                  </label>
                  <input
                    id="topic-target-sessions"
                    type="number"
                    min={1}
                    max={30}
                    value={topicTargetSessions}
                    onChange={(e) => setTopicTargetSessions(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingTopic}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add Topic</span>
                </button>
              </div>
            </form>

            {topicsLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-sm text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin text-[#1E3A5F]" aria-hidden="true" />
                <span>Loading topics…</span>
              </div>
            ) : topics.length === 0 ? (
              <p className="text-sm text-slate-600 py-2">
                No study topics scheduled for {formatWeekRangeLabel(weekStartIso)}. Add a topic above.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                {topics.map((topic) => (
                  <div
                    key={topic.id}
                    className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={topic.is_completed}
                        aria-label={`Toggle completion for ${topic.topic_title}`}
                        onClick={() => handleToggleTopicCompleted(topic)}
                        className={`mt-0.5 h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          topic.is_completed
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-300 bg-white hover:border-[#1E3A5F]'
                        }`}
                      >
                        {topic.is_completed && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                      </button>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-mono font-medium text-slate-800">
                            {topic.course_code}
                          </span>
                          <p
                            className={`text-sm font-medium ${
                              topic.is_completed
                                ? 'line-through text-slate-500'
                                : 'text-slate-900'
                            }`}
                          >
                            {topic.topic_title}
                          </p>
                        </div>
                        <p className="mt-1 text-xs text-slate-600 tabular-nums">
                          {topic.completed_sessions} / {topic.target_sessions} sessions completed
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleIncrementTopicSession(topic)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <span>+1 Study Session</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete topic ${topic.topic_title}`}
                        onClick={() => handleDeleteTopic(topic.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Section C: Push & WhatsApp Reminders */}
          <section
            aria-labelledby="reminders-heading"
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
              <div className="flex items-center gap-2.5">
                <Bell className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
                <div>
                  <h2
                    id="reminders-heading"
                    className="font-display text-lg font-semibold text-slate-900"
                  >
                    Push &amp; WhatsApp Reminders
                  </h2>
                  <p className="text-xs text-slate-500">
                    Queue reminders and generate direct WhatsApp links for your phone number.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-600">Default Channel:</span>
                {(['push', 'whatsapp', 'both'] as ReminderChannel[]).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    aria-pressed={channelPreference === ch}
                    onClick={() => handleChannelPreferenceChange(ch)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                      channelPreference === ch
                        ? 'bg-[#1E3A5F] text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {ch === 'whatsapp' ? 'WhatsApp' : ch}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-500">Registered WhatsApp Phone</p>
                <p className="mt-0.5 text-sm font-mono font-medium text-slate-900">
                  {profile.phone_number?.trim() || 'Not set'}
                </p>
              </div>

              {editingPhone ? (
                <form onSubmit={handleSavePhone} className="flex flex-wrap items-center gap-2">
                  <label htmlFor="reminder-phone-input" className="sr-only">
                    WhatsApp Phone Number
                  </label>
                  <input
                    id="reminder-phone-input"
                    type="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="+260971234567"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={savingPhone}
                    className="rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap"
                  >
                    {savingPhone ? 'Saving…' : 'Save Phone'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingPhone(false)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingPhone(true)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                  >
                    {profile.phone_number ? 'Update Phone' : 'Add Phone Number'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('profile')}
                    className="text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap"
                  >
                    Academic Profile
                  </button>
                </div>
              )}
            </div>

            <form
              onSubmit={handleCreateReminder}
              noValidate
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
            >
              <div>
                <label
                  htmlFor="reminder-type"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Reminder Type
                </label>
                <select
                  id="reminder-type"
                  value={reminderType}
                  onChange={(e) => setReminderType(e.target.value as ReminderType)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="custom">Custom Study Reminder</option>
                  <option value="exam_countdown">Exam Countdown Alert</option>
                  <option value="weekly_topic">Weekly Topic Review</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="reminder-channel"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Channel
                </label>
                <select
                  id="reminder-channel"
                  value={reminderChannel}
                  onChange={(e) => setReminderChannel(e.target.value as ReminderChannel)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="push">Push Notification</option>
                  <option value="both">Both (Push + WhatsApp)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="reminder-schedule"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Scheduled For
                </label>
                <input
                  id="reminder-schedule"
                  type="datetime-local"
                  value={reminderScheduledFor}
                  onChange={(e) => setReminderScheduledFor(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-2">
                <label
                  htmlFor="reminder-message"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Message
                </label>
                <div className="flex gap-2">
                  <input
                    id="reminder-message"
                    type="text"
                    value={reminderMessage}
                    onChange={(e) => setReminderMessage(e.target.value)}
                    placeholder="Revise EC201 Ch.4 past paper"
                    className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={savingReminder}
                    className="inline-flex items-center justify-center rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    Queue
                  </button>
                </div>
              </div>
            </form>

            {reminders.length === 0 ? (
              <p className="text-sm text-slate-600 py-2">
                No queued reminders yet. Schedule a custom reminder above or click &ldquo;Schedule
                WhatsApp Alert&rdquo; on an Exam Countdown card.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                {reminders.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3 bg-white"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium capitalize text-slate-800">
                          {item.channel === 'whatsapp' ? 'WhatsApp' : item.channel}
                        </span>
                        <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium capitalize text-slate-600">
                          {item.delivery_status || 'queued'}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {new Date(item.scheduled_for).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm text-slate-900">{item.message_body}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyWhatsAppLink(item)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {copiedReminderId === item.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                            <span>Copied Link</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Copy WhatsApp Reminder Link</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        aria-label={`Delete reminder ${item.message_body}`}
                        onClick={() => handleDeleteReminder(item.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

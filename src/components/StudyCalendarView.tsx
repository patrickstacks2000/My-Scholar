import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Loader2,
  Mail,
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
  updateWeeklyStudyTopic,
} from '../lib/supabase';
import type { Profile } from '../utils/academic';
import { normalizeEmail } from '../utils/credentialNormalization';
import {
  buildDefaultExamAlertScheduleIso,
  buildWeeklyReminderSchedules,
  computeExamCountdown,
  formatWeekRangeLabel,
  getIsoWeekNumber,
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

export type StudyCalendarTab = 'all' | 'countdowns' | 'topics' | 'reminders';

interface StudyCalendarViewProps {
  profile: Profile;
  initialTab?: StudyCalendarTab;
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
  initialTab = 'all',
  onProfileUpdated,
  onNavigate,
}: StudyCalendarViewProps) {
  const [activeTab, setActiveTab] = useState<StudyCalendarTab>(initialTab);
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
      if (saved === 'email' || saved === 'in_app' || saved === 'both') return saved;
    } catch {
      // ignore storage errors
    }
    return 'both';
  });

  const reminderEmail = normalizeEmail(profile.correspondence_email || profile.email);

  const [reminderType, setReminderType] = useState<ReminderType>('custom');
  const [reminderChannel, setReminderChannel] = useState<ReminderChannel>(channelPreference);
  const [reminderScheduledFor, setReminderScheduledFor] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');
  const [repeatWeeks, setRepeatWeeks] = useState('4');
  const [savingReminder, setSavingReminder] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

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
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    loadAll(weekStartIso);
  }, [profile.id]);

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

  const handleScheduleExamEmailAlert = async (exam: ExamCountdown) => {
    setErrorMessage(null);
    setStatusNotice(null);
    if ((channelPreference === 'email' || channelPreference === 'both') && !reminderEmail) {
      setErrorMessage(
        'Add a valid email address in your Profile Settings before scheduling email reminders.'
      );
      return;
    }

    const countdown = computeExamCountdown(exam.exam_date, nowMs);
    const messageBody = `My Scholar Exam Alert: ${exam.course_code} (${exam.exam_title}) on ${new Date(
      exam.exam_date
    ).toLocaleString()}${exam.venue_or_notes ? ` · ${exam.venue_or_notes}` : ''} (${countdown.label}).`;

    try {
      const queued = await createReminderQueueItem({
        userId: profile.id,
        reminderType: 'exam_countdown',
        channel: channelPreference,
        scheduledForIso: buildDefaultExamAlertScheduleIso(exam.exam_date, nowMs),
        messageBody,
        recipientEmail: reminderEmail || profile.email || null,
        recipientName: profile.full_name || profile.username,
      });
      setReminders((prev) =>
        [...prev, queued].sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for))
      );
      setStatusNotice(`Reminder scheduled for ${exam.course_code}.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to schedule exam reminder.'
      );
    }
  };

  const handleScheduleWeeklyTopicReminder = async (topic: WeeklyStudyTopic) => {
    setErrorMessage(null);
    setStatusNotice(null);
    if ((channelPreference === 'email' || channelPreference === 'both') && !reminderEmail) {
      setErrorMessage(
        'Add a valid email address in your Profile Settings before scheduling email reminders.'
      );
      return;
    }

    const weekNum = getIsoWeekNumber(topic.week_start_date);
    const baseDate = new Date(`${topic.week_start_date}T08:00:00.000Z`);
    const firstMs =
      Number.isFinite(baseDate.getTime()) && baseDate.getTime() > Date.now() + 5 * 60 * 1000
        ? baseDate.getTime()
        : Date.now() + 60 * 60 * 1000;
    const schedules = buildWeeklyReminderSchedules({
      firstScheduledIso: new Date(firstMs).toISOString(),
      repeatWeeks: Math.max(1, Math.min(12, Number(repeatWeeks) || 4)),
    });

    try {
      const createdList: ReminderQueueItem[] = [];
      for (const s of schedules) {
        const queued = await createReminderQueueItem({
          userId: profile.id,
          reminderType: 'weekly_topic',
          channel: channelPreference,
          scheduledForIso: s.scheduledForIso,
          messageBody: `Week ${s.weekNumber} Topic Review (${topic.course_code}): ${topic.topic_title} · Target ${topic.target_sessions} sessions (starting from Week ${weekNum}).`,
          recipientEmail:
            channelPreference === 'email' || channelPreference === 'both'
              ? reminderEmail || profile.email || null
              : reminderEmail || profile.email || null,
          recipientName: profile.full_name || profile.username,
        });
        createdList.push(queued);
      }
      setReminders((prev) =>
        [...prev, ...createdList].sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for))
      );
      setStatusNotice(
        `Scheduled ${createdList.length} weekly ${createdList.length === 1 ? 'reminder' : 'reminders'} for "${topic.topic_title}".`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to schedule weekly topic reminders.'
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

  const handleCreateReminder = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusNotice(null);

    const validationError = validateReminderForm({
      scheduledFor: reminderScheduledFor,
      messageBody: reminderMessage,
      channel: reminderChannel,
      email: reminderEmail,
    });
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSavingReminder(true);
    try {
      const firstIso = new Date(reminderScheduledFor).toISOString();
      const weeksCount =
        reminderType === 'weekly_topic'
          ? Math.max(1, Math.min(12, Number(repeatWeeks) || 1))
          : 1;
      const schedules = buildWeeklyReminderSchedules({
        firstScheduledIso: firstIso,
        repeatWeeks: weeksCount,
      });
      const createdRows: ReminderQueueItem[] = [];
      for (const s of schedules) {
        const body =
          reminderType === 'weekly_topic'
            ? `Week ${s.weekNumber}: ${reminderMessage.trim()}`
            : reminderMessage.trim();
        const created = await createReminderQueueItem({
          userId: profile.id,
          reminderType,
          channel: reminderChannel,
          scheduledForIso: s.scheduledForIso,
          messageBody: body,
          recipientEmail:
            reminderChannel === 'email' || reminderChannel === 'both'
              ? reminderEmail || profile.email || null
              : reminderEmail || profile.email || null,
          recipientName: profile.full_name || profile.username,
        });
        createdRows.push(created);
      }
      setReminders((prev) =>
        [...prev, ...createdRows].sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for))
      );
      setReminderScheduledFor('');
      setReminderMessage('');
      setStatusNotice(
        createdRows.length > 1
          ? `Scheduled ${createdRows.length} recurring weekly reminders.`
          : 'Study reminder scheduled.'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to schedule study reminder.'
      );
    } finally {
      setSavingReminder(false);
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
      <section className="border-b border-slate-200 pb-4 space-y-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            {activeTab === 'reminders' ? 'Email Reminders' : 'Study Calendar'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {activeTab === 'reminders'
              ? 'Schedule transactional email reminders and in-app study alerts. WhatsApp reminders have been replaced by email delivery.'
              : 'Track live exam countdowns, manage weekly topic goals, and schedule Email or In-App study reminders.'}
          </p>
        </div>

        <nav
          aria-label="Study Calendar sections"
          className="flex flex-wrap items-center gap-2"
        >
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'countdowns', label: `Exam Countdowns (${countdowns.length})` },
              { id: 'topics', label: `Weekly Topics (${topics.length})` },
              { id: 'reminders', label: `Reminders (${reminders.length})` },
            ] as Array<{ id: StudyCalendarTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-[#1E3A5F] text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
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
          {(activeTab === 'all' || activeTab === 'countdowns') && (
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
                  const status = computeExamCountdown(exam.exam_date, nowMs);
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
                          onClick={() => handleScheduleExamEmailAlert(exam)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap"
                        >
                          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Schedule Email Reminder</span>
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
          )}

          {/* Section B: Weekly Topic Calendar */}
          {(activeTab === 'all' || activeTab === 'topics') && (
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
                          Week {getIsoWeekNumber(topic.week_start_date)} ({topic.week_start_date}) · {topic.completed_sessions} / {topic.target_sessions} sessions completed
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleScheduleWeeklyTopicReminder(topic)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#1E3A5F]/30 bg-[#1E3A5F]/5 px-2.5 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/10 whitespace-nowrap"
                      >
                        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remind Weekly</span>
                      </button>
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
          )}

          {/* Section C: Email & In-App Reminders */}
          {(activeTab === 'all' || activeTab === 'reminders') && (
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
                    Email &amp; In-App Reminders
                  </h2>
                  <p className="text-xs text-slate-500">
                    Schedule transactional email reminders and in-app study alerts delivered automatically.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-600">Default Channel:</span>
                {(['email', 'in_app', 'both'] as ReminderChannel[]).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    aria-pressed={channelPreference === ch}
                    onClick={() => handleChannelPreferenceChange(ch)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      channelPreference === ch
                        ? 'bg-[#1E3A5F] text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {ch === 'email' ? 'Email' : ch === 'in_app' ? 'In-App' : 'Both'}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-500">Registered Reminder Email</p>
                <p className="mt-0.5 text-sm font-medium text-slate-900">
                  {reminderEmail || 'Not set'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
              >
                Manage Email Preferences
              </button>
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
                  <option value="both">Both (Email + In-App)</option>
                  <option value="email">Email Only</option>
                  <option value="in_app">In-App Only</option>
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
                {reminderType === 'weekly_topic' && (
                  <div className="mt-2 flex items-center gap-2">
                    <label htmlFor="reminder-repeat-weeks" className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                      Repeat for
                    </label>
                    <select
                      id="reminder-repeat-weeks"
                      value={repeatWeeks}
                      onChange={(e) => setRepeatWeeks(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                    >
                      {[1, 2, 3, 4, 6, 8, 12].map((w) => (
                        <option key={w} value={String(w)}>
                          {w} {w === 1 ? 'week' : 'weeks'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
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
                    Schedule
                  </button>
                </div>
              </div>
            </form>

            {reminders.length === 0 ? (
              <p className="text-sm text-slate-600 py-2">
                No scheduled reminders yet. Schedule a custom reminder above or click &ldquo;Schedule
                Email Reminder&rdquo; on an Exam Countdown card.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                {reminders.map((item) => {
                  const statusLabel = item.delivery_status || 'pending';
                  const statusClass =
                    statusLabel === 'sent'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : statusLabel === 'failed'
                      ? 'border-red-200 bg-red-50 text-red-700'
                      : statusLabel === 'processing'
                      ? 'border-blue-200 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-600';

                  return (
                    <div
                      key={item.id}
                      className="px-4 py-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3 bg-white"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-800">
                            {item.channel === 'email'
                              ? 'Email'
                              : item.channel === 'in_app'
                              ? 'In-App'
                              : 'Email + In-App'}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium capitalize ${statusClass}`}
                          >
                            {statusLabel}
                          </span>
                          <span className="text-xs text-slate-500 tabular-nums">
                            {new Date(item.scheduled_for).toLocaleString()}
                          </span>
                        </div>
                        {item.subject && (
                          <p className="mt-1.5 text-xs font-semibold text-slate-700">
                            {item.subject}
                          </p>
                        )}
                        <p className="mt-0.5 text-sm text-slate-900">{item.message_body}</p>
                        {item.last_error && (
                          <p className="mt-1 text-xs text-red-600">{item.last_error}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          aria-label={`Delete reminder ${item.message_body}`}
                          onClick={() => handleDeleteReminder(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          )}
        </>
      )}
    </div>
  );
}

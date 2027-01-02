export type ReminderChannel = 'email' | 'in_app' | 'both';
export type ReminderType = 'exam_countdown' | 'weekly_topic' | 'custom';

export interface ExamCountdown {
  id: string;
  user_id: string;
  course_code: string;
  exam_title: string;
  exam_date: string;
  venue_or_notes: string | null;
  created_at?: string;
}

export interface WeeklyStudyTopic {
  id: string;
  user_id: string;
  course_code: string;
  topic_title: string;
  week_start_date: string;
  target_sessions: number;
  completed_sessions: number;
  is_completed: boolean;
  created_at?: string;
}

export interface ReminderQueueItem {
  id: string;
  user_id: string;
  dedupe_key?: string;
  subject?: string;
  reminder_type: string;
  channel: string;
  scheduled_for: string;
  message_body: string;
  delivery_status: string | null;
  recipient_email?: string | null;
  attempts?: number;
  last_error?: string | null;
  sent_at?: string | null;
  created_at?: string;
}

export interface ExamCountdownStatus {
  daysLeft: number;
  hoursLeft: number;
  minutesLeft: number;
  secondsLeft: number;
  totalHoursRemaining: number;
  totalSecondsRemaining: number;
  isUrgent: boolean;
  isPast: boolean;
  label: string;
}

export function computeExamCountdown(
  examDateIso: string,
  nowMs: number = Date.now()
): ExamCountdownStatus {
  const targetMs = new Date(examDateIso).getTime();
  if (!Number.isFinite(targetMs)) {
    return {
      daysLeft: 0,
      hoursLeft: 0,
      minutesLeft: 0,
      secondsLeft: 0,
      totalHoursRemaining: 0,
      totalSecondsRemaining: 0,
      isUrgent: false,
      isPast: false,
      label: 'Invalid date',
    };
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return {
      daysLeft: 0,
      hoursLeft: 0,
      minutesLeft: 0,
      secondsLeft: 0,
      totalHoursRemaining: 0,
      totalSecondsRemaining: 0,
      isUrgent: false,
      isPast: true,
      label: 'Exam date passed',
    };
  }

  const totalSecondsRemaining = Math.max(0, Math.floor(diffMs / 1000));
  const totalMinutesRemaining = Math.floor(totalSecondsRemaining / 60);
  const totalHoursRemaining = Math.floor(totalMinutesRemaining / 60);
  const daysLeft = Math.floor(totalHoursRemaining / 24);
  const hoursLeft = totalHoursRemaining % 24;
  const minutesLeft = totalMinutesRemaining % 60;
  const secondsLeft = totalSecondsRemaining % 60;
  const isUrgent = daysLeft < 7;

  let label: string;
  if (daysLeft > 0) {
    label = `${daysLeft}d ${hoursLeft}h remaining`;
  } else if (hoursLeft > 0) {
    label = `${hoursLeft}h ${minutesLeft}m remaining`;
  } else if (minutesLeft > 0) {
    label = `${minutesLeft}m ${secondsLeft}s remaining`;
  } else {
    label = `${Math.max(1, secondsLeft)}s remaining`;
  }

  return {
    daysLeft,
    hoursLeft,
    minutesLeft,
    secondsLeft,
    totalHoursRemaining,
    totalSecondsRemaining,
    isUrgent,
    isPast: false,
    label,
  };
}

export function getWeekStartIso(inputDate: Date = new Date()): string {
  const d = new Date(
    Date.UTC(inputDate.getFullYear(), inputDate.getMonth(), inputDate.getDate())
  );
  const day = d.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMonday);
  return d.toISOString().slice(0, 10);
}

export function shiftWeekIso(weekStartIso: string, deltaWeeks: number): string {
  const [y, m, d] = weekStartIso.split('-').map(Number);
  if (!y || !m || !d) return getWeekStartIso();
  const dt = new Date(Date.UTC(y, m - 1, d + deltaWeeks * 7));
  return dt.toISOString().slice(0, 10);
}

export function getIsoWeekNumber(weekStartIso: string): number {
  const [y, m, d] = weekStartIso.split('-').map(Number);
  if (!y || !m || !d) return 1;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  return Math.ceil(((dt.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export function buildWeeklyReminderSchedules(params: {
  firstScheduledIso: string;
  repeatWeeks: number;
}): Array<{ weekIndex: number; scheduledForIso: string; weekStartIso: string; weekNumber: number }> {
  const safeWeeks = Math.max(1, Math.min(12, Math.round(params.repeatWeeks || 1)));
  const baseMs = new Date(params.firstScheduledIso).getTime();
  if (!Number.isFinite(baseMs)) return [];
  const results: Array<{ weekIndex: number; scheduledForIso: string; weekStartIso: string; weekNumber: number }> = [];
  for (let i = 0; i < safeWeeks; i += 1) {
    const dt = new Date(baseMs + i * 7 * 24 * 60 * 60 * 1000);
    const weekStartIso = getWeekStartIso(dt);
    results.push({
      weekIndex: i + 1,
      scheduledForIso: dt.toISOString(),
      weekStartIso,
      weekNumber: getIsoWeekNumber(weekStartIso),
    });
  }
  return results;
}

export function formatWeekRangeLabel(weekStartIso: string): string {
  const [y, m, d] = weekStartIso.split('-').map(Number);
  if (!y || !m || !d) return weekStartIso;
  const start = new Date(Date.UTC(y, m - 1, d));
  const end = new Date(Date.UTC(y, m - 1, d + 6));
  const fmt = new Intl.DateTimeFormat('en-ZM', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `Week ${getIsoWeekNumber(weekStartIso)} · ${fmt.format(start)} – ${fmt.format(end)}, ${end.getUTCFullYear()}`;
}

export interface WeeklyProgressSummary {
  totalTopics: number;
  completedTopics: number;
  percentComplete: number;
  totalSessionsCompleted: number;
  totalSessionsTarget: number;
}

export function summarizeWeeklyTopics(topics: WeeklyStudyTopic[]): WeeklyProgressSummary {
  const totalTopics = topics.length;
  const completedTopics = topics.filter(
    (t) => t.is_completed || (t.target_sessions > 0 && t.completed_sessions >= t.target_sessions)
  ).length;
  const totalSessionsCompleted = topics.reduce((sum, t) => sum + Math.max(0, t.completed_sessions), 0);
  const totalSessionsTarget = topics.reduce((sum, t) => sum + Math.max(1, t.target_sessions), 0);

  const percentComplete =
    totalTopics === 0
      ? 0
      : totalSessionsTarget > 0
      ? Math.min(100, Math.round((totalSessionsCompleted / totalSessionsTarget) * 100))
      : Math.round((completedTopics / totalTopics) * 100);

  return {
    totalTopics,
    completedTopics,
    percentComplete,
    totalSessionsCompleted,
    totalSessionsTarget,
  };
}

export function escapeReminderHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildEmailReminderSubject(
  reminderType: ReminderType,
  messageBody: string
): string {
  const cleanMsg = messageBody.trim().replace(/\s+/g, ' ');
  const prefix =
    reminderType === 'exam_countdown'
      ? 'My Scholar Exam Reminder'
      : reminderType === 'weekly_topic'
      ? 'My Scholar Study Topic Reminder'
      : 'My Scholar Study Reminder';
  if (!cleanMsg) return prefix;
  const snippet = cleanMsg.length > 56 ? `${cleanMsg.slice(0, 53)}…` : cleanMsg;
  return `${prefix} · ${snippet}`;
}

export function buildEmailReminderHtml(params: {
  subject: string;
  messageBody: string;
  recipientName?: string | null;
}): string {
  const safeSubject = escapeReminderHtml(params.subject);
  const safeName = escapeReminderHtml(params.recipientName?.trim() || 'Scholar');
  const safeBody = escapeReminderHtml(params.messageBody.trim()).replace(/\r?\n/g, '<br />');
  return [
    '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,sans-serif;color:#0f172a;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;">',
    '<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">',
    '<p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#1E3A5F;">My Scholar · Study Reminder</p>',
    `<h1 style="margin:0 0 14px;font-size:20px;color:#0f172a;">${safeSubject}</h1>`,
    `<p style="margin:0 0 12px;font-size:14px;color:#334155;">Hello ${safeName},</p>`,
    `<div style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#1e293b;">${safeBody}</div>`,
    '<p style="margin:0 0 18px;"><a href="https://my-scholar.fly.dev" style="display:inline-block;background:#1E3A5F;color:#ffffff;text-decoration:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px;">Open My Scholar</a></p>',
    '<hr style="border:0;border-top:1px solid #e2e8f0;margin:18px 0;" />',
    '<p style="margin:0;font-size:12px;color:#64748b;">Support: <strong>myscholarsupport@axiomtech.run.place</strong> · my-scholar.fly.dev</p>',
    '</div>',
    '</div>',
  ].join('');
}

export function validateExamCountdownForm(values: {
  courseCode: string;
  examTitle: string;
  examDate: string;
}): string | null {
  if (!values.courseCode.trim()) return 'Enter a course code (e.g. EC201).';
  if (!values.examTitle.trim()) return 'Enter the exam title.';
  if (!values.examDate.trim()) return 'Select the exam date and time.';
  const ts = new Date(values.examDate).getTime();
  if (!Number.isFinite(ts)) return 'Enter a valid exam date and time.';
  return null;
}

export function validateWeeklyTopicForm(values: {
  courseCode: string;
  topicTitle: string;
  targetSessions: number;
}): string | null {
  if (!values.courseCode.trim()) return 'Enter a course code.';
  if (!values.topicTitle.trim()) return 'Enter a study topic title.';
  if (!Number.isFinite(values.targetSessions) || values.targetSessions < 1 || values.targetSessions > 30) {
    return 'Target sessions must be between 1 and 30.';
  }
  return null;
}

export function validateReminderForm(values: {
  scheduledFor: string;
  messageBody: string;
  channel: ReminderChannel;
  email: string | null | undefined;
}): string | null {
  if (!values.scheduledFor.trim()) return 'Select when this reminder should trigger.';
  const ts = new Date(values.scheduledFor).getTime();
  if (!Number.isFinite(ts)) return 'Enter a valid reminder date and time.';
  if (!values.messageBody.trim()) return 'Enter a reminder message.';
  const cleanEmail = String(values.email ?? '').trim().toLowerCase();
  if (
    (values.channel === 'email' || values.channel === 'both') &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
  ) {
    return 'Add a valid email address in your Profile Settings first for email reminders.';
  }
  return null;
}

export function buildDefaultExamAlertScheduleIso(
  examDateIso: string,
  nowMs: number = Date.now()
): string {
  const examMs = new Date(examDateIso).getTime();
  const oneDayBefore = examMs - 24 * 60 * 60 * 1000;
  const chosenMs =
    Number.isFinite(oneDayBefore) && oneDayBefore > nowMs + 15 * 60 * 1000
      ? oneDayBefore
      : nowMs + 60 * 60 * 1000;
  return new Date(chosenMs).toISOString();
}

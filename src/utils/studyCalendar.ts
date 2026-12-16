export type ReminderChannel = 'push' | 'whatsapp' | 'both';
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
  reminder_type: string;
  channel: string;
  scheduled_for: string;
  message_body: string;
  delivery_status: string | null;
  recipient_phone: string | null;
  created_at?: string;
}

export interface ExamCountdownStatus {
  daysLeft: number;
  hoursLeft: number;
  totalHoursRemaining: number;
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
      totalHoursRemaining: 0,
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
      totalHoursRemaining: 0,
      isUrgent: false,
      isPast: true,
      label: 'Exam date passed',
    };
  }

  const totalHoursRemaining = Math.floor(diffMs / (1000 * 60 * 60));
  const daysLeft = Math.floor(totalHoursRemaining / 24);
  const hoursLeft = totalHoursRemaining % 24;
  const isUrgent = daysLeft < 7;

  const label =
    daysLeft > 0
      ? `${daysLeft}d ${hoursLeft}h remaining`
      : `${Math.max(1, hoursLeft)}h remaining`;

  return {
    daysLeft,
    hoursLeft,
    totalHoursRemaining,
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
  return `${fmt.format(start)} – ${fmt.format(end)}, ${end.getUTCFullYear()}`;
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

export function sanitizePhoneForWhatsApp(phoneNumber: string | null | undefined): string {
  if (!phoneNumber) return '';
  return phoneNumber.replace(/[^\d]/g, '');
}

export function buildWhatsAppReminderLink(
  phoneNumber: string | null | undefined,
  messageBody: string
): string {
  const digits = sanitizePhoneForWhatsApp(phoneNumber);
  const encodedText = encodeURIComponent(messageBody.trim());
  if (!digits) {
    return `https://wa.me/?text=${encodedText}`;
  }
  return `https://wa.me/${digits}?text=${encodedText}`;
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
  phoneNumber: string | null | undefined;
}): string | null {
  if (!values.scheduledFor.trim()) return 'Select when this reminder should trigger.';
  const ts = new Date(values.scheduledFor).getTime();
  if (!Number.isFinite(ts)) return 'Enter a valid reminder date and time.';
  if (!values.messageBody.trim()) return 'Enter a reminder message.';
  if (
    (values.channel === 'whatsapp' || values.channel === 'both') &&
    !sanitizePhoneForWhatsApp(values.phoneNumber)
  ) {
    return 'Add a WhatsApp phone number first (e.g. +260971234567) for WhatsApp reminders.';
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

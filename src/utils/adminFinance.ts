import type { Profile } from './academic';
import type { ShortCourse, ShortCourseEnrollment } from './shortCourses';
import type { CommissionLedgerEntry, TuitionBooking } from './tuition';

export type FinanceStreamKey =
  | 'tuition_session'
  | 'kuzipa_short_course'
  | 'lecturer_short_course'
  | 'paid_material'
  | 'subscription';

export type FinanceSourceFilter = 'all' | 'tuition' | 'short_courses' | 'paid_materials' | 'subscriptions';

export interface RawAdminFinancialTransaction {
  transaction_id: string;
  source_type?: string | null;
  item_label?: string | null;
  payer_name?: string | null;
  lecturer_name?: string | null;
  instructor_name?: string | null;
  gross_amount_zmw?: number | null;
  tax_deducted_zmw?: number | null;
  app_commission_zmw?: number | null;
  app_net_earnings_zmw?: number | null;
  creator_payout_zmw?: number | null;
  commission_rate?: number | null;
  status?: string | null;
  created_at?: string | null;
}

export interface AdminCommissionLedgerRow extends CommissionLedgerEntry {
  paid_out_at?: string | null;
}

export interface FinanceTransactionRow {
  id: string;
  stream: FinanceStreamKey;
  sourceGroup: 'tuition' | 'short_courses' | 'paid_materials' | 'subscriptions';
  typeLabel: string;
  itemTitle: string;
  payerName: string;
  creatorName: string;
  grossAmountZmw: number;
  commissionRateLabel: string;
  appCommissionZmw: number;
  appNetEarningsZmw: number;
  creatorPayoutZmw: number;
  status: string;
  createdAt: string | null;
  commissionLedgerId: string | null;
  canMarkPaidOut: boolean;
  paidOutAt: string | null;
}

export interface AdminFinanceSummary {
  totalAppNetRevenueZmw: number;
  totalGrossVolumeZmw: number;
  totalCommissionsEarnedZmw: number;
  totalCreatorPayoutsZmw: number;
  tuitionSessions: {
    grossZmw: number;
    appEarningsZmw: number;
    commissionZmw: number;
    creatorPayoutZmw: number;
    count: number;
  };
  kuzipaShortCourses: {
    grossZmw: number;
    appEarningsZmw: number;
    count: number;
  };
  lecturerShortCourses: {
    grossZmw: number;
    appEarningsZmw: number;
    commissionZmw: number;
    creatorPayoutZmw: number;
    count: number;
  };
  paidMaterials: {
    grossZmw: number;
    appEarningsZmw: number;
    commissionZmw: number;
    creatorPayoutZmw: number;
    count: number;
  };
  subscriptions: {
    grossZmw: number;
    appEarningsZmw: number;
    tier1Count: number;
    tier2Count: number;
    count: number;
  };
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function toNumber(value: unknown): number {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num : 0;
}

function profileDisplayName(profile: Profile | undefined, fallback: string): string {
  if (!profile) return fallback;
  return profile.full_name?.trim() || `@${profile.username}`;
}

export interface FinancePaymentRecord {
  id: string;
  user_id?: string | null;
  plan?: string | null;
  amount_zmw: number;
  payment_category?: string | null;
  payment_type?: string | null;
  item_type?: string | null;
  payment_purpose?: string | null;
  reference_code?: string | null;
  payment_reference?: string | null;
  lecturer_id?: string | null;
  paper_id?: string | null;
  resource_id?: string | null;
  target_title?: string | null;
  target_label?: string | null;
  status?: string | null;
  verification_status?: string | null;
  created_at?: string | null;
  payer?: {
    id: string;
    username: string;
    full_name: string | null;
  } | null;
  metadata?: Record<string, unknown> | null;
}

export function buildAdminFinanceReport(params: {
  adminTransactions: RawAdminFinancialTransaction[];
  commissionLedger: AdminCommissionLedgerRow[];
  bookings: TuitionBooking[];
  enrollments: ShortCourseEnrollment[];
  shortCourses: ShortCourse[];
  profiles: Profile[];
  payments?: FinancePaymentRecord[];
  nowMs?: number;
}): {
  rows: FinanceTransactionRow[];
  summary: AdminFinanceSummary;
} {
  const nowMs = params.nowMs ?? Date.now();
  const profileMap = new Map(params.profiles.map((p) => [p.id, p]));
  const bookingMap = new Map(params.bookings.map((b) => [b.id, b]));
  const courseMap = new Map(params.shortCourses.map((c) => [c.id, c]));
  const enrollmentMap = new Map(params.enrollments.map((e) => [e.id, e]));
  const enrollmentByPaymentId = new Map(
    params.enrollments.filter((e) => e.payment_id).map((e) => [e.payment_id as string, e])
  );

  const ledgerById = new Map(params.commissionLedger.map((c) => [c.id, c]));
  const ledgerByBookingId = new Map<string, AdminCommissionLedgerRow>();
  for (const cl of params.commissionLedger) {
    if (cl.booking_id) {
      ledgerByBookingId.set(cl.booking_id, cl);
    }
  }

  const coveredLedgerIds = new Set<string>();
  const coveredEnrollmentIds = new Set<string>();
  const coveredPaidMaterialPaymentIds = new Set<string>();
  let hasSubscriptionTransactions = false;

  const rows: FinanceTransactionRow[] = [];

  for (const raw of params.adminTransactions) {
    const srcLower = (raw.source_type ?? (raw as { transaction_type?: string }).transaction_type ?? '').trim().toLowerCase();
    const gross = roundMoney(toNumber(raw.gross_amount_zmw));
    const appCommission = roundMoney(toNumber(raw.app_commission_zmw ?? (raw as { platform_fee_zmw?: number }).platform_fee_zmw));
    const appNet = roundMoney(toNumber(raw.app_net_earnings_zmw ?? (raw as { net_amount_zmw?: number }).net_amount_zmw));
    const creatorPayout = roundMoney(toNumber(raw.creator_payout_zmw));

    if (srcLower.includes('paid_material') || srcLower === 'paper' || srcLower.includes('material')) {
      const rawRecord = raw as unknown as Record<string, unknown>;
      const rawMeta =
        rawRecord.metadata && typeof rawRecord.metadata === 'object'
          ? (rawRecord.metadata as Record<string, unknown>)
          : {};
      const linkedPayId = String(
        rawMeta.payment_id ?? rawRecord.reference ?? raw.transaction_id ?? ''
      ).trim();
      if (linkedPayId) {
        coveredPaidMaterialPaymentIds.add(linkedPayId);
      }
      const metaCreatorPayout = roundMoney(
        toNumber(raw.creator_payout_zmw ?? rawMeta.creator_payout_zmw)
      );
      const isLecturerShare = metaCreatorPayout > 0 || appCommission > 0;
      rows.push({
        id: String(raw.transaction_id || rawRecord.id || `mat-${rows.length + 1}`),
        stream: 'paid_material',
        sourceGroup: 'paid_materials',
        typeLabel: 'Paid Material',
        itemTitle:
          raw.item_label ||
          (typeof rawRecord.notes === 'string' ? rawRecord.notes : '') ||
          'Paid Study Material',
        payerName: raw.payer_name || 'Student',
        creatorName:
          raw.lecturer_name ||
          raw.instructor_name ||
          (typeof rawMeta.creator_name === 'string' ? rawMeta.creator_name : '') ||
          'MyScholar Platform',
        grossAmountZmw: gross,
        commissionRateLabel: isLecturerShare ? '30% Commission' : '100% Platform',
        appCommissionZmw: appCommission,
        appNetEarningsZmw: appNet || (isLecturerShare ? appCommission : gross),
        creatorPayoutZmw: metaCreatorPayout,
        status: raw.status || 'completed',
        createdAt: raw.created_at ?? null,
        commissionLedgerId: null,
        canMarkPaidOut: false,
        paidOutAt: null,
      });
      continue;
    }

    if (srcLower.includes('sub')) {
      hasSubscriptionTransactions = true;
      rows.push({
        id: raw.transaction_id || `sub-${rows.length + 1}`,
        stream: 'subscription',
        sourceGroup: 'subscriptions',
        typeLabel: 'Subscription',
        itemTitle: raw.item_label || 'MyScholar Plan Subscription',
        payerName: raw.payer_name || 'Subscriber',
        creatorName: 'MyScholar Platform',
        grossAmountZmw: gross,
        commissionRateLabel: '100% Platform',
        appCommissionZmw: appCommission,
        appNetEarningsZmw: appNet || gross,
        creatorPayoutZmw: creatorPayout,
        status: raw.status || 'active',
        createdAt: raw.created_at ?? null,
        commissionLedgerId: null,
        canMarkPaidOut: false,
        paidOutAt: null,
      });
      continue;
    }

    if (srcLower.includes('tuition') || srcLower.includes('booking') || srcLower.includes('commission')) {
      const matchedLedger =
        ledgerById.get(raw.transaction_id) ?? ledgerByBookingId.get(raw.transaction_id);
      if (matchedLedger) {
        coveredLedgerIds.add(matchedLedger.id);
      }
      const matchedBooking = matchedLedger?.booking_id
        ? bookingMap.get(matchedLedger.booking_id)
        : bookingMap.get(raw.transaction_id);

      const lecturerProfile = matchedLedger
        ? profileMap.get(matchedLedger.lecturer_id)
        : matchedBooking
        ? profileMap.get(matchedBooking.lecturer_id)
        : undefined;
      const studentProfile = matchedBooking ? profileMap.get(matchedBooking.student_id) : undefined;

      const resolvedStatus = matchedLedger?.payout_status || raw.status || 'held_in_escrow';
      const canMarkPaidOut = Boolean(matchedLedger && resolvedStatus !== 'paid_out');

      rows.push({
        id: raw.transaction_id || `tuition-${rows.length + 1}`,
        stream: 'tuition_session',
        sourceGroup: 'tuition',
        typeLabel: 'Tuition Session',
        itemTitle:
          raw.item_label ||
          (matchedBooking ? `${matchedBooking.course_code} Tuition Session` : 'Tuition Session'),
        payerName: raw.payer_name || profileDisplayName(studentProfile, 'Student'),
        creatorName:
          raw.lecturer_name ||
          raw.instructor_name ||
          profileDisplayName(lecturerProfile, 'Verified Lecturer'),
        grossAmountZmw: gross,
        commissionRateLabel: '30% Commission',
        appCommissionZmw: appCommission,
        appNetEarningsZmw: appNet,
        creatorPayoutZmw: creatorPayout,
        status: resolvedStatus,
        createdAt: raw.created_at ?? matchedLedger?.created_at ?? null,
        commissionLedgerId: matchedLedger?.id ?? null,
        canMarkPaidOut,
        paidOutAt: matchedLedger?.paid_out_at ?? null,
      });
      continue;
    }

    // Short course or generic enrollment transaction
    const enrollment =
      enrollmentMap.get(raw.transaction_id) ?? enrollmentByPaymentId.get(raw.transaction_id);
    if (enrollment) {
      coveredEnrollmentIds.add(enrollment.id);
    }
    const course = enrollment ? courseMap.get(enrollment.course_id) : undefined;
    const isLecturerLed =
      srcLower.includes('lecturer') ||
      course?.instructor_type === 'lecturer' ||
      creatorPayout > 0;

    const studentProfile = enrollment ? profileMap.get(enrollment.user_id) : undefined;
    const creatorName = isLecturerLed
      ? raw.lecturer_name ||
        raw.instructor_name ||
        course?.instructor_display_name ||
        (course?.lecturer_id
          ? profileDisplayName(profileMap.get(course.lecturer_id), 'Lecturer')
          : 'Lecturer')
      : 'Kuzipa AI';

    rows.push({
      id: raw.transaction_id || `course-${rows.length + 1}`,
      stream: isLecturerLed ? 'lecturer_short_course' : 'kuzipa_short_course',
      sourceGroup: 'short_courses',
      typeLabel: isLecturerLed ? 'Lecturer Short Course' : 'Kuzipa Short Course',
      itemTitle: raw.item_label || course?.title || 'Short Course Enrollment',
      payerName: raw.payer_name || profileDisplayName(studentProfile, 'Student'),
      creatorName,
      grossAmountZmw: gross,
      commissionRateLabel: isLecturerLed ? '30% Commission' : '100% Platform',
      appCommissionZmw: appCommission,
      appNetEarningsZmw: appNet,
      creatorPayoutZmw: creatorPayout,
      status: raw.status || 'completed',
      createdAt: raw.created_at ?? enrollment?.enrolled_at ?? null,
      commissionLedgerId: null,
      canMarkPaidOut: false,
      paidOutAt: null,
    });
  }

  // Fallback for commission_ledger rows not already present in admin_financial_transactions
  for (const cl of params.commissionLedger) {
    if (coveredLedgerIds.has(cl.id)) continue;
    const booking = cl.booking_id ? bookingMap.get(cl.booking_id) : undefined;
    const studentProfile = booking ? profileMap.get(booking.student_id) : undefined;
    const lecturerProfile = profileMap.get(cl.lecturer_id);
    const gross = roundMoney(toNumber(cl.gross_amount_zmw));
    const commission = roundMoney(toNumber(cl.platform_commission_zmw));
    const lecturerNet = roundMoney(toNumber(cl.lecturer_net_zmw));

    rows.push({
      id: `cl-${cl.id}`,
      stream: 'tuition_session',
      sourceGroup: 'tuition',
      typeLabel: 'Tuition Session',
      itemTitle: booking ? `${booking.course_code} Tuition Session` : 'Tuition Session',
      payerName: profileDisplayName(studentProfile, 'Student'),
      creatorName: profileDisplayName(lecturerProfile, 'Verified Lecturer'),
      grossAmountZmw: gross,
      commissionRateLabel: '30% Commission',
      appCommissionZmw: commission,
      appNetEarningsZmw: commission,
      creatorPayoutZmw: lecturerNet,
      status: cl.payout_status,
      createdAt: cl.created_at,
      commissionLedgerId: cl.id,
      canMarkPaidOut: cl.payout_status !== 'paid_out',
      paidOutAt: cl.paid_out_at ?? null,
    });
  }

  // Fallback for short_course_enrollments not already present in admin_financial_transactions
  for (const enr of params.enrollments) {
    if (coveredEnrollmentIds.has(enr.id)) continue;
    const course = courseMap.get(enr.course_id);
    const studentProfile = profileMap.get(enr.user_id);
    const gross = roundMoney(toNumber(enr.amount_paid_zmw));
    const isLecturerLed = course?.instructor_type === 'lecturer';
    const commission = isLecturerLed ? roundMoney(gross * 0.3) : 0;
    const appNet = isLecturerLed ? commission : gross;
    const creatorPayout = isLecturerLed
      ? roundMoney(enr.lecturer_credit_zmw ?? gross - commission)
      : 0;

    rows.push({
      id: `sc-${enr.id}`,
      stream: isLecturerLed ? 'lecturer_short_course' : 'kuzipa_short_course',
      sourceGroup: 'short_courses',
      typeLabel: isLecturerLed ? 'Lecturer Short Course' : 'Kuzipa Short Course',
      itemTitle: course?.title || 'Short Course Enrollment',
      payerName: profileDisplayName(studentProfile, 'Student'),
      creatorName: isLecturerLed
        ? course?.instructor_display_name ||
          (course?.lecturer_id
            ? profileDisplayName(profileMap.get(course.lecturer_id), 'Lecturer')
            : 'Lecturer')
        : 'Kuzipa AI',
      grossAmountZmw: gross,
      commissionRateLabel: isLecturerLed ? '30% Commission' : '100% Platform',
      appCommissionZmw: commission,
      appNetEarningsZmw: appNet,
      creatorPayoutZmw: creatorPayout,
      status: enr.completed_at ? 'completed' : 'enrolled',
      createdAt: enr.enrolled_at,
      commissionLedgerId: null,
      canMarkPaidOut: false,
      paidOutAt: null,
    });
  }

  // Fallback for manual ZMW Tuition payments not already settled in commission_ledger / admin_financial_transactions
  const coveredBookingIds = new Set<string>();
  for (const cl of params.commissionLedger) {
    if (cl.booking_id) coveredBookingIds.add(cl.booking_id);
  }
  for (const pay of params.payments ?? []) {
    const cat = String(pay.payment_category ?? '').trim().toLowerCase();
    const plan = String(pay.plan ?? '').trim().toLowerCase();
    const isTuition =
      cat === 'tuition' || plan === 'tuition_booking' || plan.startsWith('tuition_booking:');
    if (!isTuition) continue;

    const meta = (pay.metadata && typeof pay.metadata === 'object' ? pay.metadata : {}) as Record<
      string,
      unknown
    >;
    let bookingId = typeof meta.booking_id === 'string' ? meta.booking_id : '';
    if (!bookingId && plan.startsWith('tuition_booking:')) {
      bookingId = String(pay.plan ?? '').slice('tuition_booking:'.length).trim();
    }
    if (bookingId && coveredBookingIds.has(bookingId)) continue;

    const statusLower = String(pay.status ?? 'pending').toLowerCase();
    const verLower = String(pay.verification_status ?? '').toLowerCase();
    if (statusLower === 'rejected' || verLower === 'rejected') continue;
    const isVerified =
      statusLower === 'approved' || statusLower === 'completed' || verLower === 'verified';

    const matchedBooking = bookingId ? bookingMap.get(bookingId) : undefined;
    const lecturerProfile = matchedBooking ? profileMap.get(matchedBooking.lecturer_id) : undefined;
    const studentProfile = pay.user_id ? profileMap.get(pay.user_id) : undefined;
    const gross = roundMoney(toNumber(pay.amount_zmw));
    const commission = isVerified ? roundMoney(gross * 0.3) : 0;
    const creatorShare = isVerified ? roundMoney(gross - commission) : 0;
    const refCode = pay.reference_code?.trim() || pay.payment_reference?.trim() || '';

    rows.push({
      id: `tpay-${pay.id}`,
      stream: 'tuition_session',
      sourceGroup: 'tuition',
      typeLabel: 'ZMW Tuition',
      itemTitle:
        pay.payment_purpose?.trim() ||
        (matchedBooking ? `${matchedBooking.course_code} Tuition Session` : 'Tuition Booking') +
          (refCode ? ` · Ref: ${refCode}` : ''),
      payerName: pay.payer
        ? pay.payer.full_name?.trim() || `@${pay.payer.username}`
        : profileDisplayName(studentProfile, 'Student'),
      creatorName:
        (typeof meta.lecturer_name === 'string' ? meta.lecturer_name : '') ||
        profileDisplayName(lecturerProfile, 'Verified Lecturer'),
      grossAmountZmw: gross,
      commissionRateLabel: isVerified ? '30% Commission' : 'Pending Verification',
      appCommissionZmw: commission,
      appNetEarningsZmw: commission,
      creatorPayoutZmw: creatorShare,
      status: isVerified ? 'verified' : 'pending_verification',
      createdAt: pay.created_at ?? null,
      commissionLedgerId: null,
      canMarkPaidOut: false,
      paidOutAt: null,
    });
  }

  // Fallback for Paid Material / Paper purchases not already present in admin_financial_transactions
  for (const pay of params.payments ?? []) {
    if (coveredPaidMaterialPaymentIds.has(pay.id)) continue;
    const cat = String(pay.payment_category ?? pay.payment_type ?? '').trim().toLowerCase();
    const itemType = String(pay.item_type ?? '').trim().toLowerCase();
    const plan = String(pay.plan ?? '').trim().toLowerCase();
    const isPaidMaterial =
      cat === 'paid_material' ||
      cat === 'paper' ||
      itemType === 'paid_material' ||
      itemType === 'paper' ||
      plan === 'paid_material' ||
      plan === 'paper' ||
      plan.startsWith('paid_material:') ||
      plan.startsWith('paper:');
    if (!isPaidMaterial) continue;

    const statusLower = String(pay.status ?? 'pending').toLowerCase();
    const verLower = String(pay.verification_status ?? '').toLowerCase();
    if (
      statusLower === 'rejected' ||
      statusLower === 'refunded' ||
      statusLower === 'cancelled' ||
      statusLower === 'chargeback' ||
      verLower === 'rejected' ||
      verLower === 'refunded' ||
      verLower === 'cancelled' ||
      verLower === 'chargeback'
    ) {
      continue;
    }

    const isVerified =
      statusLower === 'approved' || statusLower === 'completed' || verLower === 'verified';
    const meta = (pay.metadata && typeof pay.metadata === 'object' ? pay.metadata : {}) as Record<
      string,
      unknown
    >;
    const lecturerId = String(pay.lecturer_id ?? meta.lecturer_id ?? '').trim();
    const uploaderProfile = lecturerId ? profileMap.get(lecturerId) : undefined;
    const isLecturerCreator = Boolean(
      uploaderProfile && String(uploaderProfile.role).toLowerCase() === 'lecturer'
    );

    const studentProfile = pay.user_id ? profileMap.get(pay.user_id) : undefined;
    const gross = roundMoney(toNumber(pay.amount_zmw));
    const commission = isVerified && isLecturerCreator ? roundMoney(gross * 0.3) : 0;
    const creatorShare = isVerified && isLecturerCreator ? roundMoney(gross - commission) : 0;
    const appNet = isVerified ? (isLecturerCreator ? commission : gross) : 0;
    const refCode = pay.reference_code?.trim() || pay.payment_reference?.trim() || '';
    const baseTitle =
      pay.target_label?.trim() ||
      pay.target_title?.trim() ||
      (typeof meta.target_title === 'string' ? meta.target_title.trim() : '') ||
      pay.payment_purpose?.trim() ||
      'Paid Study Material Unlock';

    rows.push({
      id: `matpay-${pay.id}`,
      stream: 'paid_material',
      sourceGroup: 'paid_materials',
      typeLabel: 'Paid Material',
      itemTitle: refCode ? `${baseTitle} · Ref: ${refCode}` : baseTitle,
      payerName: pay.payer
        ? pay.payer.full_name?.trim() || `@${pay.payer.username}`
        : profileDisplayName(studentProfile, 'Student'),
      creatorName: isLecturerCreator
        ? profileDisplayName(uploaderProfile, 'Verified Lecturer')
        : 'MyScholar Platform',
      grossAmountZmw: gross,
      commissionRateLabel: !isVerified
        ? 'Pending Verification'
        : isLecturerCreator
          ? '30% Commission'
          : '100% Platform',
      appCommissionZmw: commission,
      appNetEarningsZmw: appNet,
      creatorPayoutZmw: creatorShare,
      status: isVerified ? 'verified' : 'pending_verification',
      createdAt: pay.created_at ?? null,
      commissionLedgerId: null,
      canMarkPaidOut: false,
      paidOutAt: null,
    });
  }

  // Add active paid subscriptions from profiles if not already tracked in admin_financial_transactions
  let tier1Count = 0;
  let tier2Count = 0;
  if (!hasSubscriptionTransactions) {
    for (const p of params.profiles) {
      const tier = (p.subscription_tier ?? '').trim().toLowerCase();
      if (tier !== 'tier_1' && tier !== 'tier_2' && tier !== 'tier_2_pro' && tier !== 'monthly') {
        continue;
      }
      const subEndMs = p.subscription_ends_at ? Date.parse(p.subscription_ends_at) : NaN;
      const isActive = !p.subscription_ends_at || (Number.isFinite(subEndMs) && subEndMs > nowMs);
      if (!isActive) continue;

      const priceZmw = 30;
      tier2Count += 1;

      rows.push({
        id: `sub-${p.id}`,
        stream: 'subscription',
        sourceGroup: 'subscriptions',
        typeLabel: 'Subscription',
        itemTitle: 'MyScholar Monthly Plan (ZMW 30/mo)',
        payerName: profileDisplayName(p, `@${p.username}`),
        creatorName: 'MyScholar Platform',
        grossAmountZmw: priceZmw,
        commissionRateLabel: '100% Platform',
        appCommissionZmw: 0,
        appNetEarningsZmw: priceZmw,
        creatorPayoutZmw: 0,
        status: 'active',
        createdAt: p.created_at ?? null,
        commissionLedgerId: null,
        canMarkPaidOut: false,
        paidOutAt: null,
      });
    }
  }

  rows.sort((a, b) => {
    const aMs = a.createdAt ? Date.parse(a.createdAt) : 0;
    const bMs = b.createdAt ? Date.parse(b.createdAt) : 0;
    return bMs - aMs;
  });

  const summary: AdminFinanceSummary = {
    totalAppNetRevenueZmw: 0,
    totalGrossVolumeZmw: 0,
    totalCommissionsEarnedZmw: 0,
    totalCreatorPayoutsZmw: 0,
    tuitionSessions: {
      grossZmw: 0,
      appEarningsZmw: 0,
      commissionZmw: 0,
      creatorPayoutZmw: 0,
      count: 0,
    },
    kuzipaShortCourses: {
      grossZmw: 0,
      appEarningsZmw: 0,
      count: 0,
    },
    lecturerShortCourses: {
      grossZmw: 0,
      appEarningsZmw: 0,
      commissionZmw: 0,
      creatorPayoutZmw: 0,
      count: 0,
    },
    paidMaterials: {
      grossZmw: 0,
      appEarningsZmw: 0,
      commissionZmw: 0,
      creatorPayoutZmw: 0,
      count: 0,
    },
    subscriptions: {
      grossZmw: 0,
      appEarningsZmw: 0,
      tier1Count,
      tier2Count,
      count: 0,
    },
  };

  for (const row of rows) {
    summary.totalGrossVolumeZmw += row.grossAmountZmw;
    summary.totalCommissionsEarnedZmw += row.appCommissionZmw;
    summary.totalAppNetRevenueZmw += row.appNetEarningsZmw;
    summary.totalCreatorPayoutsZmw += row.creatorPayoutZmw;

    if (row.stream === 'tuition_session') {
      summary.tuitionSessions.grossZmw += row.grossAmountZmw;
      summary.tuitionSessions.appEarningsZmw += row.appNetEarningsZmw;
      summary.tuitionSessions.commissionZmw += row.appCommissionZmw;
      summary.tuitionSessions.creatorPayoutZmw += row.creatorPayoutZmw;
      summary.tuitionSessions.count += 1;
    } else if (row.stream === 'kuzipa_short_course') {
      summary.kuzipaShortCourses.grossZmw += row.grossAmountZmw;
      summary.kuzipaShortCourses.appEarningsZmw += row.appNetEarningsZmw;
      summary.kuzipaShortCourses.count += 1;
    } else if (row.stream === 'lecturer_short_course') {
      summary.lecturerShortCourses.grossZmw += row.grossAmountZmw;
      summary.lecturerShortCourses.appEarningsZmw += row.appNetEarningsZmw;
      summary.lecturerShortCourses.commissionZmw += row.appCommissionZmw;
      summary.lecturerShortCourses.creatorPayoutZmw += row.creatorPayoutZmw;
      summary.lecturerShortCourses.count += 1;
    } else if (row.stream === 'paid_material') {
      summary.paidMaterials.grossZmw += row.grossAmountZmw;
      summary.paidMaterials.appEarningsZmw += row.appNetEarningsZmw;
      summary.paidMaterials.commissionZmw += row.appCommissionZmw;
      summary.paidMaterials.creatorPayoutZmw += row.creatorPayoutZmw;
      summary.paidMaterials.count += 1;
    } else if (row.stream === 'subscription') {
      summary.subscriptions.grossZmw += row.grossAmountZmw;
      summary.subscriptions.appEarningsZmw += row.appNetEarningsZmw;
      summary.subscriptions.count += 1;
      if (hasSubscriptionTransactions) {
        summary.subscriptions.tier2Count += 1;
      }
    }
  }

  summary.totalAppNetRevenueZmw = roundMoney(summary.totalAppNetRevenueZmw);
  summary.totalGrossVolumeZmw = roundMoney(summary.totalGrossVolumeZmw);
  summary.totalCommissionsEarnedZmw = roundMoney(summary.totalCommissionsEarnedZmw);
  summary.totalCreatorPayoutsZmw = roundMoney(summary.totalCreatorPayoutsZmw);

  summary.tuitionSessions.grossZmw = roundMoney(summary.tuitionSessions.grossZmw);
  summary.tuitionSessions.appEarningsZmw = roundMoney(summary.tuitionSessions.appEarningsZmw);
  summary.tuitionSessions.commissionZmw = roundMoney(summary.tuitionSessions.commissionZmw);
  summary.tuitionSessions.creatorPayoutZmw = roundMoney(summary.tuitionSessions.creatorPayoutZmw);

  summary.kuzipaShortCourses.grossZmw = roundMoney(summary.kuzipaShortCourses.grossZmw);
  summary.kuzipaShortCourses.appEarningsZmw = roundMoney(summary.kuzipaShortCourses.appEarningsZmw);

  summary.lecturerShortCourses.grossZmw = roundMoney(summary.lecturerShortCourses.grossZmw);
  summary.lecturerShortCourses.appEarningsZmw = roundMoney(
    summary.lecturerShortCourses.appEarningsZmw
  );
  summary.lecturerShortCourses.commissionZmw = roundMoney(
    summary.lecturerShortCourses.commissionZmw
  );
  summary.lecturerShortCourses.creatorPayoutZmw = roundMoney(
    summary.lecturerShortCourses.creatorPayoutZmw
  );

  summary.paidMaterials.grossZmw = roundMoney(summary.paidMaterials.grossZmw);
  summary.paidMaterials.appEarningsZmw = roundMoney(summary.paidMaterials.appEarningsZmw);
  summary.paidMaterials.commissionZmw = roundMoney(summary.paidMaterials.commissionZmw);
  summary.paidMaterials.creatorPayoutZmw = roundMoney(summary.paidMaterials.creatorPayoutZmw);

  summary.subscriptions.grossZmw = roundMoney(summary.subscriptions.grossZmw);
  summary.subscriptions.appEarningsZmw = roundMoney(summary.subscriptions.appEarningsZmw);

  return { rows, summary };
}

export function filterAdminFinanceRows(
  rows: FinanceTransactionRow[],
  sourceFilter: FinanceSourceFilter,
  searchQuery: string
): FinanceTransactionRow[] {
  const q = searchQuery.trim().toLowerCase();
  return rows.filter((row) => {
    if (sourceFilter !== 'all' && row.sourceGroup !== sourceFilter) {
      return false;
    }
    if (!q) return true;
    const hay = [
      row.typeLabel,
      row.itemTitle,
      row.payerName,
      row.creatorName,
      row.status,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

export function formatFinanceStatusLabel(status: string | null | undefined): string {
  switch ((status ?? '').toLowerCase()) {
    case 'paid_out':
      return 'Paid Out';
    case 'ready_for_payout':
      return 'Ready for Payout';
    case 'held_in_escrow':
      return 'Held in Escrow';
    case 'verified':
      return 'Verified';
    case 'pending_verification':
      return 'Awaiting Verification';
    case 'completed':
      return 'Completed';
    case 'active':
      return 'Active Plan';
    case 'enrolled':
      return 'Enrolled';
    default:
      return status ? status.replace(/_/g, ' ') : 'Recorded';
  }
}

import { Router, type Request, type Response } from 'express';
import {
  isSafeHttpOrRelativeImageUrl,
  normalizeAvailabilityText,
  normalizeCoursesTaughtTags,
  normalizeLecturerVerificationStatus,
  normalizeTeachingMode,
} from '../../src/utils/lecturerOnboarding.ts';
import { getSafeExternalHttpUrl } from '../../src/utils/tuition.ts';
import { readExtendedProfileStorageBackup } from '../lib/lecturerMetadata.ts';

export interface TuitionBookingsRouteDeps {
  supabaseUrl: string;
  getServerKey: () => { key: string; usingServiceRole: boolean };
  verifyUser: (authHeader: string | undefined) => Promise<{
    valid: boolean;
    userId?: string;
    email?: string;
    isAdmin?: boolean;
    isFallbackProfile?: boolean;
  }>;
  logError: (scope: string, err: unknown) => void;
}

const ALLOWED_HOURS = new Set([0.5, 1, 1.5, 2, 2.5, 3, 4]);
const ALLOWED_PAYMENT_METHODS = new Set(['airtel_money', 'mtn_momo', 'zamtel_money', 'bank_transfer']);

function isMissingColumnError(status: number, message: string): boolean {
  if (status !== 400 && status !== 404) return false;
  return /column .* does not exist|could not find the .* column|pgrst204|42703/i.test(message);
}

function isCheckConstraintError(status: number, message: string): boolean {
  return (status === 400 || status === 409) && /check constraint|23514/i.test(message);
}

function buildPublicLecturer(
  row: Record<string, unknown>,
  meta?: Record<string, unknown> | null
) {
  const m = meta ?? {};
  const rawStatus =
    row.lecturer_status ?? m.lecturer_status ?? row.verification_status ?? m.verification_status;
  const isVerifiedFlag =
    row.is_verified_lecturer === true ||
    row.lecturer_verified === true ||
    (m.is_verified_lecturer === true && String(rawStatus || '').toLowerCase() === 'approved');
  const status = normalizeLecturerVerificationStatus(rawStatus, isVerifiedFlag);
  const isSuspended = Boolean(row.is_suspended) || status === 'suspended';
  const approved = !isSuspended && status === 'approved' && isVerifiedFlag;

  const rawRate = row.session_rate_zmw ?? m.session_rate_zmw ?? row.hourly_rate_zmw ?? 0;
  const hourlyRate = Number.isFinite(Number(rawRate)) && Number(rawRate) > 0 ? Number(rawRate) : 0;
  const rawDur = Number(row.session_duration_mins ?? m.session_duration_mins ?? 60);
  const defaultDurationMins = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 60;
  const avatarRaw = String(row.avatar_url ?? m.avatar_url ?? '').trim();

  return {
    id: String(row.id ?? ''),
    username: String(row.username ?? ''),
    full_name: row.full_name ? String(row.full_name) : null,
    avatar_url: avatarRaw && isSafeHttpOrRelativeImageUrl(avatarRaw) ? avatarRaw : null,
    institution_id: row.institution_id ? String(row.institution_id) : null,
    institution_name: row.institution_name ? String(row.institution_name) : null,
    is_self_employed: Boolean(row.is_self_employed),
    department: (row.department ?? m.department) ? String(row.department ?? m.department) : null,
    program_id: row.program_id ? String(row.program_id) : null,
    program_name: (row.program_name ?? m.program_name) ? String(row.program_name ?? m.program_name) : null,
    courses_taught: normalizeCoursesTaughtTags(row.courses_taught ?? m.courses_taught ?? row.teachable_courses),
    qualifications: (row.qualifications ?? m.qualifications) ? String(row.qualifications ?? m.qualifications) : null,
    specialization: (row.specialization ?? m.specialization) ? String(row.specialization ?? m.specialization) : null,
    teaching_experience_summary: (row.teaching_experience_summary ?? m.teaching_experience_summary)
      ? String(row.teaching_experience_summary ?? m.teaching_experience_summary)
      : null,
    years_of_experience:
      row.years_of_experience !== undefined && row.years_of_experience !== null
        ? Number(row.years_of_experience)
        : null,
    bio: (row.bio ?? m.bio) ? String(row.bio ?? m.bio) : null,
    session_rate_zmw: hourlyRate,
    hourly_rate_zmw: hourlyRate,
    session_duration_mins: defaultDurationMins,
    teaching_mode: normalizeTeachingMode(row.teaching_mode ?? m.teaching_mode ?? 'online'),
    availability: normalizeAvailabilityText(row.availability ?? m.availability) || null,
    is_verified_lecturer: approved,
    lecturer_verified: approved,
    verification_status: status,
    lecturer_status: status,
    is_suspended: isSuspended,
    correspondence_email: (row.correspondence_email ?? row.email ?? null)
      ? String(row.correspondence_email ?? row.email)
      : null,
    phone_number: (row.phone_number ?? m.phone_number ?? null)
      ? String(row.phone_number ?? m.phone_number)
      : null,
    role: 'lecturer' as const,
  };
}

export function normalizeTuitionBookingStatus(raw: unknown, paymentStatus?: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase();
  const p = String(paymentStatus ?? '').trim().toLowerCase();
  if (s === 'completed') return 'completed';
  if (s === 'confirmed' || s === 'accepted') return 'confirmed';
  if (s === 'declined' || s === 'cancelled' || s === 'payment_rejected') return s === 'declined' ? 'declined' : 'cancelled';
  if (s === 'paid_awaiting_lecturer') return 'paid_awaiting_lecturer';
  if (p === 'completed' || p === 'successful' || p === 'verified' || p === 'approved') {
    return 'paid_awaiting_lecturer';
  }
  if (p === 'rejected') return 'cancelled';
  return 'awaiting_payment_verification';
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const runWorker = async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await worker(items[idx]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => runWorker())
  );
  return results;
}

function rowHasExtendedLecturerColumns(row: Record<string, unknown>): boolean {
  return (
    Object.prototype.hasOwnProperty.call(row, 'is_verified_lecturer') &&
    Object.prototype.hasOwnProperty.call(row, 'lecturer_status')
  );
}

export function createTuitionBookingsRouter(deps: TuitionBookingsRouteDeps): Router {
  const router = Router();

  async function supaFetch(path: string, init: RequestInit = {}) {
    const { key } = deps.getServerKey();
    return fetch(`${deps.supabaseUrl}${path}`, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(12_000),
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  }

  async function fetchAuthMeta(userId: string): Promise<Record<string, unknown> | null> {
    const { key, usingServiceRole } = deps.getServerKey();
    if (!usingServiceRole || !userId || !/^[A-Za-z0-9-]+$/.test(userId)) return null;
    try {
      const [res, storageBackup] = await Promise.all([
        supaFetch(`/auth/v1/admin/users/${encodeURIComponent(userId)}`),
        readExtendedProfileStorageBackup(
          { supabaseUrl: deps.supabaseUrl, serverKey: key, usingServiceRole },
          userId
        ),
      ]);
      const json = res.ok
        ? ((await res.json()) as {
            user_metadata?: { lecturer_verification?: Record<string, unknown> };
          })
        : null;
      const lectMeta = json?.user_metadata?.lecturer_verification ?? null;
      if (!lectMeta && !storageBackup) return null;
      return {
        ...(lectMeta ?? {}),
        ...(storageBackup ?? {}),
      };
    } catch {
      return null;
    }
  }

  async function fetchProfileById(id: string): Promise<Record<string, unknown> | null> {
    const res = await supaFetch(`/rest/v1/profiles?id=eq.${encodeURIComponent(id)}&select=*&limit=1`);
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    return Array.isArray(rows) ? rows[0] ?? null : null;
  }

  async function fetchBookingPaymentsMap(bookingIds: string[]): Promise<Map<string, Record<string, unknown>>> {
    const map = new Map<string, Record<string, unknown>>();
    if (bookingIds.length === 0) return map;
    try {
      const res = await supaFetch(
        '/rest/v1/payments?or=(payment_category.eq.tuition,plan.eq.tuition_booking,plan.like.tuition_booking*)&select=*&order=created_at.desc&limit=500'
      );
      if (!res.ok) return map;
      const rows = (await res.json()) as Array<Record<string, unknown>>;
      const wanted = new Set(bookingIds);
      for (const row of rows) {
        const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, unknown>;
        let bookingId = typeof meta.booking_id === 'string' ? meta.booking_id : '';
        if (!bookingId && typeof row.plan === 'string' && row.plan.startsWith('tuition_booking:')) {
          bookingId = row.plan.split(':')[1] ?? '';
        }
        if (bookingId && wanted.has(bookingId) && !map.has(bookingId)) {
          map.set(bookingId, row);
        }
      }
    } catch {
      // Non-fatal
    }
    return map;
  }

  // 1. GET /api/tuition/lecturers — Public approved lecturers ONLY (no private contact leaked in list? keep needed fields for marketplace cards)
  router.get('/api/tuition/lecturers', async (_req: Request, res: Response) => {
    try {
      const profRes = await supaFetch(
        '/rest/v1/profiles?role=eq.lecturer&select=*&order=full_name.asc&limit=300'
      );
      if (!profRes.ok) {
        res.status(profRes.status).json({ error: 'Unable to load approved lecturers.' });
        return;
      }
      const rows = (await profRes.json()) as Array<Record<string, unknown>>;
      const hydrated = await mapWithConcurrency(rows, 8, async (row) => {
        const meta = rowHasExtendedLecturerColumns(row)
          ? null
          : await fetchAuthMeta(String(row.id ?? ''));
        return buildPublicLecturer(row, meta);
      });
      const verified = hydrated
        .filter((pub) => pub.is_verified_lecturer)
        .map((pub) => ({
          ...pub,
          correspondence_email: null,
          phone_number: null,
        }));
      res.json({ lecturers: verified });
    } catch (err) {
      deps.logError('tuition.lecturers', err);
      res.status(500).json({ error: 'Unable to load marketplace lecturers.' });
    }
  });

  // 2. POST /api/tuition/bookings — Student (or Admin) creates booking + pending manual Mobile Money payment
  router.post('/api/tuition/bookings', async (req: Request, res: Response) => {
    const auth = await deps.verifyUser(req.headers.authorization);
    if (!auth.valid || !auth.userId) {
      res.status(401).json({ error: 'Please sign in to book a tuition session.' });
      return;
    }
    if (auth.isFallbackProfile) {
      res.status(503).json({
        error:
          'Server admin profile is unavailable for booking writes. Configure SUPABASE_SERVICE_ROLE_KEY or use a personal account.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const lecturerId = String(body.lecturer_id ?? body.lecturerId ?? '').trim();
    if (!lecturerId || !/^[A-Za-z0-9-]+$/.test(lecturerId)) {
      res.status(400).json({ error: 'Select a valid verified lecturer.' });
      return;
    }
    if (lecturerId === auth.userId) {
      res.status(400).json({ error: 'You cannot book a tuition session with yourself.' });
      return;
    }

    const courseCode = String(body.course_code ?? body.courseCode ?? '').trim().slice(0, 120);
    if (!courseCode || courseCode.length < 2) {
      res.status(400).json({ error: 'Select a course or subject for this session.' });
      return;
    }

    const topicNote = String(body.topic_note ?? body.topicNote ?? '').trim().slice(0, 1000);
    const rawDate = String(body.session_date ?? body.sessionDateIso ?? '').trim();
    const parsedDate = Date.parse(rawDate);
    if (!rawDate || !Number.isFinite(parsedDate)) {
      res.status(400).json({ error: 'Choose a valid preferred date and time.' });
      return;
    }
    const sessionDateIso = new Date(parsedDate).toISOString();

    const rawDurationMins = Number(body.duration_mins ?? body.durationMins ?? 0);
    const rawHours = Number(body.hours ?? (rawDurationMins > 0 ? rawDurationMins / 60 : 1));
    const hours = ALLOWED_HOURS.has(Math.round(rawHours * 2) / 2)
      ? Math.round(rawHours * 2) / 2
      : null;
    if (!hours) {
      res.status(400).json({ error: 'Select a valid session duration (0.5 to 4 hours).' });
      return;
    }
    const durationMins = Math.round(hours * 60);

    const requestedMode = String(body.session_mode ?? body.sessionMode ?? 'online')
      .trim()
      .toLowerCase() === 'in_person'
      ? 'in_person'
      : 'online';

    const rawOfferedRate = body.offered_rate_zmw ?? body.offeredRateZmw;
    const hasCustomOffer =
      rawOfferedRate !== undefined &&
      rawOfferedRate !== null &&
      String(rawOfferedRate).trim() !== '';
    const offeredRateNum = hasCustomOffer ? Number(rawOfferedRate) : null;
    if (
      hasCustomOffer &&
      (offeredRateNum === null || !Number.isFinite(offeredRateNum) || offeredRateNum < 0 || offeredRateNum > 500)
    ) {
      res.status(400).json({ error: 'Custom offer must be between ZMW 0 (free) and ZMW 500 per hour.' });
      return;
    }
    const offerNote = String(body.offer_note ?? body.offerNote ?? '').trim().slice(0, 400);

    const referenceCode = String(body.reference_code ?? body.referenceCode ?? '')
      .trim()
      .slice(0, 120);

    const rawMethod = String(body.payment_method ?? body.paymentMethod ?? 'airtel_money')
      .trim()
      .toLowerCase();
    const paymentMethod = ALLOWED_PAYMENT_METHODS.has(rawMethod) ? rawMethod : 'airtel_money';
    const payerPhone = String(body.payer_phone ?? body.payerPhone ?? '').trim().slice(0, 40) || null;

    try {
      const lecturerRow = await fetchProfileById(lecturerId);
      if (!lecturerRow) {
        res.status(400).json({ error: 'Selected lecturer was not found.' });
        return;
      }
      const lecturerMeta = await fetchAuthMeta(lecturerId);
      const lecturer = buildPublicLecturer(lecturerRow, lecturerMeta);

      // STRICT VERIFICATION GUARD
      if (!lecturer.is_verified_lecturer) {
        res.status(400).json({
          error: 'Bookings are only allowed for verified, admin-approved lecturers.',
        });
        return;
      }

      // Check teaching mode restriction
      if (lecturer.teaching_mode === 'online' && requestedMode === 'in_person') {
        res.status(400).json({ error: 'This lecturer only offers Online sessions.' });
        return;
      }
      if (lecturer.teaching_mode === 'in_person' && requestedMode === 'online') {
        res.status(400).json({ error: 'This lecturer only offers In-Person sessions.' });
        return;
      }

      // Authoritative server-side total calculation (allows ZMW 0 free or student custom offer 0..500)
      const baseRate = lecturer.hourly_rate_zmw >= 0 ? lecturer.hourly_rate_zmw : 0;
      const baseDurationHours = Math.max(0.5, lecturer.session_duration_mins / 60);
      const effectiveHourly = hasCustomOffer && offeredRateNum !== null
        ? Math.round(offeredRateNum * 100) / 100
        : baseRate > 0
          ? baseRate / baseDurationHours
          : 0;
      const totalZmw = Math.round(effectiveHourly * hours * 100) / 100;
      if (!Number.isFinite(totalZmw) || totalZmw < 0 || totalZmw > 500 * hours) {
        res.status(400).json({ error: 'Invalid session amount. Rate must be between ZMW 0 and ZMW 500 per hour.' });
        return;
      }

      if (totalZmw > 0 && referenceCode.length < 4) {
        res.status(400).json({
          error: 'Enter your Mobile Money Transaction / Reference Code (at least 4 characters).',
        });
        return;
      }

      // Prevent duplicate reference code reuse for paid bookings
      if (totalZmw > 0 && referenceCode) {
        const dupCheck = await supaFetch(
          `/rest/v1/payments?reference_code=eq.${encodeURIComponent(referenceCode)}&select=id&limit=1`
        );
        if (dupCheck.ok) {
          const dupRows = (await dupCheck.json()) as Array<{ id: string }>;
          if (dupRows.length > 0) {
            res.status(409).json({ error: 'This payment reference code has already been submitted.' });
            return;
          }
        }
      }

      const initialStatus =
        totalZmw === 0
          ? 'pending'
          : hasCustomOffer
            ? 'pending'
            : 'awaiting_payment_verification';
      const combinedNote = [
        topicNote ? `Topic: ${topicNote}` : '',
        hasCustomOffer ? `Student Offer: ZMW ${offeredRateNum}/hr${offerNote ? ` (${offerNote})` : ''}` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      // Insert booking (schema-safe fallback if extended columns/status check aren't migrated yet)
      const fullBookingPayload: Record<string, unknown> = {
        student_id: auth.userId,
        lecturer_id: lecturerId,
        course_code: courseCode,
        session_date: sessionDateIso,
        duration_mins: durationMins,
        gross_amount_zmw: totalZmw,
        status: initialStatus,
        session_mode: requestedMode,
        meeting_link_or_location: combinedNote || null,
        topic_note: topicNote || null,
        payment_reference: totalZmw > 0 ? referenceCode : null,
        payment_method: totalZmw > 0 ? paymentMethod : 'free',
        offered_rate_zmw: hasCustomOffer ? offeredRateNum : null,
        offer_note: hasCustomOffer && offerNote ? offerNote : null,
      };

      let bookingRes = await supaFetch('/rest/v1/tuition_bookings', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(fullBookingPayload),
      });

      if (!bookingRes.ok) {
        const errText = await bookingRes.text();
        if (isMissingColumnError(bookingRes.status, errText) || isCheckConstraintError(bookingRes.status, errText)) {
          const coreBookingPayload: Record<string, unknown> = {
            student_id: auth.userId,
            lecturer_id: lecturerId,
            course_code: courseCode,
            session_date: sessionDateIso,
            duration_mins: durationMins,
            gross_amount_zmw: totalZmw,
            status: isCheckConstraintError(bookingRes.status, errText) ? 'pending' : initialStatus,
            session_mode: requestedMode,
            meeting_link_or_location: combinedNote || null,
          };
          bookingRes = await supaFetch('/rest/v1/tuition_bookings', {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify(coreBookingPayload),
          });
        } else {
          deps.logError('tuition.bookings.create', errText);
          res.status(400).json({ error: 'Unable to create tuition booking.' });
          return;
        }
      }

      if (!bookingRes.ok) {
        const errText = await bookingRes.text();
        deps.logError('tuition.bookings.create.fallback', errText);
        res.status(400).json({ error: 'Unable to save tuition booking.' });
        return;
      }

      const bookingRows = (await bookingRes.json()) as Array<Record<string, unknown>>;
      const booking = bookingRows[0];
      const bookingId = String(booking?.id ?? '');

      if (totalZmw === 0) {
        res.status(201).json({
          booking: {
            ...booking,
            status: 'pending',
            topic_note: topicNote || null,
            payment_reference: null,
            payment_method: 'free',
            payment_status: 'free',
            offered_rate_zmw: hasCustomOffer ? offeredRateNum : 0,
            offer_note: hasCustomOffer && offerNote ? offerNote : null,
            lecturer: {
              id: lecturer.id,
              full_name: lecturer.full_name,
              username: lecturer.username,
              avatar_url: lecturer.avatar_url,
            },
          },
          payment: {},
        });
        return;
      }

      // Insert pending tuition payment (separate from ZMW 30 subscriptions & short courses!)
      const purpose = `${hasCustomOffer ? 'Tuition Offer' : 'Tuition Booking'} (${courseCode}) with ${lecturer.full_name || lecturer.username} · ${hours} hr${hours === 1 ? '' : 's'}`;
      const metadataPayload = {
        booking_id: bookingId,
        lecturer_id: lecturerId,
        lecturer_name: lecturer.full_name || lecturer.username,
        course_code: courseCode,
        topic_note: topicNote || null,
        session_date: sessionDateIso,
        duration_mins: durationMins,
        hours,
        session_mode: requestedMode,
        offered_rate_zmw: hasCustomOffer ? offeredRateNum : null,
        offer_note: hasCustomOffer && offerNote ? offerNote : null,
      };

      const fullPaymentPayload: Record<string, unknown> = {
        user_id: auth.userId,
        amount_zmw: totalZmw,
        payment_purpose: purpose,
        payment_category: 'tuition',
        plan: `tuition_booking:${bookingId}`,
        payment_method: paymentMethod,
        provider: paymentMethod,
        reference_code: referenceCode,
        payment_reference: referenceCode,
        payer_phone: payerPhone,
        status: 'pending',
        verification_status: 'pending_verification',
        metadata: metadataPayload,
      };

      let payRes = await supaFetch('/rest/v1/payments', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(fullPaymentPayload),
      });

      if (!payRes.ok) {
        const payErr = await payRes.text();
        if (isMissingColumnError(payRes.status, payErr) || isCheckConstraintError(payRes.status, payErr)) {
          const corePaymentPayload: Record<string, unknown> = {
            user_id: auth.userId,
            amount_zmw: totalZmw,
            payment_purpose: purpose,
            payment_category: 'tuition',
            plan: `tuition_booking:${bookingId}`,
            provider: paymentMethod,
            reference_code: referenceCode,
            payment_reference: referenceCode,
            payer_phone: payerPhone,
            status: 'pending',
            verification_status: 'pending_verification',
          };
          payRes = await supaFetch('/rest/v1/payments', {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify(corePaymentPayload),
          });
        } else {
          // Roll back orphan booking if payment fails
          if (bookingId) {
            await supaFetch(`/rest/v1/tuition_bookings?id=eq.${encodeURIComponent(bookingId)}`, {
              method: 'DELETE',
            }).catch(() => undefined);
          }
          res.status(400).json({ error: 'Unable to submit tuition payment reference.' });
          return;
        }
      }

      if (!payRes.ok) {
        if (bookingId) {
          await supaFetch(`/rest/v1/tuition_bookings?id=eq.${encodeURIComponent(bookingId)}`, {
            method: 'DELETE',
          }).catch(() => undefined);
        }
        res.status(400).json({ error: 'Unable to submit tuition payment reference.' });
        return;
      }

      const payRows = (await payRes.json()) as Array<Record<string, unknown>>;
      const payment = payRows[0];

      // Best-effort link payment_id back onto booking
      if (bookingId && payment?.id) {
        await supaFetch(`/rest/v1/tuition_bookings?id=eq.${encodeURIComponent(bookingId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ payment_id: payment.id }),
        }).catch(() => undefined);
      }

      res.status(201).json({
        booking: {
          ...booking,
          status: 'awaiting_payment_verification',
          topic_note: topicNote || null,
          payment_reference: referenceCode,
          payment_method: paymentMethod,
          payment_status: 'pending',
          lecturer: {
            id: lecturer.id,
            full_name: lecturer.full_name,
            username: lecturer.username,
            avatar_url: lecturer.avatar_url,
          },
        },
        payment,
      });
    } catch (err) {
      deps.logError('tuition.bookings.post', err);
      res.status(500).json({ error: 'Unable to create tuition booking right now.' });
    }
  });

  // 3. GET /api/tuition/bookings/student — Student's own bookings (or all bookings for Admin super access)
  router.get('/api/tuition/bookings/student', async (req: Request, res: Response) => {
    const auth = await deps.verifyUser(req.headers.authorization);
    if (!auth.valid || !auth.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    try {
      const viewAll = auth.isAdmin === true && String(req.query.scope ?? '').trim().toLowerCase() === 'all';
      if (auth.isFallbackProfile && !viewAll) {
        res.json({ bookings: [] });
        return;
      }
      const queryPath = viewAll
        ? '/rest/v1/tuition_bookings?select=*&order=created_at.desc&limit=200'
        : `/rest/v1/tuition_bookings?student_id=eq.${encodeURIComponent(auth.userId)}&select=*&order=created_at.desc&limit=200`;
      const bRes = await supaFetch(queryPath);
      if (!bRes.ok) {
        res.status(bRes.status).json({ error: 'Unable to load your bookings.' });
        return;
      }
      const rows = (await bRes.json()) as Array<Record<string, unknown>>;
      const paymentMap = await fetchBookingPaymentsMap(rows.map((r) => String(r.id ?? '')));

      const lecturerIds = Array.from(new Set(rows.map((r) => String(r.lecturer_id ?? '')).filter(Boolean)));
      const lecturerMap = new Map<string, ReturnType<typeof buildPublicLecturer>>();
      if (lecturerIds.length > 0) {
        const lRes = await supaFetch(
          `/rest/v1/profiles?id=in.(${lecturerIds.map((id) => encodeURIComponent(id)).join(',')})&select=*`
        );
        if (lRes.ok) {
          const lRows = (await lRes.json()) as Array<Record<string, unknown>>;
          for (const lr of lRows) {
            lecturerMap.set(String(lr.id), buildPublicLecturer(lr));
          }
        }
      }

      const enriched = rows.map((row) => {
        const id = String(row.id ?? '');
        const pay = paymentMap.get(id);
        const payMeta = (pay?.metadata && typeof pay.metadata === 'object' ? pay.metadata : {}) as Record<string, unknown>;
        const status = normalizeTuitionBookingStatus(row.status, pay?.verification_status ?? pay?.status);
        const lecturer = lecturerMap.get(String(row.lecturer_id ?? ''));
        const unlocked = status === 'confirmed' || status === 'completed';

        return {
          ...row,
          status,
          topic_note: (row.topic_note ?? payMeta.topic_note ?? null) ? String(row.topic_note ?? payMeta.topic_note) : null,
          payment_reference: (row.payment_reference ?? pay?.reference_code ?? null)
            ? String(row.payment_reference ?? pay?.reference_code)
            : null,
          payment_method: (row.payment_method ?? pay?.payment_method ?? pay?.provider ?? null)
            ? String(row.payment_method ?? pay?.payment_method ?? pay?.provider)
            : null,
          payment_status: pay ? String(pay.verification_status ?? pay.status ?? 'pending') : null,
          // Unlock lecturer direct contact ONLY once paid and confirmed!
          lecturer: lecturer
            ? {
                id: lecturer.id,
                full_name: lecturer.full_name,
                username: lecturer.username,
                avatar_url: lecturer.avatar_url,
                email: unlocked ? lecturer.correspondence_email : null,
                phone_number: unlocked ? lecturer.phone_number : null,
              }
            : null,
        };
      });

      res.json({ bookings: enriched });
    } catch (err) {
      deps.logError('tuition.bookings.student', err);
      res.status(500).json({ error: 'Unable to load your tuition bookings.' });
    }
  });

  // 4. GET /api/tuition/bookings/lecturer — Incoming bookings for verified lecturer (or all bookings for Admin)
  router.get('/api/tuition/bookings/lecturer', async (req: Request, res: Response) => {
    const auth = await deps.verifyUser(req.headers.authorization);
    if (!auth.valid || !auth.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    try {
      if (auth.isAdmin) {
        const bRes = await supaFetch(
          '/rest/v1/tuition_bookings?select=*&order=created_at.desc&limit=200'
        );
        if (!bRes.ok) {
          res.status(bRes.status).json({ error: 'Unable to load incoming bookings.' });
          return;
        }
        const rows = (await bRes.json()) as Array<Record<string, unknown>>;
        const studentIds = Array.from(new Set(rows.map((r) => String(r.student_id ?? '')).filter(Boolean)));
        const [paymentMap, studentRes] = await Promise.all([
          fetchBookingPaymentsMap(rows.map((r) => String(r.id ?? ''))),
          studentIds.length > 0
            ? supaFetch(
                `/rest/v1/profiles?id=in.(${studentIds.map((id) => encodeURIComponent(id)).join(',')})&select=id,full_name,username,correspondence_email,phone_number`
              )
            : Promise.resolve(null),
        ]);

        const studentMap = new Map<string, Record<string, unknown>>();
        if (studentRes && studentRes.ok) {
          const sRows = (await studentRes.json()) as Array<Record<string, unknown>>;
          for (const sr of sRows) {
            studentMap.set(String(sr.id), sr);
          }
        }

        const enriched = rows.map((row) => {
          const id = String(row.id ?? '');
          const pay = paymentMap.get(id);
          const payMeta = (pay?.metadata && typeof pay.metadata === 'object' ? pay.metadata : {}) as Record<string, unknown>;
          const status = normalizeTuitionBookingStatus(row.status, pay?.verification_status ?? pay?.status);
          const st = studentMap.get(String(row.student_id ?? ''));

          return {
            ...row,
            status,
            topic_note: (row.topic_note ?? payMeta.topic_note ?? null) ? String(row.topic_note ?? payMeta.topic_note) : null,
            payment_reference: (row.payment_reference ?? pay?.reference_code ?? null)
              ? String(row.payment_reference ?? pay?.reference_code)
              : null,
            payment_status: pay ? String(pay.verification_status ?? pay.status ?? 'pending') : null,
            student: st
              ? {
                  id: String(st.id),
                  full_name: st.full_name ? String(st.full_name) : null,
                  username: String(st.username ?? ''),
                  correspondence_email: st.correspondence_email ? String(st.correspondence_email) : null,
                  phone_number: st.phone_number ? String(st.phone_number) : null,
                }
              : null,
          };
        });

        res.json({ bookings: enriched, requiresVerification: false });
        return;
      }

      const [meRow, bRes] = await Promise.all([
        fetchProfileById(auth.userId),
        supaFetch(
          `/rest/v1/tuition_bookings?lecturer_id=eq.${encodeURIComponent(auth.userId)}&select=*&order=created_at.desc&limit=200`
        ),
      ]);
      const meMeta =
        meRow && rowHasExtendedLecturerColumns(meRow) ? null : await fetchAuthMeta(auth.userId);
      if (!meRow || !buildPublicLecturer(meRow, meMeta).is_verified_lecturer) {
        res.status(200).json({ bookings: [], requiresVerification: true });
        return;
      }
      if (!bRes.ok) {
        res.status(bRes.status).json({ error: 'Unable to load incoming bookings.' });
        return;
      }
      const rows = (await bRes.json()) as Array<Record<string, unknown>>;
      const studentIds = Array.from(new Set(rows.map((r) => String(r.student_id ?? '')).filter(Boolean)));
      const [paymentMap, studentRes] = await Promise.all([
        fetchBookingPaymentsMap(rows.map((r) => String(r.id ?? ''))),
        studentIds.length > 0
          ? supaFetch(
              `/rest/v1/profiles?id=in.(${studentIds.map((id) => encodeURIComponent(id)).join(',')})&select=id,full_name,username,correspondence_email,phone_number`
            )
          : Promise.resolve(null),
      ]);

      const studentMap = new Map<string, Record<string, unknown>>();
      if (studentRes && studentRes.ok) {
        const sRows = (await studentRes.json()) as Array<Record<string, unknown>>;
        for (const sr of sRows) {
          studentMap.set(String(sr.id), sr);
        }
      }

      const enriched = rows.map((row) => {
        const id = String(row.id ?? '');
        const pay = paymentMap.get(id);
        const payMeta = (pay?.metadata && typeof pay.metadata === 'object' ? pay.metadata : {}) as Record<string, unknown>;
        const status = normalizeTuitionBookingStatus(row.status, pay?.verification_status ?? pay?.status);
        const st = studentMap.get(String(row.student_id ?? ''));

        return {
          ...row,
          status,
          topic_note: (row.topic_note ?? payMeta.topic_note ?? null) ? String(row.topic_note ?? payMeta.topic_note) : null,
          payment_reference: (row.payment_reference ?? pay?.reference_code ?? null)
            ? String(row.payment_reference ?? pay?.reference_code)
            : null,
          payment_status: pay ? String(pay.verification_status ?? pay.status ?? 'pending') : null,
          student: st
            ? {
                id: String(st.id),
                full_name: st.full_name ? String(st.full_name) : null,
                username: String(st.username ?? ''),
                correspondence_email: st.correspondence_email ? String(st.correspondence_email) : null,
                phone_number:
                  status === 'paid_awaiting_lecturer' || status === 'confirmed' || status === 'completed'
                    ? (st.phone_number ? String(st.phone_number) : null)
                    : null,
              }
            : null,
        };
      });

      res.json({ bookings: enriched });
    } catch (err) {
      deps.logError('tuition.bookings.lecturer', err);
      res.status(500).json({ error: 'Unable to load incoming bookings.' });
    }
  });

  // 5. POST /api/tuition/bookings/:id/respond — Verified lecturer accepts, declines, adds meeting link, or completes
  router.post('/api/tuition/bookings/:id/respond', async (req: Request, res: Response) => {
    const auth = await deps.verifyUser(req.headers.authorization);
    if (!auth.valid || !auth.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const bookingId = String(req.params.id ?? '').trim();
    if (!bookingId || !/^[A-Za-z0-9-]+$/.test(bookingId)) {
      res.status(400).json({ error: 'Invalid booking ID.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawAction = String(body.action ?? '').trim().toLowerCase();
    const action =
      rawAction === 'accept' || rawAction === 'confirm'
        ? 'accept'
        : rawAction === 'decline' || rawAction === 'cancel'
          ? 'decline'
          : rawAction === 'complete'
            ? 'complete'
            : rawAction === 'update_link'
              ? 'update_link'
              : null;

    if (!action) {
      res.status(400).json({ error: 'action must be "accept", "decline", "update_link", or "complete".' });
      return;
    }

    const meetingLink = String(body.meeting_link_or_location ?? body.meetingLink ?? '').trim().slice(0, 500);
    const lecturerNote = String(body.lecturer_note ?? body.note ?? '').trim().slice(0, 600);
    if (meetingLink && meetingLink.includes('://') && !getSafeExternalHttpUrl(meetingLink)) {
      res.status(400).json({ error: 'Meeting links must start with https:// or http://.' });
      return;
    }

    try {
      if (!auth.isAdmin) {
        const meRow = await fetchProfileById(auth.userId);
        const meMeta = await fetchAuthMeta(auth.userId);
        if (!meRow || !buildPublicLecturer(meRow, meMeta).is_verified_lecturer) {
          res.status(403).json({ error: 'Verified lecturer approval required.' });
          return;
        }
      }

      const existingRes = await supaFetch(
        `/rest/v1/tuition_bookings?id=eq.${encodeURIComponent(bookingId)}&select=*&limit=1`
      );
      const existingRows = existingRes.ok
        ? ((await existingRes.json()) as Array<Record<string, unknown>>)
        : [];
      const booking = existingRows[0];
      if (!booking) {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      if (!auth.isAdmin && String(booking.lecturer_id ?? '') !== auth.userId) {
        res.status(403).json({ error: 'You can only respond to your own bookings.' });
        return;
      }

      const payMap = await fetchBookingPaymentsMap([bookingId]);
      const pay = payMap.get(bookingId);
      const currentStatus = normalizeTuitionBookingStatus(
        booking.status,
        pay?.verification_status ?? pay?.status
      );

      if ((action === 'accept' || action === 'complete') && currentStatus === 'awaiting_payment_verification') {
        res.status(400).json({
          error: 'Wait for Admin payment verification before accepting or completing this session.',
        });
        return;
      }

      const nextStatus =
        action === 'accept'
          ? 'confirmed'
          : action === 'decline'
            ? 'cancelled'
            : action === 'complete'
              ? 'completed'
              : String(booking.status ?? 'confirmed');

      const nowIso = new Date().toISOString();
      const fullPatch: Record<string, unknown> = {
        status: nextStatus,
        responded_at: nowIso,
        updated_at: nowIso,
      };
      if (meetingLink) fullPatch.meeting_link_or_location = meetingLink;
      if (lecturerNote) fullPatch.lecturer_note = lecturerNote;

      let patchRes = await supaFetch(
        `/rest/v1/tuition_bookings?id=eq.${encodeURIComponent(bookingId)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(fullPatch),
        }
      );

      if (!patchRes.ok) {
        const errText = await patchRes.text();
        if (isMissingColumnError(patchRes.status, errText)) {
          const corePatch: Record<string, unknown> = { status: nextStatus };
          if (meetingLink) corePatch.meeting_link_or_location = meetingLink;
          patchRes = await supaFetch(
            `/rest/v1/tuition_bookings?id=eq.${encodeURIComponent(bookingId)}`,
            {
              method: 'PATCH',
              headers: { Prefer: 'return=representation' },
              body: JSON.stringify(corePatch),
            }
          );
        } else {
          res.status(400).json({ error: 'Unable to update booking status.' });
          return;
        }
      }

      const updatedRows = patchRes.ok
        ? ((await patchRes.json()) as Array<Record<string, unknown>>)
        : [];
      res.json({ booking: updatedRows[0] ?? { ...booking, ...fullPatch } });
    } catch (err) {
      deps.logError('tuition.bookings.respond', err);
      res.status(500).json({ error: 'Unable to update tuition booking.' });
    }
  });

  return router;
}

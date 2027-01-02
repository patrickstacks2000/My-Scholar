import { getSupabaseAccessToken, getSupabaseUserAccessToken } from '../lib/supabase';
import type { Profile } from './academic';
import type { TuitionBooking } from './tuition';
import { cachedAsync, invalidateClientCache } from './clientCache';
import { resilientFetch, toFriendlyFetchError } from './resilientFetch';

async function getAccessToken(): Promise<string> {
  const token = await getSupabaseAccessToken();
  if (!token) throw new Error('Please sign in again to continue.');
  return token;
}

export interface TuitionBookingExtended extends TuitionBooking {
  topic_note?: string | null;
  payment_reference?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  lecturer_note?: string | null;
  student?: {
    id: string;
    full_name: string | null;
    username: string;
    correspondence_email?: string | null;
    phone_number?: string | null;
  } | null;
  lecturer?: {
    id: string;
    full_name: string | null;
    username: string;
    avatar_url?: string | null;
    email?: string | null;
    phone_number?: string | null;
  } | null;
}

export async function fetchMarketplaceApprovedLecturers(options?: {
  forceRefresh?: boolean;
}): Promise<Profile[]> {
  return cachedAsync(
    'tuition:marketplace_lecturers',
    2 * 60_000,
    async () => {
      try {
        const token = await getSupabaseAccessToken().catch(() => null);
        if (!token) {
          return [];
        }
        const res = await resilientFetch('/api/tuition/lecturers', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          throw new Error('Unable to load verified lecturers.');
        }
        const data = (await res.json()) as { lecturers?: Profile[] };
        return Array.isArray(data.lecturers) ? data.lecturers : [];
      } catch (err) {
        throw toFriendlyFetchError(err, 'Unable to load verified lecturers right now. Please tap Refresh.');
      }
    },
    options
  );
}

export async function submitTuitionBookingRequest(payload: {
  lecturerId: string;
  courseCode: string;
  topicNote: string;
  sessionDateIso: string;
  hours: number;
  sessionMode: 'online' | 'in_person';
  paymentMethod: string;
  payerPhone?: string;
  referenceCode: string;
  offeredRateZmw?: number | null;
  offerNote?: string;
}): Promise<{ booking: TuitionBookingExtended; payment: Record<string, unknown> }> {
  try {
    const token = await getAccessToken();
    const res = await resilientFetch('/api/tuition/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        lecturer_id: payload.lecturerId,
        course_code: payload.courseCode,
        topic_note: payload.topicNote,
        session_date: payload.sessionDateIso,
        hours: payload.hours,
        duration_mins: Math.round(payload.hours * 60),
        session_mode: payload.sessionMode,
        payment_method: payload.paymentMethod,
        payer_phone: payload.payerPhone,
        reference_code: payload.referenceCode,
        offered_rate_zmw:
          payload.offeredRateZmw !== undefined ? payload.offeredRateZmw : undefined,
        offer_note: payload.offerNote || undefined,
      }),
    });
    const data = (await res.json()) as {
      booking?: TuitionBookingExtended;
      payment?: Record<string, unknown>;
      error?: string;
    };
    if (!res.ok || !data.booking) {
      throw new Error(data.error || 'Unable to submit tuition booking request.');
    }
    return { booking: data.booking, payment: data.payment ?? {} };
  } catch (err) {
    throw toFriendlyFetchError(err, 'Unable to submit tuition booking request. Please try again.');
  }
}

export async function fetchMyStudentTuitionBookings(): Promise<TuitionBookingExtended[]> {
  try {
    const token = await getSupabaseUserAccessToken();
    if (!token) return [];
    const res = await resilientFetch('/api/tuition/bookings/student', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) return [];
    const data = (await res.json()) as { bookings?: TuitionBookingExtended[]; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to load your tuition bookings.');
    }
    return Array.isArray(data.bookings) ? data.bookings : [];
  } catch (err) {
    throw toFriendlyFetchError(err, 'Unable to load your tuition bookings right now.');
  }
}

export async function fetchMyLecturerTuitionBookings(options?: {
  forceRefresh?: boolean;
}): Promise<TuitionBookingExtended[]> {
  return cachedAsync(
    'tuition:lecturer_bookings',
    45_000,
    async () => {
      try {
        const token = await getAccessToken();
        const res = await resilientFetch('/api/tuition/bookings/lecturer', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json()) as { bookings?: TuitionBookingExtended[]; error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Unable to load incoming bookings.');
        }
        return Array.isArray(data.bookings) ? data.bookings : [];
      } catch (err) {
        throw toFriendlyFetchError(err, 'Unable to load incoming bookings right now.');
      }
    },
    options
  );
}

export async function respondToTuitionBooking(params: {
  bookingId: string;
  action: 'accept' | 'decline' | 'update_link' | 'complete';
  meetingLinkOrLocation?: string;
  note?: string;
}): Promise<TuitionBookingExtended> {
  try {
    const token = await getAccessToken();
    const res = await resilientFetch(
      `/api/tuition/bookings/${encodeURIComponent(params.bookingId)}/respond`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: params.action,
          meeting_link_or_location: params.meetingLinkOrLocation,
          note: params.note,
        }),
      }
    );
    const data = (await res.json()) as { booking?: TuitionBookingExtended; error?: string };
    if (!res.ok || !data.booking) {
      throw new Error(data.error || 'Unable to update tuition booking.');
    }
    invalidateClientCache('tuition:lecturer_bookings');
    return data.booking;
  } catch (err) {
    throw toFriendlyFetchError(err, 'Unable to update tuition booking right now. Please try again.');
  }
}

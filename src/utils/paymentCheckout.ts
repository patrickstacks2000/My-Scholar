export type TypedCheckoutItemType = 'subscription' | 'course' | 'short_course' | 'paper';
export type CheckoutBillingMode = 'standard' | 'advance';

export interface TypedCheckoutOption {
  id: TypedCheckoutItemType;
  label: string;
  description: string;
}

export const TYPED_CHECKOUT_OPTIONS: ReadonlyArray<TypedCheckoutOption> = [
  {
    id: 'subscription',
    label: 'Subscription (ZMW 30 / 30 days)',
    description: 'Platform monthly subscription (30 days per period; all target IDs null)',
  },
  {
    id: 'course',
    label: 'Course',
    description: 'Full lecturer/academic course enrollment bound to course_id',
  },
  {
    id: 'short_course',
    label: 'Short Course',
    description: 'Certificate short course bound to short_course_id',
  },
  {
    id: 'paper',
    label: 'Past Paper / Study Material',
    description: 'Paid past paper or material unlock bound to paper_id',
  },
];

export interface TypedCheckoutPayload {
  item_type: TypedCheckoutItemType;
  item_key: string;
  course_id: string | null;
  short_course_id: string | null;
  paper_id: string | null;
  billing_mode: CheckoutBillingMode;
  periods: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isStrictUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function normalizeCheckoutItemType(raw: unknown): TypedCheckoutItemType | null {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'subscription') return 'subscription';
  if (val === 'course') return 'course';
  if (val === 'short_course') return 'short_course';
  if (val === 'paper' || val === 'paid_material') return 'paper';
  return null;
}

export function resolveTypedCheckoutPayload(params: {
  itemType: TypedCheckoutItemType;
  targetUuid?: string | null;
  billingMode?: CheckoutBillingMode | string | null;
  advanceRenewalConfirmed?: boolean;
  periods?: number | string | null;
}): { ok: true; payload: TypedCheckoutPayload } | { ok: false; error: string } {
  const cleanType = normalizeCheckoutItemType(params.itemType);
  if (!cleanType) {
    return { ok: false, error: 'Select a valid checkout option (Subscription, Course, Short Course, or Paper).' };
  }

  const wantsAdvance =
    params.advanceRenewalConfirmed === true &&
    String(params.billingMode ?? '').trim().toLowerCase() === 'advance';
  const billing_mode: CheckoutBillingMode = wantsAdvance ? 'advance' : 'standard';

  const parsedPeriods = Number(params.periods ?? 1);
  const periods = wantsAdvance
    ? Number.isInteger(parsedPeriods) && parsedPeriods >= 1 && parsedPeriods <= 12
      ? parsedPeriods
      : 1
    : 1;

  if (cleanType === 'subscription') {
    return {
      ok: true,
      payload: {
        item_type: 'subscription',
        item_key: 'subscription:30d',
        course_id: null,
        short_course_id: null,
        paper_id: null,
        billing_mode,
        periods,
      },
    };
  }

  const cleanUuid = typeof params.targetUuid === 'string' ? params.targetUuid.trim() : '';
  if (!isStrictUuid(cleanUuid)) {
    const labelMap: Record<Exclude<TypedCheckoutItemType, 'subscription'>, string> = {
      course: 'course',
      short_course: 'short course',
      paper: 'past paper / material',
    };
    return {
      ok: false,
      error: `Please select a valid ${labelMap[cleanType]} (UUID required) before submitting checkout.`,
    };
  }

  if (cleanType === 'course') {
    return {
      ok: true,
      payload: {
        item_type: 'course',
        item_key: `course:${cleanUuid}`,
        course_id: cleanUuid,
        short_course_id: null,
        paper_id: null,
        billing_mode,
        periods,
      },
    };
  }

  if (cleanType === 'short_course') {
    return {
      ok: true,
      payload: {
        item_type: 'short_course',
        item_key: `short_course:${cleanUuid}`,
        course_id: null,
        short_course_id: cleanUuid,
        paper_id: null,
        billing_mode,
        periods,
      },
    };
  }

  return {
    ok: true,
    payload: {
      item_type: 'paper',
      item_key: `paper:${cleanUuid}`,
      course_id: null,
      short_course_id: null,
      paper_id: cleanUuid,
      billing_mode,
      periods,
    },
  };
}

export function validateCheckoutPreInsertGuard(params: {
  itemType: TypedCheckoutItemType;
  targetUuid?: string | null;
  billingMode?: CheckoutBillingMode | string | null;
  advanceRenewalConfirmed?: boolean;
  periods?: number | string | null;
  hasActiveEntitlement: boolean;
  activeExpiresAt?: string | null;
}): { ok: true; payload: TypedCheckoutPayload } | { ok: false; error: string } {
  const built = resolveTypedCheckoutPayload(params);
  if (!built.ok) return built;

  if (params.hasActiveEntitlement && built.payload.billing_mode !== 'advance') {
    const expNote = params.activeExpiresAt
      ? ` (active until ${new Date(params.activeExpiresAt).toLocaleDateString('en-ZM', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        })})`
      : '';
    return {
      ok: false,
      error: `You already have an active entitlement for "${built.payload.item_key}"${expNote}. Turn on "Advance Renewal" if you explicitly want to stack an extra period.`,
    };
  }

  return built;
}

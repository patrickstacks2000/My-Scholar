import { supabase, checkActiveEntitlementLedger } from './supabase';
import { getClientPlatform, getStoreLabel, isStoreNativePlatform } from './platform';

/**
 * Thin adapter around the native store billing bridge that a Google Play / App Store
 * build injects at runtime (`window.MyScholarStoreBilling`). Web builds have no bridge.
 */
export interface StorePurchaseRequest {
  itemKey: string;
  title: string;
  amountZmw: number;
}

export interface StoreBillingResult {
  status: 'purchased' | 'cancelled' | 'pending';
  transactionId?: string;
}

export interface StoreBillingBridge {
  purchase: (request: StorePurchaseRequest) => Promise<StoreBillingResult>;
  restore: () => Promise<{ restored: number }>;
}

declare global {
  interface Window {
    MyScholarStoreBilling?: StoreBillingBridge;
  }
}

export function getStoreBillingBridge(): StoreBillingBridge | null {
  if (typeof window === 'undefined') return null;
  return window.MyScholarStoreBilling ?? null;
}

export function isStoreBillingAvailable(): boolean {
  return getStoreBillingBridge() !== null;
}

export const STORE_BILLING_UNAVAILABLE_MESSAGE =
  'In-app purchases are completed through the store. This build has no store billing connection, so nothing was charged.';

/**
 * Restores store purchases for the signed-in account.
 *
 * When a native billing bridge exists it asks the store to replay receipts first; either way
 * the server entitlement ledger is re-read, which is what actually re-grants access.
 */
export async function restoreStorePurchases(): Promise<{
  active: boolean;
  expiresAt: string | null;
  message: string;
}> {
  const bridge = getStoreBillingBridge();
  if (bridge) {
    try {
      await bridge.restore();
    } catch {
      // Store replay is best-effort; the ledger read below still reports real access
    }
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user?.id) {
    return {
      active: false,
      expiresAt: null,
      message: 'Sign in with the account you used in the store, then try Restore Purchases again.',
    };
  }

  const ledger = await checkActiveEntitlementLedger(user.id, 'subscription:30d');
  const platformLabel = getStoreLabel(getClientPlatform());

  if (ledger.active) {
    return {
      active: true,
      expiresAt: ledger.expiresAt ?? null,
      message: `Your subscription is active${ledger.expiresAt ? ` until ${ledger.expiresAt}` : ''}.`,
    };
  }

  return {
    active: false,
    expiresAt: null,
    message: `No active store purchase was found for this account. If you paid on the web with the same account, your access still applies here. Otherwise buy again through ${platformLabel}.`,
  };
}

export function assertWebCheckoutAllowed(): void {
  if (isStoreNativePlatform()) {
    throw new Error(
      'Web mobile-money checkout is not available in the Android or iOS app. Use the store purchase options instead.'
    );
  }
}

import React, { useState } from 'react';
import { Ban, Clock, Loader2, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { fetchProfile } from '../lib/supabase';
import type { Profile } from '../utils/academic';
import { dispatchOpenLegalDocument, type LegalDocId } from '../utils/legalDocs';
import { BrandLogo } from './BrandLogo';
import { LegalFooterBar } from './LegalFooterBar';

interface AccountStatusLockoutProps {
  profile: Profile;
  mode: 'suspended' | 'pending_lecturer';
  onProfileRefreshed: (updated: Profile) => void;
  onSignOut: () => void;
  onOpenAdminPortal?: () => void;
  onOpenLegal?: (docId: LegalDocId) => void;
}

export function AccountStatusLockout({
  profile,
  mode,
  onProfileRefreshed,
  onSignOut,
  onOpenAdminPortal,
  onOpenLegal,
}: AccountStatusLockoutProps) {
  const [checking, setChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const isSuspended = mode === 'suspended';
  const isRejected =
    !isSuspended && (profile.verification_status ?? '').toLowerCase() === 'rejected';

  const handleRefreshStatus = async () => {
    setChecking(true);
    setStatusMessage(null);
    try {
      const latest = await fetchProfile(profile.id);
      if (latest) {
        onProfileRefreshed(latest);
        if (latest.is_suspended) {
          setStatusMessage('This account remains suspended.');
        } else if (
          latest.role === 'lecturer' &&
          (!latest.lecturer_verified || latest.verification_status !== 'approved')
        ) {
          setStatusMessage('Still awaiting Admin verification.');
        }
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to check status.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FB] flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="mx-auto max-w-4xl flex items-center justify-between gap-4">
          <BrandLogo size="sm" />
          <div className="flex items-center gap-2.5">
            {onOpenAdminPortal && (
              <button
                type="button"
                onClick={onOpenAdminPortal}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Admin Portal
              </button>
            )}
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div
          data-testid={isSuspended ? 'account-suspended-screen' : 'pending-lecturer-screen'}
          className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5"
        >
          <div className="flex items-start gap-3.5">
            <div
              className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${
                isSuspended || isRejected
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              {isSuspended ? (
                <Ban className="h-5 w-5" aria-hidden="true" />
              ) : isRejected ? (
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Clock className="h-5 w-5" aria-hidden="true" />
              )}
            </div>

            <div>
              <h1 className="font-display text-xl font-semibold text-slate-900">
                {isSuspended
                  ? 'Account Suspended'
                  : isRejected
                  ? 'Lecturer Application Not Approved'
                  : 'Pending Admin Verification'}
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                {isSuspended
                  ? 'Your MyScholar account has been suspended by a platform administrator. Platform tools, courses, and tuition services are locked.'
                  : isRejected
                  ? 'Your submitted lecturer credentials were not approved. Please contact support or verify your uploaded academic qualification documents.'
                  : 'Thank you for submitting your academic credentials. Your lecturer profile is currently under Admin review—teaching tools, short course creation, and tuition bookings are locked until approval.'}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-1.5 text-xs text-slate-700">
            <p>
              <span className="font-medium text-slate-900">Account:</span>{' '}
              {profile.full_name || profile.username} (@{profile.username})
            </p>
            <p>
              <span className="font-medium text-slate-900">Affiliation:</span>{' '}
              {profile.is_self_employed
                ? 'Self-Employed'
                : profile.institution_name || 'University / College on file'}
            </p>
            {profile.role === 'lecturer' && (
              <>
                <p>
                  <span className="font-medium text-slate-900">Experience:</span>{' '}
                  {profile.years_of_experience ?? 0} yrs
                </p>
                <p className="truncate">
                  <span className="font-medium text-slate-900">Qualification Doc:</span>{' '}
                  {profile.qualification_doc_name || 'Submitted on file'}
                </p>
              </>
            )}
          </div>

          {statusMessage && (
            <p role="status" className="text-xs font-medium text-amber-800">
              {statusMessage}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={handleRefreshStatus}
              disabled={checking}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
            >
              {checking ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Check Status</span>
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </main>

      <LegalFooterBar
        onOpenLegal={(docId) =>
          onOpenLegal ? onOpenLegal(docId) : dispatchOpenLegalDocument(docId)
        }
      />
    </div>
  );
}

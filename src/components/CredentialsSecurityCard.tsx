import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import {
  resendEmailVerification,
  sendPasswordRecoveryEmail,
  supabase,
  updateUserPassword,
} from '../lib/supabase';
import {
  formatAuthProviderLabel,
  normalizeEmail,
  normalizePhoneToE164,
} from '../utils/credentialNormalization';
import { validateNewPassword, type Profile } from '../utils/academic';

interface CredentialsSecurityCardProps {
  profile: Profile;
}

interface AuthIdentityState {
  email: string | null;
  emailConfirmedAt: string | null;
  phone: string | null;
  phoneConfirmedAt: string | null;
  providers: string[];
}

export function CredentialsSecurityCard({ profile }: CredentialsSecurityCardProps) {
  const [authInfo, setAuthInfo] = useState<AuthIdentityState>({
    email: profile.email ?? profile.correspondence_email ?? null,
    emailConfirmedAt: null,
    phone: profile.phone_number ?? null,
    phoneConfirmedAt: null,
    providers: ['email'],
  });
  const [loadingAuth, setLoadingAuth] = useState(true);

  const [resendingVerify, setResendingVerify] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (!active || !data?.user) return;
        const user = data.user;
        const identityProviders = Array.isArray(user.identities)
          ? user.identities.map((id) => String(id.provider || '')).filter(Boolean)
          : [];
        const appProviders = Array.isArray(user.app_metadata?.providers)
          ? (user.app_metadata.providers as unknown[]).map((p) => String(p || '')).filter(Boolean)
          : [];
        const mergedProviders = Array.from(
          new Set([
            ...identityProviders,
            ...appProviders,
            typeof user.app_metadata?.provider === 'string' ? user.app_metadata.provider : '',
          ].filter(Boolean))
        );
        setAuthInfo({
          email: user.email ? normalizeEmail(user.email) : (profile.email ?? null),
          emailConfirmedAt: user.email_confirmed_at ?? null,
          phone: user.phone || profile.phone_number || null,
          phoneConfirmedAt: user.phone_confirmed_at ?? null,
          providers: mergedProviders.length > 0 ? mergedProviders : ['email'],
        });
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingAuth(false);
      });
    return () => {
      active = false;
    };
  }, [profile.email, profile.phone_number]);

  const effectiveEmail = normalizeEmail(authInfo.email || profile.email || profile.correspondence_email);
  const normalizedPhone = normalizePhoneToE164(authInfo.phone || profile.phone_number);
  const emailVerified = Boolean(authInfo.emailConfirmedAt);

  const handleResendVerification = async () => {
    if (!effectiveEmail) return;
    setResendingVerify(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const sentTo = await resendEmailVerification(effectiveEmail);
      setStatusMessage(`Verification link sent to ${sentTo}. Check your inbox and spam folder.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to resend verification email.');
    } finally {
      setResendingVerify(false);
    }
  };

  const handleSendResetEmail = async () => {
    if (!effectiveEmail) return;
    setSendingReset(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await sendPasswordRecoveryEmail(effectiveEmail);
      setStatusMessage(`Password reset link sent to ${res.email}. Follow the link in your inbox.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setSendingReset(false);
    }
  };

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    const validationError = validateNewPassword(newPassword, confirmPassword);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }
    setSavingPassword(true);
    try {
      await updateUserPassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordForm(false);
      setStatusMessage('Your password has been updated.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <section
      id="credentials-security"
      className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
            <span>Credentials &amp; Sign-In</span>
          </h2>
          <p className="text-sm text-slate-600">
            Manage your verified email address, normalized phone number, connected sign-in
            providers, and password recovery settings.
          </p>
        </div>
        {loadingAuth && <Loader2 className="h-4 w-4 animate-spin text-slate-400" aria-hidden="true" />}
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Email verification status */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign-In Email</span>
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                emailVerified
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {emailVerified ? 'Verified' : 'Unverified'}
            </span>
          </div>
          <p className="text-sm font-medium text-slate-900 break-all">
            {effectiveEmail || 'No email on file'}
          </p>
          {!emailVerified && effectiveEmail && (
            <button
              type="button"
              disabled={resendingVerify}
              onClick={handleResendVerification}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E3A5F] hover:underline underline-offset-4 disabled:opacity-60"
            >
              {resendingVerify && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>Resend verification link</span>
            </button>
          )}
        </div>

        {/* Normalized phone status */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Normalized Phone (E.164)</span>
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                authInfo.phoneConfirmedAt
                  ? 'bg-emerald-100 text-emerald-800'
                  : normalizedPhone
                    ? 'bg-slate-200 text-slate-700'
                    : 'bg-amber-100 text-amber-800'
              }`}
            >
              {authInfo.phoneConfirmedAt ? 'Verified' : normalizedPhone ? 'Saved' : 'Not set'}
            </span>
          </div>
          <p className="text-sm font-mono font-medium text-slate-900 tabular-nums">
            {normalizedPhone || profile.phone_number || 'Add a 09x/07x or +260 number above'}
          </p>
          <p className="text-xs text-slate-500">
            Local Zambian numbers automatically normalize to +260 when saved.
          </p>
        </div>
      </div>

      {/* Connected providers */}
      <div className="rounded-lg border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Connected Sign-In Providers
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {authInfo.providers.map((provider) => (
              <span
                key={provider}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>{formatAuthProviderLabel(provider)}</span>
              </span>
            ))}
          </div>
        </div>
        <span className="text-xs font-mono text-slate-500">@{profile.username}</span>
      </div>

      {/* Password & recovery actions */}
      <div className="border-t border-slate-200 pt-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 text-slate-600" aria-hidden="true" />
              <span>Password &amp; Recovery</span>
            </p>
            <p className="text-xs text-slate-500">
              Passwords are stored securely in Supabase Auth and never in public profile tables.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowPasswordForm((prev) => !prev);
                setErrorMessage(null);
                setStatusMessage(null);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              {showPasswordForm ? 'Cancel' : 'Change Password'}
            </button>
            {effectiveEmail && (
              <button
                type="button"
                disabled={sendingReset}
                onClick={handleSendResetEmail}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E3A5F] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E3A5F] hover:bg-[#1E3A5F] hover:text-white transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {sendingReset && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>Send Reset Email</span>
              </button>
            )}
          </div>
        </div>

        {showPasswordForm && (
          <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label
                htmlFor="security-new-password"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                New Password
              </label>
              <div className="relative">
                <input
                  id="security-new-password"
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 pr-10 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((prev) => !prev)}
                  aria-label={showNew ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                >
                  {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div>
              <label
                htmlFor="security-confirm-password"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Confirm New Password
              </label>
              <input
                id="security-confirm-password"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat new password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={savingPassword}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#162C49] disabled:opacity-60"
              >
                {savingPassword && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>Update Password</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

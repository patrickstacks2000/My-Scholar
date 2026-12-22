import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { validateNewPassword } from '../utils/academic';
import { dispatchOpenLegalDocument, type LegalDocId } from '../utils/legalDocs';
import { BrandLogo } from './BrandLogo';
import { LegalFooterBar } from './LegalFooterBar';

interface ResetPasswordViewProps {
  userEmail?: string | null;
  onComplete: () => Promise<void> | void;
  onCancelToSignIn: () => Promise<void> | void;
  onOpenLegal?: (docId: LegalDocId) => void;
}

export function ResetPasswordView({
  userEmail: initialEmail,
  onComplete,
  onCancelToSignIn,
  onOpenLegal,
}: ResetPasswordViewProps) {
  const [email, setEmail] = useState<string | null>(initialEmail ?? null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(true);
  const [sessionActive, setSessionActive] = useState(false);
  const [linkExpired, setLinkExpired] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [updated, setUpdated] = useState(false);
  const [countdown, setCountdown] = useState(4);

  useEffect(() => {
    let isMounted = true;

    // Check for error parameters in the URL (Supabase returns error_description when expired)
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const errorDesc =
        searchParams.get('error_description') ||
        hashParams.get('error_description') ||
        searchParams.get('error') ||
        hashParams.get('error');

      if (errorDesc) {
        setErrorMessage(errorDesc.replace(/\+/g, ' '));
        setLinkExpired(true);
        setVerifying(false);
        return;
      }
    }

    // Listen for Supabase auth state change events (handles both PASSWORD_RECOVERY and PKCE SIGNED_IN)
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isMounted) return;

      if (event === 'PASSWORD_RECOVERY') {
        setSessionActive(true);
        setLinkExpired(false);
        setVerifying(false);
        if (session?.user?.email) {
          setEmail(session.user.email);
        }
      } else if (event === 'SIGNED_IN' && session?.user) {
        setSessionActive(true);
        setLinkExpired(false);
        setVerifying(false);
        if (session.user.email) {
          setEmail(session.user.email);
        }
      }
    });

    const initializeRecoverySession = async () => {
      if (typeof window === 'undefined') return;

      const searchParams = new URLSearchParams(window.location.search);
      const code = searchParams.get('code');

      // 1. PKCE flow: exchange ?code= for an active recovery session
      if (code) {
        try {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (!isMounted) return;

          if (error) {
            // Check if detectSessionInUrl already processed the session
            const { data: sessionData } = await supabase.auth.getSession();
            if (sessionData?.session?.user) {
              setSessionActive(true);
              setLinkExpired(false);
              if (sessionData.session.user.email) {
                setEmail(sessionData.session.user.email);
              }
            } else {
              setLinkExpired(true);
              const isExpired =
                error.message.toLowerCase().includes('expired') ||
                error.message.toLowerCase().includes('code');
              setErrorMessage(
                isExpired
                  ? 'This password reset link has expired or has already been used. Please request a new reset email.'
                  : error.message
              );
            }
          } else if (data?.session?.user) {
            setSessionActive(true);
            setLinkExpired(false);
            if (data.session.user.email) {
              setEmail(data.session.user.email);
            }
          }
        } catch (err) {
          if (!isMounted) return;
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData?.session?.user) {
            setSessionActive(true);
            setLinkExpired(false);
            if (sessionData.session.user.email) {
              setEmail(sessionData.session.user.email);
            }
          } else {
            setLinkExpired(true);
            setErrorMessage(
              err instanceof Error ? err.message : 'Unable to verify password reset link.'
            );
          }
        } finally {
          if (isMounted) {
            setVerifying(false);
          }
          // Clean the code query param from browser bar so reloads don't fail on consumed code
          try {
            window.history.replaceState(null, '', window.location.pathname);
          } catch {
            // Ignore if browser restricts history
          }
        }
        return;
      }

      // 2. Implicit hash flow or pre-existing session
      const { data: sessionData } = await supabase.auth.getSession();
      if (!isMounted) return;

      if (sessionData?.session?.user) {
        setSessionActive(true);
        setLinkExpired(false);
        if (sessionData.session.user.email) {
          setEmail(sessionData.session.user.email);
        }
        setVerifying(false);
        return;
      }

      // 3. If URL has hash tokens, allow brief window for Supabase client to parse
      if (
        window.location.hash.includes('access_token') ||
        window.location.hash.includes('type=recovery')
      ) {
        window.setTimeout(async () => {
          if (!isMounted) return;
          const { data: delayedSession } = await supabase.auth.getSession();
          if (delayedSession?.session?.user) {
            setSessionActive(true);
            setLinkExpired(false);
            if (delayedSession.session.user.email) {
              setEmail(delayedSession.session.user.email);
            }
          } else {
            setLinkExpired(true);
            setErrorMessage(
              'Your password reset link is invalid or has expired. Please request a new one.'
            );
          }
          setVerifying(false);
        }, 800);
      } else {
        // Direct navigation with no code/hash and no active session
        setVerifying(false);
      }
    };

    void initializeRecoverySession();

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // Auto-redirect timer once password is updated
  useEffect(() => {
    if (!updated) return;
    const interval = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          void onComplete();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [updated, onComplete]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);

    const validationError = validateNewPassword(newPassword, confirmPassword);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        const msg = error.message.toLowerCase();
        if (
          msg.includes('jwt') ||
          msg.includes('expired') ||
          msg.includes('session') ||
          msg.includes('not logged in')
        ) {
          setLinkExpired(true);
          setErrorMessage(
            'Your password reset session has expired. Please return to the sign-in screen and request a fresh password reset email.'
          );
        } else {
          setErrorMessage(error.message);
        }
        return;
      }

      setUpdated(true);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to update your password. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FB] flex flex-col justify-between">
      <div className="my-auto mx-auto w-full max-w-md px-6 py-10">
        <div className="mb-6 flex justify-center">
          <BrandLogo size="md" subtitle="Account Password Recovery" />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm">
          {verifying ? (
            <div className="py-8 text-center">
              <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#1E3A5F]" aria-hidden="true" />
              <h2 className="mt-4 font-display text-lg font-semibold text-slate-900">
                Verifying Reset Link…
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Checking your password recovery credentials.
              </p>
            </div>
          ) : updated ? (
            <div className="space-y-5">
              <div className="text-center">
                <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
                </div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
                  Password Updated!
                </h1>
                <p className="mt-2 text-sm text-slate-600">
                  Your MyScholar password has been successfully updated. You can now continue to
                  your account.
                </p>
              </div>

              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-center text-xs text-emerald-800">
                Redirecting you to MyScholar in{' '}
                <span className="font-semibold">{countdown}</span> second{countdown === 1 ? '' : 's'}…
              </div>

              <button
                type="button"
                onClick={() => onComplete()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors shadow-sm"
              >
                <span>Continue to MyScholar</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : linkExpired ? (
            <div className="space-y-5">
              <div className="text-center">
                <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600">
                  <ShieldAlert className="h-6 w-6" aria-hidden="true" />
                </div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
                  Link Expired or Invalid
                </h1>
                <p className="mt-2 text-sm text-slate-600">
                  {errorMessage ||
                    'This password reset link has expired, already been used, or is invalid.'}
                </p>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                For security reasons, password recovery links can only be used once and expire
                shortly after being sent.
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => onCancelToSignIn()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors"
                >
                  <span>Request a New Reset Link</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : !sessionActive ? (
            <div className="space-y-5">
              <div className="text-center">
                <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                  <AlertCircle className="h-6 w-6" aria-hidden="true" />
                </div>
                <h1 className="font-display text-xl font-semibold tracking-tight text-slate-900">
                  No Reset Link Detected
                </h1>
                <p className="mt-2 text-sm text-slate-600">
                  To reset your password, please open the link sent to your email address from
                  MyScholar, or return to the sign-in page to request a reset link.
                </p>
              </div>

              <button
                type="button"
                onClick={() => onCancelToSignIn()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors"
              >
                <span>Return to Sign In</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div>
              <div className="mb-6">
                <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#1E3A5F]/10 text-[#1E3A5F]">
                  <KeyRound className="h-5 w-5" aria-hidden="true" />
                </div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
                  Set New Password
                </h1>
                <p className="mt-1.5 text-sm text-slate-600">
                  {email
                    ? `Enter a new password for ${email}.`
                    : 'Enter a strong new password for your MyScholar account.'}
                </p>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <div>
                  <label
                    htmlFor="reset-new-password"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      id="reset-new-password"
                      type={showNew ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNew((prev) => !prev)}
                      aria-label={showNew ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 rounded-md"
                    >
                      {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reset-confirm-password"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Confirm Password
                  </label>
                  <div className="relative">
                    <input
                      id="reset-confirm-password"
                      type={showConfirm ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((prev) => !prev)}
                      aria-label={showConfirm ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 rounded-md"
                    >
                      {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 transition-colors shadow-sm"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Updating Password…</span>
                    </>
                  ) : (
                    <>
                      <span>Update Password</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onCancelToSignIn()}
                  className="w-full rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Cancel &amp; Return to Sign In
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      <LegalFooterBar
        onOpenLegal={(docId) =>
          onOpenLegal ? onOpenLegal(docId) : dispatchOpenLegalDocument(docId)
        }
      />
    </div>
  );
}

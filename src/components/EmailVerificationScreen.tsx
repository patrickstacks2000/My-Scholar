import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Loader2,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { resendEmailVerification, verifyEmailSignupOtp } from '../lib/supabase';
import { maskEmail } from '../utils/academic';
import { dispatchOpenLegalDocument, type LegalDocId } from '../utils/legalDocs';
import { sanitizeHttpErrorMessage } from '../utils/resilientFetch';
import { BrandLogo } from './BrandLogo';
import { LegalFooterBar } from './LegalFooterBar';

export const EMAIL_RESEND_COOLDOWN_SECONDS = 60;

interface EmailVerificationScreenProps {
  email: string;
  title?: string;
  subtitle?: string;
  cooldownSeconds?: number;
  initialNotice?: string | null;
  onVerified: () => Promise<void> | void;
  onCheckVerified?: () => Promise<boolean>;
  onBackToSignIn: () => Promise<void> | void;
  backLabel?: string;
  onOpenLegal?: (docId: LegalDocId) => void;
}

export function EmailVerificationScreen({
  email,
  title = 'Check your inbox',
  subtitle,
  cooldownSeconds = EMAIL_RESEND_COOLDOWN_SECONDS,
  initialNotice = null,
  onVerified,
  onCheckVerified,
  onBackToSignIn,
  backLabel = 'Back to Sign In',
  onOpenLegal,
}: EmailVerificationScreenProps) {
  const [otpCode, setOtpCode] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(initialNotice);

  useEffect(() => {
    setNoticeMessage(initialNotice);
  }, [initialNotice]);

  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownLeft]);

  const handleResend = async () => {
    if (resending || cooldownLeft > 0) return;
    setErrorMessage(null);
    setNoticeMessage(null);
    setResending(true);
    try {
      const sentTo = await resendEmailVerification(email);
      setCooldownLeft(cooldownSeconds);
      setNoticeMessage(
        `A fresh verification email was sent to ${maskEmail(sentTo)}. Check your inbox and spam folder.`
      );
    } catch (err) {
      setErrorMessage(
        sanitizeHttpErrorMessage(
          err instanceof Error ? err.message : 'Unable to resend verification email right now.',
          'Unable to resend verification email right now.'
        )
      );
    } finally {
      setResending(false);
    }
  };

  const handleVerifyOtp = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = otpCode.replace(/\s+/g, '');
    if (!/^\d{6,8}$/.test(cleaned)) {
      setErrorMessage('Enter the 6-digit verification code from your email.');
      return;
    }
    setErrorMessage(null);
    setNoticeMessage(null);
    setVerifyingOtp(true);
    try {
      await verifyEmailSignupOtp(email, cleaned);
      setNoticeMessage('Email verified! Opening your workspace…');
      await onVerified();
    } catch (err) {
      setErrorMessage(
        sanitizeHttpErrorMessage(
          err instanceof Error ? err.message : 'Invalid or expired verification code.',
          'Invalid or expired verification code.'
        )
      );
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleCheckClick = async () => {
    if (!onCheckVerified || checkingStatus) return;
    setErrorMessage(null);
    setNoticeMessage(null);
    setCheckingStatus(true);
    try {
      const confirmed = await onCheckVerified();
      if (confirmed) {
        setNoticeMessage('Email verified! Opening your workspace…');
        await onVerified();
      } else {
        setNoticeMessage(
          'Your email is not confirmed yet. Click the link in your inbox or enter the verification code below.'
        );
      }
    } catch (err) {
      setErrorMessage(
        sanitizeHttpErrorMessage(
          err instanceof Error ? err.message : 'Could not check verification status right now.',
          'Could not check verification status right now.'
        )
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  const displayEmail = maskEmail(email);

  return (
    <div className="min-h-screen bg-[#F8F9FB] flex flex-col justify-between">
      <div className="my-auto mx-auto w-full max-w-md px-6 py-10">
        <div className="mb-6 flex justify-center">
          <BrandLogo size="md" subtitle="Email Verification Required" />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm">
          <div className="text-center">
            <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#1E3A5F]/10 text-[#1E3A5F]">
              <MailCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
              {title}
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {subtitle || (
                <>
                  We sent a confirmation link to{' '}
                  <span className="font-semibold text-slate-900">{displayEmail}</span>. Confirm your
                  email before opening your MyScholar workspace.
                </>
              )}
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {noticeMessage && (
            <div
              role="status"
              className="mt-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900"
            >
              <CheckCircle2
                className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600"
                aria-hidden="true"
              />
              <span>{noticeMessage}</span>
            </div>
          )}

          {onCheckVerified && (
            <button
              type="button"
              disabled={checkingStatus}
              onClick={handleCheckClick}
              className="mt-5 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#162C49] disabled:opacity-60"
            >
              {checkingStatus ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Checking verification…</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>I&apos;ve verified my email — Continue</span>
                </>
              )}
            </button>
          )}

          {/* In-app OTP fallback for Android TWA / external browser link redirects */}
          <form
            onSubmit={handleVerifyOtp}
            noValidate
            className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3"
          >
            <div className="flex items-start gap-2">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Opened the link on another browser or Android app?
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                  Enter the verification code from your email to confirm right inside MyScholar.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/[^\d]/g, ''))}
                placeholder="6-digit code"
                aria-label="Email verification code"
                className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm tracking-[0.25em] text-slate-900 placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
              <button
                type="submit"
                disabled={verifyingOtp || otpCode.length < 6}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#162C49] disabled:opacity-50"
              >
                {verifyingOtp ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  'Verify Code'
                )}
              </button>
            </div>
          </form>

          <div className="mt-4 space-y-2.5">
            <button
              type="button"
              disabled={resending || cooldownLeft > 0}
              onClick={handleResend}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {resending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Resending verification email…</span>
                </>
              ) : cooldownLeft > 0 ? (
                <>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Resend available in {cooldownLeft}s</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Resend Verification Email</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void onBackToSignIn()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{backLabel}</span>
            </button>
          </div>

          <p className="mt-4 text-center text-[11px] text-slate-500">
            Check your spam or promotions folder if the message does not arrive within a minute.
          </p>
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

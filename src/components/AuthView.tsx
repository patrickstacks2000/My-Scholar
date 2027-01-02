import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  Loader2,
  LockKeyhole,
  Mail,
  UserRound,
} from 'lucide-react';
import {
  fetchInstitutionsAndPrograms,
  fetchOrCreateProfile,
  resendEmailVerification,
  sendPasswordRecoveryEmail,
  signInWithIdentifier,
  signUpWithAccount,
  supabase,
} from '../lib/supabase';
import { normalizeEmail } from '../utils/credentialNormalization';
import {
  DEGREE_LEVEL_OPTIONS,
  findMatchingInstitution,
  maskEmail,
  QUICK_INSTITUTION_OPTIONS,
  validateSignInInput,
  validateSignUpInput,
  type Institution,
  type Profile,
  type ProfileCourseEntry,
  type UserRole,
} from '../utils/academic';
import { dispatchOpenLegalDocument, type LegalDocId } from '../utils/legalDocs';
import { sanitizeHttpErrorMessage } from '../utils/resilientFetch';
import { BrandLogo } from './BrandLogo';
import { CourseProfileSelector } from './CourseProfileSelector';
import {
  EMAIL_RESEND_COOLDOWN_SECONDS,
  EmailVerificationScreen,
} from './EmailVerificationScreen';
import { LegalFooterBar } from './LegalFooterBar';
import { TurnstileWidget, isTurnstileConfigured } from './TurnstileWidget';

interface AuthViewProps {
  onAuthenticated: (profile: Profile) => void;
  onAdminAuthenticated?: (token: string) => void;
  onOpenAdminPortal?: () => void;
  onOpenLegal?: (docId: LegalDocId) => void;
  initialError?: string | null;
}

const LOGIN_BACKGROUND_IMAGE = '/assets/aistudio/Gemini_Generated_Image_167c15665cb95079_03882a80.jpeg';

function isSignInMode(mode: string): boolean {
  return mode === 'signin';
}

export function AuthView({
  onAuthenticated,
  onAdminAuthenticated,
  onOpenAdminPortal,
  onOpenLegal,
  initialError = null,
}: AuthViewProps) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');

  // Sign In state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Create Account state
  const [signupUsername, setSignupUsername] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [institutionName, setInstitutionName] = useState('');
  const [institutionId, setInstitutionId] = useState('');
  const [isSelfEmployed, setIsSelfEmployed] = useState(false);
  const [role, setRole] = useState<UserRole>('student');
  const [degreeLevel, setDegreeLevel] = useState('');
  const [enrolledCourses, setEnrolledCourses] = useState<ProfileCourseEntry[]>([]);
  const [teachableCourses, setTeachableCourses] = useState<ProfileCourseEntry[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  // Forgot Password state
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(null);
  const [confirmationScreenEmail, setConfirmationScreenEmail] = useState<string | null>(null);
  const [confirmationScreenNotice, setConfirmationScreenNotice] = useState<string | null>(null);
  const [resendingVerify, setResendingVerify] = useState(false);
  const [resendCooldownLeft, setResendCooldownLeft] = useState(0);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const turnstileRequired = isTurnstileConfigured();

  const resetTurnstile = () => {
    setTurnstileToken('');
    setTurnstileResetKey((prev) => prev + 1);
  };

  const openLegal = (docId: LegalDocId) => {
    if (onOpenLegal) {
      onOpenLegal(docId);
    } else {
      dispatchOpenLegalDocument(docId);
    }
  };

  useEffect(() => {
    setErrorMessage(initialError);
  }, [initialError]);

  useEffect(() => {
    let active = true;
    fetchInstitutionsAndPrograms()
      .then((res) => {
        if (active) setInstitutions(res.institutions);
      })
      .catch(() => {
        // Quick institution options remain usable even if catalog fetch fails
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (resendCooldownLeft <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldownLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldownLeft]);

  if (confirmationScreenEmail) {
    return (
      <EmailVerificationScreen
        email={confirmationScreenEmail}
        initialNotice={confirmationScreenNotice}
        onOpenLegal={openLegal}
        onCheckVerified={async () => {
          const { data } = await supabase.auth.refreshSession();
          if (data.session?.user?.email_confirmed_at) return true;
          const userRes = await supabase.auth.getUser();
          return Boolean(userRes.data.user?.email_confirmed_at);
        }}
        onVerified={async () => {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (session?.user) {
            const fallbackName = session.user.email?.split('@')[0] ?? 'scholar';
            const loadedProfile = await fetchOrCreateProfile(session.user.id, fallbackName, {
              email: session.user.email ?? null,
              userMetadata: session.user.user_metadata,
            });
            setConfirmationScreenEmail(null);
            setConfirmationScreenNotice(null);
            setPendingVerifyEmail(null);
            onAuthenticated(loadedProfile);
          } else {
            setIdentifier(confirmationScreenEmail);
            setConfirmationScreenEmail(null);
            setConfirmationScreenNotice(null);
            setMode('signin');
            resetTurnstile();
            setNoticeMessage('Email verified! Sign in with your password to continue.');
          }
        }}
        onBackToSignIn={async () => {
          setIdentifier(confirmationScreenEmail);
          setConfirmationScreenEmail(null);
          setConfirmationScreenNotice(null);
          setMode('signin');
          resetTurnstile();
        }}
      />
    );
  }

    if (isSignInMode(mode)) {
      return (
        <main className="relative flex min-h-[100dvh] w-full items-center justify-center overflow-x-hidden bg-gradient-to-b from-[#CBEBFF] via-[#8CD3EC] via-55% to-[#006C78]">
          <div className="relative flex min-h-[100dvh] w-full flex-col overflow-hidden sm:h-[100dvh] sm:min-h-[640px] sm:max-h-[960px] sm:w-auto sm:max-w-full sm:aspect-[9/16] sm:shadow-[0_28px_80px_rgba(0,48,60,0.3)]">
            {!imageFailed ? (
              <img
                src={LOGIN_BACKGROUND_IMAGE}
                alt="My Scholar"
                onError={() => setImageFailed(true)}
                className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-center"
              />
            ) : (
              <div className="absolute inset-0 flex flex-col items-center bg-gradient-to-b from-[#CBEBFF] via-[#8CD3EC] to-[#006C78] pt-[12vh]">
                <BrandLogo size="lg" showText={false} />
                <span className="mt-4 text-lg font-black tracking-tight text-slate-950">
                  MY SCHOLAR
                </span>
              </div>
            )}

            {/* Subtle bottom vignette so white glass inputs stay legible over the teal zone */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%] bg-gradient-to-t from-[#006470]/65 via-[#006C78]/25 to-transparent"
            />

            <div className="relative z-10 mt-auto flex w-full flex-col px-7 pb-8 pt-6 sm:px-9 sm:pb-9">
              <h1 className="sr-only">Sign in to My Scholar</h1>

              {errorMessage && (
                <div
                  role="alert"
                  className="mb-3 flex items-start gap-2 rounded-xl border border-red-200/90 bg-red-50/95 px-3 py-2 text-xs text-red-800 shadow-sm"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {noticeMessage && (
                <div
                  role="status"
                  className="mb-3 flex items-start gap-2 rounded-xl border border-emerald-200/90 bg-emerald-50/95 px-3 py-2 text-xs text-emerald-900 shadow-sm"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>{noticeMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="space-y-3">
                <label className="relative block">
                  <span className="sr-only">Username or email address</span>
                  <UserRound
                    className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-identifier"
                    name="identifier"
                    type="text"
                    autoComplete="username"
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                    placeholder="Enter Username"
                    className="h-12 w-full rounded-xl border border-white/60 bg-white/15 pl-12 pr-4 text-[15px] text-white outline-none backdrop-blur-[3px] transition placeholder:text-white/90 focus:border-white focus:bg-white/20 focus:ring-2 focus:ring-white/40"
                  />
                </label>

                <label className="relative block">
                  <span className="sr-only">Password</span>
                  <LockKeyhole
                    className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Enter Password"
                    className="h-12 w-full rounded-xl border border-white/60 bg-white/15 pl-12 pr-12 text-[15px] text-white outline-none backdrop-blur-[3px] transition placeholder:text-white/90 focus:border-white focus:bg-white/20 focus:ring-2 focus:ring-white/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-white/90 hover:bg-white/15"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </label>

                <TurnstileWidget
                  action="signin"
                  variant="glass"
                  theme="light"
                  resetKey={turnstileResetKey}
                  onToken={setTurnstileToken}
                />

                <button
                  type="submit"
                  disabled={submitting || (turnstileRequired && !turnstileToken)}
                  className="mt-1 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#3385FF] px-5 text-base font-bold tracking-wider text-white shadow-[0_8px_22px_rgba(0,45,105,0.28)] transition hover:bg-[#2274F0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#006C78] disabled:cursor-not-allowed disabled:opacity-65"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      <span>LOGGING IN…</span>
                    </>
                  ) : (
                    'LOG IN'
                  )}
                </button>
              </form>

              <div className="mt-3.5 flex flex-col items-center gap-1.5 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryIdentifier(identifier.trim());
                    handleModeSwitch('forgot');
                  }}
                  className="text-sm font-medium text-white underline-offset-4 hover:underline"
                >
                  Forgot Password?
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch('signup')}
                  className="text-sm font-medium text-white underline underline-offset-4 hover:text-sky-100"
                >
                  Create Account
                </button>
                {pendingVerifyEmail && (
                  <div className="mt-1 flex flex-col items-center gap-1">
                    <button
                      type="button"
                      disabled={resendingVerify || resendCooldownLeft > 0}
                      onClick={handleResendVerification}
                      className="text-xs font-semibold text-amber-100 underline underline-offset-4 hover:text-white disabled:opacity-70"
                    >
                      {resendingVerify
                        ? 'Resending verification link…'
                        : resendCooldownLeft > 0
                          ? `Resend available in ${resendCooldownLeft}s`
                          : `Resend verification email to ${maskEmail(pendingVerifyEmail)}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmationScreenEmail(pendingVerifyEmail);
                        setConfirmationScreenNotice(null);
                      }}
                      className="text-[11px] font-medium text-white/90 underline-offset-4 hover:underline"
                    >
                      Have a 6-digit verification code?
                    </button>
                  </div>
                )}
                {onOpenAdminPortal && (
                  <button
                    type="button"
                    onClick={onOpenAdminPortal}
                    className="mt-0.5 text-[11px] font-medium text-white/75 underline-offset-4 hover:text-white hover:underline"
                  >
                    Admin Portal
                  </button>
                )}
              </div>
            </div>
          </div>
        </main>
      );
    }

  function handleModeSwitch(nextMode: 'signin' | 'signup' | 'forgot') {
    setMode(nextMode);
    setErrorMessage(null);
    setNoticeMessage(null);
    resetTurnstile();
    if (nextMode !== 'signin') {
      setPendingVerifyEmail(null);
    }
  }

  async function handleResendVerification() {
    if (resendingVerify || resendCooldownLeft > 0) return;
    const target = normalizeEmail(
      pendingVerifyEmail || (identifier.includes('@') ? identifier : signupEmail)
    );
    if (!target) return;
    setResendingVerify(true);
    setErrorMessage(null);
    try {
      const sentTo = await resendEmailVerification(target);
      setResendCooldownLeft(EMAIL_RESEND_COOLDOWN_SECONDS);
      setNoticeMessage(
        `Verification link re-sent to ${maskEmail(sentTo)}. Check your inbox and spam folder.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to resend verification email right now.'
      );
    } finally {
      setResendingVerify(false);
    }
  }

  const handleInstitutionTextChange = (rawText: string) => {
    const cleanLower = rawText.trim().toLowerCase();
    const isSelf = cleanLower === 'self-employed';
    const matched = isSelf ? null : findMatchingInstitution(institutions, rawText);
    setInstitutionName(rawText);
    setIsSelfEmployed(isSelf);
    setInstitutionId(matched?.id ?? '');
  };

  const handleQuickInstitutionClick = (option: string) => {
    if (option === 'Self-Employed') {
      setInstitutionName('Self-Employed');
      setIsSelfEmployed(true);
      setInstitutionId('');
      return;
    }
    const matched = findMatchingInstitution(institutions, option);
    setInstitutionName(option);
    setIsSelfEmployed(false);
    setInstitutionId(matched?.id ?? '');
  };

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setNoticeMessage(null);

    if (mode === 'forgot') {
      if (!recoveryIdentifier.trim()) {
        setErrorMessage('Enter your registered email address or username.');
        return;
      }
      if (turnstileRequired && !turnstileToken) {
        setErrorMessage('Please complete the security verification check first.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await sendPasswordRecoveryEmail(
          recoveryIdentifier,
          turnstileToken || undefined
        );
        setNoticeMessage(
          `Password reset link sent to ${maskEmail(res.email)}. Check your inbox (and spam folder) and click the link to set a new password.`
        );
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to send password reset email.'
        );
      } finally {
        resetTurnstile();
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'signup') {
      const validationError = validateSignUpInput({
        username: signupUsername,
        email: signupEmail,
        fullName,
        institutionName,
        isSelfEmployed,
        password,
      });
      if (validationError) {
        setErrorMessage(validationError);
        return;
      }
      if (!agreedToTerms) {
        setErrorMessage(
          'Please agree to the Terms & Conditions and Privacy Policy and confirm your age before creating an account.'
        );
        return;
      }
      if (turnstileRequired && !turnstileToken) {
        setErrorMessage('Please complete the security verification check first.');
        return;
      }

      setSubmitting(true);
      try {
        const matched = isSelfEmployed
          ? null
          : institutionId
            ? { id: institutionId }
            : findMatchingInstitution(institutions, institutionName);

        const cleanSignupEmail = normalizeEmail(signupEmail);
        const result = await signUpWithAccount({
          username: signupUsername,
          email: cleanSignupEmail,
          fullName,
          institutionId: matched?.id ?? null,
          institutionName: isSelfEmployed ? 'Self-Employed' : institutionName,
          isSelfEmployed,
          password,
          role,
          degreeLevel: role === 'student' ? degreeLevel || null : null,
          enrolledCourses: role === 'student' ? enrolledCourses : [],
          teachableCourses: role === 'lecturer' ? teachableCourses : [],
          marketingOptIn,
          captchaToken: turnstileToken || undefined,
        });

        if (result.status === 'confirmation_required') {
          setPassword('');
          setIdentifier(result.email);
          setPendingVerifyEmail(result.email);
          setConfirmationScreenEmail(result.email);
          setConfirmationScreenNotice(
            `Account created! Check your inbox at ${maskEmail(result.email)} and confirm your email to activate your workspace.`
          );
        } else {
          setPendingVerifyEmail(null);
          onAuthenticated(result.profile);
        }
      } catch (err) {
        setErrorMessage(
          sanitizeHttpErrorMessage(
            err instanceof Error ? err.message : 'Account creation failed. Please try again.',
            'Account creation failed. Please try again.'
          )
        );
      } finally {
        resetTurnstile();
        setSubmitting(false);
      }
      return;
    }

    // Sign In mode
    const normalizedIdentifier = identifier.includes('@')
      ? normalizeEmail(identifier)
      : identifier.trim();
    const validationError = validateSignInInput(normalizedIdentifier, password);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }
    if (turnstileRequired && !turnstileToken) {
      setErrorMessage('Please complete the security verification check first.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await signInWithIdentifier({
        identifier: normalizedIdentifier,
        password,
        captchaToken: turnstileToken || undefined,
      });
      if (result.kind === 'admin') {
        setPassword('');
        if (onAdminAuthenticated) {
          onAdminAuthenticated(result.token);
        } else {
          onOpenAdminPortal?.();
        }
        return;
      }
      setPendingVerifyEmail(null);
      onAuthenticated(result.profile);
    } catch (err) {
      const msg = sanitizeHttpErrorMessage(
        err instanceof Error ? err.message : 'Authentication failed. Please try again.',
        'Authentication failed. Please try again.'
      );
      if (msg.toLowerCase().includes('confirm your email') && normalizedIdentifier.includes('@')) {
        setPendingVerifyEmail(normalizedIdentifier);
      }
      setErrorMessage(msg);
    } finally {
      resetTurnstile();
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F9FB] lg:grid lg:grid-cols-12">
      {/* Editorial Showcase Column */}
      <aside className="relative hidden lg:col-span-6 lg:flex lg:flex-col lg:items-center lg:justify-center overflow-hidden bg-gradient-to-b from-[#CBEBFF] via-[#8CD3EC] via-55% to-[#006C78]">
        {!imageFailed ? (
          <img
            src={LOGIN_BACKGROUND_IMAGE}
            alt="My Scholar students"
            onError={() => setImageFailed(true)}
            className="h-full max-h-[100dvh] w-full object-contain object-center"
          />
        ) : (
          <div className="flex flex-col items-center text-center p-10">
            <BrandLogo size="lg" />
          </div>
        )}
      </aside>

      {/* Authentication Form Column */}
      <main className="flex min-h-screen flex-col justify-between px-6 py-8 sm:px-12 lg:col-span-6 lg:px-14">
        <div className="my-auto mx-auto w-full max-w-md py-4">
          <div className="mb-6 lg:hidden">
            <BrandLogo size="md" subtitle="University academic portal for students and lecturers" />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
            <div className="mb-6">
              {mode === 'signup' && (
                <div className="mb-4 hidden lg:block">
                  <BrandLogo size="sm" />
                </div>
              )}
              <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
                {mode === 'signin'
                  ? 'Sign in to your account'
                  : mode === 'signup'
                    ? 'Create your academic account'
                    : 'Reset your password'}
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                {mode === 'signin'
                  ? 'Enter your username or registered email address and password.'
                  : mode === 'signup'
                    ? 'Start with a 7-day free trial, then ZMW 30/month. Register with your username, email, and institution.'
                    : 'Enter your registered email address or username to receive a recovery link.'}
              </p>
            </div>

            {/* Mode Switcher */}
            {mode !== 'forgot' && (
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-6"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signin'}
                  onClick={() => handleModeSwitch('signin')}
                  className={`py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                    mode === 'signin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => handleModeSwitch('signup')}
                  className={`py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                    mode === 'signup'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            {noticeMessage && (
              <div
                role="status"
                className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900"
              >
                <CheckCircle2
                  className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600"
                  aria-hidden="true"
                />
                <span>{noticeMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {mode === 'signin' && (
                <>
                  <div>
                    <label
                      htmlFor="auth-identifier"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Username or Email Address
                    </label>
                    <input
                      id="auth-identifier"
                      name="identifier"
                      type="text"
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="e.g. mwamba.chanda or mwamba@unza.zm"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="auth-password"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setRecoveryIdentifier(identifier.trim());
                          handleModeSwitch('forgot');
                        }}
                        className="text-xs font-medium text-[#1E3A5F] hover:underline underline-offset-4"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="auth-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter password"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {mode === 'signup' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="auth-username"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Username
                      </label>
                      <input
                        id="auth-username"
                        name="username"
                        type="text"
                        autoComplete="username"
                        value={signupUsername}
                        onChange={(e) => setSignupUsername(e.target.value)}
                        placeholder="e.g. mwamba.chanda"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="auth-fullname"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Full Name
                      </label>
                      <input
                        id="auth-fullname"
                        name="fullName"
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Mwamba Chanda"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="auth-email"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Email Address
                    </label>
                    <input
                      id="auth-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      value={signupEmail}
                      onChange={(e) => setSignupEmail(e.target.value)}
                      placeholder="e.g. mwamba.chanda@unza.zm"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                    <p className="mt-1 text-xs text-slate-500">
                      Used for sign-in and password recovery.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="auth-institution"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Institution / Self-Employed
                    </label>
                    <input
                      id="auth-institution"
                      name="institutionName"
                      type="text"
                      value={institutionName}
                      onChange={(e) => handleInstitutionTextChange(e.target.value)}
                      placeholder="Type university/college or pick below"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {QUICK_INSTITUTION_OPTIONS.map((option) => {
                        const selected =
                          option === 'Self-Employed'
                            ? isSelfEmployed
                            : !isSelfEmployed &&
                              institutionName.trim().toLowerCase() === option.toLowerCase();
                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => handleQuickInstitutionClick(option)}
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                              selected
                                ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                                : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-white hover:border-[#1E3A5F]'
                            }`}
                          >
                            {option}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="auth-signup-password"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="auth-signup-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <fieldset className="pt-1">
                    <legend className="block text-sm font-medium text-slate-800 mb-2">
                      Academic Role
                    </legend>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        aria-pressed={role === 'student'}
                        onClick={() => setRole('student')}
                        className={`flex flex-col items-start gap-1 rounded-lg border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                          role === 'student'
                            ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.04] text-slate-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <GraduationCap
                            className={`h-4 w-4 ${
                              role === 'student' ? 'text-[#1E3A5F]' : 'text-slate-500'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="text-sm font-semibold">Student</span>
                        </div>
                        <span className="text-xs text-slate-600">
                          Access program study files &amp; lectures
                        </span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={role === 'lecturer'}
                        onClick={() => setRole('lecturer')}
                        className={`flex flex-col items-start gap-1 rounded-lg border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                          role === 'lecturer'
                            ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.04] text-slate-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <BookOpen
                            className={`h-4 w-4 ${
                              role === 'lecturer' ? 'text-[#1E3A5F]' : 'text-slate-500'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="text-sm font-semibold">Lecturer</span>
                        </div>
                        <span className="text-xs text-slate-600">
                          Academic faculty &amp; course credentials
                        </span>
                      </button>
                    </div>
                  </fieldset>

                  {role === 'student' && (
                    <div>
                      <label
                        htmlFor="auth-degree-level"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Degree / Study Level (Optional)
                      </label>
                      <select
                        id="auth-degree-level"
                        value={degreeLevel}
                        onChange={(e) => setDegreeLevel(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                      >
                        <option value="">Select study level (optional)</option>
                        {DEGREE_LEVEL_OPTIONS.map((lvl) => (
                          <option key={lvl} value={lvl}>
                            {lvl}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <CourseProfileSelector
                    mode={role === 'lecturer' ? 'lecturer' : 'student'}
                    courses={role === 'lecturer' ? teachableCourses : enrolledCourses}
                    onChange={role === 'lecturer' ? setTeachableCourses : setEnrolledCourses}
                    compact
                    idPrefix="auth-signup-courses"
                  />

                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <label
                      htmlFor="signup-terms-consent"
                      className="flex items-start gap-2.5 text-xs text-slate-700 leading-relaxed cursor-pointer"
                    >
                      <input
                        id="signup-terms-consent"
                        type="checkbox"
                        checked={agreedToTerms}
                        onChange={(e) => setAgreedToTerms(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F] shrink-0"
                      />
                      <span>
                        I agree to the{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            openLegal('terms');
                          }}
                          className="font-semibold text-[#1E3A5F] underline underline-offset-2 hover:text-[#162C49]"
                        >
                          Terms &amp; Conditions
                        </button>{' '}
                        and{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            openLegal('privacy');
                          }}
                          className="font-semibold text-[#1E3A5F] underline underline-offset-2 hover:text-[#162C49]"
                        >
                          Privacy Policy
                        </button>
                        , and confirm that I am at least 18 years old (or using My Scholar with
                        parental/guardian consent).
                      </span>
                    </label>

                    <label
                      htmlFor="signup-marketing-optin"
                      className="flex items-start gap-2.5 text-xs text-slate-600 leading-relaxed cursor-pointer"
                    >
                      <input
                        id="signup-marketing-optin"
                        type="checkbox"
                        checked={marketingOptIn}
                        onChange={(e) => setMarketingOptIn(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F] shrink-0"
                      />
                      <span>
                        Send me occasional updates about new short courses, study tips, and
                        promotions via email, SMS, or WhatsApp. (You can opt out anytime in Profile
                        Settings.)
                      </span>
                    </label>
                  </div>
                </>
              )}

              {mode === 'forgot' && (
                <div>
                  <label
                    htmlFor="auth-recovery-identifier"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Registered Email Address or Username
                  </label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      id="auth-recovery-identifier"
                      name="recoveryIdentifier"
                      type="text"
                      autoComplete="username"
                      value={recoveryIdentifier}
                      onChange={(e) => setRecoveryIdentifier(e.target.value)}
                      placeholder="e.g. mwamba@unza.zm or mwamba.chanda"
                      className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                  </div>
                </div>
              )}

              <TurnstileWidget
                action={mode === 'signup' ? 'signup' : mode === 'forgot' ? 'password_reset' : 'signin'}
                variant="light"
                theme="light"
                resetKey={turnstileResetKey}
                onToken={setTurnstileToken}
              />

              <button
                type="submit"
                disabled={
                  submitting ||
                  (mode === 'signup' && !agreedToTerms) ||
                  (turnstileRequired && !turnstileToken)
                }
                className="mt-2 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#162C49] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] focus-visible:ring-offset-2 whitespace-nowrap"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>
                      {mode === 'signin'
                        ? 'Signing in…'
                        : mode === 'signup'
                          ? 'Creating account…'
                          : 'Sending reset link…'}
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      {mode === 'signin'
                        ? 'Sign In'
                        : mode === 'signup'
                          ? 'Create Account'
                          : 'Send Reset Link'}
                    </span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>

              {pendingVerifyEmail && mode === 'signin' && (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={resendingVerify || resendCooldownLeft > 0}
                    onClick={handleResendVerification}
                    className="w-full rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                  >
                    {resendingVerify
                      ? 'Resending verification email…'
                      : resendCooldownLeft > 0
                        ? `Resend available in ${resendCooldownLeft}s`
                        : `Didn’t receive it? Resend verification link to ${maskEmail(pendingVerifyEmail)}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmationScreenEmail(pendingVerifyEmail);
                      setConfirmationScreenNotice(null);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Enter 6-digit verification code
                  </button>
                </div>
              )}

              {mode === 'forgot' && (
                <button
                  type="button"
                  onClick={() => handleModeSwitch('signin')}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Back to Sign In</span>
                </button>
              )}
            </form>
          </div>

          {onOpenAdminPortal && (
            <div className="mt-5 text-center">
              <button
                type="button"
                onClick={onOpenAdminPortal}
                className="text-xs font-medium text-slate-500 hover:text-[#1E3A5F] underline-offset-4 hover:underline"
              >
                Admin Portal Sign In
              </button>
            </div>
          )}
        </div>

        <div className="mt-8">
          <LegalFooterBar compact onOpenLegal={openLegal} />
        </div>
      </main>
    </div>
  );
}

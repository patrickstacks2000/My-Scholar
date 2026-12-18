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
  sendPasswordRecoveryEmail,
  signInWithIdentifier,
  signUpWithAccount,
} from '../lib/supabase';
import {
  findMatchingInstitution,
  maskEmail,
  QUICK_INSTITUTION_OPTIONS,
  validateSignInInput,
  validateSignUpInput,
  type Institution,
  type Profile,
  type UserRole,
} from '../utils/academic';
import { dispatchOpenLegalDocument, type LegalDocId } from '../utils/legalDocs';
import { BrandLogo } from './BrandLogo';
import { LegalFooterBar } from './LegalFooterBar';

interface AuthViewProps {
  onAuthenticated: (profile: Profile) => void;
  onAdminAuthenticated?: (token: string) => void;
  onOpenAdminPortal?: () => void;
  onOpenLegal?: (docId: LegalDocId) => void;
  initialError?: string | null;
}

const LIBRARY_IMAGE = '/src/assets/images/auth_library_campus_1795530514870.jpg';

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
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  // Forgot Password state
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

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

    if (isSignInMode(mode)) {
      return (
        <main className="relative flex min-h-[100svh] flex-col overflow-hidden bg-sky-100">
          {!imageFailed ? (
            <img
              src={LIBRARY_IMAGE}
              alt=""
              aria-hidden="true"
              onError={() => setImageFailed(true)}
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-b from-sky-100 via-cyan-100 to-teal-900" />
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-sky-100/85 via-sky-100/10 to-cyan-950/90"
          />
          <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
            <span className="absolute -right-10 top-[20%] h-24 w-24 rotate-12 border-l-[32px] border-b-[32px] border-yellow-400" />
            <span className="absolute left-[8%] top-[35%] h-16 w-16 rounded-tr-full bg-yellow-400" />
            <span className="absolute right-[8%] top-[48%] h-7 w-7 rotate-45 bg-[#11164f]" />
            <span className="absolute bottom-[13%] right-[8%] h-24 w-20 skew-y-[-24deg] bg-emerald-400/90" />
            <span className="absolute bottom-[8%] left-[5%] h-10 w-10 rounded-tl-full border-l-[12px] border-t-[12px] border-emerald-400" />
          </div>

          <div className="relative z-10 mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-6 pb-5 pt-[8vh] sm:px-10 sm:pt-[7vh]">
            <div className="mb-auto flex flex-col items-center text-center">
              <div className="scale-[1.65] sm:scale-[1.9]">
                <BrandLogo size="lg" showText={false} />
              </div>
              <span className="mt-7 text-lg font-black tracking-tight text-slate-950 sm:text-xl">
                MY SCHOLAR
              </span>
            </div>

            <section className="mb-auto mt-8 w-full max-w-lg rounded-2xl border border-white/60 bg-cyan-950/20 p-5 shadow-[0_24px_70px_rgba(2,44,55,0.22)] backdrop-blur-md sm:p-8">
              <h1 className="sr-only">Sign in to My Scholar</h1>
              {errorMessage && (
                <div
                  role="alert"
                  className="mb-4 flex items-start gap-2 rounded-xl border border-red-200/80 bg-red-50/95 px-3 py-2.5 text-sm text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}
              {noticeMessage && (
                <div
                  role="status"
                  className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/95 px-3 py-2.5 text-sm text-emerald-900"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>{noticeMessage}</span>
                </div>
              )}
              <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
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
                    className="h-[58px] w-full rounded-xl border border-white/75 bg-white/20 pl-12 pr-4 text-base text-white shadow-inner outline-none backdrop-blur-sm placeholder:text-white/90 focus:border-white focus:ring-2 focus:ring-white/40 sm:h-[68px] sm:text-lg"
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
                    className="h-[58px] w-full rounded-xl border border-white/75 bg-white/20 pl-12 pr-12 text-base text-white shadow-inner outline-none backdrop-blur-sm placeholder:text-white/90 focus:border-white focus:ring-2 focus:ring-white/40 sm:h-[68px] sm:text-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-2 text-white/90 hover:bg-white/15"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-1 inline-flex h-[58px] w-full items-center justify-center gap-2 rounded-full bg-blue-500 px-5 text-lg font-bold tracking-wide text-white shadow-[0_10px_20px_rgba(0,40,90,0.25)] transition hover:bg-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-cyan-900 disabled:cursor-wait disabled:opacity-70 sm:h-[68px]"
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

              <div className="mt-4 flex flex-col items-center gap-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryIdentifier(identifier.trim());
                    handleModeSwitch('forgot');
                  }}
                  className="text-sm font-medium text-white underline-offset-4 hover:underline sm:text-base"
                >
                  Forgot Password?
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch('signup')}
                  className="text-sm font-medium text-white underline underline-offset-4 hover:text-sky-100 sm:text-base"
                >
                  Create Account
                </button>
                {onOpenAdminPortal && (
                  <button
                    type="button"
                    onClick={onOpenAdminPortal}
                    className="text-xs text-white/80 underline-offset-4 hover:underline"
                  >
                    Admin Portal
                  </button>
                )}
              </div>
            </section>

            <div className="relative z-10 mt-6 text-center text-xs text-white/75">v1.0</div>
          </div>
        </main>
      );
    }

  function handleModeSwitch(nextMode: 'signin' | 'signup' | 'forgot') {
    setMode(nextMode);
    setErrorMessage(null);
    setNoticeMessage(null);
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
      setSubmitting(true);
      try {
        const res = await sendPasswordRecoveryEmail(recoveryIdentifier);
        setNoticeMessage(
          `Password reset link sent to ${maskEmail(res.email)}. Check your inbox (and spam folder) and click the link to set a new password.`
        );
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to send password reset email.'
        );
      } finally {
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

      setSubmitting(true);
      try {
        const matched = isSelfEmployed
          ? null
          : institutionId
            ? { id: institutionId }
            : findMatchingInstitution(institutions, institutionName);

        const result = await signUpWithAccount({
          username: signupUsername,
          email: signupEmail,
          fullName,
          institutionId: matched?.id ?? null,
          institutionName: isSelfEmployed ? 'Self-Employed' : institutionName,
          isSelfEmployed,
          password,
          role,
          marketingOptIn,
        });

        if (result.status === 'confirmation_required') {
          setPassword('');
          setIdentifier(result.email);
          setMode('signin');
          setNoticeMessage(
            `Account created! Please check ${result.email} and click the confirmation link before signing in.`
          );
        } else {
          onAuthenticated(result.profile);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Account creation failed. Please try again.'
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Sign In mode
    const validationError = validateSignInInput(identifier, password);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const result = await signInWithIdentifier({ identifier, password });
      if (result.kind === 'admin') {
        setPassword('');
        if (onAdminAuthenticated) {
          onAdminAuthenticated(result.token);
        } else {
          onOpenAdminPortal?.();
        }
        return;
      }
      onAuthenticated(result.profile);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Authentication failed. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F9FB] lg:grid lg:grid-cols-12">
      {/* Editorial Showcase Column */}
      <aside className="relative hidden lg:col-span-6 lg:flex lg:flex-col lg:justify-between overflow-hidden bg-slate-900">
        {!imageFailed ? (
          <img
            src={LIBRARY_IMAGE}
            alt="University library study hall with students reading at oak tables"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-slate-800 to-[#1E3A5F]" />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/20"
        />

        <div className="relative z-10 p-10">
          <BrandLogo size="md" variant="dark" />
        </div>

        <div className="relative z-10 p-10 max-w-xl">
          <p className="text-xs font-medium tracking-wide text-slate-300 mb-3">
            Academic Resource &amp; Lecture Repository
          </p>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-white leading-tight [text-wrap:balance]">
            Structured study files and recorded lectures, organized by your degree program.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-200">
            Access curated past papers, course handouts, and seminar recordings tailored to your
            university curriculum—or share verified course resources as a faculty lecturer.
          </p>
          <div className="mt-6 pt-5 border-t border-white/15 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-300">
            <span>UNZA</span>
            <span aria-hidden="true">·</span>
            <span>CBU</span>
            <span aria-hidden="true">·</span>
            <span>UNILUS</span>
            <span aria-hidden="true">·</span>
            <span>ZCAS</span>
            <span aria-hidden="true">·</span>
            <span>Mulungushi</span>
          </div>
        </div>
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

              <button
                type="submit"
                disabled={submitting || (mode === 'signup' && !agreedToTerms)}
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

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  FileUp,
  Loader2,
  LogOut,
} from 'lucide-react';
import {
  fetchInstitutionsAndPrograms,
  saveOnboardingProfile,
  signOutUser,
  uploadLecturerCredentialDoc,
} from '../lib/supabase';
import {
  DEGREE_LEVEL_OPTIONS,
  filterProgramsByInstitution,
  findMatchingInstitution,
  normalizeCourseEntries,
  QUICK_INSTITUTION_OPTIONS,
  validateOnboardingStep1,
  validateOnboardingStep2,
  validateQualificationFile,
  type Institution,
  type OnboardingFormValues,
  type Profile,
  type ProfileCourseEntry,
  type Program,
} from '../utils/academic';
import {
  normalizeEmail,
  normalizePhoneToE164,
} from '../utils/credentialNormalization';
import { dispatchOpenLegalDocument, type LegalDocId } from '../utils/legalDocs';
import { BrandLogo } from './BrandLogo';
import { CourseProfileSelector } from './CourseProfileSelector';
import { LegalFooterBar } from './LegalFooterBar';

interface OnboardingWizardProps {
  profile: Profile;
  onCompleted: (updatedProfile: Profile) => void;
  onSignedOut: () => void;
  onOpenLegal?: (docId: LegalDocId) => void;
}

export function OnboardingWizard({
  profile,
  onCompleted,
  onSignedOut,
  onOpenLegal,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [credentialFile, setCredentialFile] = useState<File | null>(null);

  const [values, setValues] = useState<OnboardingFormValues>({
    fullName: profile.full_name ?? '',
    correspondenceEmail: profile.correspondence_email ?? profile.email ?? '',
    phoneNumber: profile.phone_number ?? '',
    institutionId: profile.institution_id ?? '',
    institutionName:
      profile.institution_name ?? (profile.is_self_employed ? 'Self-Employed' : ''),
    isSelfEmployed: Boolean(profile.is_self_employed),
    programId: profile.program_id ?? '',
    programName: profile.program_name ?? '',
    yearOfStudy: profile.year_of_study ? String(profile.year_of_study) : '1',
    qualifications: profile.qualifications ?? '',
    yearsOfExperience:
      profile.years_of_experience !== null && profile.years_of_experience !== undefined
        ? String(profile.years_of_experience)
        : '',
    hasQualificationDoc: Boolean(profile.qualification_doc_url),
  });
  const [degreeLevel, setDegreeLevel] = useState(profile.degree_level ?? '');
  const [enrolledCourses, setEnrolledCourses] = useState<ProfileCourseEntry[]>(() =>
    normalizeCourseEntries(profile.enrolled_courses)
  );
  const [teachableCourses, setTeachableCourses] = useState<ProfileCourseEntry[]>(() =>
    normalizeCourseEntries(profile.teachable_courses)
  );

  const loadCatalog = async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const result = await fetchInstitutionsAndPrograms();
      setInstitutions(result.institutions);
      setPrograms(result.programs);
      if (profile.institution_id && !values.institutionName) {
        const matched = result.institutions.find((i) => i.id === profile.institution_id);
        if (matched) {
          setValues((prev) => ({
            ...prev,
            institutionName: matched.short_code || matched.name,
          }));
        }
      }
    } catch (err) {
      setCatalogError(
        err instanceof Error ? err.message : 'Unable to load universities and programs.'
      );
    } finally {
      setLoadingCatalog(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  const availablePrograms = filterProgramsByInstitution(programs, values.institutionId);

  const handleInstitutionTextChange = (rawText: string) => {
    const cleanLower = rawText.trim().toLowerCase();
    const isSelf = cleanLower === 'self-employed';
    const matched = isSelf ? null : findMatchingInstitution(institutions, rawText);
    const matchingPrograms = matched ? filterProgramsByInstitution(programs, matched.id) : [];
    const keepProgram = matchingPrograms.some((p) => p.id === values.programId);

    setValues((prev) => ({
      ...prev,
      institutionName: rawText,
      isSelfEmployed: isSelf,
      institutionId: matched?.id ?? '',
      programId: keepProgram ? prev.programId : '',
    }));
  };

  const handleQuickInstitutionClick = (option: string) => {
    if (option === 'Self-Employed') {
      setValues((prev) => ({
        ...prev,
        institutionName: 'Self-Employed',
        isSelfEmployed: true,
        institutionId: '',
        programId: '',
      }));
      return;
    }

    const matched = findMatchingInstitution(institutions, option);
    const matchingPrograms = matched ? filterProgramsByInstitution(programs, matched.id) : [];
    const keepProgram = matchingPrograms.some((p) => p.id === values.programId);
    setValues((prev) => ({
      ...prev,
      institutionName: option,
      isSelfEmployed: false,
      institutionId: matched?.id ?? '',
      programId: keepProgram ? prev.programId : '',
    }));
  };

  const handleCredentialFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    const fileErr = validateQualificationFile(file, profile.qualification_doc_url);
    if (fileErr) {
      setErrorMessage(fileErr);
      event.target.value = '';
      return;
    }
    setErrorMessage(null);
    setCredentialFile(file);
    setValues((prev) => ({ ...prev, hasQualificationDoc: true }));
  };

  const handleNextStep = () => {
    const err = validateOnboardingStep1(values);
    if (err) {
      setErrorMessage(err);
      return;
    }
    setErrorMessage(null);
    setStep(2);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const step1Err = validateOnboardingStep1(values);
    if (step1Err) {
      setErrorMessage(step1Err);
      setStep(1);
      return;
    }

    const step2Err = validateOnboardingStep2(values, profile.role, {
      requireCredentialDoc: false,
    });
    if (step2Err) {
      setErrorMessage(step2Err);
      return;
    }

    if (profile.role === 'lecturer') {
      const fileErr = validateQualificationFile(credentialFile, profile.qualification_doc_url);
      if (fileErr) {
        setErrorMessage(fileErr);
        return;
      }
    }

    setSaving(true);
    setErrorMessage(null);
    try {
      let qualificationDocUrl = profile.qualification_doc_url ?? null;
      let qualificationDocName = profile.qualification_doc_name ?? null;

      if (profile.role === 'lecturer' && credentialFile) {
        const uploaded = await uploadLecturerCredentialDoc({
          userId: profile.id,
          file: credentialFile,
        });
        qualificationDocUrl = uploaded.docUrl;
        qualificationDocName = uploaded.docName;
      }

      const normalizedEmail = normalizeEmail(values.correspondenceEmail);
      const normalizedPhone =
        normalizePhoneToE164(values.phoneNumber) || values.phoneNumber.trim();

      const updated = await saveOnboardingProfile({
        userId: profile.id,
        role: profile.role,
        fullName: values.fullName.trim(),
        correspondenceEmail: normalizedEmail,
        phoneNumber: normalizedPhone,
        institutionId: values.isSelfEmployed ? null : values.institutionId || null,
        institutionName: values.isSelfEmployed ? 'Self-Employed' : values.institutionName,
        isSelfEmployed: values.isSelfEmployed,
        programId: values.isSelfEmployed ? null : values.programId || null,
        programName: values.programName || null,
        yearOfStudy: Number(values.yearOfStudy),
        degreeLevel: profile.role === 'student' ? degreeLevel || null : null,
        enrolledCourses: profile.role === 'student' ? enrolledCourses : undefined,
        teachableCourses: profile.role === 'lecturer' ? teachableCourses : undefined,
        qualifications: values.qualifications,
        yearsOfExperience:
          profile.role === 'lecturer' ? Number(values.yearsOfExperience) : null,
        qualificationDocUrl,
        qualificationDocName,
      });
      onCompleted(updated);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not save your academic profile.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
    } catch {
      // Clear local onboarding view even if remote sign-out fails
    } finally {
      onSignedOut();
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FB] flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="mx-auto max-w-4xl flex items-center justify-between gap-8">
          <BrandLogo size="sm" />
          <div className="flex items-center gap-4 text-sm text-slate-600">
            <span className="hidden sm:inline whitespace-nowrap">
              {profile.username} · {profile.role === 'lecturer' ? 'Lecturer' : 'Student'}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-6 py-10 sm:py-14">
        <div className="mx-auto max-w-2xl">
          <div className="mb-8">
            <p className="text-xs font-medium text-slate-500">
              Account Setup · Step {step} of 2
            </p>
            <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-tight text-slate-900">
              Complete your academic profile
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {profile.role === 'lecturer'
                ? 'Provide your institution or independent teaching status, experience, and qualification document for Admin review.'
                : 'Enter your university or college (or choose Self-Employed) to tailor your study hubs and Kuzipa recommendations.'}
            </p>

            {/* Step Indicator */}
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setStep(1)}
                className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${
                  step === 1
                    ? 'border-[#1E3A5F] bg-white text-slate-900'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-white'
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-mono font-medium ${
                    step > 1
                      ? 'bg-emerald-600 text-white'
                      : step === 1
                      ? 'bg-[#1E3A5F] text-white'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {step > 1 ? <Check className="h-3.5 w-3.5" /> : '01'}
                </span>
                <span className="text-sm font-medium whitespace-nowrap truncate">
                  Identity &amp; Contact
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const err = validateOnboardingStep1(values);
                  if (!err) {
                    setErrorMessage(null);
                    setStep(2);
                  } else {
                    setErrorMessage(err);
                  }
                }}
                className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${
                  step === 2
                    ? 'border-[#1E3A5F] bg-white text-slate-900'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-white'
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-mono font-medium ${
                    step === 2
                      ? 'bg-[#1E3A5F] text-white'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  02
                </span>
                <span className="text-sm font-medium whitespace-nowrap truncate">
                  {profile.role === 'lecturer'
                    ? 'Institution & Credentials'
                    : 'Institution & Study'}
                </span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
            {errorMessage && (
              <div
                role="alert"
                className="mb-6 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            {catalogError && (
              <div
                role="alert"
                className="mb-6 flex items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
              >
                <span>{catalogError}</span>
                <button
                  type="button"
                  onClick={loadCatalog}
                  className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate>
              {step === 1 ? (
                <div className="space-y-5">
                  <div>
                    <label
                      htmlFor="onboard-fullname"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Full Name
                    </label>
                    <input
                      id="onboard-fullname"
                      type="text"
                      value={values.fullName}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, fullName: e.target.value }))
                      }
                      placeholder="e.g. Mutale Banda"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="onboard-email"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Correspondence Email
                    </label>
                    <input
                      id="onboard-email"
                      type="email"
                      value={values.correspondenceEmail}
                      onChange={(e) =>
                        setValues((prev) => ({
                          ...prev,
                          correspondenceEmail: e.target.value,
                        }))
                      }
                      placeholder="e.g. mutale.banda@unza.zm"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                    <p className="mt-1.5 text-xs text-slate-500">
                      Used for academic notices and verification updates.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="onboard-phone"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Phone Number
                    </label>
                    <input
                      id="onboard-phone"
                      type="tel"
                      value={values.phoneNumber}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, phoneNumber: e.target.value }))
                      }
                      placeholder="e.g. +260 977 123 456"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                  </div>

                  <div className="pt-3 flex justify-end">
                    <button
                      type="button"
                      onClick={handleNextStep}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] focus-visible:ring-offset-2"
                    >
                      <span>Continue</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div>
                    <label
                      htmlFor="onboard-institution-name"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      University, College, or Independent Status
                    </label>
                    <input
                      id="onboard-institution-name"
                      type="text"
                      value={values.institutionName}
                      onChange={(e) => handleInstitutionTextChange(e.target.value)}
                      placeholder="Type any university/college (e.g. Evelyn Hone College) or pick below"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {QUICK_INSTITUTION_OPTIONS.map((option) => {
                        const selected =
                          option === 'Self-Employed'
                            ? values.isSelfEmployed
                            : !values.isSelfEmployed &&
                              values.institutionName.trim().toLowerCase() ===
                                option.toLowerCase();
                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => handleQuickInstitutionClick(option)}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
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

                  {/* Degree / Program of Study (e.g. Medicine, Law, Computer Science, etc.) */}
                  <div>
                    <label
                      htmlFor="onboard-program-name"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      Program of Study / Major (e.g. Medicine, Law, Computer Science, etc.)
                    </label>
                    <input
                      id="onboard-program-name"
                      type="text"
                      value={values.programName ?? ''}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, programName: e.target.value }))
                      }
                      placeholder="e.g. Medicine (MBChB), Law (LLB), Computer Science, Nursing"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[
                        'Medicine (MBChB)',
                        'Law (LLB)',
                        'Nursing & Public Health',
                        'Pharmacy',
                        'Computer Science & IT',
                        'Business Administration',
                        'Accounting & Finance',
                        'Engineering',
                        'Economics & Statistics',
                        'Agriculture & Agribusiness',
                        'Education',
                      ].map((progOption) => {
                        const isSelected =
                          values.programName?.toLowerCase() === progOption.toLowerCase() ||
                          values.programName?.toLowerCase().startsWith(progOption.split(' ')[0].toLowerCase());
                        return (
                          <button
                            key={progOption}
                            type="button"
                            onClick={() =>
                              setValues((prev) => ({
                                ...prev,
                                programName: progOption,
                              }))
                            }
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                              isSelected
                                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 font-semibold'
                                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            {progOption}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500">
                      Select or type what you are studying (e.g. Medicine, Law, Engineering). This tailors study tools, mock exam questions, flashcards, and book recommendations directly to your syllabus.
                    </p>
                  </div>

                  {!values.isSelfEmployed && availablePrograms.length > 0 && (
                    <div>
                      <label
                        htmlFor="onboard-program"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        University Department Track (Optional)
                      </label>
                      <select
                        id="onboard-program"
                        disabled={loadingCatalog}
                        value={values.programId}
                        onChange={(e) => {
                          const selectedId = e.target.value;
                          const matched = availablePrograms.find((p) => p.id === selectedId);
                          setValues((prev) => ({
                            ...prev,
                            programId: selectedId,
                            programName: prev.programName || matched?.name || '',
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
                      >
                        <option value="">General / Track not listed</option>
                        {availablePrograms.map((prog) => (
                          <option key={prog.id} value={prog.id}>
                            {prog.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="onboard-year"
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      {profile.role === 'lecturer'
                        ? 'Primary Level Taught (Year)'
                        : 'Year of Study'}
                    </label>
                    <select
                      id="onboard-year"
                      value={values.yearOfStudy}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, yearOfStudy: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((yr) => (
                        <option key={yr} value={String(yr)}>
                          Year {yr}
                        </option>
                      ))}
                    </select>
                  </div>

                  {profile.role === 'student' && (
                    <div>
                      <label
                        htmlFor="onboard-degree-level"
                        className="block text-sm font-medium text-slate-800 mb-1.5"
                      >
                        Degree / Study Level (Optional)
                      </label>
                      <select
                        id="onboard-degree-level"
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
                    mode={profile.role === 'lecturer' ? 'lecturer' : 'student'}
                    courses={profile.role === 'lecturer' ? teachableCourses : enrolledCourses}
                    onChange={profile.role === 'lecturer' ? setTeachableCourses : setEnrolledCourses}
                    idPrefix="onboard-courses"
                  />

                  {profile.role === 'lecturer' && (
                    <>
                      <div>
                        <label
                          htmlFor="onboard-experience"
                          className="block text-sm font-medium text-slate-800 mb-1.5"
                        >
                          Years of Teaching Experience
                        </label>
                        <input
                          id="onboard-experience"
                          type="number"
                          min="0"
                          max="65"
                          step="1"
                          value={values.yearsOfExperience}
                          onChange={(e) =>
                            setValues((prev) => ({
                              ...prev,
                              yearsOfExperience: e.target.value,
                            }))
                          }
                          placeholder="e.g. 6"
                          className="w-full sm:w-44 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="onboard-qualifications"
                          className="block text-sm font-medium text-slate-800 mb-1.5"
                        >
                          Academic Qualifications &amp; Teaching Credentials
                        </label>
                        <textarea
                          id="onboard-qualifications"
                          rows={3}
                          value={values.qualifications}
                          onChange={(e) =>
                            setValues((prev) => ({
                              ...prev,
                              qualifications: e.target.value,
                            }))
                          }
                          placeholder="e.g. PhD Computer Science, MSc Distributed Systems — Senior Lecturer"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="onboard-credential-doc"
                          className="block text-sm font-medium text-slate-800 mb-1.5"
                        >
                          Qualification Document (PDF, JPG, or PNG)
                        </label>
                        <div className="flex flex-col sm:flex-row sm:items-stretch gap-2.5">
                          <label
                            htmlFor="onboard-credential-doc"
                            className="flex-1 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3.5 cursor-pointer hover:border-[#1E3A5F] hover:bg-white transition-colors"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <FileUp className="h-5 w-5 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-900 truncate">
                                  {credentialFile
                                    ? credentialFile.name
                                    : profile.qualification_doc_name ||
                                      'Choose degree certificate or teaching CV…'}
                                </p>
                                <p className="text-xs text-slate-500">
                                  Optional now · Accepted formats: .pdf, .jpg, .png, .heic, .webp, .doc, .docx (max 50 MB)
                                </p>
                              </div>
                            </div>
                            <span className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shrink-0">
                              Browse File
                            </span>
                            <input
                              id="onboard-credential-doc"
                              type="file"
                              accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.webp,.doc,.docx,application/pdf,image/*,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                              onChange={handleCredentialFileChange}
                              className="sr-only"
                            />
                          </label>
                          <label
                            htmlFor="onboard-credential-camera"
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-3 text-xs font-medium text-slate-800 cursor-pointer hover:bg-slate-50 shrink-0"
                          >
                            <span>Take Photo</span>
                            <input
                              id="onboard-credential-camera"
                              type="file"
                              accept="image/*"
                              capture="environment"
                              onChange={handleCredentialFileChange}
                              className="sr-only"
                            />
                          </label>
                        </div>
                        <p className="mt-1.5 text-xs text-slate-500">
                          After setup, complete your dedicated Lecturer Profile (100%) to submit for Admin verification and unlock paid tuition listings.
                        </p>
                      </div>
                    </>
                  )}

                  <div className="pt-3 flex items-center justify-between gap-4">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMessage(null);
                        setStep(1);
                      }}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      <span>Back</span>
                    </button>

                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] focus-visible:ring-offset-2"
                    >
                      {saving ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>Saving Profile…</span>
                        </>
                      ) : (
                        <span>Complete Setup</span>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </form>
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

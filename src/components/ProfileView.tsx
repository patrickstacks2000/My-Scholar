import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  FileUp,
  Loader2,
  Mail,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  exportOwnAccountData,
  fetchInstitutionsAndPrograms,
  requestOwnAccountDeletion,
  saveOnboardingProfile,
  uploadLecturerCredentialDoc,
} from '../lib/supabase';
import { clearStoredThreadsForUser } from '../utils/kuzipaThreads';
import {
  DEGREE_LEVEL_OPTIONS,
  filterProgramsByInstitution,
  findMatchingInstitution,
  isApprovedLecturer,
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
import { CourseProfileSelector } from './CourseProfileSelector';
import { AppInstallGuideCard } from './AppInstallGuideCard';
import { CredentialsSecurityCard } from './CredentialsSecurityCard';
import { NotificationSettingsCard } from './NotificationSettingsCard';
import { normalizeEmail, normalizePhoneToE164 } from '../utils/credentialNormalization';
import {
  LEGAL_DOCUMENTS,
  OPERATOR_DETAILS,
  getStoredMarketingOptIn,
} from '../utils/legalDocs';
import { computeSubscriptionState } from '../utils/subscription';
import type { UserEntitlement } from '../utils/entitlements';

interface ProfileViewProps {
  profile: Profile;
  entitlements?: ReadonlyArray<UserEntitlement> | null;
  onProfileUpdated: (updated: Profile) => void;
  onAccountDeleted?: () => void;
  onReplayTour?: () => void;
}

export function ProfileView({
  profile,
  entitlements,
  onProfileUpdated,
  onAccountDeleted,
  onReplayTour,
}: ProfileViewProps) {
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [credentialFile, setCredentialFile] = useState<File | null>(null);
  const [marketingOptIn, setMarketingOptIn] = useState<boolean>(() => {
    if (typeof profile.marketing_opt_in === 'boolean') return profile.marketing_opt_in;
    const stored =
      getStoredMarketingOptIn(profile.id) ??
      getStoredMarketingOptIn(profile.email) ??
      getStoredMarketingOptIn(profile.correspondence_email);
    return stored ?? false;
  });
  const [emailRemindersOptIn, setEmailRemindersOptIn] = useState<boolean>(() => {
    return profile.email_reminders_opt_in !== false;
  });

  // Data export state
  const [exportingData, setExportingData] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Account Deletion modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteResult, setDeleteResult] = useState<{
    message: string;
    mailtoUrl: string;
  } | null>(null);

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

  useEffect(() => {
    let active = true;
    fetchInstitutionsAndPrograms()
      .then((res) => {
        if (!active) return;
        setInstitutions(res.institutions);
        setPrograms(res.programs);
        if (profile.institution_id && !profile.institution_name) {
          const matched = res.institutions.find((i) => i.id === profile.institution_id);
          if (matched) {
            setValues((prev) => ({
              ...prev,
              institutionName: prev.institutionName || matched.short_code || matched.name,
            }));
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load universities and programs.'
        );
      })
      .finally(() => {
        if (active) setLoadingCatalog(false);
      });
    return () => {
      active = false;
    };
  }, [profile.institution_id, profile.institution_name]);

  const availablePrograms = filterProgramsByInstitution(programs, values.institutionId);
  const subState = computeSubscriptionState(profile, Date.now(), entitlements);
  const approvedLecturer = isApprovedLecturer(profile);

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

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setSuccessMessage(null);

    const err1 = validateOnboardingStep1(values);
    if (err1) {
      setErrorMessage(err1);
      return;
    }
    const err2 = validateOnboardingStep2(values, profile.role, {
      requireCredentialDoc: profile.role === 'lecturer',
    });
    if (err2) {
      setErrorMessage(err2);
      return;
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

      const updated = await saveOnboardingProfile({
        userId: profile.id,
        role: profile.role,
        fullName: values.fullName.trim(),
        correspondenceEmail: normalizeEmail(values.correspondenceEmail),
        phoneNumber: normalizePhoneToE164(values.phoneNumber) || values.phoneNumber.trim(),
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
        marketingOptIn,
        emailRemindersOptIn,
      });
      setCredentialFile(null);
      onProfileUpdated(updated);
      setSuccessMessage('Academic profile and preferences updated successfully.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not update profile details.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadMyData = async () => {
    setExportingData(true);
    setExportMessage(null);
    setExportError(null);
    try {
      const payload = await exportOwnAccountData(profile);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `myscholar-my-data-${profile.username || 'account'}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setExportMessage('Your My Scholar personal data export has been downloaded.');
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to export personal data right now.'
      );
    } finally {
      setExportingData(false);
    }
  };

  const handleConfirmAccountDeletion = async (event: React.FormEvent) => {
    event.preventDefault();
    setDeleteError(null);

    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      setDeleteError('Please type DELETE in uppercase to confirm account deletion.');
      return;
    }

    setDeletingAccount(true);
    try {
      const outcome = await requestOwnAccountDeletion({
        userId: profile.id,
        username: profile.username,
        email: profile.email || profile.correspondence_email,
        fullName: profile.full_name,
        password: deletePassword,
      });

      if (outcome.deletedImmediately) {
        clearStoredThreadsForUser(profile.id);
        setDeleteModalOpen(false);
        onAccountDeleted?.();
        return;
      }

      setDeleteResult({
        message: outcome.message,
        mailtoUrl: outcome.mailtoUrl,
      });
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Unable to submit account deletion request.'
      );
    } finally {
      setDeletingAccount(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="border-b border-slate-200 pb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Academic Profile
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-600">
            <span className="font-mono text-slate-800">@{profile.username}</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize">{profile.role}</span>
            <span aria-hidden="true">·</span>
            <span>{subState.topBarBadgeLabel}</span>
          </div>
        </div>
        {onReplayTour && (
          <button
            type="button"
            onClick={onReplayTour}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap"
          >
            <Compass className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
            <span>Replay Tour</span>
          </button>
        )}
      </div>

      {profile.role === 'lecturer' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3">
          {approvedLecturer ? (
            <>
              <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-slate-900">Verified Lecturer</p>
                <p className="mt-0.5 text-sm text-slate-600">
                  Your account is approved to publish PDF study documents, video lessons, short
                  courses, and receive student tuition bookings.
                </p>
              </div>
            </>
          ) : (
            <>
              <Clock className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Pending Admin Verification
                </p>
                <p className="mt-0.5 text-sm text-slate-600">
                  Your academic qualification documents are under review by an administrator.
                </p>
              </div>
            </>
          )}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        {errorMessage && (
          <div
            role="alert"
            className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900"
          >
            <CheckCircle2
              className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600"
              aria-hidden="true"
            />
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSave} noValidate className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="profile-fullname"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Full Name
              </label>
              <input
                id="profile-fullname"
                type="text"
                value={values.fullName}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, fullName: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div>
              <label
                htmlFor="profile-phone"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Phone Number
              </label>
              <input
                id="profile-phone"
                type="tel"
                value={values.phoneNumber}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, phoneNumber: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-email"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Correspondence Email
            </label>
            <input
              id="profile-email"
              type="email"
              value={values.correspondenceEmail}
              onChange={(e) =>
                setValues((prev) => ({
                  ...prev,
                  correspondenceEmail: e.target.value,
                }))
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          <div>
            <label
              htmlFor="profile-institution-name"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              University, College, or Independent Status
            </label>
            <input
              id="profile-institution-name"
              type="text"
              value={values.institutionName}
              onChange={(e) => handleInstitutionTextChange(e.target.value)}
              placeholder="Type your university/college or select Self-Employed"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
            <div className="mt-2.5 flex flex-wrap gap-2">
              {QUICK_INSTITUTION_OPTIONS.map((option) => {
                const selected =
                  option === 'Self-Employed'
                    ? values.isSelfEmployed
                    : !values.isSelfEmployed &&
                      values.institutionName.trim().toLowerCase() === option.toLowerCase();
                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => handleQuickInstitutionClick(option)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      selected
                        ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                        : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-white'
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
              htmlFor="profile-program-name"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Program of Study / Major (e.g. Medicine, Law, Computer Science, etc.)
            </label>
            <input
              id="profile-program-name"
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
                htmlFor="profile-program"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                University Department Track (Optional)
              </label>
              <select
                id="profile-program"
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
              htmlFor="profile-year"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              {profile.role === 'lecturer' ? 'Primary Level Taught (Year)' : 'Year of Study'}
            </label>
            <select
              id="profile-year"
              value={values.yearOfStudy}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, yearOfStudy: e.target.value }))
              }
              className="w-full sm:w-48 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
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
                htmlFor="profile-degree-level"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Degree / Study Level (Optional)
              </label>
              <select
                id="profile-degree-level"
                value={degreeLevel}
                onChange={(e) => setDegreeLevel(e.target.value)}
                className="w-full sm:w-56 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              >
                <option value="">Select study level</option>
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
            idPrefix="profile-courses"
          />

          {profile.role === 'lecturer' && (
            <>
              <div>
                <label
                  htmlFor="profile-experience"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Years of Teaching Experience
                </label>
                <input
                  id="profile-experience"
                  type="number"
                  min="0"
                  max="65"
                  step="1"
                  value={values.yearsOfExperience}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, yearsOfExperience: e.target.value }))
                  }
                  className="w-full sm:w-44 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-qualifications"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Academic Qualifications &amp; Teaching Credentials
                </label>
                <textarea
                  id="profile-qualifications"
                  rows={3}
                  value={values.qualifications}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, qualifications: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-credential-doc"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Qualification Document (PDF, JPG, PNG, HEIC, WEBP, DOC, or DOCX)
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <label
                    htmlFor="profile-credential-doc"
                    className="flex-1 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3 cursor-pointer hover:border-[#1E3A5F] hover:bg-white transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileUp className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                      <span className="text-sm text-slate-800 truncate">
                        {credentialFile
                          ? credentialFile.name
                          : profile.qualification_doc_name || 'Upload replacement qualification document…'}
                      </span>
                    </div>
                    <span className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shrink-0">
                      Choose File
                    </span>
                    <input
                      id="profile-credential-doc"
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.webp,.doc,.docx,application/pdf,image/*,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      onChange={handleCredentialFileChange}
                      className="sr-only"
                    />
                  </label>
                  <label
                    htmlFor="profile-credential-camera"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-xs font-medium text-slate-800 cursor-pointer hover:bg-slate-50 shrink-0"
                  >
                    <span>Take Photo</span>
                    <input
                      id="profile-credential-camera"
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleCredentialFileChange}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
            </>
          )}

          {/* Communication Preferences */}
          <div className="pt-4 border-t border-slate-200 space-y-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Communication Preferences
            </h2>
            <label
              htmlFor="profile-marketing-optin"
              className="flex items-start gap-2.5 text-sm text-slate-800 cursor-pointer"
            >
              <input
                id="profile-marketing-optin"
                type="checkbox"
                checked={marketingOptIn}
                onChange={(e) => setMarketingOptIn(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F] shrink-0"
              />
              <span>Receive promotional emails/messages</span>
            </label>

            <label
              htmlFor="profile-email-reminders-optin"
              className="flex items-start gap-2.5 text-sm text-slate-800 cursor-pointer pt-2"
            >
              <input
                id="profile-email-reminders-optin"
                type="checkbox"
                checked={emailRemindersOptIn}
                onChange={(e) => setEmailRemindersOptIn(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F] shrink-0"
              />
              <span>Send me email reminders about upcoming exams, study topics, and subscription renewals</span>
            </label>
            <p className="text-xs text-slate-500 pl-6.5">
              Essential account notices (password resets, payment confirmations, and upload
              approvals) will still be sent.
            </p>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving || loadingCatalog}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Saving Changes…</span>
                </>
              ) : (
                <span>Save Changes</span>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Download My Personal Data Section */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-4">
        <div className="space-y-1.5">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Download My Personal Data
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Export a JSON copy of your profile, payment records, practice attempts, short course
            enrollments, contributions, and Kuzipa study threads under Zambia&apos;s Data Protection
            Act No. 3 of 2021.
          </p>
        </div>

        {exportError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{exportError}</span>
          </div>
        )}

        {exportMessage && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
            <span>{exportMessage}</span>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            disabled={exportingData}
            onClick={handleDownloadMyData}
            className="inline-flex items-center gap-2 rounded-lg border border-[#1E3A5F] bg-white px-4 py-2 text-sm font-medium text-[#1E3A5F] hover:bg-[#1E3A5F] hover:text-white transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {exportingData ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Preparing Export…</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download My Data</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* Credentials & Sign-In Security Section */}
      <CredentialsSecurityCard profile={profile} />

      {/* Mobile App & Android APK Install / Troubleshooting Guide */}
      <AppInstallGuideCard />
      <NotificationSettingsCard />

      {/* Delete Account & Personal Data Section */}
      <section
        id="account-deletion"
        className="bg-white border border-red-200 rounded-xl p-6 sm:p-8 space-y-4"
      >
        <div className="space-y-1.5">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Delete Account &amp; Personal Data
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Permanently delete your My Scholar account and associated personal data. Active
            subscriptions will end with no further charges. Requests are processed within 21 days in
            accordance with Zambia&apos;s Data Protection Act.
          </p>
          <p className="text-xs text-slate-600">
            <a
              href="/delete-account"
              className="font-medium text-[#1E3A5F] hover:underline underline-offset-4"
            >
              Read what is deleted immediately and what is retained
            </a>
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <p className="text-xs text-slate-500">
            Support contact:{' '}
            <a
              href={`mailto:${OPERATOR_DETAILS.supportEmail}`}
              className="font-medium text-[#1E3A5F] hover:underline"
            >
              {OPERATOR_DETAILS.supportEmail}
            </a>
          </p>
          <button
            type="button"
            onClick={() => {
              setDeleteConfirmText('');
              setDeletePassword('');
              setDeleteError(null);
              setDeleteResult(null);
              setDeleteModalOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm font-medium text-red-800 hover:bg-red-100 transition-colors whitespace-nowrap"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>Delete Account</span>
          </button>
        </div>
      </section>

      {/* Legal & Policy Center — public pages, reachable without sign-in */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-3">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold text-slate-900">Legal &amp; Policies</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Every policy below is published as a public page you can open without signing in.
          </p>
        </div>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {LEGAL_DOCUMENTS.map((doc) => (
            <li key={doc.id}>
              <a
                href={doc.path}
                className="block rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-[#1E3A5F] hover:bg-white hover:border-[#1E3A5F]/40"
              >
                {doc.shortLabel}
              </a>
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500">
          Support:{' '}
          <a
            href={`mailto:${OPERATOR_DETAILS.supportEmail}`}
            className="font-medium text-[#1E3A5F] hover:underline"
          >
            {OPERATOR_DETAILS.supportEmail}
          </a>{' '}
          ·{' '}
          <a href={`tel:${OPERATOR_DETAILS.phone}`} className="font-mono tabular-nums hover:underline">
            {OPERATOR_DETAILS.phone}
          </a>
        </p>
      </section>

      {deleteModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <h3
                id="delete-account-modal-title"
                className="font-display text-lg font-semibold text-slate-900"
              >
                Delete Account &amp; Personal Data
              </h3>
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                aria-label="Close delete account dialog"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {deleteError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                  <span>{deleteError}</span>
                </div>
              )}

              {deleteResult ? (
                <div className="space-y-4">
                  <div
                    role="status"
                    className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 space-y-2"
                  >
                    <p className="font-semibold">Action Needed to Complete Deletion Request</p>
                    <p className="leading-relaxed">{deleteResult.message}</p>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setDeleteModalOpen(false)}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Close
                    </button>
                    <a
                      href={deleteResult.mailtoUrl}
                      className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800"
                    >
                      <Mail className="h-4 w-4" aria-hidden="true" />
                      <span>Email Deletion Request</span>
                    </a>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleConfirmAccountDeletion} className="space-y-4">
                  <p className="text-sm text-slate-600 leading-relaxed">
                    This will permanently delete your My Scholar account, study history, and
                    personal data, and cancel any active ZMW 30/month subscription with no further
                    charges.
                  </p>

                  <div>
                    <label
                      htmlFor="delete-confirm-word"
                      className="block text-xs font-medium text-slate-800 mb-1.5"
                    >
                      Type <span className="font-mono font-bold">DELETE</span> to confirm
                    </label>
                    <input
                      id="delete-confirm-word"
                      type="text"
                      value={deleteConfirmText}
                      onChange={(e) => setDeleteConfirmText(e.target.value)}
                      placeholder="DELETE"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:outline-none focus:ring-2 focus:ring-red-600/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="delete-confirm-password"
                      className="block text-xs font-medium text-slate-800 mb-1.5"
                    >
                      Account Password (Optional if confirming by email)
                    </label>
                    <input
                      id="delete-confirm-password"
                      type="password"
                      autoComplete="current-password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:outline-none focus:ring-2 focus:ring-red-600/20"
                    />
                  </div>

                  <div className="pt-2 flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setDeleteModalOpen(false)}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                      className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {deletingAccount ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>Processing…</span>
                        </>
                      ) : (
                        <span>Confirm Account Deletion</span>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

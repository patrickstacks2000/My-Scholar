import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileUp,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import {
  fetchInstitutionsAndPrograms,
  saveOnboardingProfile,
  uploadLecturerCredentialDoc,
} from '../lib/supabase';
import {
  filterProgramsByInstitution,
  findMatchingInstitution,
  isApprovedLecturer,
  QUICK_INSTITUTION_OPTIONS,
  validateOnboardingStep1,
  validateOnboardingStep2,
  validateQualificationFile,
  type Institution,
  type OnboardingFormValues,
  type Profile,
  type Program,
} from '../utils/academic';
import { computeSubscriptionState } from '../utils/subscription';

interface ProfileViewProps {
  profile: Profile;
  onProfileUpdated: (updated: Profile) => void;
}

export function ProfileView({ profile, onProfileUpdated }: ProfileViewProps) {
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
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
    yearOfStudy: profile.year_of_study ? String(profile.year_of_study) : '1',
    qualifications: profile.qualifications ?? '',
    yearsOfExperience:
      profile.years_of_experience !== null && profile.years_of_experience !== undefined
        ? String(profile.years_of_experience)
        : '',
    hasQualificationDoc: Boolean(profile.qualification_doc_url),
  });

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
  const subState = computeSubscriptionState(profile);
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
        fullName: values.fullName,
        correspondenceEmail: values.correspondenceEmail,
        phoneNumber: values.phoneNumber,
        institutionId: values.isSelfEmployed ? null : values.institutionId || null,
        institutionName: values.isSelfEmployed ? 'Self-Employed' : values.institutionName,
        isSelfEmployed: values.isSelfEmployed,
        programId: values.isSelfEmployed ? null : values.programId || null,
        yearOfStudy: Number(values.yearOfStudy),
        qualifications: values.qualifications,
        yearsOfExperience:
          profile.role === 'lecturer' ? Number(values.yearsOfExperience) : null,
        qualificationDocUrl,
        qualificationDocName,
      });
      setCredentialFile(null);
      onProfileUpdated(updated);
      setSuccessMessage('Academic profile updated successfully.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not update profile details.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="border-b border-slate-200 pb-5">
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

          {!values.isSelfEmployed && availablePrograms.length > 0 && (
            <div>
              <label
                htmlFor="profile-program"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Academic Program (Optional)
              </label>
              <select
                id="profile-program"
                disabled={loadingCatalog}
                value={values.programId}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, programId: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
              >
                <option value="">General / Program not listed</option>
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
                  Qualification Document (PDF, JPG, or PNG)
                </label>
                <label
                  htmlFor="profile-credential-doc"
                  className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3 cursor-pointer hover:border-[#1E3A5F] hover:bg-white transition-colors"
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
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    onChange={handleCredentialFileChange}
                    className="sr-only"
                  />
                </label>
              </div>
            </>
          )}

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
    </div>
  );
}

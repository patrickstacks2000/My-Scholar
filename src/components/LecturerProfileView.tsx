import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  FileUp,
  Link2,
  Loader2,
  Lock,
  Plus,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { Profile } from '../utils/academic';
import {
  computeLecturerProfileCompletion,
  formatAiScreeningLabel,
  formatLecturerStatusLabel,
  isSafeHttpOrRelativeImageUrl,
  LECTURER_BIO_MIN_CHARS,
  LECTURER_TEACHING_MODES,
  normalizeAvailabilityText,
  normalizeCoursesTaughtTags,
  normalizeTeachingMode,
  toSafeText,
  type LecturerProofDocument,
  type LecturerTeachingMode,
  type LecturerVerificationRecord,
} from '../utils/lecturerOnboarding';
import {
  fetchMyLecturerVerification,
  saveLecturerProfileDraft,
  submitLecturerVerification,
  uploadLecturerAvatar,
  uploadLecturerProofFile,
} from '../utils/lecturerOnboardingApi';
import { InitialsAvatar } from './InitialsAvatar';

const QUICK_INSTITUTIONS = ['UNILUS', 'UNZA', 'CBU', 'ZCAS', 'Self-Employed'] as const;
const AVAILABILITY_PRESETS = [
  'Mon–Fri 17:00–20:00 CAT',
  'Weekends 09:00–15:00 CAT',
  'Mon/Wed/Fri 14:00–18:00 CAT',
  'Flexible — by appointment',
] as const;

interface LecturerProfileViewProps {
  profile: Profile;
  onProfileUpdated: (updated: Profile) => void;
}

export function LecturerProfileView({
  profile,
  onProfileUpdated,
}: LecturerProfileViewProps) {
  const [loading, setLoading] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingProof, setUploadingProof] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const [serverRecord, setServerRecord] = useState<LecturerVerificationRecord | null>(null);

  // Dedicated Lecturer Profile form state
  const [avatarUrl, setAvatarUrl] = useState(() => toSafeText(profile.avatar_url));
  const [fullName, setFullName] = useState(() => toSafeText(profile.full_name));
  const [email, setEmail] = useState(() =>
    toSafeText(profile.correspondence_email ?? profile.email)
  );
  const [phoneNumber, setPhoneNumber] = useState(() => toSafeText(profile.phone_number));
  const [institutionName, setInstitutionName] = useState(() =>
    toSafeText(profile.institution_name) || (profile.is_self_employed ? 'Self-Employed' : '')
  );
  const [isSelfEmployed, setIsSelfEmployed] = useState(Boolean(profile.is_self_employed));
  const [department, setDepartment] = useState(() => toSafeText(profile.department));
  const [programName, setProgramName] = useState(() => toSafeText(profile.program_name));
  const [coursesTaught, setCoursesTaught] = useState<string[]>(() =>
    normalizeCoursesTaughtTags(profile.courses_taught ?? profile.teachable_courses)
  );
  const [courseTagInput, setCourseTagInput] = useState('');
  const [qualifications, setQualifications] = useState(() => toSafeText(profile.qualifications));
  const [specialization, setSpecialization] = useState(() => toSafeText(profile.specialization));
  const [yearsOfExperience, setYearsOfExperience] = useState(
    profile.years_of_experience !== null && profile.years_of_experience !== undefined
      ? String(profile.years_of_experience)
      : ''
  );
  const [teachingExperienceSummary, setTeachingExperienceSummary] = useState(() =>
    toSafeText(profile.teaching_experience_summary)
  );
  const [bio, setBio] = useState(() => toSafeText(profile.bio));
  const [sessionRateZmw, setSessionRateZmw] = useState(
    profile.session_rate_zmw !== null && profile.session_rate_zmw !== undefined
      ? String(profile.session_rate_zmw)
      : ''
  );
  const [sessionDurationMins, setSessionDurationMins] = useState(
    profile.session_duration_mins && profile.session_duration_mins > 0
      ? String(profile.session_duration_mins)
      : '60'
  );
  const [teachingMode, setTeachingMode] = useState<LecturerTeachingMode>(
    normalizeTeachingMode(profile.teaching_mode ?? 'online')
  );
  const [availability, setAvailability] = useState(() =>
    normalizeAvailabilityText(profile.availability)
  );
  const [proofUrl, setProofUrl] = useState(() => toSafeText(profile.qualification_doc_url));
  const [proofName, setProofName] = useState(() => toSafeText(profile.qualification_doc_name));
  const [proofExternalUrl, setProofExternalUrl] = useState(() => {
    const safeDocUrl = toSafeText(profile.qualification_doc_url);
    return safeDocUrl.startsWith('http') ? safeDocUrl : '';
  });
  const [additionalProofDocs, setAdditionalProofDocs] = useState<LecturerProofDocument[]>([]);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const avatarCameraInputRef = useRef<HTMLInputElement>(null);
  const proofInputRef = useRef<HTMLInputElement>(null);
  const proofCameraInputRef = useRef<HTMLInputElement>(null);

  const hydrateFromRecord = (rec: LecturerVerificationRecord) => {
    setServerRecord(rec);
    setAvatarUrl(toSafeText(rec.avatar_url));
    setFullName(toSafeText(rec.full_name));
    setEmail(toSafeText(rec.correspondence_email ?? rec.email));
    setPhoneNumber(toSafeText(rec.phone_number));
    setInstitutionName(
      toSafeText(rec.institution_name) || (rec.is_self_employed ? 'Self-Employed' : '')
    );
    setIsSelfEmployed(Boolean(rec.is_self_employed));
    setDepartment(toSafeText(rec.department));
    setProgramName(toSafeText(rec.program_name));
    setCoursesTaught(normalizeCoursesTaughtTags(rec.courses_taught));
    setQualifications(toSafeText(rec.qualifications));
    setSpecialization(toSafeText(rec.specialization));
    setYearsOfExperience(
      rec.years_of_experience !== null && rec.years_of_experience !== undefined
        ? String(rec.years_of_experience)
        : ''
    );
    setTeachingExperienceSummary(toSafeText(rec.teaching_experience_summary));
    setBio(toSafeText(rec.bio));
    setSessionRateZmw(
      rec.session_rate_zmw !== null && rec.session_rate_zmw !== undefined
        ? String(rec.session_rate_zmw)
        : ''
    );
    setSessionDurationMins(
      rec.session_duration_mins && rec.session_duration_mins > 0
        ? String(rec.session_duration_mins)
        : '60'
    );
    setTeachingMode(normalizeTeachingMode(rec.teaching_mode));
    setAvailability(normalizeAvailabilityText(rec.availability));
    const safeProofUrl = toSafeText(rec.qualification_doc_url);
    setProofUrl(safeProofUrl);
    setProofName(toSafeText(rec.qualification_doc_name));
    setProofExternalUrl(safeProofUrl.startsWith('http') ? safeProofUrl : '');
    setAdditionalProofDocs(Array.isArray(rec.additional_proof_docs) ? rec.additional_proof_docs : []);
  };

  const loadVerificationProfile = async (isActiveCheck?: () => boolean) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchMyLecturerVerification();
      if (isActiveCheck && !isActiveCheck()) return;
      hydrateFromRecord(res.lecturerProfile);
    } catch (err) {
      if (isActiveCheck && !isActiveCheck()) return;
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load your Lecturer verification profile.'
      );
    } finally {
      if (!isActiveCheck || isActiveCheck()) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    let active = true;
    void loadVerificationProfile(() => active);
    return () => {
      active = false;
    };
  }, [profile.id]);

  // Include typed pending tag live so typing a course unlocks checklist immediately
  const effectiveCoursesTaught = useMemo(() => {
    const pending = courseTagInput
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return normalizeCoursesTaughtTags([...coursesTaught, ...pending]);
  }, [coursesTaught, courseTagInput]);

  const draftPayload = useMemo(
    () => ({
      avatar_url: toSafeText(avatarUrl).trim() || null,
      full_name: toSafeText(fullName).trim(),
      email: toSafeText(email).trim(),
      correspondence_email: toSafeText(email).trim(),
      phone_number: toSafeText(phoneNumber).trim(),
      institution_name: isSelfEmployed ? 'Self-Employed' : toSafeText(institutionName).trim(),
      is_self_employed: isSelfEmployed,
      department: toSafeText(department).trim(),
      program_name: toSafeText(programName).trim(),
      courses_taught: effectiveCoursesTaught,
      qualifications: toSafeText(qualifications).trim(),
      specialization: toSafeText(specialization).trim(),
      years_of_experience: yearsOfExperience ? Number(yearsOfExperience) : null,
      teaching_experience_summary: toSafeText(teachingExperienceSummary).trim(),
      bio: toSafeText(bio).trim(),
      session_rate_zmw: sessionRateZmw.trim() !== '' ? Number(sessionRateZmw) : null,
      session_duration_mins: Number(sessionDurationMins) || 60,
      teaching_mode: teachingMode,
      availability: normalizeAvailabilityText(availability),
      qualification_doc_url: toSafeText(proofUrl || proofExternalUrl).trim() || null,
      qualification_doc_name:
        toSafeText(proofName).trim() ||
        (toSafeText(proofExternalUrl).trim() ? 'External Verification Link' : null),
      additional_proof_docs: additionalProofDocs,
    }),
    [
      avatarUrl,
      fullName,
      email,
      phoneNumber,
      institutionName,
      isSelfEmployed,
      department,
      programName,
      effectiveCoursesTaught,
      qualifications,
      specialization,
      yearsOfExperience,
      teachingExperienceSummary,
      bio,
      sessionRateZmw,
      sessionDurationMins,
      teachingMode,
      availability,
      proofUrl,
      proofExternalUrl,
      proofName,
      additionalProofDocs,
    ]
  );

  const completion = useMemo(
    () => computeLecturerProfileCompletion(draftPayload),
    [draftPayload]
  );

  const status = serverRecord?.lecturer_status ?? (
    profile.is_verified_lecturer || (profile.lecturer_verified && profile.verification_status === 'approved')
      ? 'approved'
      : profile.lecturer_status === 'pending_review' || profile.verification_status === 'pending_review'
        ? 'pending_review'
        : profile.lecturer_status === 'changes_requested' || profile.verification_status === 'changes_requested'
          ? 'changes_requested'
          : profile.lecturer_status === 'rejected' || profile.verification_status === 'rejected'
            ? 'rejected'
            : 'draft'
  );

  const isVerified = status === 'approved' && (serverRecord?.is_verified_lecturer || profile.is_verified_lecturer || profile.lecturer_verified);

  const commitPendingCourseTags = () => {
    const raw = courseTagInput.trim();
    if (!raw) return;
    const additions = raw
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (additions.length > 0) {
      setCoursesTaught((prev) => normalizeCoursesTaughtTags([...prev, ...additions]));
    }
    setCourseTagInput('');
  };

  const handleRemoveCourseTag = (tagToRemove: string) => {
    setCoursesTaught((prev) => prev.filter((t) => t !== tagToRemove));
  };

  const jumpToField = (key: string) => {
    const el = document.getElementById(`lecturer-field-${key}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const focusable =
        el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
          ? (el as HTMLElement)
          : el.querySelector<HTMLElement>('input, textarea, select, button');
      focusable?.focus({ preventScroll: true });
    }
  };

  const getChecklistShortHint = (key: string, completed: boolean): string | null => {
    if (completed) return null;
    switch (key) {
      case 'avatar_url':
        return 'Tap to upload photo or URL';
      case 'full_name':
        return 'Enter at least 2 characters';
      case 'phone_number':
        return 'Enter at least 7 phone digits';
      case 'institution_name':
        return 'Pick or type institution';
      case 'department':
        return 'Enter department / faculty';
      case 'program_name':
        return 'Enter academic program';
      case 'courses_taught':
        return 'Type course & tap + Add';
      case 'qualifications':
        return 'e.g. PhD, MSc, LLB (min 2 chars)';
      case 'specialization':
        return 'Enter subject specialty (3+ chars)';
      case 'teaching_experience_summary': {
        const len = toSafeText(teachingExperienceSummary).trim().length;
        return `${len}/20 chars (${Math.max(0, 20 - len)} more)`;
      }
      case 'bio': {
        const len = toSafeText(bio).trim().length;
        return `${len}/${LECTURER_BIO_MIN_CHARS} chars (${Math.max(0, LECTURER_BIO_MIN_CHARS - len)} more)`;
      }
      case 'session_rate_zmw':
        return 'Enter ZMW hourly rate';
      case 'teaching_mode':
        return 'Choose Online, In-Person, or Both';
      case 'availability':
        return 'Pick preset or enter hours';
      default:
        return 'Tap to complete';
    }
  };

  const handleAvatarSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const uploadedUrl = await uploadLecturerAvatar({ userId: profile.id, file });
      setAvatarUrl(uploadedUrl);
      setNoticeMessage('Profile photo uploaded. Remember to save draft or submit for verification.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to upload profile photo.');
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
      if (avatarCameraInputRef.current) avatarCameraInputRef.current.value = '';
    }
  };

  const handleProofSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) return;
    setUploadingProof(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      let currentPrimaryUrl = proofUrl;
      let currentPrimaryName = proofName;
      const addedDocs: LecturerProofDocument[] = [];

      for (const file of files) {
        const uploaded = await uploadLecturerProofFile({ userId: profile.id, file });
        if (!currentPrimaryUrl) {
          currentPrimaryUrl = uploaded.path;
          currentPrimaryName = uploaded.name;
          setProofUrl(uploaded.path);
          setProofName(uploaded.name);
          setProofExternalUrl('');
        } else {
          addedDocs.push({ url: uploaded.path, name: uploaded.name });
        }
      }

      if (addedDocs.length > 0) {
        setAdditionalProofDocs((prev) => [...prev, ...addedDocs].slice(0, 6));
      }

      setNoticeMessage(
        files.length === 1
          ? `Uploaded verification document "${files[0].name}".`
          : `Uploaded ${files.length} verification documents.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to upload proof document.');
    } finally {
      setUploadingProof(false);
      if (proofInputRef.current) proofInputRef.current.value = '';
      if (proofCameraInputRef.current) proofCameraInputRef.current.value = '';
    }
  };

  const handleRemovePrimaryProof = () => {
    if (additionalProofDocs.length > 0) {
      const [nextPrimary, ...rest] = additionalProofDocs;
      setProofUrl(nextPrimary.url);
      setProofName(nextPrimary.name);
      setProofExternalUrl(nextPrimary.url.startsWith('http') ? nextPrimary.url : '');
      setAdditionalProofDocs(rest);
    } else {
      setProofUrl('');
      setProofName('');
      setProofExternalUrl('');
    }
  };

  const handleSaveDraft = async () => {
    commitPendingCourseTags();
    setSavingDraft(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const res = await saveLecturerProfileDraft(draftPayload);
      hydrateFromRecord(res.lecturerProfile);
      if (res.profile) {
        onProfileUpdated({
          ...profile,
          ...res.profile,
          ...res.lecturerProfile,
        });
      }
      setNoticeMessage(
        `Draft saved (${res.completion.percent}% complete). Complete all required fields to submit for verification.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSubmitForVerification = async (event: React.FormEvent) => {
    event.preventDefault();
    commitPendingCourseTags();
    if (!completion.canSubmit || submitting) return;

    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const res = await submitLecturerVerification(draftPayload);
      hydrateFromRecord(res.lecturerProfile);
      onProfileUpdated({
        ...profile,
        ...res.profile,
        ...res.lecturerProfile,
        is_verified_lecturer: false,
        lecturer_verified: false,
        lecturer_status: 'pending_review',
        verification_status: 'pending_review',
      });
      setNoticeMessage(
        `Submitted for Admin review! AI pre-screen completed (${formatAiScreeningLabel(res.screening.ai_screening_status)}). Your profile will go live once an admin approves it.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to submit for verification.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const missingSummaryText =
    completion.missingLabels.length === 0
      ? 'All required fields complete — ready to submit for verification!'
      : completion.missingLabels.length <= 3
        ? `complete ${completion.missingLabels.join(', ').toLowerCase()} below to unlock submission.`
        : `${completion.missingLabels.length} required items below remaining — tap any item to jump right to it.`;

  const experienceLen = toSafeText(teachingExperienceSummary).trim().length;
  const bioLen = toSafeText(bio).trim().length;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <section className="border-b border-slate-200 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
              Lecturer Profile
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Dedicated teaching credentials, pricing, and verification gate for the My Scholar Lecturer Marketplace.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
              isVerified
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : status === 'pending_review'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : status === 'changes_requested'
                    ? 'border-blue-200 bg-blue-50 text-blue-900'
                    : status === 'rejected'
                      ? 'border-red-200 bg-red-50 text-red-800'
                      : 'border-slate-200 bg-slate-100 text-slate-700'
            }`}
          >
            {isVerified ? (
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            ) : status === 'pending_review' ? (
              <Clock className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{formatLecturerStatusLabel(status)}</span>
          </span>
        </div>
      </section>

      {/* Verification Status Banner */}
      {isVerified ? (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm text-emerald-950">
          <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">Verified Lecturer — Live on Marketplace</p>
            <p className="mt-0.5 text-xs text-emerald-900/90">
              Your profile displays the Verified Lecturer badge. You can publish paid tuition listings, courses, and receive session booking payouts. Tuition bookings remain separate from ZMW 30 monthly subscriptions and paid short courses.
            </p>
          </div>
        </div>
      ) : status === 'pending_review' ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-950"
        >
          <Clock className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">Verification Pending — Publishing Locked Until Approved</p>
            <p className="mt-0.5 text-xs text-amber-900">
              You can view and edit your profile and dashboard right away, but publishing live paid tuition listings and receiving booking payouts remain blocked until an admin approves your application.
            </p>
          </div>
        </div>
      ) : status === 'changes_requested' ? (
        <div className="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3.5 text-sm text-blue-950">
          <AlertCircle className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">Admin Requested Updates</p>
            <p className="mt-1 text-xs text-blue-900">
              {serverRecord?.admin_note ||
                'Please update your lecturer profile details or upload clearer supporting proof, then resubmit for verification.'}
            </p>
          </div>
        </div>
      ) : status === 'rejected' ? (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-red-950">
          <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">Application Rejected</p>
            <p className="mt-1 text-xs text-red-900">
              {serverRecord?.rejection_reason ||
                'Your previous application was not approved. Address the feedback and resubmit once your profile is complete.'}
            </p>
          </div>
        </div>
      ) : null}

      {/* Live Profile Completion Gate */}
      <section
        aria-label="Profile Completion Checklist"
        className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Profile Completion Checklist
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {completion.percent}% complete — {missingSummaryText}
            </p>
          </div>
          <span className="font-mono text-sm font-semibold text-[#1E3A5F] tabular-nums">
            {completion.completedCount} / {completion.totalRequired} ({completion.percent}%)
          </span>
        </div>

        <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              completion.canSubmit ? 'bg-emerald-600' : 'bg-[#1E3A5F]'
            }`}
            style={{ width: `${completion.percent}%` }}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
          {completion.checklist.map((item) => {
            const subHint = getChecklistShortHint(item.key, item.completed);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => jumpToField(item.key)}
                className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors hover:border-[#1E3A5F] ${
                  item.completed
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                    : 'border-amber-200 bg-amber-50/60 text-amber-950'
                }`}
              >
                {item.completed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1">
                  <span className="block font-medium truncate">{item.label}</span>
                  {subHint && (
                    <span className="block text-[11px] text-amber-800/90 mt-0.5">{subHint}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {!completion.canSubmit && (
          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            <strong>Still needed ({completion.missingLabels.length}):</strong>{' '}
            {completion.missingLabels.join(' · ')}
          </p>
        )}
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadVerificationProfile()}
            className="text-xs font-semibold underline hover:no-underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {noticeMessage && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{noticeMessage}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-3 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-[#1E3A5F]" aria-hidden="true" />
          <span>Loading your Lecturer Profile…</span>
        </div>
      ) : (
        <form onSubmit={handleSubmitForVerification} className="space-y-6">
          {/* Section 1: Identity & Photo */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
            <h2 className="font-display text-base font-semibold text-slate-900 border-l-4 border-[#1E3A5F] pl-3">
              1. Identity &amp; Profile Photo
            </h2>

            <div id="lecturer-field-avatar_url" className="flex flex-col sm:flex-row sm:items-center gap-4">
              {isSafeHttpOrRelativeImageUrl(avatarUrl) ? (
                <img
                  src={avatarUrl}
                  alt={fullName || 'Lecturer photo'}
                  className="h-20 w-20 rounded-full object-cover border-2 border-slate-200 shrink-0"
                />
              ) : (
                <div className="shrink-0">
                  <InitialsAvatar name={fullName || profile.username} size="lg" />
                </div>
              )}

              <div className="flex-1 space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif"
                    className="sr-only"
                    onChange={handleAvatarSelected}
                  />
                  <input
                    ref={avatarCameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="user"
                    className="sr-only"
                    onChange={handleAvatarSelected}
                  />
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => avatarInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {uploadingAvatar ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{avatarUrl ? 'Choose Photo' : 'Upload Photo (required)'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => avatarCameraInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Take Selfie</span>
                  </button>
                  <span className="text-xs text-slate-500">PNG/JPG/WEBP/HEIC under 5 MB</span>
                </div>
                <input
                  type="url"
                  value={avatarUrl.startsWith('data:') ? '' : avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                  placeholder="Or paste an https:// profile photo URL"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="lecturer-field-full_name" className="block text-xs font-medium text-slate-700 mb-1">
                  Full Name *
                </label>
                <input
                  id="lecturer-field-full_name"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Dr. Mwansa Banda"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
              <div>
                <label htmlFor="lecturer-field-email" className="block text-xs font-medium text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  id="lecturer-field-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="m.banda@unza.zm"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
              <div>
                <label htmlFor="lecturer-field-phone_number" className="block text-xs font-medium text-slate-700 mb-1">
                  Contact Phone *
                </label>
                <input
                  id="lecturer-field-phone_number"
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+260 97 123 4567"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>
          </section>

          {/* Section 2: Institution, Program & Courses Taught */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
            <h2 className="font-display text-base font-semibold text-slate-900 border-l-4 border-[#1E3A5F] pl-3">
              2. Institution, Program &amp; Courses Taught
            </h2>

            <div id="lecturer-field-institution_name" className="space-y-2">
              <span className="block text-xs font-medium text-slate-700">
                Institution *
              </span>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_INSTITUTIONS.map((opt) => {
                  const isSelf = opt === 'Self-Employed';
                  const active = isSelf
                    ? isSelfEmployed
                    : !isSelfEmployed && institutionName.trim().toUpperCase() === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setIsSelfEmployed(isSelf);
                        setInstitutionName(opt);
                      }}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={institutionName}
                onChange={(e) => {
                  setInstitutionName(e.target.value);
                  setIsSelfEmployed(e.target.value.trim().toLowerCase() === 'self-employed');
                }}
                placeholder="e.g. UNILUS, UNZA, CBU, ZCAS, or your institution"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="lecturer-field-department" className="block text-xs font-medium text-slate-700 mb-1">
                  Department / Faculty *
                </label>
                <input
                  id="lecturer-field-department"
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g. School of Economics & Business"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
              <div>
                <label htmlFor="lecturer-field-program_name" className="block text-xs font-medium text-slate-700 mb-1">
                  Academic Program *
                </label>
                <input
                  id="lecturer-field-program_name"
                  type="text"
                  value={programName}
                  onChange={(e) => setProgramName(e.target.value)}
                  placeholder="e.g. Economics, Law, Medicine, Accounting & Finance"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="lecturer-field-courses_taught" className="block text-xs font-medium text-slate-700">
                  Courses Taught (at least 1 required) *
                </label>
                <span className="text-[11px] font-mono text-slate-500">
                  {effectiveCoursesTaught.length} added
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  id="lecturer-field-courses_taught"
                  type="text"
                  value={courseTagInput}
                  onChange={(e) => setCourseTagInput(e.target.value)}
                  onBlur={commitPendingCourseTags}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      commitPendingCourseTags();
                    }
                  }}
                  placeholder="Type course code or name (e.g. EC201, Macroeconomics) & tap Add"
                  className="flex-1 min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
                <button
                  type="button"
                  onClick={commitPendingCourseTags}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add</span>
                </button>
              </div>
              {coursesTaught.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {coursesTaught.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-800"
                    >
                      <span>{tag}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveCourseTag(tag)}
                        aria-label={`Remove ${tag}`}
                        className="text-slate-500 hover:text-red-700"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Section 3: Credentials, Specialization & Bio */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 border-l-4 border-[#1E3A5F] pl-3">
                3. Credentials, Specialization &amp; Bio
              </h2>
              <button
                type="button"
                onClick={() => jumpToField('proof_upload')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Upload Certificate / ID</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="lecturer-field-qualifications" className="block text-xs font-medium text-slate-700 mb-1">
                  Academic Qualifications *
                </label>
                <input
                  id="lecturer-field-qualifications"
                  type="text"
                  value={qualifications}
                  onChange={(e) => setQualifications(e.target.value)}
                  placeholder="e.g. PhD, MSc Economics, BSc Quantitative Economics, ZICA"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
              <div>
                <label htmlFor="lecturer-field-years" className="block text-xs font-medium text-slate-700 mb-1">
                  Years of Experience
                </label>
                <input
                  id="lecturer-field-years"
                  type="number"
                  min={0}
                  max={60}
                  value={yearsOfExperience}
                  onChange={(e) => setYearsOfExperience(e.target.value)}
                  placeholder="e.g. 5"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>

            <div>
              <label htmlFor="lecturer-field-specialization" className="block text-xs font-medium text-slate-700 mb-1">
                Specialization *
              </label>
              <input
                id="lecturer-field-specialization"
                type="text"
                value={specialization}
                onChange={(e) => setSpecialization(e.target.value)}
                placeholder="e.g. Monetary Policy, Econometrics & Research Methods"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="lecturer-field-teaching_experience_summary" className="text-xs font-medium text-slate-700">
                  Teaching Experience Summary * (minimum 20 characters)
                </label>
                <span
                  className={`text-xs font-mono tabular-nums ${
                    experienceLen >= 20 ? 'text-emerald-700 font-medium' : 'text-amber-700'
                  }`}
                >
                  {experienceLen} / 20
                </span>
              </div>
              <textarea
                id="lecturer-field-teaching_experience_summary"
                rows={3}
                value={teachingExperienceSummary}
                onChange={(e) => setTeachingExperienceSummary(e.target.value)}
                placeholder="Briefly summarize courses delivered, undergraduate/postgraduate tutoring, thesis supervision, and exam coaching outcomes…"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="lecturer-field-bio" className="text-xs font-medium text-slate-700">
                  Full Lecturer Bio * (minimum {LECTURER_BIO_MIN_CHARS} characters)
                </label>
                <span
                  className={`text-xs font-mono tabular-nums ${
                    bioLen >= LECTURER_BIO_MIN_CHARS
                      ? 'text-emerald-700 font-medium'
                      : 'text-amber-700'
                  }`}
                >
                  {bioLen} / {LECTURER_BIO_MIN_CHARS}
                </span>
              </div>
              <textarea
                id="lecturer-field-bio"
                rows={4}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Introduce your academic background, teaching style, what students gain in your sessions, and how you prepare learners for university exams…"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 leading-relaxed focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </section>

          {/* Section 4: Pricing, Mode & Availability */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900 border-l-4 border-[#1E3A5F] pl-3">
              4. Session Rate, Teaching Mode &amp; Availability
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="lecturer-field-session_rate_zmw" className="block text-xs font-medium text-slate-700">
                    Hourly / Session Rate (ZMW 0–500) *
                  </label>
                  <button
                    type="button"
                    onClick={() => setSessionRateZmw('0')}
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded border transition-colors ${
                      sessionRateZmw === '0'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Free (ZMW 0)
                  </button>
                </div>
                <input
                  id="lecturer-field-session_rate_zmw"
                  type="number"
                  min={0}
                  max={500}
                  step={5}
                  value={sessionRateZmw}
                  onChange={(e) => setSessionRateZmw(e.target.value)}
                  placeholder="0 for free, up to 500"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  No minimum (ZMW 0 = free session). Maximum ZMW 500. Students may also propose a custom offer.
                </p>
              </div>
              <div>
                <label htmlFor="lecturer-field-session_duration" className="block text-xs font-medium text-slate-700 mb-1">
                  Default Session Length (minutes)
                </label>
                <select
                  id="lecturer-field-session_duration"
                  value={sessionDurationMins}
                  onChange={(e) => setSessionDurationMins(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                >
                  <option value="30">30 mins</option>
                  <option value="45">45 mins</option>
                  <option value="60">60 mins</option>
                  <option value="90">90 mins</option>
                  <option value="120">120 mins</option>
                </select>
              </div>
            </div>

            <div id="lecturer-field-teaching_mode">
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Teaching Mode *
              </span>
              <div className="flex flex-wrap gap-2">
                {LECTURER_TEACHING_MODES.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTeachingMode(opt.value)}
                    className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                      teachingMode === opt.value
                        ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="lecturer-field-availability" className="block text-xs font-medium text-slate-700">
                Weekly Availability *
              </label>
              <div className="flex flex-wrap gap-1.5">
                {AVAILABILITY_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAvailability(preset)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#1E3A5F]"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                id="lecturer-field-availability"
                type="text"
                value={availability}
                onChange={(e) => setAvailability(e.target.value)}
                placeholder="e.g. Mon–Thu 17:00–20:00, Sat 09:00–13:00 CAT"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </section>

          {/* Section 5: Verification Proof & Supporting Documents */}
          <section
            id="lecturer-field-proof_upload"
            className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4 overflow-hidden"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 border-l-4 border-emerald-600 pl-3">
                5. Verification Proof &amp; Certificates <span className="text-xs font-normal text-slate-500">(ID, Degree Certificates, CV — Recommended)</span>
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Upload one or more supporting files (university staff ID, academic certificate, transcript, or CV under 50 MB each) or share an external verification link.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <input
                ref={proofInputRef}
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.heic,.heif,.webp,.doc,.docx,application/pdf,image/*,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                onChange={handleProofSelected}
              />
              <input
                ref={proofCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={handleProofSelected}
              />
              <button
                type="button"
                disabled={uploadingProof}
                onClick={() => proofInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
              >
                {uploadingProof ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {proofUrl ? 'Upload Another Document (max 50 MB)' : 'Upload ID / Certificate / CV (max 50 MB)'}
                </span>
              </button>
              <button
                type="button"
                disabled={uploadingProof}
                onClick={() => proofCameraInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Take Photo of Document</span>
              </button>
            </div>

            {(proofUrl || additionalProofDocs.length > 0) && (
              <div className="space-y-2">
                {proofUrl && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 max-w-full min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                      <span className="truncate min-w-0 flex-1">{proofName || 'Primary verification document'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleRemovePrimaryProof}
                      aria-label="Remove verification document"
                      className="text-emerald-800 hover:text-red-700 p-1 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
                {additionalProofDocs.map((doc, idx) => (
                  <div
                    key={`${doc.url}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 max-w-full min-w-0"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                      <span className="truncate min-w-0 flex-1">{doc.name}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setAdditionalProofDocs((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Remove ${doc.name}`}
                      className="text-emerald-800 hover:text-red-700 p-1 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="relative">
              <Link2
                className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="url"
                value={proofExternalUrl}
                onChange={(e) => {
                  setProofExternalUrl(e.target.value);
                  if (e.target.value.trim()) {
                    setProofUrl('');
                    setProofName('External Verification Link');
                  }
                }}
                placeholder="Or paste an external https:// certificate / staff directory link"
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </section>

          {/* Actions */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-slate-600">
              {completion.canSubmit
                ? 'Ready! Submitting triggers AI pre-screening and sends your application to the Admin Portal queue.'
                : `Submit locked until all ${completion.totalRequired} checklist items are complete (${completion.missingLabels.length} remaining). Save a draft anytime.`}
            </p>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={savingDraft || submitting}
                onClick={handleSaveDraft}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                {savingDraft ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Save Draft</span>
              </button>

              <button
                type="submit"
                disabled={!completion.canSubmit || submitting || savingDraft}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Screening &amp; Submitting…</span>
                  </>
                ) : !completion.canSubmit ? (
                  <>
                    <Lock className="h-4 w-4" aria-hidden="true" />
                    <span>Submit for Verification ({completion.percent}%)</span>
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>{status === 'pending_review' ? 'Resubmit for Verification' : 'Submit for Verification'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

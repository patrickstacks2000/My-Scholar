import assert from 'node:assert/strict';
import test from 'node:test';
import { isApprovedLecturer, type Profile } from './academic.ts';
import {
  buildDeterministicAiScreening,
  computeLecturerProfileCompletion,
  isSafeHttpOrRelativeImageUrl,
  isSafeProofUrl,
  LECTURER_BIO_MIN_CHARS,
  MAX_LECTURER_AVATAR_BYTES,
  MAX_LECTURER_PROOF_BYTES,
  validateAvatarUploadFile,
  validateProofUploadFile,
  type LecturerProfileDraftInput,
} from './lecturerOnboarding.ts';
import { rankLecturersForStudent } from './tuition.ts';

function makeCompleteLecturerDraft(
  overrides: Partial<LecturerProfileDraftInput> = {}
): LecturerProfileDraftInput {
  return {
    avatar_url: 'https://example.com/photo.jpg',
    full_name: 'Dr. Chanda Mwansa',
    correspondence_email: 'c.mwansa@unza.zm',
    phone_number: '+260 97 123 4567',
    institution_name: 'UNZA',
    is_self_employed: false,
    department: 'School of Law',
    program_name: 'Bachelor of Laws (LLB)',
    courses_taught: ['LAW101 - Constitutional Law', 'LAW204 - Contract Law'],
    qualifications: 'PhD in Law, LLM Commercial Law, Advocate of the High Court',
    specialization: 'Constitutional & Commercial Law',
    teaching_experience_summary: '8 years lecturing undergraduate law modules at UNZA and supervising dissertations.',
    bio: 'Experienced Zambian legal academic specializing in constitutional governance and commercial contract drafting, dedicated to helping university students master exam technique and case analysis.',
    session_rate_zmw: 200,
    session_duration_mins: 60,
    teaching_mode: 'both',
    availability: 'Mon-Thu 17:00-20:00 CAT',
    qualification_doc_url: 'user-1/certificate.pdf',
    qualification_doc_name: 'certificate.pdf',
    ...overrides,
  };
}

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'p-1',
    username: 'lecturer1',
    full_name: 'Dr. Chanda Mwansa',
    correspondence_email: 'c.mwansa@unza.zm',
    phone_number: '+260971234567',
    subscription_tier: 'trial',
    role: 'lecturer',
    institution_id: null,
    institution_name: 'UNZA',
    is_self_employed: false,
    program_id: null,
    program_name: 'Law',
    year_of_study: 1,
    qualifications: 'PhD in Law',
    years_of_experience: 8,
    verification_status: 'pending',
    lecturer_verified: false,
    onboarding_completed: true,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('computeLecturerProfileCompletion reports 0% when empty and lists missing fields', () => {
  const report = computeLecturerProfileCompletion({});
  assert.equal(report.percent, 0);
  assert.equal(report.canSubmit, false);
  assert.equal(report.completedCount, 0);
  assert.ok(report.missingFields.includes('avatar_url'));
  assert.ok(report.missingFields.includes('bio'));
  assert.ok(report.missingFields.includes('courses_taught'));
});

test('computeLecturerProfileCompletion blocks submit when bio is under 100 chars', () => {
  const report = computeLecturerProfileCompletion(
    makeCompleteLecturerDraft({ bio: 'Too short bio text.' })
  );
  assert.equal(report.canSubmit, false);
  assert.ok(report.missingFields.includes('bio'));
  assert.ok(report.percent < 100);
  assert.ok(LECTURER_BIO_MIN_CHARS === 100);
});

test('computeLecturerProfileCompletion enables submit at 100% even without optional proof', () => {
  const report = computeLecturerProfileCompletion(
    makeCompleteLecturerDraft({ qualification_doc_url: '', qualification_doc_name: '' })
  );
  assert.equal(report.percent, 100);
  assert.equal(report.canSubmit, true);
  assert.equal(report.missingFields.length, 0);
  assert.equal(report.recommendedProofAdded, false);
});

test('validateProofUploadFile accepts PDF/PNG/HEIC under limit and rejects >limit or invalid types', () => {
  assert.equal(validateProofUploadFile({ name: 'degree.pdf', size: 1024 * 1024 }), null);
  assert.equal(validateProofUploadFile({ name: 'IMG_1024.HEIC', size: 2 * 1024 * 1024, type: 'image/heic' }), null);
  assert.equal(validateProofUploadFile({ name: 'scan', size: 500_000, type: 'image/jpeg' }), null);
  assert.equal(validateProofUploadFile({ name: 'id_card.png', size: MAX_LECTURER_PROOF_BYTES }), null);
  assert.ok(validateProofUploadFile({ name: 'huge.pdf', size: MAX_LECTURER_PROOF_BYTES + 1 }));
  assert.ok(validateProofUploadFile({ name: 'malware.exe', size: 2048 }));
});

test('validateAvatarUploadFile enforces 5 MB image rule and allows iPhone HEIC', () => {
  assert.equal(validateAvatarUploadFile({ name: 'avatar.jpg', size: 500_000 }), null);
  assert.equal(validateAvatarUploadFile({ name: 'photo.HEIF', size: 500_000, type: 'image/heif' }), null);
  assert.ok(validateAvatarUploadFile({ name: 'avatar.png', size: MAX_LECTURER_AVATAR_BYTES + 1 }));
  assert.ok(validateAvatarUploadFile({ name: 'resume.pdf', size: 50_000 }));
});

test('safe URL helpers reject javascript and unsafe data URIs', () => {
  assert.equal(isSafeProofUrl('javascript:alert(1)'), false);
  assert.equal(isSafeProofUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeProofUrl('https://unza.zm/proof.pdf'), true);
  assert.equal(isSafeProofUrl('lecturer-1/123_cert.pdf'), true);
  assert.equal(isSafeProofUrl('../secret/file.pdf'), false);

  assert.equal(isSafeHttpOrRelativeImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpOrRelativeImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeHttpOrRelativeImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeHttpOrRelativeImageUrl('https://cdn.example.com/a.webp'), true);
});

test('buildDeterministicAiScreening flags ready_for_approval, needs_review, and flagged correctly', () => {
  const ready = buildDeterministicAiScreening(makeCompleteLecturerDraft());
  assert.equal(ready.ai_screening_status, 'ready_for_approval');
  assert.ok(ready.ai_screening_score >= 78);

  const needsReview = buildDeterministicAiScreening(
    makeCompleteLecturerDraft({
      correspondence_email: 'random.tutor@gmail.com',
      qualification_doc_url: '',
      qualifications: 'Senior tutor in contracts',
    })
  );
  assert.equal(needsReview.ai_screening_status, 'needs_review');

  const spam = buildDeterministicAiScreening(
    makeCompleteLecturerDraft({
      bio: 'Guaranteed money with crypto and forex! WhatsApp me now for instant casino tips and telegram signals that never lose any money ever.',
    })
  );
  assert.equal(spam.ai_screening_status, 'flagged');

  const duplicate = buildDeterministicAiScreening(makeCompleteLecturerDraft(), {
    duplicateMatchFound: true,
    duplicateReason: 'Matches existing phone number.',
  });
  assert.equal(duplicate.ai_screening_status, 'flagged');
});

test('isApprovedLecturer enforces approved status and hides pending/draft/rejected lecturers', () => {
  assert.equal(
    isApprovedLecturer(makeProfile({ is_verified_lecturer: true, lecturer_status: 'approved', verification_status: 'approved', lecturer_verified: true })),
    true
  );
  assert.equal(
    isApprovedLecturer(makeProfile({ is_verified_lecturer: false, lecturer_status: 'pending_review' })),
    false
  );
  assert.equal(
    isApprovedLecturer(makeProfile({ is_verified_lecturer: false, lecturer_status: 'changes_requested' })),
    false
  );
  assert.equal(
    isApprovedLecturer(makeProfile({ is_verified_lecturer: true, lecturer_status: 'rejected' })),
    false
  );
  assert.equal(
    isApprovedLecturer(makeProfile({ is_verified_lecturer: true, lecturer_status: 'approved', is_suspended: true })),
    false
  );
});

test('rankLecturersForStudent matches program_name and courses_taught tags and excludes unverified lecturers', () => {
  const student = makeProfile({
    id: 'student-1',
    role: 'student',
    institution_name: 'UNILUS',
    program_name: 'Law',
    enrolled_courses: [{ code: 'LAW204', title: 'Contract Law' }],
  });

  const approvedMatch = makeProfile({
    id: 'lect-approved',
    full_name: 'Dr. Mwila Banda',
    institution_name: 'UNILUS',
    program_name: 'Bachelor of Laws (LLB)',
    courses_taught: ['LAW204 - Contract Law'],
    is_verified_lecturer: true,
    lecturer_status: 'approved',
    lecturer_verified: true,
    verification_status: 'approved',
    session_rate_zmw: 180,
  });

  const approvedUnrelated = makeProfile({
    id: 'lect-other',
    full_name: 'Prof. John Phiri',
    institution_name: 'CBU',
    program_name: 'Mining Engineering',
    courses_taught: ['MIN301'],
    is_verified_lecturer: true,
    lecturer_status: 'approved',
    lecturer_verified: true,
    verification_status: 'approved',
    session_rate_zmw: 220,
  });

  const pendingHidden = makeProfile({
    id: 'lect-pending',
    full_name: 'Pending Tutor',
    is_verified_lecturer: false,
    lecturer_status: 'pending_review',
    lecturer_verified: false,
    verification_status: 'pending',
  });

  const ranked = rankLecturersForStudent({
    lecturers: [pendingHidden, approvedUnrelated, approvedMatch],
    courses: [],
    institutions: [],
    programs: [],
    studentProfile: student,
  });

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].lecturer.id, 'lect-approved');
  assert.ok(ranked[0].isTopMatch);
  assert.ok(ranked[0].matchReasons.includes('Same Degree Program'));
  assert.ok(ranked[0].matchReasons.some((r) => r.startsWith('Course Match:')));
  assert.equal(ranked.some((r) => r.lecturer.id === 'lect-pending'), false);
});

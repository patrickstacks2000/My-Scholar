import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLecturerCredentialPath,
  buildScholarStoragePath,
  calculateContributionRewardPreview,
  canContributeToHub,
  canUploadResources,
  computeApprovalRewardDays,
  deriveSeparateResourceTitle,
  expandSeparateResourceCards,
  extendExpiryByDays,
  FILE_HUB_CATEGORIES,
  VIDEO_HUB_CATEGORIES,
  filterRealResourcesOnly,
  filterProgramsByInstitution,
  filterResources,
  findMatchingInstitution,
  formatCategoryLabel,
  formatDurationSeconds,
  generateResourceBundleId,
  getContributionStatusBadge,
  groupResourcesByBundle,
  getEmbeddableVideoInfo,
  getFileKindForPreview,
  getSavedCoursesForProfile,
  getTierDisplayInfo,
  getVideoExternalUrl,
  isAccountSuspended,
  isApprovedLecturer,
  isMultiFileBundleResource,
  isStudentRewardEligible,
  maskEmail,
  MAX_VIDEO_FILE_SIZE_BYTES,
  normalizeCourseEntries,
  normalizeResourceAttachments,
  normalizeResourceVideos,
  normalizeUsername,
  parseYouTubeUrl,
  resourceMatchesSavedCourses,
  toSyntheticEmail,
  toYouTubeWatchUrl,
  validateCredentials,
  validateEmailInput,
  validateNewPassword,
  validateOnboardingStep1,
  validateOnboardingStep2,
  validateResourceUploadForm,
  validateSignInInput,
  validateSignUpInput,
  validateStudyMaterialFile,
  validateVideoUploadFile,
  type OnboardingFormValues,
  type Profile,
  type Program,
  type Resource,
} from './academic';

test('username normalization and synthetic email conversion', () => {
  assert.equal(normalizeUsername('  Patrick.M  '), 'patrick.m');
  assert.equal(toSyntheticEmail('  Chanda_01 '), 'chanda_01@myscholar.local');
});

test('credential validation catches invalid usernames and short passwords', () => {
  assert.equal(validateCredentials('', 'secret123', 'signin'), 'Enter your username.');
  assert.equal(validateCredentials('ab', 'secret123', 'signup'), 'Username must be at least 3 characters.');
  assert.equal(
    validateCredentials('bad user!', 'secret123', 'signup'),
    'Username may only contain letters, numbers, dots, underscores, or hyphens.'
  );
  assert.equal(validateCredentials('mwamba', '12345', 'signup'), 'Password must be at least 6 characters.');
  assert.equal(validateCredentials('mwamba', '12345', 'signin'), null);
  assert.equal(validateCredentials('mwamba', 'secret123', 'signup'), null);
});

test('real email signup, username-or-email signin, and password reset validation', () => {
  assert.equal(validateEmailInput('mwamba@unza.zm'), null);
  assert.match(validateEmailInput('mwamba@myscholar.local') ?? '', /real email address/i);
  assert.match(validateEmailInput('not-an-email') ?? '', /valid email address/i);

  assert.equal(
    validateSignUpInput({
      username: 'mwamba.chanda',
      email: 'mwamba@unza.zm',
      fullName: 'Mwamba Chanda',
      institutionName: 'UNZA',
      isSelfEmployed: false,
      password: 'password123',
    }),
    null
  );
  assert.match(
    validateSignUpInput({
      username: 'Admin',
      email: 'admin@unza.zm',
      fullName: 'Admin User',
      institutionName: 'UNZA',
      isSelfEmployed: false,
      password: 'password123',
    }) ?? '',
    /reserved/i
  );

  assert.equal(validateSignInInput('mwamba.chanda', 'secret123'), null);
  assert.equal(validateSignInInput('mwamba@unza.zm', 'secret123'), null);
  assert.equal(validateSignInInput('Admin', 'Axiom1234@'), null);

  assert.equal(validateNewPassword('newpass123', 'newpass123'), null);
  assert.equal(validateNewPassword('newpass123', 'mismatch'), 'Passwords do not match.');
  assert.equal(maskEmail('mwamba@unza.zm'), 'm****a@unza.zm');
});

test('onboarding validation enforces flexible institution, experience, and credential doc for lecturers', () => {
  const validBase: OnboardingFormValues = {
    fullName: 'Mutale Banda',
    correspondenceEmail: 'mutale@unza.zm',
    phoneNumber: '+260977001122',
    institutionId: '',
    institutionName: 'UNZA',
    isSelfEmployed: false,
    programId: '',
    yearOfStudy: '3',
    qualifications: '',
    yearsOfExperience: '',
    hasQualificationDoc: false,
  };

  assert.equal(validateOnboardingStep1(validBase), null);
  assert.equal(validateOnboardingStep2(validBase, 'student'), null);
  assert.equal(
    validateOnboardingStep2({ ...validBase, institutionName: '', isSelfEmployed: true }, 'student'),
    null
  );
  assert.equal(
    validateOnboardingStep2(validBase, 'lecturer', { requireCredentialDoc: true }),
    'Enter your academic qualifications or teaching credentials.'
  );
  assert.equal(
    validateOnboardingStep2(
      { ...validBase, qualifications: 'MSc Computer Science', yearsOfExperience: '6' },
      'lecturer',
      { requireCredentialDoc: true }
    ),
    'Upload your qualification document (PDF, JPG, or PNG).'
  );
  assert.equal(
    validateOnboardingStep2(
      {
        ...validBase,
        qualifications: 'MSc Computer Science',
        yearsOfExperience: '6',
        hasQualificationDoc: true,
      },
      'lecturer',
      { requireCredentialDoc: true }
    ),
    null
  );
  assert.equal(
    validateOnboardingStep2({ ...validBase, yearOfStudy: '9' }, 'student'),
    'Select a valid year of study (1–7).'
  );
});

test('approval, suspension, and upload gates enforce admin verification and suspension rules', () => {
  const base: Profile = {
    id: 'u1',
    username: 'user',
    role: 'student',
    onboarding_completed: true,
    full_name: null,
    correspondence_email: null,
    phone_number: null,
    institution_id: null,
    program_id: null,
    year_of_study: 1,
    subscription_tier: 'tier_1',
    qualifications: null,
    lecturer_verified: false,
    verification_status: 'pending',
    is_suspended: false,
  };

  assert.equal(canUploadResources(base), false);
  assert.equal(
    isApprovedLecturer({ ...base, role: 'lecturer', lecturer_verified: true, verification_status: 'pending' }),
    false
  );
  assert.equal(
    isApprovedLecturer({ ...base, role: 'lecturer', lecturer_verified: true, verification_status: 'approved' }),
    true
  );
  assert.equal(
    canUploadResources({ ...base, role: 'lecturer', lecturer_verified: true, verification_status: 'approved' }),
    true
  );
  assert.equal(
    canUploadResources({
      ...base,
      role: 'lecturer',
      lecturer_verified: true,
      verification_status: 'approved',
      is_suspended: true,
    }),
    false
  );
  assert.equal(isAccountSuspended({ ...base, is_suspended: true }), true);
  assert.equal(canUploadResources({ ...base, role: 'admin', lecturer_verified: false }), true);
});

test('parseYouTubeUrl and toYouTubeWatchUrl convert embed and short URLs cleanly', () => {
  const watch = parseYouTubeUrl('https://www.youtube.com/watch?v=abc123XYZ99&t=12s');
  assert.deepEqual(watch, {
    isYouTube: true,
    videoId: 'abc123XYZ99',
    embedUrl: 'https://www.youtube.com/embed/abc123XYZ99',
    thumbnailUrl: 'https://img.youtube.com/vi/abc123XYZ99/hqdefault.jpg',
  });

  assert.equal(
    toYouTubeWatchUrl('https://www.youtube.com/embed/abc123XYZ99'),
    'https://www.youtube.com/watch?v=abc123XYZ99'
  );
  assert.equal(
    toYouTubeWatchUrl('https://youtu.be/abc123XYZ99'),
    'https://www.youtube.com/watch?v=abc123XYZ99'
  );
  assert.equal(toYouTubeWatchUrl('https://vimeo.com/123456'), 'https://vimeo.com/123456');
});

test('buildScholarStoragePath and buildLecturerCredentialPath format bucket paths safely', () => {
  const path = buildScholarStoragePath('UNZA', 'ec201', 'Microeconomics Paper 2024.pdf', 1700000000000);
  assert.equal(path, 'UNZA/EC201/1700000000000_Microeconomics_Paper_2024.pdf');
  assert.equal(
    buildScholarStoragePath('Other', '', 'demo video.mp4', 1798000000000),
    'OTHER/1798000000000_demo_video.mp4'
  );
  assert.equal(
    buildLecturerCredentialPath('user-123', 'PhD Certificate Final.pdf'),
    'user-123/PhD_Certificate_Final.pdf'
  );
  assert.equal(
    buildLecturerCredentialPath('user-123', "Photo 26-12-2026, 10'30 AM.HEIC"),
    'user-123/Photo_26-12-2026_10_30_AM.HEIC'
  );
});

test('findMatchingInstitution resolves short codes and ignores Self-Employed', () => {
  const catalog = [
    { id: 'inst-1', name: 'University of Zambia', short_code: 'UNZA' },
    { id: 'inst-2', name: 'Copperbelt University', short_code: 'CBU' },
  ];
  assert.equal(findMatchingInstitution(catalog, 'unza')?.id, 'inst-1');
  assert.equal(findMatchingInstitution(catalog, 'Self-Employed'), null);
});

test('validateResourceUploadForm checks file and video constraints', () => {
  assert.equal(
    validateResourceUploadForm({
      hubType: 'video',
      category: 'video_lesson',
      institutionId: 'unza',
      programId: 'cs',
      courseCode: 'CS110',
      academicYear: '2025',
      title: 'Intro to Algorithms',
      file: null,
      videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
      durationMinutes: '45',
    }),
    null
  );

  assert.equal(
    validateResourceUploadForm({
      hubType: 'file',
      category: 'past_paper',
      institutionId: 'unza',
      programId: 'cs',
      courseCode: 'CS110',
      academicYear: '2025',
      title: 'CS110 Final Exam',
      file: null,
      videoUrl: '',
      durationMinutes: '',
    }),
    'Select at least one study file or paste an external PDF/document link.'
  );

  assert.equal(
    validateResourceUploadForm({
      hubType: 'file',
      category: 'past_paper',
      institutionId: '',
      institutionTag: 'ECZ',
      programId: '',
      courseCode: 'MATH12',
      academicYear: '2024',
      title: 'ECZ Grade 12 Paper 1',
      file: null,
      externalLinks: ['https://exams-council.org.zm/paper.pdf'],
      videoUrl: '',
      durationMinutes: '',
    }),
    null
  );

  const slidesFile = new File(['slides'], 'week1.pptx', {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
  const pdfFile = new File(['pdf'], 'notes.pdf', { type: 'application/pdf' });
  assert.equal(
    validateResourceUploadForm({
      hubType: 'file',
      category: 'lecture_slides',
      institutionId: 'unza',
      programId: 'cs',
      courseCode: 'CS110',
      academicYear: '2025',
      title: 'Week 1 Slides & Notes',
      file: null,
      files: [slidesFile, pdfFile],
      videoUrl: '',
      durationMinutes: '',
    }),
    null
  );
});

test('filterProgramsByInstitution isolates matching programs', () => {
  const programs: Program[] = [
    { id: 'p1', institution_id: 'unza', name: 'BSc Computer Science' },
    { id: 'p2', institution_id: 'cbu', name: 'BEng Mechanical Engineering' },
    { id: 'p3', institution_id: 'unza', name: 'MBChB' },
  ];

  assert.deepEqual(
    filterProgramsByInstitution(programs, 'unza').map((p) => p.id),
    ['p1', 'p3']
  );
  assert.deepEqual(filterProgramsByInstitution(programs, ''), []);
});

test('formatDurationSeconds and formatCategoryLabel format cleanly', () => {
  assert.equal(formatDurationSeconds(null), '00:00');
  assert.equal(formatDurationSeconds(75), '01:15');
  assert.equal(formatDurationSeconds(3661), '1:01:01');
  assert.equal(formatCategoryLabel('past_paper'), 'Past Paper');
  assert.equal(formatCategoryLabel('video_lesson'), 'Video Lesson');
});

test('filterResources filters by search (including extracted_text), category, and academic year', () => {
  const resources: Resource[] = [
    {
      id: '1',
      title: 'Discrete Mathematics Past Paper',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'CSC201',
      academic_year: 2024,
      media_url: 'https://example.com/csc201.pdf',
      thumbnail_url: null,
      duration_seconds: null,
      extracted_text: 'Prove pigeonhole principle and modular arithmetic.',
      program_id: 'p1',
      institution_id: 'unza',
      created_at: null,
    },
    {
      id: '2',
      title: 'Thermodynamics Lecture 04',
      hub_type: 'video',
      category: 'video_lesson',
      course_code: 'MEC310',
      academic_year: 2025,
      media_url: 'https://youtu.be/abc12345',
      thumbnail_url: null,
      duration_seconds: 1840,
      extracted_text: 'Entropy and Carnot cycle efficiency',
      program_id: 'p2',
      institution_id: 'cbu',
      created_at: null,
    },
  ];

  assert.equal(
    filterResources(resources, { search: 'pigeonhole', category: 'all', academicYear: 'all' }).length,
    1
  );
  assert.equal(
    filterResources(resources, { search: '', category: 'video_lesson', academicYear: '2025' }).length,
    1
  );
  assert.equal(
    filterResources(resources, { search: '', category: 'past_paper', academicYear: '2025' }).length,
    0
  );
});

test('getTierDisplayInfo and getEmbeddableVideoInfo map correctly', () => {
  assert.equal(getTierDisplayInfo('trial').isPro, false);
  assert.equal(getTierDisplayInfo('tier_2_pro').isPro, true);
  assert.deepEqual(getEmbeddableVideoInfo('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), {
    kind: 'youtube',
    embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
  });
});

test('FILE_HUB_CATEGORIES and VIDEO_HUB_CATEGORIES include all required academic categories', () => {
  const fileValues = FILE_HUB_CATEGORIES.map((c) => c.value);
  assert.deepEqual(fileValues, [
    'past_paper',
    'lecture_slides',
    'lecture_notes',
    'syllabus',
    'study_guide',
    'textbook',
    'reference_book',
    'other_material',
  ]);
  const videoValues = VIDEO_HUB_CATEGORIES.map((c) => c.value);
  assert.deepEqual(videoValues, [
    'lecture_recording',
    'exam_walkthrough',
    'tutorial_lab',
    'crash_course',
    'video_lesson',
  ]);
  assert.equal(formatCategoryLabel('lecture_slides'), 'Lecture Slides');
  assert.equal(formatCategoryLabel('textbook'), 'Textbook');
  assert.equal(formatCategoryLabel('exam_walkthrough'), 'Exam Walkthrough');
});

test('normalizeResourceAttachments merges attachments_json, file_url, and media_url without duplicates', () => {
  const resource: Resource = {
    id: 'res-1',
    title: 'EC201 Pack',
    hub_type: 'file',
    category: 'lecture_slides',
    course_code: 'EC201',
    academic_year: 2025,
    media_url: 'https://example.com/slides.pptx',
    file_url: 'https://example.com/extra.pdf',
    attachments_json: [
      {
        name: 'Week 1 Slides.pptx',
        url: 'https://example.com/slides.pptx',
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        size_bytes: 2048,
      },
      {
        name: 'Diagram.png',
        url: 'https://example.com/diagram.png',
        type: 'image/png',
        size_bytes: 1024,
      },
    ],
    thumbnail_url: null,
    duration_seconds: null,
    program_id: null,
    institution_id: null,
    created_at: null,
  };

  const normalized = normalizeResourceAttachments(resource);
  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].name, 'Week 1 Slides.pptx');
  assert.equal(getFileKindForPreview(normalized[0]), 'slides');
  assert.equal(getFileKindForPreview(normalized[1]), 'image');
  assert.equal(getFileKindForPreview(normalized[2]), 'pdf');
});

test('normalizeResourceVideos and getVideoExternalUrl resolve multiple videos and external watch links', () => {
  const res: Resource = {
    id: 'vid-res-1',
    title: 'Algorithms Series',
    hub_type: 'video',
    category: 'video_lesson',
    course_code: 'CS110',
    academic_year: 2025,
    media_url: 'https://www.youtube.com/embed/v4cd1O4zkGw',
    external_url: null,
    attachments_json: [
      {
        name: 'Part 2 — Recurrence Trees',
        url: 'https://youtu.be/5A0-u85aAYg',
        type: 'video/external',
        size_bytes: 0,
      },
    ],
    thumbnail_url: null,
    duration_seconds: 1200,
    program_id: null,
    institution_id: null,
    created_at: null,
  };

  assert.equal(
    getVideoExternalUrl(res.media_url, res.external_url),
    'https://www.youtube.com/watch?v=v4cd1O4zkGw'
  );
  const videos = normalizeResourceVideos(res);
  assert.equal(videos.length, 2);
  assert.equal(videos[0].externalUrl, 'https://www.youtube.com/watch?v=v4cd1O4zkGw');
  assert.equal(videos[1].externalUrl, 'https://www.youtube.com/watch?v=5A0-u85aAYg');
});

test('filterRealResourcesOnly strictly excludes any demo-tagged rows', () => {
  const items = [
    { id: '1', is_demo: false, title: 'Real Paper' },
    { id: '2', is_demo: true, title: 'Demo Paper' },
    { id: '3', is_demo: null, title: 'Legacy Real Paper' },
  ];
  assert.deepEqual(
    filterRealResourcesOnly(items).map((i) => i.id),
    ['1', '3']
  );
});

test('validateStudyMaterialFile and validateVideoUploadFile validate types cleanly', () => {
  assert.equal(
    validateStudyMaterialFile(new File(['a'], 'lecture.pptx', { type: '' })),
    null
  );
  assert.match(
    validateStudyMaterialFile(new File(['a'], 'script.exe', { type: '' })) ?? '',
    /not a supported study file/i
  );
  assert.equal(
    validateVideoUploadFile(new File(['a'], 'lesson.mp4', { type: 'video/mp4' })),
    null
  );
  assert.match(
    validateVideoUploadFile(new File(['a'], 'notes.pdf', { type: 'application/pdf' })) ?? '',
    /not a supported video file/i
  );
});

test('canContributeToHub, international upload validation, Google Drive embed, and playlist normalization work accurately', () => {
  const studentProfile: Profile = {
    id: 'student-1',
    username: 'chisomo',
    role: 'student',
    onboarding_completed: true,
    full_name: 'Chisomo Phiri',
    correspondence_email: 'chisomo@unza.zm',
    phone_number: null,
    institution_id: null,
    program_id: null,
    year_of_study: 2,
    subscription_tier: 'trial',
    qualifications: null,
    lecturer_verified: false,
    verification_status: 'pending',
    is_suspended: false,
  };
  assert.equal(canContributeToHub(studentProfile), true);
  assert.equal(canUploadResources(studentProfile), false);
  assert.equal(canContributeToHub({ ...studentProfile, is_suspended: true }), false);

  assert.equal(
    validateResourceUploadForm({
      hubType: 'file',
      category: 'textbook',
      institutionId: '',
      programId: '',
      originScope: 'international',
      courseCode: 'MIT1806',
      academicYear: '2024',
      title: 'Linear Algebra Open Textbook',
      file: null,
      externalLinks: ['https://math.mit.edu/~gs/linearalgebra/book.pdf'],
      videoUrl: '',
      durationMinutes: '',
    }),
    null
  );

  assert.deepEqual(
    getEmbeddableVideoInfo('https://drive.google.com/file/d/1AbCdEfGhIjK/view?usp=sharing'),
    {
      kind: 'gdrive',
      embedUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjK/preview',
    }
  );

  const playlistRes: Resource = {
    id: 'vid-playlist-1',
    title: 'Macroeconomics Module',
    hub_type: 'video',
    category: 'lecture_recording',
    course_code: 'EC201',
    academic_year: 2025,
    media_url: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
    video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    playlist_items_json: [
      {
        name: 'Part 1 — IS-LM Model',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        type: 'video/external',
        size_bytes: 0,
      },
      {
        name: 'Part 2 — Monetary Policy',
        url: 'https://vimeo.com/12345678',
        type: 'video/external',
        size_bytes: 0,
      },
    ],
    thumbnail_url: null,
    duration_seconds: 2400,
    program_id: null,
    institution_id: null,
    created_at: null,
  };

  const videos = normalizeResourceVideos(playlistRes);
  assert.equal(videos.length, 2);
  assert.equal(videos[0].externalUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(videos[1].label, 'Part 2 — Monetary Policy');
  assert.equal(videos[1].externalUrl, 'https://vimeo.com/12345678');

  // TikTok, Facebook, and general web links pass getVideoExternalUrl safely
  assert.equal(
    getVideoExternalUrl('https://www.tiktok.com/@zambianstudy/video/7123456789'),
    'https://www.tiktok.com/@zambianstudy/video/7123456789'
  );
  assert.equal(
    getVideoExternalUrl('https://www.facebook.com/watch/?v=987654321'),
    'https://www.facebook.com/watch/?v=987654321'
  );
  assert.equal(getVideoExternalUrl('javascript:alert(1)'), null);

  // Video Hub requires only Video Name and Video Link (course/topic optional)
  assert.equal(
    validateResourceUploadForm({
      hubType: 'video',
      category: '',
      institutionId: '',
      programId: '',
      courseCode: '',
      academicYear: '',
      title: 'Accounting Ratios Quick Lesson',
      file: null,
      videoUrl: 'https://www.tiktok.com/@tutor/video/12345',
      durationMinutes: '',
    }),
    null
  );

  // File Hub allows Name + Link without forcing institution/program/course
  assert.equal(
    validateResourceUploadForm({
      hubType: 'file',
      category: 'lecture_notes',
      institutionId: '',
      programId: '',
      courseCode: '',
      academicYear: '',
      title: 'Business Law Summary Notes',
      file: null,
      externalLinks: ['https://example.com/business-law-notes.pdf'],
      videoUrl: '',
      durationMinutes: '',
    }),
    null
  );
});

test('student +2 days contribution reward calculates expiry accurately and prevents double-granting', () => {
  const nowMs = Date.parse('2026-06-01T12:00:00.000Z');
  const twoDaysMs = 2 * 86_400_000;

  // Null or expired date starts from now + 2 days
  assert.equal(
    extendExpiryByDays(null, 2, nowMs),
    new Date(nowMs + twoDaysMs).toISOString()
  );
  assert.equal(
    extendExpiryByDays('2026-05-20T00:00:00.000Z', 2, nowMs),
    new Date(nowMs + twoDaysMs).toISOString()
  );

  // Active future date adds +2 days on top of current expiry
  const futureIso = '2026-06-10T12:00:00.000Z';
  assert.equal(
    extendExpiryByDays(futureIso, 2, nowMs),
    new Date(Date.parse(futureIso) + twoDaysMs).toISOString()
  );

  // Never grant twice once reward_granted is true
  assert.equal(
    isStudentRewardEligible({ submitted_by_role: 'student', reward_granted: false }, 'student'),
    true
  );
  assert.equal(
    isStudentRewardEligible({ submitted_by_role: 'student', reward_granted: true }, 'student'),
    false
  );
  assert.equal(
    isStudentRewardEligible({ submitted_by_role: 'lecturer', reward_granted: false }, 'lecturer'),
    false
  );

  // Exact status badge labels
  assert.deepEqual(
    getContributionStatusBadge({
      approval_status: 'pending',
      reward_granted: false,
      submitted_by_role: 'student',
    }),
    {
      label: 'Pending Admin Approval — +2 Days Reward on Approval',
      tone: 'pending',
    }
  );
  assert.deepEqual(
    getContributionStatusBadge({
      approval_status: 'approved',
      reward_granted: true,
      submitted_by_role: 'student',
    }),
    {
      label: 'Approved (+2 Days Granted)',
      tone: 'approved',
    }
  );
  assert.deepEqual(
    getContributionStatusBadge({
      approval_status: 'rejected',
      reward_granted: false,
      submitted_by_role: 'student',
    }),
    {
      label: 'Declined',
      tone: 'rejected',
    }
  );
});

test('validateVideoUploadFile enforces 50 MB Supabase limit and videoSourceType upload/link validation', () => {
  const smallVideo = new File(['data'], 'lecture.mp4', { type: 'video/mp4' });
  assert.equal(validateVideoUploadFile(smallVideo), null);

  const oversizedVideo = {
    name: 'long-lecture.mp4',
    type: 'video/mp4',
    size: MAX_VIDEO_FILE_SIZE_BYTES + 1,
  } as unknown as File;

  assert.match(
    validateVideoUploadFile(oversizedVideo) ?? '',
    /50 MB direct upload limit.*Large-File External Link/i
  );

  assert.equal(
    validateResourceUploadForm({
      hubType: 'video',
      category: 'lecture_recording',
      institutionId: '',
      programId: '',
      courseCode: 'FIN101',
      academicYear: '2026',
      title: 'Excel Lesson Part 1',
      file: null,
      videoUrl: '',
      videoFiles: [smallVideo],
      videoSourceType: 'uploaded_file',
      durationMinutes: '18',
    }),
    null
  );

  assert.match(
    validateResourceUploadForm({
      hubType: 'video',
      category: 'lecture_recording',
      institutionId: '',
      programId: '',
      courseCode: 'FIN101',
      academicYear: '2026',
      title: 'Excel Lesson Full Recording',
      file: null,
      videoUrl: '',
      videoFiles: [oversizedVideo],
      videoSourceType: 'uploaded_file',
      durationMinutes: '120',
    }) ?? '',
    /50 MB direct upload limit/i
  );

  assert.equal(
    validateResourceUploadForm({
      hubType: 'video',
      category: 'lecture_recording',
      institutionId: '',
      programId: '',
      courseCode: 'FIN101',
      academicYear: '2026',
      title: 'Excel Full Recording Link',
      file: null,
      videoUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjK/view',
      videoSourceType: 'external_link',
      durationMinutes: '90',
    }),
    null
  );

  assert.match(
    validateResourceUploadForm({
      hubType: 'video',
      category: 'lecture_recording',
      institutionId: '',
      programId: '',
      courseCode: 'FIN101',
      academicYear: '2026',
      title: 'Missing External Link',
      file: null,
      videoUrl: '',
      videoSourceType: 'external_link',
      durationMinutes: '90',
    }) ?? '',
    /external link to the large video file/i
  );
});

test('normalizeCourseEntries, getSavedCoursesForProfile, and resourceMatchesSavedCourses personalize discovery', () => {
  const normalized = normalizeCourseEntries([
    { code: ' fin 101 ', title: 'Financial Accounting' },
    { code: 'FIN 101', title: 'Financial Accounting' },
    'cs110',
  ]);
  assert.deepEqual(normalized, [
    { code: 'FIN 101', title: 'Financial Accounting' },
    { code: 'CS110', title: 'CS110' },
  ]);

  const studentSaved = getSavedCoursesForProfile({
    role: 'student',
    enrolled_courses: [{ code: 'DAT-104', title: 'Intro to SQL' }],
    teachable_courses: [],
  });
  assert.deepEqual(studentSaved, [{ code: 'DAT-104', title: 'Intro to SQL' }]);

  const lecturerSaved = getSavedCoursesForProfile({
    role: 'lecturer',
    enrolled_courses: [],
    teachable_courses: [{ code: 'FIN-301', title: '3-Statement Financial Modeling' }],
  });
  assert.deepEqual(lecturerSaved, [{ code: 'FIN-301', title: '3-Statement Financial Modeling' }]);

  assert.equal(
    resourceMatchesSavedCourses(
      {
        course_code: 'DAT104',
        title: 'Relational Joins Lab',
        category: 'lecture_notes',
        extracted_text: 'SQL SELECT WHERE',
      },
      studentSaved
    ),
    true
  );

  assert.equal(
    resourceMatchesSavedCourses(
      {
        course_code: 'BIO-400',
        title: 'Molecular Genetics',
        category: 'lecture_notes',
        extracted_text: 'RNA transcription',
      },
      studentSaved
    ),
    false
  );
});

test('multi-file reward preview calculates separate files vs single bundle reward', () => {
  const separate = calculateContributionRewardPreview({
    fileCount: 3,
    uploadMode: 'separate',
  });
  assert.equal(separate.entriesCount, 3);
  assert.equal(separate.rewardDays, 6);
  assert.match(separate.summary, /3 separate files.*6 free days/i);

  const separateWithLink = calculateContributionRewardPreview({
    fileCount: 2,
    linkCount: 1,
    uploadMode: 'separate',
  });
  assert.equal(separateWithLink.entriesCount, 3);
  assert.equal(separateWithLink.rewardDays, 6);

  const bundle = calculateContributionRewardPreview({
    fileCount: 4,
    uploadMode: 'bundle',
  });
  assert.equal(bundle.entriesCount, 1);
  assert.equal(bundle.rewardDays, 2);
  assert.match(bundle.summary, /1 bundled entry.*2 free days/i);
});

test('deriveSeparateResourceTitle builds clean unique titles for separate files', () => {
  assert.equal(
    deriveSeparateResourceTitle('Lecture 1 Slides', 'Lecture_1_Slides.pdf', 'Lecture_1_Slides.pdf'),
    'Lecture 1 Slides'
  );
  assert.equal(
    deriveSeparateResourceTitle('Lecture 1 Slides', 'Lecture_2_Notes.docx', 'Lecture_1_Slides.pdf'),
    'Lecture 2 Notes'
  );
  assert.equal(
    deriveSeparateResourceTitle('EC201 Pack', 'Exam_2024.pdf', 'Lecture_1_Slides.pdf'),
    'EC201 Pack — Exam 2024'
  );
});

test('computeApprovalRewardDays is idempotent for separate rows and single-credit per bundle_id', () => {
  assert.equal(
    computeApprovalRewardDays({
      approval_status: 'pending',
      reward_granted: false,
      submitted_by_role: 'student',
      bundle_id: null,
    }),
    2
  );
  assert.equal(
    computeApprovalRewardDays({
      approval_status: 'approved',
      reward_granted: true,
      submitted_by_role: 'student',
      bundle_id: null,
    }),
    0
  );
  assert.equal(
    computeApprovalRewardDays(
      {
        approval_status: 'pending',
        reward_granted: false,
        submitted_by_role: 'student',
        bundle_id: 'bundle_abc',
      },
      { bundleAlreadyRewarded: true }
    ),
    0
  );
  assert.equal(
    computeApprovalRewardDays({
      approval_status: 'pending',
      reward_granted: false,
      submitted_by_role: 'lecturer',
      bundle_id: null,
    }),
    0
  );
});

test('groupResourcesByBundle groups rows sharing bundle_id and keeps separate rows individual', () => {
  const mk = (overrides: Partial<Resource>): Resource => ({
    id: 'r0',
    title: 'Sample',
    hub_type: 'file',
    category: 'past_paper',
    course_code: 'EC201',
    academic_year: 2026,
    media_url: 'https://example.com/file.pdf',
    thumbnail_url: null,
    duration_seconds: null,
    program_id: null,
    institution_id: null,
    created_at: '2026-12-23T00:00:00Z',
    ...overrides,
  });

  const bundleId = generateResourceBundleId();
  assert.match(bundleId, /^bundle_[A-Za-z0-9_-]+$/);

  const grouped = groupResourcesByBundle([
    mk({ id: 'r1', bundle_id: bundleId, upload_mode: 'bundle' }),
    mk({ id: 'r2', bundle_id: null, upload_mode: 'separate' }),
    mk({ id: 'r3', bundle_id: bundleId, upload_mode: 'bundle' }),
  ]);

  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].bundleId, bundleId);
  assert.equal(grouped[0].isGroupedBundle, true);
  assert.deepEqual(grouped[0].items.map((i) => i.id), ['r1', 'r3']);
  assert.equal(grouped[1].bundleId, null);
  assert.equal(grouped[1].isGroupedBundle, false);
  assert.deepEqual(grouped[1].items.map((i) => i.id), ['r2']);
});

test('isMultiFileBundleResource returns true only for upload_mode=bundle or file_count > 1', () => {
  assert.equal(isMultiFileBundleResource({ upload_mode: 'separate', file_count: 1 }), false);
  assert.equal(isMultiFileBundleResource({ upload_mode: 'separate', file_count: null }), false);
  assert.equal(isMultiFileBundleResource({ upload_mode: null, file_count: 1 }), false);
  assert.equal(isMultiFileBundleResource({ upload_mode: 'bundle', file_count: 1 }), true);
  assert.equal(isMultiFileBundleResource({ upload_mode: 'bundle', file_count: 3 }), true);
  assert.equal(isMultiFileBundleResource({ upload_mode: 'separate', file_count: 2 }), true);
});

test('expandSeparateResourceCards keeps bundles grouped and expands legacy separate multi-attachment rows', () => {
  const mk = (overrides: Partial<Resource>): Resource => ({
    id: 'r0',
    title: 'EC201 Past Papers',
    hub_type: 'file',
    category: 'past_paper',
    course_code: 'EC201',
    academic_year: 2026,
    media_url: 'https://example.com/a.pdf',
    thumbnail_url: null,
    duration_seconds: null,
    program_id: null,
    institution_id: null,
    created_at: '2026-12-23T00:00:00Z',
    ...overrides,
  });

  const bundleRow = mk({
    id: 'bundle-1',
    media_url: 'https://example.com/2023.pdf',
    upload_mode: 'bundle',
    bundle_id: 'bundle_123',
    file_count: 2,
    attachments_json: [
      { name: 'Exam_2023.pdf', url: 'https://example.com/2023.pdf', type: 'application/pdf', size_bytes: 100 },
      { name: 'Exam_2024.pdf', url: 'https://example.com/2024.pdf', type: 'application/pdf', size_bytes: 200 },
    ],
  });

  const legacySeparateRow = mk({
    id: 'sep-legacy',
    media_url: 'https://example.com/w1.pdf',
    upload_mode: 'separate',
    bundle_id: null,
    file_count: 1,
    attachments_json: [
      { name: 'Week_1.pdf', url: 'https://example.com/w1.pdf', type: 'application/pdf', size_bytes: 100 },
      { name: 'Week_2.pdf', url: 'https://example.com/w2.pdf', type: 'application/pdf', size_bytes: 150 },
    ],
  });

  const normalSingleRow = mk({
    id: 'sep-single',
    title: 'Week 3 Notes',
    media_url: 'https://example.com/w3.pdf',
    upload_mode: 'separate',
    bundle_id: null,
    file_count: 1,
    attachments_json: [
      { name: 'Week_3.pdf', url: 'https://example.com/w3.pdf', type: 'application/pdf', size_bytes: 120 },
    ],
  });

  const cards = expandSeparateResourceCards([bundleRow, legacySeparateRow, normalSingleRow]);
  assert.equal(cards.length, 4);

  assert.equal(cards[0].isBundle, true);
  assert.equal(cards[0].bundleFileCount, 2);
  assert.equal(cards[0].resource.id, 'bundle-1');

  assert.equal(cards[1].isBundle, false);
  assert.equal(cards[1].bundleFileCount, 1);
  assert.equal(cards[1].attachment?.url, 'https://example.com/w1.pdf');
  assert.equal(cards[1].resource.title, 'EC201 Past Papers — Week 1');
  assert.equal(cards[1].resource.file_count, 1);
  assert.equal(cards[1].resource.bundle_id, null);

  assert.equal(cards[2].isBundle, false);
  assert.equal(cards[2].bundleFileCount, 1);
  assert.equal(cards[2].attachment?.url, 'https://example.com/w2.pdf');
  assert.equal(cards[2].resource.title, 'EC201 Past Papers — Week 2');

  assert.equal(cards[3].isBundle, false);
  assert.equal(cards[3].bundleFileCount, 1);
  assert.equal(cards[3].resource.title, 'Week 3 Notes');
});


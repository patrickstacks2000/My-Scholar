import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CATALOG_25_SHORT_COURSES,
  enrichWithCatalogMetadata,
  getCatalogCourseById,
  gradeCatalogAssessment,
  stripAssessmentAnswerKeys,
} from './shortCourseCatalog25';
import {
  computeEnrollmentProgress,
  filterShortCourses,
  FINAL_EXAM_MAX_ATTEMPTS,
  FINAL_EXAM_PASS_MARK_PERCENT,
  FINAL_EXAM_POLICY_BADGE,
  normalizeShortCourseModules,
} from './shortCourses';

const EXPECTED_SPECS = [
  ['MCOO1', 'FIN-101', 'foundation', 2, 45, 3],
  ['MCOO2', 'COM-102', 'foundation', 2, 45, 3],
  ['MCOO3', 'AI-103', 'foundation', 2, 50, 3],
  ['MCOO4', 'DAT-104', 'foundation', 3, 60, 4],
  ['MCOO5', 'ACC-105', 'foundation', 3, 65, 4],
  ['MCOO6', 'DAT-201', 'intermediate', 3, 75, 4],
  ['MCOO7', 'OPS-202', 'intermediate', 3, 75, 4],
  ['MCOO8', 'OPS-203', 'intermediate', 3, 80, 4],
  ['MCOO9', 'MKT-204', 'intermediate', 3, 80, 4],
  ['MCOO10', 'RES-205', 'intermediate', 4, 90, 5],
  ['MCOO11', 'DAT-206', 'intermediate', 4, 95, 5],
  ['MCOO12', 'FIN-301', 'advanced', 4, 105, 5],
  ['MCOO13', 'POL-302', 'advanced', 4, 105, 5],
  ['MCOO14', 'HLT-303', 'advanced', 4, 115, 5],
  ['MCOO15', 'AGR-304', 'advanced', 4, 120, 5],
  ['MCOO16', 'SYS-601', 'foundation', 6, 100, 6],
  ['MCOO17', 'AI-602', 'foundation', 6, 115, 6],
  ['MCOO18', 'AGR-603', 'intermediate', 6, 125, 6],
  ['MCOO19', 'POL-604', 'intermediate', 6, 125, 6],
  ['MCOO20', 'DAT-605', 'intermediate', 6, 130, 6],
  ['MCOO21', 'ACC-606', 'intermediate', 6, 135, 6],
  ['MCOO22', 'FIN-607', 'advanced', 6, 140, 6],
  ['MCOO23', 'RES-608', 'advanced', 6, 145, 6],
  ['MCOO24', 'DAT-609', 'advanced', 6, 145, 6],
  ['MCOO25', 'HLT-610', 'advanced', 6, 149, 6],
] as const;

test('catalog contains all 25 courses matching uploaded PDF specs and strict ZMW guard', () => {
  assert.equal(CATALOG_25_SHORT_COURSES.length, 25);
  assert.equal(FINAL_EXAM_PASS_MARK_PERCENT, 75);
  assert.equal(FINAL_EXAM_MAX_ATTEMPTS, 1);
  assert.equal(FINAL_EXAM_POLICY_BADGE, 'Final Exam: 75% pass mark • 1 attempt only');

  const ids = new Set<string>();
  const tracks = new Set<string>();
  const slugs = new Set<string>();

  CATALOG_25_SHORT_COURSES.forEach((course, idx) => {
    const [courseNumber, trackCode, difficulty, weeks, price, moduleCount] = EXPECTED_SPECS[idx];
    assert.equal(course.course_number, courseNumber);
    assert.equal(course.track_code, trackCode);
    assert.equal(course.difficulty, difficulty);
    assert.equal(course.duration_weeks, weeks);
    assert.equal(course.price_zmw, price);
    assert.ok(course.price_zmw > 30 && course.price_zmw < 150, `${trackCode} price out of bounds`);
    assert.equal(course.final_exam_pass_percent, 75);
    assert.equal(course.final_exam_max_attempts, 1);

    assert.ok(!ids.has(course.id), `duplicate id ${course.id}`);
    assert.ok(!tracks.has(trackCode), `duplicate track ${trackCode}`);
    assert.ok(course.slug && !slugs.has(course.slug), `duplicate slug ${course.slug}`);
    ids.add(course.id);
    tracks.add(trackCode);
    slugs.add(course.slug!);

    const modules = normalizeShortCourseModules(course.modules_json);
    assert.equal(modules.length, moduleCount, `${trackCode} expected ${moduleCount} modules`);
    const minSlides = weeks >= 6 ? 15 : 12;
    modules.forEach((m) => {
      assert.ok(m.content.length >= 120, `${trackCode} ${m.title} content too short`);
      assert.ok(m.keyTakeaways.length >= 30, `${trackCode} ${m.title} missing takeaways`);
      assert.ok(
        Array.isArray(m.slides) && m.slides.length >= minSlides && m.slides.length <= 24,
        `${trackCode} ${m.title} expected >= ${minSlides} slides, got ${m.slides?.length ?? 0}`
      );
      assert.ok(
        Array.isArray(m.learningObjectives) && m.learningObjectives.length >= 3,
        `${trackCode} ${m.title} missing learningObjectives`
      );
      assert.ok(
        Array.isArray(m.prerequisites) && m.prerequisites.length >= 1,
        `${trackCode} ${m.title} missing prerequisites`
      );
      assert.ok(
        typeof m.worksheetOutline === 'string' && m.worksheetOutline.length >= 100,
        `${trackCode} ${m.title} missing worksheetOutline`
      );
      m.slides.forEach((slide, slideIdx) => {
        assert.ok(slide.title.trim().length >= 5, `${trackCode} ${m.title} slide ${slideIdx + 1} missing title`);
        assert.ok(slide.body.trim().length >= 40, `${trackCode} ${m.title} slide ${slideIdx + 1} body too short`);
        assert.ok(
          slide.speakerNotes.trim().length >= 25,
          `${trackCode} ${m.title} slide ${slideIdx + 1} missing speakerNotes`
        );
        assert.ok(
          Array.isArray(slide.keyPoints) && slide.keyPoints.length >= 2,
          `${trackCode} ${m.title} slide ${slideIdx + 1} missing keyPoints`
        );
      });
    });
  });
});

test('catalog contains zero unverified university names and zero dummy/placeholder copy', () => {
  const bannedPatterns = [
    /\bunza\b/i,
    /\bcbu\b/i,
    /\bmulungushi\b/i,
    /\bunilagos\b/i,
    /\bharvard\b/i,
    /\blorem ipsum\b/i,
    /\bplaceholder text\b/i,
    /\bdummy data\b/i,
    /\binsert content\b/i,
    /\bcoming soon\b/i,
    /\btodo\b/i,
    /\btbd\b/i,
  ];
  const serialized = JSON.stringify(CATALOG_25_SHORT_COURSES);
  for (const pattern of bannedPatterns) {
    assert.equal(pattern.test(serialized), false, `Found disallowed term matching ${pattern}`);
  }
});

test('all 25 courses have valid assessments, answer keys, and strict 1-attempt Final Exams', () => {
  for (const course of CATALOG_25_SHORT_COURSES) {
    const assessments = course.assessments_config ?? [];
    const finals = assessments.filter((a) => a.assessment_type === 'final_exam');
    assert.equal(finals.length, 1, `${course.track_code} must have exactly 1 Final Exam`);
    assert.equal(finals[0].pass_mark_percent, 75);
    assert.equal(finals[0].max_attempts, 1);

    for (const assess of assessments) {
      assert.ok(assess.questions.length >= 3, `${assess.id} must have >= 3 questions`);
      for (const q of assess.questions) {
        assert.ok(q.prompt.trim().length >= 10, `${q.id} prompt too short`);
        assert.ok(q.explanation.trim().length >= 10, `${q.id} explanation too short`);
        assert.ok(q.points > 0, `${q.id} points must be > 0`);
        if (q.question_type === 'true_false') {
          assert.equal(typeof q.correct_answer, 'boolean', `${q.id} tf answer must be boolean`);
          assert.equal(q.options.length, 2, `${q.id} tf must have 2 options`);
        } else {
          assert.ok(q.options.length === 4, `${q.id} mcq must have 4 options`);
          assert.ok(
            typeof q.correct_answer === 'number' &&
              Number.isInteger(q.correct_answer) &&
              q.correct_answer >= 0 &&
              q.correct_answer < q.options.length,
            `${q.id} mcq answer index out of bounds`
          );
        }
      }
    }
  }
});

test('stripAssessmentAnswerKeys omits correct_answer and explanation', () => {
  const course = getCatalogCourseById('FIN-101')!;
  const finalExam = course.assessments_config!.find((a) => a.assessment_type === 'final_exam')!;
  const sanitized = stripAssessmentAnswerKeys(finalExam);
  for (const q of sanitized.questions) {
    assert.equal('correct_answer' in q, false);
    assert.equal('explanation' in q, false);
  }
  assert.equal(sanitized.pass_mark_percent, 75);
  assert.equal(sanitized.max_attempts, 1);
});

test('gradeCatalogAssessment enforces exact 75% pass mark and certificate gating', () => {
  const course = getCatalogCourseById('FIN-101')!;
  const finalExam = course.assessments_config!.find((a) => a.assessment_type === 'final_exam')!;

  // Total points = 5*2 + 2*1 = 12. 9/12 = 75% PASS; 8/12 = 66.67% FAIL.
  const passAnswers: Record<string, number | boolean> = {};
  finalExam.questions.forEach((q, idx) => {
    if (idx < 4) passAnswers[q.id] = q.correct_answer; // 8 pts
    if (idx === 5) passAnswers[q.id] = q.correct_answer; // +1 pt = 9/12 (75%)
  });
  const passResult = gradeCatalogAssessment(finalExam, passAnswers);
  assert.equal(passResult.score_pct, 75);
  assert.equal(passResult.passed, true);
  assert.equal(passResult.certificate_eligible, true);

  const failAnswers: Record<string, number | boolean> = {};
  finalExam.questions.forEach((q, idx) => {
    if (idx < 4) failAnswers[q.id] = q.correct_answer; // 8/12 (66.67%)
  });
  const failResult = gradeCatalogAssessment(finalExam, failAnswers);
  assert.equal(failResult.passed, false);
  assert.equal(failResult.certificate_eligible, false);
});

test('filterShortCourses filters accurately by duration (2-4 weeks vs 6 weeks) and difficulty', () => {
  assert.equal(filterShortCourses(CATALOG_25_SHORT_COURSES, '', 'all', '2_4_weeks').length, 15);
  assert.equal(filterShortCourses(CATALOG_25_SHORT_COURSES, '', 'all', '6_weeks').length, 10);
  assert.equal(filterShortCourses(CATALOG_25_SHORT_COURSES, '', 'all', 'all', 'foundation').length, 7);
  assert.equal(filterShortCourses(CATALOG_25_SHORT_COURSES, '', 'all', 'all', 'intermediate').length, 10);
  assert.equal(filterShortCourses(CATALOG_25_SHORT_COURSES, '', 'all', 'all', 'advanced').length, 8);
  assert.equal(filterShortCourses(CATALOG_25_SHORT_COURSES, 'HLT-610', 'all', '6_weeks', 'advanced').length, 1);
});

test('computeEnrollmentProgress gates completion & certificate on final_exam_passed for catalog courses', () => {
  const course = getCatalogCourseById('FIN-101')!;
  const mods = normalizeShortCourseModules(course.modules_json);
  const notPassed = computeEnrollmentProgress(course, {
    id: 'enr-1',
    user_id: 'u-1',
    course_id: course.id,
    amount_paid_zmw: 45,
    completed_modules: mods.map((m) => m.id),
    completed_at: null,
    enrolled_at: '2026-12-19T00:00:00Z',
    final_exam_passed: false,
  });
  assert.equal(notPassed.percentComplete, 100);
  assert.equal(notPassed.isCompleted, false);
  assert.equal(notPassed.certificateEligible, false);

  const passed = computeEnrollmentProgress(course, {
    id: 'enr-1',
    user_id: 'u-1',
    course_id: course.id,
    amount_paid_zmw: 45,
    completed_modules: mods.map((m) => m.id),
    completed_at: '2026-12-19T01:00:00Z',
    enrolled_at: '2026-12-19T00:00:00Z',
    final_exam_passed: true,
    certificate_eligible: true,
  });
  assert.equal(passed.isCompleted, true);
  assert.equal(passed.certificateEligible, true);

  const enriched = enrichWithCatalogMetadata({
    id: course.id,
    title: course.title,
    summary: course.summary,
    category: course.category,
    instructor_type: 'kuzipa',
    instructor_display_name: 'Kuzipa AI Faculty',
    lecturer_id: null,
    price_zmw: 45,
    modules_json: course.modules_json,
  });
  assert.equal(enriched.track_code, 'FIN-101');
  assert.equal(enriched.duration_weeks, 2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectMarkdownExport,
  defaultServiceForDocType,
  filterApprovedGuides,
  formatBillingUnitLabel,
  formatOrcidOrProfileUrl,
  formatZmwRateLabel,
  getGuideServiceRate,
  isSafeExternalUrl,
  normalizeTemplateSections,
  parseCommaTags,
  parseDesignNotes,
  validateGuideApplicationForm,
  validateProjectForm,
  type LecturerGuideApplication,
} from './research';

test('isSafeExternalUrl accepts https URLs and ORCID IDs and blocks unsafe schemes', () => {
  assert.equal(isSafeExternalUrl('https://orcid.org/0000-0002-1825-0097'), true);
  assert.equal(isSafeExternalUrl('0000-0002-1825-0097'), true);
  assert.equal(isSafeExternalUrl(''), true);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(formatOrcidOrProfileUrl('0000-0002-1825-0097'), 'https://orcid.org/0000-0002-1825-0097');
  assert.equal(formatOrcidOrProfileUrl('javascript:alert(1)'), null);
});

test('parseCommaTags deduplicates and trims tags', () => {
  assert.deepEqual(parseCommaTags('Econometrics, Finance, Econometrics, , Policy'), [
    'Econometrics',
    'Finance',
    'Policy',
  ]);
});

test('normalizeTemplateSections handles object and string arrays cleanly', () => {
  const sections = normalizeTemplateSections([
    'Introduction',
    { section_key: 'ch2_lit', title: 'Literature Review', prompt: 'Compare 5 key papers' },
  ]);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].section_key, 'introduction');
  assert.equal(sections[1].section_key, 'ch2_lit');
  assert.ok(sections[1].starter_md?.includes('Compare 5 key papers'));
});

test('buildProjectMarkdownExport formats metadata, notes, and drafts', () => {
  const md = buildProjectMarkdownExport(
    {
      id: 'p1',
      student_id: 'u1',
      title: 'Mobile Banking in Lusaka',
      doc_type: 'dissertation',
      research_question: 'How does mobile money improve SME resilience?',
      methodology: 'mixed_methods',
      assistance_mode: 'hybrid',
      design_notes: { sampling: 'Stratified', instruments: 'Survey', ethics: 'IRB', analysis_plan: 'Regression' },
      guide_lecturer_id: null,
      selected_service: null,
      quoted_rate_zmw: null,
      status: 'active',
    },
    [
      {
        id: 'd1',
        project_id: 'p1',
        section_key: 'ch1_intro',
        title: 'Chapter 1: Introduction',
        content_md: 'Draft body here.',
        version: 2,
        generated_by: 'student',
      },
    ]
  );
  assert.ok(md.includes('# Mobile Banking in Lusaka'));
  assert.ok(md.includes('### Sampling'));
  assert.ok(md.includes('Draft body here.'));
});

test('filterApprovedGuides strictly excludes pending and rejected applications', () => {
  const guides: LecturerGuideApplication[] = [
    {
      id: 'g1',
      user_id: 'l1',
      full_name: 'Dr. Mwila',
      institution: 'UNZA',
      department: 'Economics',
      highest_degree: 'PhD',
      orcid_or_profile_url: null,
      expertise_areas: ['Macroeconomics'],
      methodologies: ['quantitative', 'mixed_methods'],
      max_mentees: 5,
      bio: 'Senior lecturer',
      dissertation_guidance_zmw: 1200,
      thesis_guidance_zmw: 1800,
      article_review_zmw: 0,
      methodology_design_zmw: 650,
      billing_unit: 'per_project',
      pricing_notes: 'Includes 2 review calls.',
      status: 'approved',
      reviewed_at: null,
    },
    {
      id: 'g2',
      user_id: 'l2',
      full_name: 'Pending Lecturer',
      institution: 'CBU',
      department: 'CS',
      highest_degree: 'MSc',
      orcid_or_profile_url: null,
      expertise_areas: ['Macroeconomics'],
      methodologies: ['quantitative'],
      max_mentees: 3,
      bio: null,
      dissertation_guidance_zmw: 500,
      thesis_guidance_zmw: 700,
      article_review_zmw: 300,
      methodology_design_zmw: 250,
      billing_unit: 'per_chapter',
      pricing_notes: null,
      status: 'pending',
      reviewed_at: null,
    },
  ];
  const filtered = filterApprovedGuides(guides, 'macro', 'quantitative');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'g1');
});

test('validators enforce required fields and safe inputs', () => {
  assert.ok(validateProjectForm({ title: 'Hi', docType: 'dissertation' }));
  assert.equal(validateProjectForm({ title: 'Valid Research Study', docType: 'thesis' }), null);
  assert.ok(
    validateGuideApplicationForm({
      fullName: 'Dr. Test',
      institution: 'UNZA',
      highestDegree: 'PhD',
      orcidOrProfileUrl: 'javascript:alert(1)',
      expertiseText: 'AI',
      methodologies: ['qualitative'],
      maxMentees: 5,
      dissertationGuidanceZmw: 1000,
      thesisGuidanceZmw: 1500,
      articleReviewZmw: 0,
      methodologyDesignZmw: 500,
      billingUnit: 'per_project',
    })
  );
  assert.ok(
    validateGuideApplicationForm({
      fullName: 'Dr. Test',
      institution: 'UNZA',
      highestDegree: 'PhD',
      orcidOrProfileUrl: '0000-0002-1825-0097',
      expertiseText: 'AI, Ethics',
      methodologies: ['qualitative'],
      maxMentees: 5,
      dissertationGuidanceZmw: -10,
      thesisGuidanceZmw: 1500,
      articleReviewZmw: 0,
      methodologyDesignZmw: 500,
      billingUnit: 'per_project',
    })
  );
  assert.ok(
    validateGuideApplicationForm({
      fullName: 'Dr. Test',
      institution: 'UNZA',
      highestDegree: 'PhD',
      orcidOrProfileUrl: '0000-0002-1825-0097',
      expertiseText: 'AI, Ethics',
      methodologies: ['qualitative'],
      maxMentees: 5,
      dissertationGuidanceZmw: '',
      thesisGuidanceZmw: 1500,
      articleReviewZmw: 0,
      methodologyDesignZmw: 500,
      billingUnit: 'per_project',
    })
  );
  assert.ok(
    validateGuideApplicationForm({
      fullName: 'Dr. Test',
      institution: 'UNZA',
      highestDegree: 'PhD',
      orcidOrProfileUrl: '0000-0002-1825-0097',
      expertiseText: 'AI, Ethics',
      methodologies: ['qualitative'],
      maxMentees: 5,
      dissertationGuidanceZmw: 0,
      thesisGuidanceZmw: 0,
      articleReviewZmw: 0,
      methodologyDesignZmw: 0,
      billingUnit: 'per_hour',
    })
  );
  assert.equal(
    validateGuideApplicationForm({
      fullName: 'Dr. Test',
      institution: 'UNZA',
      highestDegree: 'PhD',
      orcidOrProfileUrl: '0000-0002-1825-0097',
      expertiseText: 'AI, Ethics',
      methodologies: ['qualitative'],
      maxMentees: 5,
      dissertationGuidanceZmw: 0,
      thesisGuidanceZmw: 1200,
      articleReviewZmw: 450.5,
      methodologyDesignZmw: 0,
      billingUnit: 'per_chapter',
      pricingNotes: 'Optional notes.',
    }),
    null
  );
  assert.deepEqual(parseDesignNotes('{"sampling":"Random"}').sampling, 'Random');
});

test('guide service pricing helpers format free and paid ZMW rates accurately', () => {
  assert.equal(formatZmwRateLabel(0), '0 ZMW / free');
  assert.equal(formatZmwRateLabel(null), '0 ZMW / free');
  assert.equal(formatZmwRateLabel(750), '750 ZMW');
  assert.equal(formatZmwRateLabel(450.5), '450.50 ZMW');
  assert.equal(formatBillingUnitLabel('per_chapter'), 'per chapter');
  assert.equal(formatBillingUnitLabel('per_session'), 'per session');
  assert.equal(formatBillingUnitLabel('per_project'), 'per project');
  assert.equal(defaultServiceForDocType('thesis'), 'thesis_guidance');
  assert.equal(defaultServiceForDocType('article'), 'article_review');
  assert.equal(defaultServiceForDocType('dissertation'), 'dissertation_guidance');

  const rates = {
    dissertation_guidance_zmw: 1200,
    thesis_guidance_zmw: 1800,
    article_review_zmw: 0,
    methodology_design_zmw: 650,
  };
  assert.equal(getGuideServiceRate(rates, 'dissertation_guidance'), 1200);
  assert.equal(getGuideServiceRate(rates, 'article_review'), 0);
  assert.equal(getGuideServiceRate(rates, 'methodology_design'), 650);
});

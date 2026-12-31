import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KUZIPA_AI_MICRO_NOTICE,
  LEGAL_DOCUMENTS,
  OPERATOR_DETAILS,
  PRACTICE_EXAM_MARKING_DISCLAIMER,
  buildAccountDeletionMailtoUrl,
  getLegalDocument,
  parseLegalDocFromPathname,
} from './legalDocs';

test('parseLegalDocFromPathname maps all public legal routes cleanly', () => {
  assert.equal(parseLegalDocFromPathname('/privacy'), 'privacy');
  assert.equal(parseLegalDocFromPathname('/terms/'), 'terms');
  assert.equal(parseLegalDocFromPathname('/billing-refunds'), 'billing-and-refunds');
  assert.equal(parseLegalDocFromPathname('/copyright-takedown'), 'copyright');
  assert.equal(parseLegalDocFromPathname('/lecturer-terms'), 'lecturer-terms');
  assert.equal(parseLegalDocFromPathname('/delete-account'), 'delete-account');
  // Legacy paths keep resolving so old links and bookmarks still work
  assert.equal(parseLegalDocFromPathname('/billing-and-refunds'), 'billing-and-refunds');
  assert.equal(parseLegalDocFromPathname('/copyright'), 'copyright');
  assert.equal(parseLegalDocFromPathname('/dashboard'), null);
  assert.equal(parseLegalDocFromPathname('/'), null);
});

test('legal documents reflect operator details, ZMW 30/mo pricing, and clean prose without raw markdown', () => {
  assert.equal(LEGAL_DOCUMENTS.length, 6);
  assert.equal(OPERATOR_DETAILS.email, 'myscholarsupport@axiomtech.run.place');
  assert.equal(OPERATOR_DETAILS.phone, '+260975431580');

  for (const doc of LEGAL_DOCUMENTS) {
    assert.equal(doc.effectiveDate, 'December 18, 2026');
    const serialized = JSON.stringify(doc.sections);
    assert.equal(serialized.includes('**'), false, `${doc.id} must not contain raw **`);
    assert.equal(serialized.includes('###'), false, `${doc.id} must not contain raw ###`);
    assert.equal(serialized.includes('ZMW 25'), false, `${doc.id} must not reference legacy ZMW 25`);
    assert.equal(serialized.includes('ZMW 50'), false, `${doc.id} must not reference legacy ZMW 50`);
    assert.equal(serialized.includes('Tier 1'), false, `${doc.id} must not reference Tier 1`);
    assert.equal(serialized.includes('Tier 2'), false, `${doc.id} must not reference Tier 2`);
  }

  assert.ok(JSON.stringify(getLegalDocument('terms')).includes('ZMW 30'));
  assert.ok(JSON.stringify(getLegalDocument('billing-and-refunds')).includes('7 business days'));
  assert.ok(JSON.stringify(getLegalDocument('privacy')).includes('Data Protection Act No. 3 of 2021'));
  assert.ok(JSON.stringify(getLegalDocument('copyright')).includes('48 hours'));
  assert.ok(JSON.stringify(getLegalDocument('lecturer-terms')).includes('70%'));
  assert.ok(JSON.stringify(getLegalDocument('delete-account')).includes('myscholarsupport@axiomtech.run.place'));
  assert.ok(JSON.stringify(getLegalDocument('delete-account')).includes('retained'));
  assert.ok(JSON.stringify(getLegalDocument('billing-and-refunds')).includes('subscription:30d'));
  assert.ok(JSON.stringify(getLegalDocument('privacy')).includes('subscription:30d'));
});

test('AI disclaimers and deletion mailto helper format cleanly', () => {
  assert.ok(KUZIPA_AI_MICRO_NOTICE.includes('study support only'));
  assert.ok(PRACTICE_EXAM_MARKING_DISCLAIMER.includes('indicative learning aids'));

  const mailto = buildAccountDeletionMailtoUrl({
    userId: 'user-123',
    username: 'mwamba',
    email: 'mwamba@unza.zm',
    fullName: 'Mwamba Chanda',
  });
  assert.ok(mailto.startsWith('mailto:myscholarsupport@axiomtech.run.place?'));
  assert.ok(mailto.includes('mwamba'));
  assert.ok(mailto.includes('Data%20Protection%20Act'));
});

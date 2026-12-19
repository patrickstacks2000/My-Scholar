import test from 'node:test';
import assert from 'node:assert/strict';
import type { Resource } from './academic';
import {
  classifyAssignmentFile,
  extractSearchKeywords,
  extractSpeechRecognitionTranscript,
  formatFileSize,
  getKuzipaSystemInstruction,
  getTrialStatus,
  MAX_ASSIGNMENT_FILE_BYTES,
  mergeLiveTranscriptText,
  normalizeKuzipaMarkdownText,
  parseInlineMarkdownTokens,
  parseMarkdownBlocks,
  rankMatchingResources,
} from './kuzipa';

test('extractSearchKeywords strips stop words and short tokens', () => {
  const keywords = extractSearchKeywords('How do I solve EC201 IS-LM equilibrium questions?');
  assert.ok(keywords.includes('ec201'));
  assert.ok(keywords.includes('equilibrium'));
  assert.ok(!keywords.includes('how'));
});

test('rankMatchingResources ranks exact course_code and extracted_text matches highest', () => {
  const resources: Resource[] = [
    {
      id: 'r1',
      title: 'General Economics Overview',
      hub_type: 'file',
      category: 'lecture_note',
      course_code: 'EC101',
      academic_year: 2023,
      media_url: null,
      thumbnail_url: null,
      duration_seconds: null,
      extracted_text: 'Supply and demand curves.',
      program_id: 'p1',
      institution_id: 'i1',
      created_at: null,
    },
    {
      id: 'r2',
      title: 'Intermediate Macroeconomics Final Exam 2024',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'EC201',
      academic_year: 2024,
      media_url: 'https://example.com/ec201.pdf',
      thumbnail_url: null,
      duration_seconds: null,
      extracted_text: 'Derive the IS-LM equilibrium and calculate the fiscal multiplier.',
      program_id: 'p1',
      institution_id: 'i1',
      created_at: null,
    },
  ];

  const ranked = rankMatchingResources(
    resources,
    'Help me with EC201 IS-LM equilibrium multiplier'
  );
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].resource.id, 'r2');
  assert.ok(ranked[0].excerpt?.includes('IS-LM equilibrium'));
});

test('getKuzipaSystemInstruction differentiates Study Router vs Assignment Assistant', () => {
  const studyPrompt = getKuzipaSystemInstruction('study_router');
  assert.ok(studyPrompt.includes('study tutor on My Scholar'));
  assert.ok(studyPrompt.includes('NEUTRAL DOCUMENTS RULE'));
  assert.ok(studyPrompt.includes('past paper'));

  const assignPrompt = getKuzipaSystemInstruction('assignment_assistant');
  assert.ok(assignPrompt.includes('NEVER write a complete copy-paste essay'));
  assert.ok(assignPrompt.includes('NEUTRAL DOCUMENTS RULE'));
  assert.ok(assignPrompt.toLowerCase().includes('check-for-understanding'));
});

test('getTrialStatus calculates remaining trial days accurately', () => {
  const now = Date.parse('2026-11-24T12:00:00Z');
  const threeDaysLater = new Date(now + 3 * 86_400_000).toISOString();
  const oneDayAgo = new Date(now - 86_400_000).toISOString();

  assert.deepEqual(
    getTrialStatus({ subscription_tier: 'trial', trial_ends_at: threeDaysLater }, now),
    {
      isTrial: true,
      daysRemaining: 3,
      isExpired: false,
      label: 'Trial · 3 days remaining',
    }
  );

  assert.equal(
    getTrialStatus({ subscription_tier: 'trial', trial_ends_at: oneDayAgo }, now).isExpired,
    true
  );

  assert.equal(
    getTrialStatus({ subscription_tier: 'tier_2_pro', trial_ends_at: null }, now).isTrial,
    false
  );
});

test('classifyAssignmentFile enforces allowed types and 10 MB limit', () => {
  assert.deepEqual(
    classifyAssignmentFile({ name: 'diagram.png', type: 'image/png', size: 2048 }),
    { ok: true, kind: 'image', mimeType: 'image/png' }
  );
  assert.deepEqual(
    classifyAssignmentFile({ name: 'assignment.pdf', type: 'application/pdf', size: 1024 }),
    { ok: true, kind: 'pdf', mimeType: 'application/pdf' }
  );
  assert.deepEqual(
    classifyAssignmentFile({ name: 'notes.md', type: 'text/markdown', size: 512 }),
    { ok: true, kind: 'text', mimeType: 'text/markdown' }
  );
  assert.equal(
    classifyAssignmentFile({ name: 'script.exe', type: 'application/octet-stream', size: 100 }).ok,
    false
  );
  assert.equal(
    classifyAssignmentFile({
      name: 'huge.pdf',
      type: 'application/pdf',
      size: MAX_ASSIGNMENT_FILE_BYTES + 1,
    }).ok,
    false
  );
});

test('formatFileSize formats bytes cleanly', () => {
  assert.equal(formatFileSize(500), '500 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.00 MB');
});

test('getKuzipaSystemInstruction enables general-purpose answers without uploaded files', () => {
  const studyPrompt = getKuzipaSystemInstruction('study_router');
  assert.match(studyPrompt, /general-purpose/i);
  assert.match(studyPrompt, /zero study resources/i);
});

test('mergeLiveTranscriptText prevents overlapping and looping transcript chunks', () => {
  assert.equal(mergeLiveTranscriptText('Hello world', 'Hello world'), 'Hello world');
  assert.equal(mergeLiveTranscriptText('Explain GDP', 'Explain GDP in Zambia'), 'Explain GDP in Zambia');
  assert.equal(
    mergeLiveTranscriptText('the derivative of', 'derivative of x squared'),
    'the derivative of x squared'
  );
  assert.equal(mergeLiveTranscriptText('Step one:', 'divide both sides.'), 'Step one: divide both sides.');
});

test('extractSpeechRecognitionTranscript deduplicates cumulative browser speech segments', () => {
  const transcript = extractSpeechRecognitionTranscript({
    length: 3,
    0: { isFinal: false, 0: { transcript: 'what is' } },
    1: { isFinal: true, 0: { transcript: 'what is nominal GDP' } },
    2: { isFinal: true, 0: { transcript: 'what is nominal GDP' } },
  });
  assert.equal(transcript, 'what is nominal GDP');
});

test('getKuzipaSystemInstruction guides clean Markdown formatting and avoids deep ##### headings', () => {
  const studyPrompt = getKuzipaSystemInstruction('study_router');
  assert.match(studyPrompt, /## or ###/);
  assert.match(studyPrompt, /Avoid deep #####/);

  const assignPrompt = getKuzipaSystemInstruction('assignment_assistant');
  assert.match(assignPrompt, /## or ###/);
});

test('normalizeKuzipaMarkdownText and parseMarkdownBlocks strip ##### hashes and parse lists cleanly', () => {
  const raw = [
    '##### Key Economics Concepts',
    '#####Unspaced Heading ###',
    'Nominal GDP measures output at **current** prices, while `real GDP` adjusts for *inflation*.',
    '- **Fiscal Policy**: Government spending and taxation.',
    '- **Monetary Policy**: Interest rate decisions.',
    '1. Identify the base year.',
    '2. Compute `2 * 3` units carefully.',
    '```ts',
    'const gdp = price * quantity;',
    '```',
  ].join('\n');

  const normalized = normalizeKuzipaMarkdownText(raw);
  assert.equal(normalized.includes('#####'), false);

  const blocks = parseMarkdownBlocks(raw);
  assert.deepEqual(blocks[0], { type: 'heading', level: 3, text: 'Key Economics Concepts' });
  assert.deepEqual(blocks[1], { type: 'heading', level: 3, text: 'Unspaced Heading' });
  assert.equal(blocks[2].type, 'paragraph');
  assert.equal(blocks[3].type, 'unordered_list');
  assert.equal(blocks[4].type, 'ordered_list');
  assert.deepEqual(blocks[5], {
    type: 'code_block',
    language: 'ts',
    code: 'const gdp = price * quantity;',
  });
});

test('parseInlineMarkdownTokens parses bold, italic, code, safe links, and strips stray ** markers', () => {
  const tokens = parseInlineMarkdownTokens(
    '**Inflation** raises prices; **unclosed bold and `CPI` with [Bank of Zambia](https://www.boz.zm) and [bad](javascript:alert(1)) plus 2 * 3.'
  );
  assert.equal(tokens[0]?.type, 'bold');
  assert.equal(tokens[0]?.text, 'Inflation');
  assert.ok(tokens.some((t) => t.type === 'code' && t.text === 'CPI'));
  assert.ok(
    tokens.some((t) => t.type === 'link' && t.text === 'Bank of Zambia' && t.href === 'https://www.boz.zm/')
  );
  assert.ok(!tokens.some((t) => t.type === 'link' && t.text === 'bad'));
  assert.ok(tokens.some((t) => t.type === 'text' && t.text.includes('2 * 3')));
  assert.equal(
    tokens.some((t) => t.text.includes('**')),
    false
  );
});

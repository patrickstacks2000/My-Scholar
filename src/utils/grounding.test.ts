import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScopedGoogleSearchPrompt,
  extractGroundingSources,
  extractWebSearchQueries,
  isSafeHttpUrl,
} from './grounding';

test('isSafeHttpUrl validates http and https URLs only', () => {
  assert.equal(isSafeHttpUrl('https://scholar.google.com/paper'), true);
  assert.equal(isSafeHttpUrl('http://example.edu/notes.pdf'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,hi'), false);
  assert.equal(isSafeHttpUrl(''), false);
});

test('extractGroundingSources extracts deduplicated safe web sources', () => {
  const metadata = {
    groundingChunks: [
      { web: { uri: 'https://ocw.mit.edu/courses/macroeconomics', title: 'MIT OCW Macroeconomics' } },
      { web: { uri: 'https://ocw.mit.edu/courses/macroeconomics', title: 'Duplicate' } },
      { web: { uri: 'javascript:alert(1)', title: 'Unsafe' } },
      { web: { uri: 'https://khanacademy.org/economics-finance-domain' } },
    ],
    webSearchQueries: ['IS-LM model macroeconomics lecture notes', '  ', 'Keynesian cross'],
  };

  const sources = extractGroundingSources(metadata);
  assert.deepEqual(sources, [
    { title: 'MIT OCW Macroeconomics', url: 'https://ocw.mit.edu/courses/macroeconomics' },
    { title: 'khanacademy.org', url: 'https://khanacademy.org/economics-finance-domain' },
  ]);

  const queries = extractWebSearchQueries(metadata);
  assert.deepEqual(queries, ['IS-LM model macroeconomics lecture notes', 'Keynesian cross']);
});

test('buildScopedGoogleSearchPrompt tailors instructions for file_hub and video_hub', () => {
  const filePrompt = buildScopedGoogleSearchPrompt({
    query: 'thermodynamics second law',
    context: 'file_hub',
    courseCode: 'me310',
  });
  assert.match(filePrompt.systemInstruction, /File Hub/i);
  assert.match(filePrompt.userPrompt, /ME310/);

  const videoPrompt = buildScopedGoogleSearchPrompt({
    query: 'big o notation',
    context: 'video_hub',
  });
  assert.match(videoPrompt.systemInstruction, /Video Hub/i);
  assert.match(videoPrompt.userPrompt, /lecture videos/i);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateFallbackStudyTopics,
  parseTopicSuggestionsFromGroq,
  sanitizeTopicString,
} from './videoHubTopics';

test('sanitizeTopicString strips bullets and formatting', () => {
  assert.equal(sanitizeTopicString('1. **Supply & Demand**'), 'Supply & Demand');
  assert.equal(sanitizeTopicString('- Monetary Policy'), 'Monetary Policy');
  assert.equal(sanitizeTopicString(''), null);
});

test('sanitizeTopicString strictly rejects any strings containing URLs or video links', () => {
  assert.equal(sanitizeTopicString('https://www.youtube.com/watch?v=123'), null);
  assert.equal(sanitizeTopicString('youtube.com/video'), null);
  assert.equal(sanitizeTopicString('Watch at https://tiktok.com/@lecturer'), null);
  assert.equal(sanitizeTopicString('http://example.com/math'), null);
  assert.equal(sanitizeTopicString('Check www.facebook.com'), null);
});

test('parseTopicSuggestionsFromGroq parses comma and newline separated lists without URLs', () => {
  const raw = [
    '1. IS-LM Equilibrium',
    '2. Monetary Policy & MPR',
    '3. https://fake.url/video',
    '4. Fiscal Multiplier',
    '5. Inflation & Real GDP',
  ].join('\n');

  const topics = parseTopicSuggestionsFromGroq(raw);
  assert.equal(topics.length, 4);
  assert.deepEqual(topics, [
    'IS-LM Equilibrium',
    'Monetary Policy & MPR',
    'Fiscal Multiplier',
    'Inflation & Real GDP',
  ]);
  assert.ok(!topics.some((t) => t.includes('http')));
});

test('generateFallbackStudyTopics provides subject-relevant topics', () => {
  const econ = generateFallbackStudyTopics({ courseCode: 'EC201', query: 'Macroeconomics' });
  assert.ok(econ.some((t) => t.includes('IS-LM')));
  assert.ok(econ.some((t) => t.includes('Monetary Policy')));

  const cs = generateFallbackStudyTopics({ courseCode: 'CS110', query: 'Algorithms' });
  assert.ok(cs.some((t) => t.includes('Data Structures')));

  const law = generateFallbackStudyTopics({ courseCode: 'LAW200', query: 'Contract' });
  assert.ok(law.some((t) => t.includes('Contract')));
});

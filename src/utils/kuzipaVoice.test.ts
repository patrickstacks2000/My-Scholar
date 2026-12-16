import test from 'node:test';
import assert from 'node:assert/strict';
import { stripMarkdownForSpeech } from './kuzipaVoice';

test('stripMarkdownForSpeech removes markdown symbols and keeps readable spoken text', () => {
  const input = [
    '# Monetary Policy Summary',
    '**Key Point:** The *Bank of Zambia* sets `MPR` to guide rates.',
    '- First: Read [Past Paper EC201](https://example.com/ec201.pdf)',
    '1. Compare **IS-LM** curves.',
  ].join('\n');

  const spoken = stripMarkdownForSpeech(input);
  assert.equal(spoken.includes('#'), false);
  assert.equal(spoken.includes('*'), false);
  assert.equal(spoken.includes('`'), false);
  assert.equal(spoken.includes('https://'), false);
  assert.ok(spoken.includes('Monetary Policy Summary'));
  assert.ok(spoken.includes('Bank of Zambia sets MPR to guide rates.'));
  assert.ok(spoken.includes('Past Paper EC201'));
});

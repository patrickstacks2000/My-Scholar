import test from 'node:test';
import assert from 'node:assert/strict';
import { getPreviewPageContent } from './coursePreview';

test('preview text includes only pages up to the configured slide limit', () => {
  const content = '[Page 1]\nFirst slide\n\n[Page 3]\nThird slide\n\n[Page 2]\nSecond slide';
  assert.equal(getPreviewPageContent(content, 2), '[Page 1]\nFirst slide\n\n[Page 2]\nSecond slide');
  assert.equal(getPreviewPageContent(content, 0), '');
});

test('unpaginated lesson notes are clipped for preview', () => {
  const content = 'x'.repeat(2_500);
  assert.equal(getPreviewPageContent(content, 1).length, 2_000);
});

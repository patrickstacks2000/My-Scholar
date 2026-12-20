import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCatalogCourseById } from './shortCourseCatalog25';
import { normalizeShortCourseModules } from './shortCourses';
import { STARTER_SHORT_COURSES } from './starterSeed';
import {
  generateCourseWorkbookPdf,
  generateUnitWorkbookPdf,
  hasRealWorkbookContent,
  isWorkbookPdfSupported,
} from './workbookPdf';

test('workbookPdf exports valid binary PDF bytes for unit and complete catalog workbooks', () => {
  assert.equal(isWorkbookPdfSupported(), true);

  const course = getCatalogCourseById('FIN-101')!;
  const units = normalizeShortCourseModules(course.modules_json);
  assert.ok(units.length >= 6);
  assert.equal(hasRealWorkbookContent(units[0]), true);

  const unitDoc = generateUnitWorkbookPdf(course, units[0], 0, units.length);
  const unitBuffer = Buffer.from(unitDoc.output('arraybuffer'));
  assert.equal(unitBuffer.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(unitDoc.getNumberOfPages() >= 3, 'Unit workbook should include cover + multi-page slides + workspace');
  assert.ok(unitBuffer.length > 5000, 'Unit PDF should contain substantial formatted content');

  const fullDoc = generateCourseWorkbookPdf(course, units);
  const fullBuffer = Buffer.from(fullDoc.output('arraybuffer'));
  assert.equal(fullBuffer.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(fullDoc.getNumberOfPages() >= units.length + 1, 'Full workbook should span cover + all units');
  assert.ok(fullBuffer.length > unitBuffer.length, 'Full workbook PDF should be larger than single unit PDF');
});

test('workbookPdf exports valid PDF for starter short courses and rejects empty units', () => {
  const starter = STARTER_SHORT_COURSES[0];
  const units = normalizeShortCourseModules(starter.modules_json);
  const fullDoc = generateCourseWorkbookPdf(starter, units);
  const buf = Buffer.from(fullDoc.output('arraybuffer'));
  assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(fullDoc.getNumberOfPages() >= 7);

  assert.equal(hasRealWorkbookContent({ id: 'empty', title: 'Empty', content: '' }), false);
  assert.throws(() =>
    generateUnitWorkbookPdf(starter, { id: 'empty', title: 'Empty', content: '' }, 0, 1)
  );
});

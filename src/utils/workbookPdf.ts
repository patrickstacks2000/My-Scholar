import { jsPDF } from 'jspdf';
import {
  FINAL_EXAM_POLICY_BADGE,
  type ShortCourseModule,
  type ShortCourseSlide,
} from './shortCourses.ts';

export interface WorkbookCourseMeta {
  title: string;
  slug?: string;
  track_code?: string;
  difficulty?: string;
  duration_weeks?: number;
  category?: string | null;
  summary?: string | null;
  instructor_display_name?: string | null;
  assessment_plan?: string;
}

export interface WorkbookUnitInput {
  id: string;
  title: string;
  content?: string;
  summary?: string;
  keyTakeaways?: string;
  quizPrompt?: string;
  quizRubric?: string;
  week?: number;
  learningObjectives?: string[];
  prerequisites?: string[];
  slides?: ShortCourseSlide[];
  worksheetOutline?: string;
}

const PAGE_W = 210; // A4 portrait mm
const PAGE_H = 297;
const MARGIN_X = 16;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = 22;
const BOTTOM_Y = PAGE_H - 18;

const NAVY: [number, number, number] = [30, 58, 95]; // #1E3A5F
const EMERALD: [number, number, number] = [5, 150, 105]; // #059669
const EMERALD_BG: [number, number, number] = [236, 253, 245];
const AMBER: [number, number, number] = [146, 64, 14];
const AMBER_BG: [number, number, number] = [255, 251, 235];
const AMBER_BORDER: [number, number, number] = [252, 211, 77];
const SLATE_900: [number, number, number] = [15, 23, 42];
const SLATE_700: [number, number, number] = [51, 65, 85];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_50: [number, number, number] = [248, 250, 252];
const BLUE_BG: [number, number, number] = [239, 246, 255];
const BLUE_BORDER: [number, number, number] = [191, 219, 254];

/**
 * Standard PDF Helvetica uses WinAnsi encoding. Sanitize Unicode typography
 * so exported workbooks render cleanly without garbled glyphs.
 */
function sanitizePdfText(raw: string | undefined | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/\u00B7/g, '|')
    .replace(/\u2026/g, '...')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u00D7/g, 'x')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA1-\xFF]/g, '')
    .trim();
}

export function sanitizeFilenameSegment(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'short-course'
  );
}

export function isWorkbookPdfSupported(): boolean {
  return typeof jsPDF === 'function';
}

export function hasRealWorkbookContent(
  unit: WorkbookUnitInput | ShortCourseModule | null | undefined
): boolean {
  if (!unit) return false;
  if (Array.isArray(unit.slides) && unit.slides.length > 0) return true;
  if (typeof unit.content === 'string' && unit.content.trim().length > 20) return true;
  if (typeof unit.worksheetOutline === 'string' && unit.worksheetOutline.trim().length > 20) return true;
  return false;
}

class PdfCursor {
  doc: jsPDF;
  y: number;
  headerTitle: string;

  constructor(doc: jsPDF, headerTitle: string) {
    this.doc = doc;
    this.y = TOP_Y;
    this.headerTitle = sanitizePdfText(headerTitle);
  }

  ensureSpace(neededHeight: number) {
    if (this.y + neededHeight > BOTTOM_Y) {
      this.doc.addPage();
      this.y = TOP_Y;
    }
  }

  addGap(mm: number) {
    this.y += mm;
  }

  writeWrapped(
    text: string,
    opts: {
      x?: number;
      width?: number;
      fontSize?: number;
      style?: 'normal' | 'bold' | 'italic';
      color?: [number, number, number];
      lineHeight?: number;
    } = {}
  ) {
    const clean = sanitizePdfText(text);
    if (!clean) return;
    const x = opts.x ?? MARGIN_X;
    const width = opts.width ?? CONTENT_W;
    const fontSize = opts.fontSize ?? 9.5;
    const lineHeight = opts.lineHeight ?? fontSize * 0.46;
    this.doc.setFont('helvetica', opts.style ?? 'normal');
    this.doc.setFontSize(fontSize);
    this.doc.setTextColor(...(opts.color ?? SLATE_700));
    const lines: string[] = this.doc.splitTextToSize(clean, width);
    for (const line of lines) {
      this.ensureSpace(lineHeight + 1);
      this.doc.text(line, x, this.y);
      this.y += lineHeight;
    }
  }

  drawRuledLines(title: string, lineCount: number) {
    this.ensureSpace(16 + Math.min(lineCount, 4) * 7);
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(9);
    this.doc.setTextColor(...NAVY);
    this.doc.text(sanitizePdfText(title), MARGIN_X, this.y);
    this.y += 5;
    this.doc.setDrawColor(...SLATE_200);
    this.doc.setLineWidth(0.3);
    for (let i = 0; i < lineCount; i++) {
      this.ensureSpace(8);
      this.doc.line(MARGIN_X, this.y + 4, MARGIN_X + CONTENT_W, this.y + 4);
      this.y += 7.2;
    }
    this.addGap(3);
  }

  drawComparisonTable(headers: string[], rows: string[][], caption?: string) {
    const colCount = Math.max(1, headers.length);
    const colW = CONTENT_W / colCount;
    const padX = 2.5;
    const lineH = 3.8;

    this.ensureSpace(20);
    if (caption) {
      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(8.5);
      this.doc.setTextColor(...NAVY);
      this.doc.text(sanitizePdfText(caption), MARGIN_X, this.y);
      this.y += 4.5;
    }

    // Header row
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(8);
    const headerLines = headers.map((h) =>
      this.doc.splitTextToSize(sanitizePdfText(h), colW - padX * 2) as string[]
    );
    const headerH = Math.max(...headerLines.map((l) => l.length), 1) * lineH + 4;
    this.ensureSpace(headerH + 4);
    this.doc.setFillColor(...NAVY);
    this.doc.rect(MARGIN_X, this.y, CONTENT_W, headerH, 'F');
    this.doc.setTextColor(255, 255, 255);
    headers.forEach((_, cIdx) => {
      const lines = headerLines[cIdx];
      lines.forEach((line, lIdx) => {
        this.doc.text(line, MARGIN_X + cIdx * colW + padX, this.y + 4.2 + lIdx * lineH);
      });
    });
    this.y += headerH;

    // Body rows
    this.doc.setFont('helvetica', 'normal');
    this.doc.setFontSize(7.8);
    rows.forEach((row, rIdx) => {
      const cellLines = headers.map((_, cIdx) =>
        this.doc.splitTextToSize(sanitizePdfText(row[cIdx] ?? ''), colW - padX * 2) as string[]
      );
      const rowH = Math.max(...cellLines.map((l) => l.length), 1) * lineH + 3.6;
      if (this.y + rowH > BOTTOM_Y) {
        this.doc.addPage();
        this.y = TOP_Y;
      }
      if (rIdx % 2 === 1) {
        this.doc.setFillColor(...SLATE_50);
        this.doc.rect(MARGIN_X, this.y, CONTENT_W, rowH, 'F');
      }
      this.doc.setDrawColor(...SLATE_200);
      this.doc.setLineWidth(0.2);
      this.doc.rect(MARGIN_X, this.y, CONTENT_W, rowH, 'S');
      this.doc.setTextColor(...SLATE_700);
      headers.forEach((_, cIdx) => {
        const x = MARGIN_X + cIdx * colW;
        if (cIdx > 0) {
          this.doc.line(x, this.y, x, this.y + rowH);
        }
        cellLines[cIdx].forEach((line, lIdx) => {
          this.doc.text(line, x + padX, this.y + 3.9 + lIdx * lineH);
        });
      });
      this.y += rowH;
    });
    this.addGap(4);
  }
}

function drawCoverPage(
  doc: jsPDF,
  course: WorkbookCourseMeta,
  units: WorkbookUnitInput[],
  subtitle: string
) {
  const totalSlides = units.reduce((acc, u) => acc + (u.slides?.length ?? 0), 0);

  // Top navy banner
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, PAGE_W, 82, 'F');
  doc.setFillColor(...EMERALD);
  doc.rect(0, 82, PAGE_W, 4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(167, 243, 208); // emerald-200
  const trackLabel = sanitizePdfText(
    [course.track_code, course.category, 'STUDY WORKBOOK'].filter(Boolean).join('  |  ')
  );
  doc.text(trackLabel.toUpperCase(), MARGIN_X, 26);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(255, 255, 255);
  const titleLines: string[] = doc.splitTextToSize(sanitizePdfText(course.title), CONTENT_W);
  doc.text(titleLines.slice(0, 3), MARGIN_X, 40);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(226, 232, 240);
  doc.text(sanitizePdfText(subtitle), MARGIN_X, 40 + titleLines.slice(0, 3).length * 9 + 4);

  // Metadata cards row
  const cardY = 98;
  const metaItems: Array<[string, string]> = [
    ['UNITS', String(units.length)],
    ['SLIDES', String(totalSlides || units.length)],
    ['DURATION', course.duration_weeks ? `${course.duration_weeks} Weeks` : 'Self-Paced'],
    ['LEVEL', course.difficulty ? course.difficulty.toUpperCase() : 'UNIVERSITY'],
  ];
  const cardW = (CONTENT_W - 9) / 4;
  metaItems.forEach(([label, val], idx) => {
    const cx = MARGIN_X + idx * (cardW + 3);
    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.3);
    doc.roundedRect(cx, cardY, cardW, 20, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(label, cx + 4, cardY + 7);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...NAVY);
    doc.text(sanitizePdfText(val), cx + 4, cardY + 15);
  });

  // Summary block
  let y = 132;
  if (course.summary) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...NAVY);
    doc.text('Course Overview', MARGIN_X, y);
    y += 5.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...SLATE_700);
    const sumLines: string[] = doc.splitTextToSize(sanitizePdfText(course.summary), CONTENT_W);
    doc.text(sumLines.slice(0, 6), MARGIN_X, y);
    y += sumLines.slice(0, 6).length * 4.5 + 6;
  }

  // Policy box
  doc.setFillColor(...AMBER_BG);
  doc.setDrawColor(...AMBER_BORDER);
  doc.setLineWidth(0.4);
  doc.roundedRect(MARGIN_X, y, CONTENT_W, 22, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...AMBER);
  doc.text(sanitizePdfText(FINAL_EXAM_POLICY_BADGE), MARGIN_X + 5, y + 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  const policyText = course.assessment_plan
    ? sanitizePdfText(course.assessment_plan)
    : 'Practice quizzes are retakable. Certificates unlock only after passing the 1-attempt Final Exam at 75% or above.';
  const pLines: string[] = doc.splitTextToSize(policyText, CONTENT_W - 10);
  doc.text(pLines.slice(0, 2), MARGIN_X + 5, y + 14);
  y += 30;

  // Table of Contents / Unit Outline
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...NAVY);
  doc.text('Workbook Unit Contents', MARGIN_X, y);
  y += 5;
  doc.setDrawColor(...EMERALD);
  doc.setLineWidth(0.6);
  doc.line(MARGIN_X, y, MARGIN_X + 42, y);
  y += 6;

  units.forEach((unit, idx) => {
    if (y > PAGE_H - 30) return;
    const slideCount = unit.slides?.length ?? 0;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(...SLATE_900);
    const label = sanitizePdfText(
      `Unit ${idx + 1}: ${unit.title}${unit.week ? ` (Week ${unit.week})` : ''}`
    );
    doc.text(label.slice(0, 82), MARGIN_X, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...SLATE_500);
    doc.text(
      slideCount > 0 ? `${slideCount} slides` : 'Lesson notes',
      MARGIN_X + CONTENT_W,
      y,
      { align: 'right' }
    );
    y += 6;
  });

  // Footer instructor note
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...SLATE_500);
  doc.text(
    sanitizePdfText(
      `Instructor: ${course.instructor_display_name || 'Faculty Lead'}  |  My Scholar Structured Course Workbook`
    ),
    MARGIN_X,
    PAGE_H - 12
  );
}

function renderUnit(cursor: PdfCursor, unit: WorkbookUnitInput, unitIndex: number, totalUnits: number) {
  const { doc } = cursor;
  doc.addPage();
  cursor.y = TOP_Y;

  // Unit Header Band
  doc.setFillColor(...NAVY);
  doc.roundedRect(MARGIN_X, cursor.y - 5, CONTENT_W, 18, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(167, 243, 208);
  const unitTag = sanitizePdfText(
    `UNIT ${unitIndex + 1} OF ${totalUnits}${unit.week ? `  |  WEEK ${unit.week}` : ''}${unit.slides?.length ? `  |  ${unit.slides.length} SLIDES` : ''}`
  );
  doc.text(unitTag, MARGIN_X + 4, cursor.y + 0.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(255, 255, 255);
  const uTitle = sanitizePdfText(unit.title);
  doc.text(uTitle.slice(0, 72), MARGIN_X + 4, cursor.y + 8.5);
  cursor.y += 20;

  // Objectives & Prerequisites
  if (unit.learningObjectives && unit.learningObjectives.length > 0) {
    cursor.ensureSpace(22);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...EMERALD);
    doc.text('Learning Objectives', MARGIN_X, cursor.y);
    cursor.y += 4.5;
    unit.learningObjectives.forEach((obj, i) => {
      cursor.writeWrapped(`${i + 1}. ${obj}`, { x: MARGIN_X + 2, width: CONTENT_W - 2, fontSize: 8.8 });
    });
    cursor.addGap(3);
  }

  if (unit.prerequisites && unit.prerequisites.length > 0) {
    cursor.ensureSpace(14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...SLATE_900);
    doc.text('Prerequisites', MARGIN_X, cursor.y);
    cursor.y += 4.2;
    unit.prerequisites.forEach((pre) => {
      cursor.writeWrapped(`- ${pre}`, { x: MARGIN_X + 2, width: CONTENT_W - 2, fontSize: 8.5, color: SLATE_500 });
    });
    cursor.addGap(4);
  }

  const slides = unit.slides ?? [];
  if (slides.length > 0) {
    slides.forEach((slide, sIdx) => {
      cursor.ensureSpace(32);

      // Slide header strip
      doc.setFillColor(...SLATE_50);
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.25);
      doc.rect(MARGIN_X, cursor.y - 3.5, CONTENT_W, 9, 'FD');
      doc.setFillColor(...EMERALD);
      doc.rect(MARGIN_X, cursor.y - 3.5, 2.2, 9, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...NAVY);
      doc.text(
        sanitizePdfText(`Slide ${sIdx + 1}: ${slide.title}`).slice(0, 88),
        MARGIN_X + 5,
        cursor.y + 2.5
      );
      cursor.y += 10;

      // Teaching Body
      cursor.writeWrapped(slide.body, { fontSize: 9, color: SLATE_700, lineHeight: 4.3 });
      cursor.addGap(2.5);

      // Key points
      if (slide.keyPoints && slide.keyPoints.length > 0) {
        cursor.ensureSpace(12);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(...SLATE_900);
        doc.text('Key Points:', MARGIN_X + 1, cursor.y);
        cursor.y += 4;
        slide.keyPoints.forEach((kp) => {
          cursor.writeWrapped(`- ${kp}`, {
            x: MARGIN_X + 3,
            width: CONTENT_W - 3,
            fontSize: 8.4,
            color: SLATE_700,
            lineHeight: 3.9,
          });
        });
        cursor.addGap(2.5);
      }

      // Common Pitfalls
      if (slide.commonPitfalls && slide.commonPitfalls.length > 0) {
        cursor.ensureSpace(12);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(...AMBER);
        doc.text('Common Pitfalls to Avoid:', MARGIN_X + 1, cursor.y);
        cursor.y += 4;
        slide.commonPitfalls.forEach((pitfall) => {
          cursor.writeWrapped(`! ${pitfall}`, {
            x: MARGIN_X + 3,
            width: CONTENT_W - 3,
            fontSize: 8.2,
            color: AMBER,
            lineHeight: 3.8,
          });
        });
        cursor.addGap(2.5);
      }

      // Structured Block: Worked Example
      if (slide.workedExample) {
        const we = slide.workedExample;
        cursor.ensureSpace(24);
        const boxStartY = cursor.y;
        doc.setFillColor(...BLUE_BG);
        doc.setDrawColor(...BLUE_BORDER);
        doc.setLineWidth(0.3);
        // Reserve header
        cursor.y += 4.5;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...NAVY);
        doc.text(sanitizePdfText(`Worked Example: ${we.title}`), MARGIN_X + 3, cursor.y);
        cursor.y += 4.5;
        if (we.problem) {
          cursor.writeWrapped(`Scenario: ${we.problem}`, {
            x: MARGIN_X + 3,
            width: CONTENT_W - 6,
            fontSize: 8.3,
            color: SLATE_900,
            lineHeight: 3.8,
          });
        }
        we.steps.forEach((step, stIdx) => {
          cursor.writeWrapped(`${stIdx + 1}) ${step}`, {
            x: MARGIN_X + 5,
            width: CONTENT_W - 8,
            fontSize: 8.1,
            color: SLATE_700,
            lineHeight: 3.7,
          });
        });
        if (we.solution) {
          cursor.writeWrapped(`Result: ${we.solution}`, {
            x: MARGIN_X + 3,
            width: CONTENT_W - 6,
            fontSize: 8.3,
            style: 'bold',
            color: NAVY,
            lineHeight: 3.8,
          });
        }
        const boxH = Math.max(8, cursor.y - boxStartY + 1);
        if (boxStartY + boxH <= BOTTOM_Y && boxStartY >= TOP_Y) {
          doc.setDrawColor(...BLUE_BORDER);
          doc.rect(MARGIN_X, boxStartY - 1, CONTENT_W, boxH, 'S');
        }
        cursor.addGap(3.5);
      }

      // Structured Block: Comparison Table
      if (slide.comparisonTable) {
        cursor.drawComparisonTable(
          slide.comparisonTable.headers,
          slide.comparisonTable.rows,
          slide.comparisonTable.caption
        );
      }

      // Structured Block: Checklist with printable checkbox squares
      if (slide.checklist && slide.checklist.length > 0) {
        cursor.ensureSpace(14);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...EMERALD);
        doc.text('Action & Verification Checklist', MARGIN_X + 1, cursor.y);
        cursor.y += 4.5;
        slide.checklist.forEach((item) => {
          cursor.ensureSpace(6);
          doc.setDrawColor(...EMERALD);
          doc.setFillColor(...EMERALD_BG);
          doc.setLineWidth(0.3);
          doc.rect(MARGIN_X + 2, cursor.y - 3, 3.2, 3.2, 'FD');
          cursor.writeWrapped(item, {
            x: MARGIN_X + 7.5,
            width: CONTENT_W - 7.5,
            fontSize: 8.3,
            color: SLATE_700,
            lineHeight: 3.9,
          });
          cursor.addGap(0.8);
        });
        cursor.addGap(2.5);
      }

      // Structured Block: Practice Prompt
      if (slide.practicePrompt) {
        cursor.ensureSpace(18);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...AMBER);
        doc.text('Practice Prompt & Self-Check', MARGIN_X + 1, cursor.y);
        cursor.y += 4.3;
        cursor.writeWrapped(slide.practicePrompt.prompt, {
          x: MARGIN_X + 2,
          width: CONTENT_W - 4,
          fontSize: 8.5,
          style: 'bold',
          color: SLATE_900,
          lineHeight: 3.9,
        });
        if (slide.practicePrompt.hint) {
          cursor.writeWrapped(`Hint: ${slide.practicePrompt.hint}`, {
            x: MARGIN_X + 2,
            width: CONTENT_W - 4,
            fontSize: 8,
            style: 'italic',
            color: SLATE_500,
            lineHeight: 3.6,
          });
        }
        if (slide.practicePrompt.rubric) {
          cursor.writeWrapped(`Rubric: ${slide.practicePrompt.rubric}`, {
            x: MARGIN_X + 2,
            width: CONTENT_W - 4,
            fontSize: 8,
            color: SLATE_700,
            lineHeight: 3.6,
          });
        }
        cursor.addGap(2.5);
      }

      // Lecturer / Speaker Notes
      if (slide.speakerNotes) {
        cursor.writeWrapped(`Lecturer Notes: ${slide.speakerNotes}`, {
          x: MARGIN_X + 2,
          width: CONTENT_W - 4,
          fontSize: 7.8,
          style: 'italic',
          color: SLATE_500,
          lineHeight: 3.5,
        });
        cursor.addGap(2);
      }

      cursor.addGap(3.5);
    });
  } else {
    // Fallback to module prose if a legacy lecturer unit has no slides
    cursor.writeWrapped(unit.content || unit.summary || unit.worksheetOutline || '', {
      fontSize: 9.2,
      color: SLATE_700,
    });
    cursor.addGap(4);
  }

  // Unit Exercise & Lined Answer / Reflection Spaces
  if (unit.quizPrompt) {
    cursor.ensureSpace(18);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...NAVY);
    doc.text('Unit Exercise Prompt', MARGIN_X, cursor.y);
    cursor.y += 4.8;
    cursor.writeWrapped(unit.quizPrompt, { fontSize: 9, color: SLATE_900 });
    if (unit.quizRubric) {
      cursor.writeWrapped(`Self-Assessment Rubric: ${unit.quizRubric}`, {
        fontSize: 8.2,
        style: 'italic',
        color: SLATE_500,
      });
    }
    cursor.addGap(3);
  }

  cursor.drawRuledLines('Your Exercise Answer Workspace', 7);
  cursor.drawRuledLines('Key Takeaways & Personal Reflection Notes', 5);
}

function applyHeadersAndFooters(doc: jsPDF, headerTitle: string) {
  const totalPages = doc.getNumberOfPages();
  const safeHeader = sanitizePdfText(headerTitle).slice(0, 72);
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (p === 1) continue; // Keep cover page clean
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(safeHeader, MARGIN_X, 11);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X, 13, MARGIN_X + CONTENT_W, 13);

    doc.line(MARGIN_X, PAGE_H - 12, MARGIN_X + CONTENT_W, PAGE_H - 12);
    doc.text('My Scholar Study Workbook  |  Academic Course Edition', MARGIN_X, PAGE_H - 8);
    doc.text(`Page ${p} of ${totalPages}`, MARGIN_X + CONTENT_W, PAGE_H - 8, { align: 'right' });
  }
}

export function generateUnitWorkbookPdf(
  course: WorkbookCourseMeta,
  unit: WorkbookUnitInput,
  unitIndex: number,
  totalUnits: number
): jsPDF {
  if (!hasRealWorkbookContent(unit)) {
    throw new Error('This unit does not yet have workbook content to export.');
  }
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const headerTitle = `${course.track_code || course.title} - Unit ${unitIndex + 1}: ${unit.title}`;
  drawCoverPage(
    doc,
    course,
    [unit],
    `Unit ${unitIndex + 1} of ${totalUnits}: ${unit.title}`
  );
  const cursor = new PdfCursor(doc, headerTitle);
  renderUnit(cursor, unit, unitIndex, totalUnits);
  applyHeadersAndFooters(doc, headerTitle);
  return doc;
}

export function generateCourseWorkbookPdf(
  course: WorkbookCourseMeta,
  units: WorkbookUnitInput[]
): jsPDF {
  const usableUnits = units.filter((u) => hasRealWorkbookContent(u));
  if (usableUnits.length === 0) {
    throw new Error('This course does not yet have workbook content to export.');
  }
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const headerTitle = `${course.track_code ? `${course.track_code} - ` : ''}${course.title} Workbook`;
  drawCoverPage(
    doc,
    course,
    usableUnits,
    `Complete Multi-Unit Course Workbook (${usableUnits.length} Units)`
  );
  const cursor = new PdfCursor(doc, headerTitle);
  usableUnits.forEach((unit, idx) => {
    renderUnit(cursor, unit, idx, usableUnits.length);
  });
  applyHeadersAndFooters(doc, headerTitle);
  return doc;
}

export function downloadUnitWorkbookPdf(
  course: WorkbookCourseMeta,
  unit: WorkbookUnitInput,
  unitIndex: number,
  totalUnits: number
): void {
  const doc = generateUnitWorkbookPdf(course, unit, unitIndex, totalUnits);
  const prefix = sanitizeFilenameSegment(course.track_code || course.slug || course.title);
  doc.save(`${prefix}-unit-${unitIndex + 1}-workbook.pdf`);
}

export function downloadCourseWorkbookPdf(
  course: WorkbookCourseMeta,
  units: WorkbookUnitInput[]
): void {
  const doc = generateCourseWorkbookPdf(course, units);
  const prefix = sanitizeFilenameSegment(course.track_code || course.slug || course.title);
  doc.save(`${prefix}-complete-workbook.pdf`);
}

export function generateUnitWorkbookPdfBytes(
  course: WorkbookCourseMeta,
  unit: WorkbookUnitInput,
  unitIndex: number,
  totalUnits: number
): { bytes: Uint8Array; filename: string } {
  const doc = generateUnitWorkbookPdf(course, unit, unitIndex, totalUnits);
  const prefix = sanitizeFilenameSegment(course.track_code || course.slug || course.title);
  return {
    bytes: new Uint8Array(doc.output('arraybuffer')),
    filename: `${prefix}-unit-${unitIndex + 1}-workbook.pdf`,
  };
}

export function generateCourseWorkbookPdfBytes(
  course: WorkbookCourseMeta,
  units: WorkbookUnitInput[]
): { bytes: Uint8Array; filename: string } {
  const doc = generateCourseWorkbookPdf(course, units);
  const prefix = sanitizeFilenameSegment(course.track_code || course.slug || course.title);
  return {
    bytes: new Uint8Array(doc.output('arraybuffer')),
    filename: `${prefix}-complete-workbook.pdf`,
  };
}

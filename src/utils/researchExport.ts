import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  normalizeSlugKey,
  parseDesignNotes,
  type ResearchDraft,
  type ResearchProject,
} from './research';

export interface ResearchTextStats {
  words: number;
  characters: number;
  readingMinutes: number;
}

export function computeResearchTextStats(text: string): ResearchTextStats {
  const cleaned = String(text || '').trim();
  if (!cleaned) return { words: 0, characters: 0, readingMinutes: 0 };
  const words = cleaned.split(/\s+/).filter(Boolean).length;
  const readingMinutes = Math.max(1, Math.ceil(words / 200));
  return { words, characters: cleaned.length, readingMinutes };
}

function triggerFileSave(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseSimpleTablesFromDraft(content: string): string[][][] {
  const lines = String(content || '').split(/\r?\n/);
  const tables: string[][][] = [];
  let current: string[][] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('|') && line.endsWith('|') && line.length > 2) {
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      const isSeparator = cells.every((c) => /^:?-{2,}:?$/.test(c));
      if (!isSeparator) {
        current.push(cells);
      }
    } else if (current.length > 0) {
      if (current.length >= 2) tables.push(current);
      current = [];
    }
  }
  if (current.length >= 2) tables.push(current);
  return tables;
}

/**
 * Returns true only when at least one draft contains a structured table, matrix,
 * variables grid, or budget table suitable for Excel (.xlsx) export.
 */
export function hasResearchTables(drafts: ResearchDraft[]): boolean {
  for (const draft of drafts) {
    const tables = parseSimpleTablesFromDraft(draft.content_md || '');
    if (tables.length > 0) return true;
  }
  return false;
}

export function countResearchTables(drafts: ResearchDraft[]): number {
  let count = 0;
  for (const draft of drafts) {
    count += parseSimpleTablesFromDraft(draft.content_md || '').length;
  }
  return count;
}

function stripFormattingMarkers(line: string): string {
  return line
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/, '')
    .trim();
}

const ACADEMIC_FONT = 'Arial';
const BODY_SIZE_HALF_PTS = 24; // 12pt in DOCX half-points
const LINE_SPACING_1_5 = 360; // 1.5x line spacing in DOCX (240 = single)

type ParsedBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'numbered'; label: string; text: string }
  | { kind: 'callout'; label: string; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'table'; rows: string[][] };

function classifyCallout(text: string): { label: string; text: string } | null {
  const match = text.match(
    /^\*{0,2}(Methodology Note|Research Objective|Specific Objectives?|General Objective|Research Question|Citation|References?|Ethical Consideration|Ethics Note|Note|Tip)\*{0,2}\s*:\s*(.+)$/i
  );
  if (!match) return null;
  return {
    label: match[1].trim(),
    text: stripFormattingMarkers(match[2]),
  };
}

function parseDraftBlocks(content: string): ParsedBlock[] {
  const lines = String(content || '').split(/\r?\n/);
  const blocks: ParsedBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Pipe table block
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
      const rows: string[][] = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        if (!(t.startsWith('|') && t.endsWith('|') && t.length > 2)) break;
        const cells = t
          .slice(1, -1)
          .split('|')
          .map((c) => stripFormattingMarkers(c));
        const isSep = cells.every((c) => /^:?-{2,}:?$/.test(c));
        if (!isSep) rows.push(cells);
        i += 1;
      }
      if (rows.length >= 1) {
        blocks.push({ kind: 'table', rows });
      }
      continue;
    }

    if (/^###+\s+/.test(trimmed)) {
      blocks.push({ kind: 'heading', level: 3, text: stripFormattingMarkers(trimmed) });
    } else if (/^##\s+/.test(trimmed)) {
      blocks.push({ kind: 'heading', level: 2, text: stripFormattingMarkers(trimmed) });
    } else if (/^#\s+/.test(trimmed)) {
      blocks.push({ kind: 'heading', level: 1, text: stripFormattingMarkers(trimmed) });
    } else if (/^[-*•]\s+/.test(trimmed)) {
      blocks.push({ kind: 'bullet', text: stripFormattingMarkers(trimmed.slice(2)) });
    } else if (/^(\d+[.)])\s+/.test(trimmed)) {
      const m = trimmed.match(/^(\d+[.)])\s+(.+)$/);
      if (m) {
        blocks.push({ kind: 'numbered', label: m[1], text: stripFormattingMarkers(m[2]) });
      }
    } else if (/^>\s+/.test(trimmed)) {
      blocks.push({ kind: 'quote', text: stripFormattingMarkers(trimmed.slice(2)) });
    } else {
      const callout = classifyCallout(trimmed);
      if (callout) {
        blocks.push({ kind: 'callout', label: callout.label, text: callout.text });
      } else {
        blocks.push({ kind: 'paragraph', text: stripFormattingMarkers(trimmed) });
      }
    }
    i += 1;
  }

  return blocks;
}

function buildDocxInlineRuns(text: string, opts?: { italics?: boolean; color?: string; bold?: boolean }): TextRun[] {
  return [
    new TextRun({
      text,
      font: ACADEMIC_FONT,
      size: BODY_SIZE_HALF_PTS,
      italics: opts?.italics,
      bold: opts?.bold,
      color: opts?.color || '1E293B',
    }),
  ];
}

function buildDocxTable(rows: string[][]): Table {
  const maxCols = Math.max(...rows.map((r) => r.length), 1);
  const colWidthPct = Math.floor(100 / maxCols);

  const tableRows = rows.map((row, rowIdx) => {
    const isHeader = rowIdx === 0;
    const normalizedCells = [...row];
    while (normalizedCells.length < maxCols) normalizedCells.push('');

    return new TableRow({
      tableHeader: isHeader,
      children: normalizedCells.map(
        (cellText) =>
          new TableCell({
            width: { size: colWidthPct, type: WidthType.PERCENTAGE },
            shading: isHeader
              ? { fill: '1E3A5F', type: ShadingType.CLEAR, color: 'auto' }
              : rowIdx % 2 === 0
              ? { fill: 'F8FAFC', type: ShadingType.CLEAR, color: 'auto' }
              : undefined,
            margins: { top: 80, bottom: 80, left: 110, right: 110 },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
              left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
              right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { line: 280, after: 40 },
                children: [
                  new TextRun({
                    text: cellText,
                    font: ACADEMIC_FONT,
                    size: 20, // 10pt neat table typography
                    bold: isHeader,
                    color: isHeader ? 'FFFFFF' : '1E293B',
                  }),
                ],
              }),
            ],
          })
      ),
    });
  });

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: tableRows,
  });
}

function makeCalloutParagraph(label: string, body: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 120, after: 140, line: LINE_SPACING_1_5 },
    shading: { fill: 'F1F5F9', type: ShadingType.CLEAR, color: 'auto' },
    border: {
      left: { color: '1E3A5F', space: 10, style: BorderStyle.SINGLE, size: 18 },
      top: { color: 'E2E8F0', space: 6, style: BorderStyle.SINGLE, size: 4 },
      right: { color: 'E2E8F0', space: 8, style: BorderStyle.SINGLE, size: 4 },
      bottom: { color: 'E2E8F0', space: 6, style: BorderStyle.SINGLE, size: 4 },
    },
    indent: { left: 180, right: 120 },
    children: [
      new TextRun({
        text: `${label}: `,
        font: ACADEMIC_FONT,
        size: BODY_SIZE_HALF_PTS,
        bold: true,
        color: '1E3A5F',
      }),
      ...buildDocxInlineRuns(body, { color: '334155' }),
    ],
  });
}

export async function buildResearchDocxBlob(
  project: ResearchProject,
  drafts: ResearchDraft[]
): Promise<Blob> {
  const notes = parseDesignNotes(project.design_notes);
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120, line: LINE_SPACING_1_5 },
      children: [
        new TextRun({
          text: String(project.doc_type || 'RESEARCH').toUpperCase(),
          font: ACADEMIC_FONT,
          bold: true,
          color: '1E3A5F',
          size: 22,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { after: 200, line: 340 },
      children: [
        new TextRun({
          text: project.title,
          font: ACADEMIC_FONT,
          bold: true,
          color: '0F172A',
          size: 36,
        }),
      ],
    }),
  ];

  if (project.research_question) {
    children.push(makeCalloutParagraph('Research Question', project.research_question));
  }

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 240, line: 280 },
      border: {
        bottom: { color: 'CBD5E1', space: 8, style: BorderStyle.SINGLE, size: 6 },
      },
      children: [
        new TextRun({
          text: `Methodology: ${(project.methodology || 'Unassigned').replace(/_/g, ' ')}   |   Exported: ${new Date().toLocaleDateString()}`,
          font: ACADEMIC_FONT,
          size: 20,
          color: '64748B',
        }),
      ],
    })
  );

  if (notes.sampling || notes.instruments || notes.ethics || notes.analysis_plan) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.LEFT,
        spacing: { before: 240, after: 120, line: LINE_SPACING_1_5 },
        border: {
          bottom: { color: '1E3A5F', space: 4, style: BorderStyle.SINGLE, size: 6 },
        },
        children: [
          new TextRun({
            text: 'Methodology Overview',
            font: ACADEMIC_FONT,
            bold: true,
            color: '1E3A5F',
            size: 28,
          }),
        ],
      })
    );
    const metaPairs: Array<[string, string]> = [
      ['Sampling Strategy', notes.sampling],
      ['Data Collection Instruments', notes.instruments],
      ['Ethical Considerations', notes.ethics],
      ['Data Analysis Plan', notes.analysis_plan],
    ];
    for (const [label, value] of metaPairs) {
      if (!value.trim()) continue;
      children.push(makeCalloutParagraph(label, value.trim()));
    }
  }

  for (const draft of drafts) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.LEFT,
        spacing: { before: 320, after: 140, line: LINE_SPACING_1_5 },
        border: {
          bottom: { color: 'CBD5E1', space: 4, style: BorderStyle.SINGLE, size: 6 },
        },
        children: [
          new TextRun({
            text: draft.title,
            font: ACADEMIC_FONT,
            bold: true,
            color: '1E3A5F',
            size: 28, // 14pt Chapter Heading
          }),
        ],
      })
    );

    const blocks = parseDraftBlocks(draft.content_md || '');
    for (const block of blocks) {
      if (block.kind === 'heading') {
        const size = block.level === 1 ? 28 : block.level === 2 ? 26 : 24;
        children.push(
          new Paragraph({
            heading:
              block.level === 1
                ? HeadingLevel.HEADING_1
                : block.level === 2
                ? HeadingLevel.HEADING_2
                : HeadingLevel.HEADING_3,
            alignment: AlignmentType.LEFT,
            spacing: { before: 200, after: 90, line: LINE_SPACING_1_5 },
            children: [
              new TextRun({
                text: block.text,
                font: ACADEMIC_FONT,
                bold: true,
                color: block.level === 3 ? '0F172A' : '1E3A5F',
                size,
              }),
            ],
          })
        );
      } else if (block.kind === 'bullet') {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            alignment: AlignmentType.JUSTIFIED,
            spacing: { after: 80, line: LINE_SPACING_1_5 },
            children: buildDocxInlineRuns(block.text),
          })
        );
      } else if (block.kind === 'numbered') {
        children.push(
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            indent: { left: 360, hanging: 240 },
            spacing: { after: 80, line: LINE_SPACING_1_5 },
            children: [
              new TextRun({
                text: `${block.label} `,
                font: ACADEMIC_FONT,
                size: BODY_SIZE_HALF_PTS,
                bold: true,
                color: '1E3A5F',
              }),
              ...buildDocxInlineRuns(block.text),
            ],
          })
        );
      } else if (block.kind === 'callout') {
        children.push(makeCalloutParagraph(block.label, block.text));
      } else if (block.kind === 'quote') {
        children.push(
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            indent: { left: 360, right: 200 },
            spacing: { before: 100, after: 120, line: LINE_SPACING_1_5 },
            shading: { fill: 'F8FAFC', type: ShadingType.CLEAR, color: 'auto' },
            border: {
              left: { color: '64748B', space: 10, style: BorderStyle.SINGLE, size: 12 },
            },
            children: buildDocxInlineRuns(block.text, { italics: true, color: '475569' }),
          })
        );
      } else if (block.kind === 'table') {
        children.push(buildDocxTable(block.rows));
        children.push(new Paragraph({ text: '', spacing: { after: 120 } }));
      } else {
        children.push(
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            spacing: { after: 120, line: LINE_SPACING_1_5 },
            children: buildDocxInlineRuns(block.text),
          })
        );
      }
    }
  }

  const doc = new Document({
    creator: 'MyScholar Research Hub',
    title: project.title,
    description: project.research_question || 'Academic research manuscript',
    styles: {
      default: {
        document: {
          run: {
            font: ACADEMIC_FONT,
            size: BODY_SIZE_HALF_PTS,
            color: '1E293B',
          },
          paragraph: {
            spacing: { line: LINE_SPACING_1_5, after: 120 },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440, // 1 inch
              bottom: 1440,
              left: 1440,
              right: 1440,
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${project.title.slice(0, 50)}  ·  Page `,
                    font: ACADEMIC_FONT,
                    size: 18,
                    color: '94A3B8',
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    font: ACADEMIC_FONT,
                    size: 18,
                    color: '64748B',
                  }),
                  new TextRun({
                    text: ' of ',
                    font: ACADEMIC_FONT,
                    size: 18,
                    color: '94A3B8',
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    font: ACADEMIC_FONT,
                    size: 18,
                    color: '64748B',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBlob(doc);
}

/**
 * Renders justified lines in jsPDF (Arial/Helvetica 12pt with 1.5x = 18pt leading).
 * The final line of a paragraph stays cleanly left-aligned.
 */
function renderJustifiedTextPdf(
  doc: jsPDF,
  text: string,
  x: number,
  startY: number,
  maxWidth: number,
  lineHeight: number,
  ensureSpace: (needed: number) => void,
  getY: () => number,
  setY: (val: number) => void
): void {
  const lines = doc.splitTextToSize(text, maxWidth) as string[];
  for (let i = 0; i < lines.length; i += 1) {
    ensureSpace(lineHeight);
    const currentY = getY();
    const line = lines[i].trim();
    const isLastLine = i === lines.length - 1;
    const words = line.split(/\s+/).filter(Boolean);

    if (isLastLine || words.length <= 1) {
      doc.text(line, x, currentY);
    } else {
      const wordsWidth = words.reduce((sum, w) => sum + doc.getTextWidth(w), 0);
      const totalGap = maxWidth - wordsWidth;
      // Avoid extreme word stretching on unusually short lines
      if (totalGap > 0 && totalGap < maxWidth * 0.35) {
        const gap = totalGap / (words.length - 1);
        let cursorX = x;
        for (const w of words) {
          doc.text(w, cursorX, currentY);
          cursorX += doc.getTextWidth(w) + gap;
        }
      } else {
        doc.text(line, x, currentY);
      }
    }
    setY(currentY + lineHeight);
  }
  void startY;
}

export function buildResearchPdfBlob(
  project: ResearchProject,
  drafts: ResearchDraft[]
): Blob {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 72; // 1 inch academic margin
  const maxWidth = pageWidth - margin * 2;
  const bodyFontSize = 12; // 12pt
  const bodyLineHeight = 18; // 1.5x line spacing (12 * 1.5 = 18pt)
  let y = 76;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 72) {
      doc.addPage();
      y = 72;
    }
  };
  const getY = () => y;
  const setY = (val: number) => {
    y = val;
  };

  // Header metadata block (Arial/Helvetica equivalent)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(30, 58, 95);
  doc.text(String(project.doc_type || 'RESEARCH').toUpperCase(), pageWidth / 2, y, {
    align: 'center',
  });
  y += 22;

  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(project.title, maxWidth) as string[];
  for (const tLine of titleLines) {
    doc.text(tLine, pageWidth / 2, y, { align: 'center' });
    y += 24;
  }
  y += 6;

  const drawCalloutPdf = (label: string, bodyText: string) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(bodyFontSize);
    const fullText = `${label}: ${bodyText}`;
    const wrapped = doc.splitTextToSize(fullText, maxWidth - 28) as string[];
    const boxHeight = wrapped.length * bodyLineHeight + 16;
    ensureSpace(boxHeight + 8);
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y - 12, maxWidth, boxHeight, 'F');
    doc.setFillColor(30, 58, 95);
    doc.rect(margin, y - 12, 3.5, boxHeight, 'F');
    y += 4;
    renderJustifiedTextPdf(
      doc,
      fullText,
      margin + 14,
      y,
      maxWidth - 28,
      bodyLineHeight,
      ensureSpace,
      getY,
      setY
    );
    y += 10;
  };

  if (project.research_question) {
    drawCalloutPdf('Research Question', project.research_question);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Methodology: ${(project.methodology || 'Unassigned').replace(/_/g, ' ')}  |  Exported: ${new Date().toLocaleDateString()}`,
    pageWidth / 2,
    y + 2,
    { align: 'center' }
  );
  y += 14;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageWidth - margin, y);
  y += 24;

  const notes = parseDesignNotes(project.design_notes);
  if (notes.sampling || notes.instruments || notes.ethics || notes.analysis_plan) {
    ensureSpace(44);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(30, 58, 95);
    doc.text('Methodology Overview', margin, y);
    y += 6;
    doc.setDrawColor(30, 58, 95);
    doc.line(margin, y, pageWidth - margin, y);
    y += 20;

    for (const [label, val] of [
      ['Sampling Strategy', notes.sampling],
      ['Data Collection Instruments', notes.instruments],
      ['Ethical Considerations', notes.ethics],
      ['Data Analysis Plan', notes.analysis_plan],
    ] as Array<[string, string]>) {
      if (!val.trim()) continue;
      drawCalloutPdf(label, val.trim());
    }
    y += 8;
  }

  for (const draft of drafts) {
    ensureSpace(48);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(30, 58, 95);
    const hLines = doc.splitTextToSize(draft.title, maxWidth) as string[];
    for (const hl of hLines) {
      doc.text(hl, margin, y);
      y += 20;
    }
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y - 10, pageWidth - margin, y - 10);
    y += 8;

    const blocks = parseDraftBlocks(draft.content_md || '');
    for (const block of blocks) {
      if (block.kind === 'heading') {
        ensureSpace(28);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(block.level === 3 ? 12 : 13);
        doc.setTextColor(block.level === 3 ? 15 : 30, block.level === 3 ? 23 : 58, block.level === 3 ? 42 : 95);
        const subLines = doc.splitTextToSize(block.text, maxWidth) as string[];
        for (const sl of subLines) {
          doc.text(sl, margin, y);
          y += 18;
        }
        y += 4;
      } else if (block.kind === 'callout') {
        drawCalloutPdf(block.label, block.text);
      } else if (block.kind === 'quote') {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(71, 85, 105);
        const wrapped = doc.splitTextToSize(block.text, maxWidth - 28) as string[];
        const boxHeight = wrapped.length * bodyLineHeight + 10;
        ensureSpace(boxHeight + 6);
        doc.setFillColor(248, 250, 252);
        doc.rect(margin + 8, y - 12, maxWidth - 8, boxHeight, 'F');
        doc.setFillColor(100, 116, 139);
        doc.rect(margin + 8, y - 12, 2.5, boxHeight, 'F');
        renderJustifiedTextPdf(
          doc,
          block.text,
          margin + 20,
          y,
          maxWidth - 28,
          bodyLineHeight,
          ensureSpace,
          getY,
          setY
        );
        y += 8;
      } else if (block.kind === 'bullet') {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(30, 41, 59);
        ensureSpace(bodyLineHeight);
        doc.text('•', margin + 6, y);
        renderJustifiedTextPdf(
          doc,
          block.text,
          margin + 18,
          y,
          maxWidth - 18,
          bodyLineHeight,
          ensureSpace,
          getY,
          setY
        );
        y += 4;
      } else if (block.kind === 'numbered') {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(30, 58, 95);
        ensureSpace(bodyLineHeight);
        doc.text(block.label, margin + 2, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
        renderJustifiedTextPdf(
          doc,
          block.text,
          margin + 24,
          y,
          maxWidth - 24,
          bodyLineHeight,
          ensureSpace,
          getY,
          setY
        );
        y += 4;
      } else if (block.kind === 'table') {
        const colCount = Math.max(...block.rows.map((r) => r.length), 1);
        const colWidth = maxWidth / colCount;
        doc.setFontSize(9.5);
        for (let rIdx = 0; rIdx < block.rows.length; rIdx += 1) {
          const row = block.rows[rIdx];
          const isHeader = rIdx === 0;
          const cellLinesList = Array.from({ length: colCount }, (_, cIdx) =>
            doc.splitTextToSize(row[cIdx] || '', colWidth - 10) as string[]
          );
          const maxLines = Math.max(...cellLinesList.map((cl) => cl.length), 1);
          const rowHeight = maxLines * 13 + 10;
          ensureSpace(rowHeight + 4);
          for (let cIdx = 0; cIdx < colCount; cIdx += 1) {
            const cellX = margin + cIdx * colWidth;
            if (isHeader) {
              doc.setFillColor(30, 58, 95);
              doc.rect(cellX, y - 10, colWidth, rowHeight, 'F');
              doc.setTextColor(255, 255, 255);
              doc.setFont('helvetica', 'bold');
            } else {
              if (rIdx % 2 === 0) {
                doc.setFillColor(248, 250, 252);
                doc.rect(cellX, y - 10, colWidth, rowHeight, 'F');
              }
              doc.setTextColor(30, 41, 59);
              doc.setFont('helvetica', 'normal');
            }
            doc.setDrawColor(203, 213, 225);
            doc.rect(cellX, y - 10, colWidth, rowHeight, 'S');
            cellLinesList[cIdx].forEach((cl, li) => {
              doc.text(cl, cellX + 5, y + 3 + li * 13);
            });
          }
          y += rowHeight;
        }
        y += 12;
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(30, 41, 59);
        renderJustifiedTextPdf(
          doc,
          block.text,
          margin,
          y,
          maxWidth,
          bodyLineHeight,
          ensureSpace,
          getY,
          setY
        );
        y += 6;
      }
    }
    y += 16;
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(148, 163, 184);
    doc.text(`${project.title.slice(0, 55)}`, margin, pageHeight - 36);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 36, { align: 'right' });
  }

  return doc.output('blob');
}

export function buildResearchXlsxBlob(
  project: ResearchProject,
  drafts: ResearchDraft[]
): Blob {
  const wb = XLSX.utils.book_new();
  const notes = parseDesignNotes(project.design_notes);
  const totalStats = drafts.reduce(
    (acc, d) => {
      const s = computeResearchTextStats(d.content_md);
      return {
        words: acc.words + s.words,
        characters: acc.characters + s.characters,
        readingMinutes: acc.readingMinutes + s.readingMinutes,
      };
    },
    { words: 0, characters: 0, readingMinutes: 0 }
  );

  const overviewRows = [
    ['Field', 'Value'],
    ['Project Title', project.title],
    ['Document Type', project.doc_type],
    ['Methodology', (project.methodology || 'unassigned').replace(/_/g, ' ')],
    ['Research Question', project.research_question || ''],
    ['Total Sections', drafts.length],
    ['Total Word Count', totalStats.words],
    ['Estimated Reading Time (mins)', totalStats.readingMinutes],
    ['Sampling Strategy', notes.sampling || ''],
    ['Instruments', notes.instruments || ''],
    ['Ethics Considerations', notes.ethics || ''],
    ['Analysis Plan', notes.analysis_plan || ''],
    ['Exported Date', new Date().toISOString()],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(overviewRows), 'Overview');

  let tableCount = 0;
  for (const draft of drafts) {
    const tables = parseSimpleTablesFromDraft(draft.content_md);
    for (const table of tables) {
      tableCount += 1;
      const sheetName = `Table_${tableCount}_${draft.section_key}`.slice(0, 31);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(table), sheetName);
    }
  }

  if (tableCount === 0) {
    const sectionRows: Array<Array<string | number>> = [
      ['Section #', 'Title', 'Words', 'Characters', 'Est. Read (min)'],
      ...drafts.map((d, idx) => {
        const stats = computeResearchTextStats(d.content_md);
        return [idx + 1, d.title, stats.words, stats.characters, stats.readingMinutes];
      }),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sectionRows), 'Sections');
  }

  const arr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Blob([arr], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export async function exportResearchProjectAsDocx(
  project: ResearchProject,
  drafts: ResearchDraft[]
): Promise<string> {
  const filename = `${normalizeSlugKey(project.title)}.docx`;
  const blob = await buildResearchDocxBlob(project, drafts);
  triggerFileSave(blob, filename);
  return filename;
}

export function exportResearchProjectAsPdf(
  project: ResearchProject,
  drafts: ResearchDraft[]
): string {
  const filename = `${normalizeSlugKey(project.title)}.pdf`;
  const blob = buildResearchPdfBlob(project, drafts);
  triggerFileSave(blob, filename);
  return filename;
}

export function exportResearchProjectAsXlsx(
  project: ResearchProject,
  drafts: ResearchDraft[]
): string {
  const filename = `${normalizeSlugKey(project.title)}-tables.xlsx`;
  const blob = buildResearchXlsxBlob(project, drafts);
  triggerFileSave(blob, filename);
  return filename;
}

export async function exportResearchProjectMixedBundle(
  project: ResearchProject,
  drafts: ResearchDraft[]
): Promise<string> {
  const slug = normalizeSlugKey(project.title);
  const zip = new JSZip();
  const includeExcel = hasResearchTables(drafts);

  const [docxBlob, pdfBlob] = await Promise.all([
    buildResearchDocxBlob(project, drafts),
    Promise.resolve(buildResearchPdfBlob(project, drafts)),
  ]);
  zip.file(`${slug}.docx`, docxBlob);
  zip.file(`${slug}.pdf`, pdfBlob);

  if (includeExcel) {
    zip.file(`${slug}-tables.xlsx`, buildResearchXlsxBlob(project, drafts));
  }

  const bundleBlob = await zip.generateAsync({ type: 'blob' });
  const filename = `${slug}-draft-pack.zip`;
  triggerFileSave(bundleBlob, filename);
  return filename;
}

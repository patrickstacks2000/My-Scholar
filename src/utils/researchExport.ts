import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
  AlignmentType,
  BorderStyle,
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

function parseSimpleTablesFromDraft(content: string): string[][][] {
  const lines = String(content || '').split(/\r?\n/);
  const tables: string[][][] = [];
  let current: string[][] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('|') && line.endsWith('|')) {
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

function stripFormattingMarkers(line: string): string {
  return line
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/, '')
    .trim();
}

export async function buildResearchDocxBlob(
  project: ResearchProject,
  drafts: ResearchDraft[]
): Promise<Blob> {
  const notes = parseDesignNotes(project.design_notes);
  const children: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 180 },
      children: [
        new TextRun({
          text: String(project.doc_type || 'RESEARCH').toUpperCase(),
          bold: true,
          color: '1E3A5F',
          size: 20,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [new TextRun({ text: project.title, bold: true, color: '0F172A' })],
    }),
  ];

  if (project.research_question) {
    children.push(
      new Paragraph({
        spacing: { after: 160 },
        border: {
          left: { color: '1E3A5F', space: 8, style: BorderStyle.SINGLE, size: 16 },
        },
        indent: { left: 240 },
        children: [
          new TextRun({ text: 'Research Question: ', bold: true, color: '1E3A5F' }),
          new TextRun({ text: project.research_question, italics: true, color: '334155' }),
        ],
      })
    );
  }

  children.push(
    new Paragraph({
      spacing: { after: 280 },
      children: [
        new TextRun({
          text: `Methodology: ${(project.methodology || 'Unassigned').replace(/_/g, ' ')}   |   Assistance Mode: ${project.assistance_mode || 'hybrid'}   |   Exported: ${new Date().toLocaleDateString()}`,
          size: 18,
          color: '64748B',
        }),
      ],
    })
  );

  if (notes.sampling || notes.instruments || notes.ethics || notes.analysis_plan) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 200, after: 120 },
        children: [new TextRun({ text: 'Methodology Overview', bold: true, color: '1E3A5F' })],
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
      children.push(
        new Paragraph({
          spacing: { after: 100 },
          children: [
            new TextRun({ text: `${label}: `, bold: true }),
            new TextRun({ text: value.trim() }),
          ],
        })
      );
    }
  }

  for (const draft of drafts) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 280, after: 140 },
        children: [new TextRun({ text: draft.title, bold: true, color: '1E3A5F' })],
      })
    );
    const lines = String(draft.content_md || '').split(/\r?\n/);
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        children.push(new Paragraph({ text: '', spacing: { after: 80 } }));
        continue;
      }
      if (/^###\s+/.test(trimmed)) {
        children.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_3,
            spacing: { before: 140, after: 60 },
            children: [new TextRun({ text: stripFormattingMarkers(trimmed), bold: true })],
          })
        );
      } else if (/^#{1,2}\s+/.test(trimmed)) {
        children.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 180, after: 80 },
            children: [new TextRun({ text: stripFormattingMarkers(trimmed), bold: true })],
          })
        );
      } else if (/^[-*]\s+/.test(trimmed)) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 60 },
            children: [new TextRun({ text: stripFormattingMarkers(trimmed.slice(2)) })],
          })
        );
      } else if (/^>\s+/.test(trimmed)) {
        children.push(
          new Paragraph({
            indent: { left: 360 },
            spacing: { after: 80 },
            border: {
              left: { color: '94A3B8', space: 8, style: BorderStyle.SINGLE, size: 12 },
            },
            children: [
              new TextRun({
                text: stripFormattingMarkers(trimmed.slice(2)),
                italics: true,
                color: '475569',
              }),
            ],
          })
        );
      } else {
        children.push(
          new Paragraph({
            spacing: { after: 100 },
            children: [new TextRun({ text: stripFormattingMarkers(trimmed) })],
          })
        );
      }
    }
  }

  const doc = new Document({
    creator: 'MyScholar Research Hub',
    title: project.title,
    description: project.research_question || 'Academic research manuscript',
    sections: [{ properties: {}, children }],
  });

  return Packer.toBlob(doc);
}

export function buildResearchPdfBlob(
  project: ResearchProject,
  drafts: ResearchDraft[]
): Blob {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 52;
  const maxWidth = pageWidth - margin * 2;
  let y = 64;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 60) {
      doc.addPage();
      y = 60;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(30, 58, 95);
  doc.text(String(project.doc_type || 'RESEARCH').toUpperCase(), margin, y);
  y += 22;

  doc.setFontSize(20);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(project.title, maxWidth);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 24 + 8;

  if (project.research_question) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(11);
    doc.setTextColor(71, 85, 105);
    const qLines = doc.splitTextToSize(`Research Question: ${project.research_question}`, maxWidth);
    doc.text(qLines, margin, y);
    y += qLines.length * 16 + 10;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Methodology: ${(project.methodology || 'Unassigned').replace(/_/g, ' ')}  ·  Exported: ${new Date().toLocaleDateString()}`,
    margin,
    y
  );
  y += 14;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageWidth - margin, y);
  y += 22;

  const notes = parseDesignNotes(project.design_notes);
  if (notes.sampling || notes.instruments || notes.ethics || notes.analysis_plan) {
    ensureSpace(40);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(30, 58, 95);
    doc.text('Methodology Overview', margin, y);
    y += 18;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(30, 41, 59);
    for (const [label, val] of [
      ['Sampling', notes.sampling],
      ['Instruments', notes.instruments],
      ['Ethics', notes.ethics],
      ['Analysis Plan', notes.analysis_plan],
    ] as Array<[string, string]>) {
      if (!val.trim()) continue;
      const wrapped = doc.splitTextToSize(`${label}: ${val.trim()}`, maxWidth);
      ensureSpace(wrapped.length * 14 + 6);
      doc.text(wrapped, margin, y);
      y += wrapped.length * 14 + 6;
    }
    y += 10;
  }

  for (const draft of drafts) {
    ensureSpace(44);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(30, 58, 95);
    const hLines = doc.splitTextToSize(draft.title, maxWidth);
    doc.text(hLines, margin, y);
    y += hLines.length * 18 + 8;

    const lines = String(draft.content_md || '').split(/\r?\n/);
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        y += 8;
        continue;
      }
      if (/^#{1,6}\s+/.test(trimmed)) {
        ensureSpace(22);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11.5);
        doc.setTextColor(15, 23, 42);
        const subLines = doc.splitTextToSize(stripFormattingMarkers(trimmed), maxWidth);
        doc.text(subLines, margin, y);
        y += subLines.length * 15 + 5;
      } else {
        doc.setFont('helvetica', trimmed.startsWith('>') ? 'italic' : 'normal');
        doc.setFontSize(10.5);
        doc.setTextColor(30, 41, 59);
        const prefix = /^[-*]\s+/.test(trimmed) ? '• ' : '';
        const text = prefix + stripFormattingMarkers(trimmed.replace(/^([-*>]\s+)/, ''));
        const pLines = doc.splitTextToSize(text, maxWidth - (prefix ? 12 : 0));
        ensureSpace(pLines.length * 14 + 4);
        doc.text(pLines, margin + (prefix ? 10 : 0), y);
        y += pLines.length * 14 + 4;
      }
    }
    y += 14;
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(148, 163, 184);
    doc.text(`MyScholar Research Hub · ${project.title.slice(0, 60)}`, margin, pageHeight - 28);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 28, { align: 'right' });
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
    ['Assistance Mode', project.assistance_mode || 'hybrid'],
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

  const sectionRows: Array<Array<string | number>> = [
    ['Section #', 'Title', 'Section Key', 'Version', 'Source', 'Words', 'Characters', 'Est. Read (min)'],
    ...drafts.map((d, idx) => {
      const stats = computeResearchTextStats(d.content_md);
      return [
        idx + 1,
        d.title,
        d.section_key,
        d.version,
        d.generated_by || 'user',
        stats.words,
        stats.characters,
        stats.readingMinutes,
      ];
    }),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sectionRows), 'Sections');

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
    const draftTextRows = [
      ['Section', 'Content Summary (first 1000 chars)'],
      ...drafts.map((d) => [d.title, String(d.content_md || '').slice(0, 1000)]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(draftTextRows), 'Draft Content');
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
  const filename = `${normalizeSlugKey(project.title)}-data.xlsx`;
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
  const [docxBlob, pdfBlob, xlsxBlob] = await Promise.all([
    buildResearchDocxBlob(project, drafts),
    Promise.resolve(buildResearchPdfBlob(project, drafts)),
    Promise.resolve(buildResearchXlsxBlob(project, drafts)),
  ]);
  zip.file(`${slug}.docx`, docxBlob);
  zip.file(`${slug}.pdf`, pdfBlob);
  zip.file(`${slug}-data.xlsx`, xlsxBlob);
  const bundleBlob = await zip.generateAsync({ type: 'blob' });
  const filename = `${slug}-research-pack.zip`;
  triggerFileSave(bundleBlob, filename);
  return filename;
}

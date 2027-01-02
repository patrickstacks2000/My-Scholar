import React from 'react';

interface ResearchAcademicPreviewProps {
  title?: string;
  content: string;
  subtitle?: string;
  className?: string;
}

type PreviewBlock =
  | { kind: 'h1' | 'h2' | 'h3'; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'bullet'; items: string[] }
  | { kind: 'ordered'; items: Array<{ label: string; text: string }> }
  | { kind: 'quote'; text: string }
  | { kind: 'callout'; label: string; text: string }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'divider' };

function cleanInlineMarkers(text: string): string {
  return String(text || '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function detectCallout(line: string): { label: string; text: string } | null {
  const match = line.match(
    /^\*{0,2}(Methodology Note|Research Objective|Specific Objectives?|General Objective|Research Question|Citation|References?|Ethical Consideration|Ethics Note|Note|Tip)\*{0,2}\s*:\s*(.+)$/i
  );
  if (!match) return null;
  return {
    label: match[1].trim(),
    text: cleanInlineMarkers(match[2]),
  };
}

function parsePreviewBlocks(raw: string): PreviewBlock[] {
  const lines = String(raw || '').split(/\r?\n/);
  const blocks: PreviewBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      blocks.push({ kind: 'divider' });
      i += 1;
      continue;
    }

    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
      const rows: string[][] = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        if (!(t.startsWith('|') && t.endsWith('|') && t.length > 2)) break;
        const cells = t
          .slice(1, -1)
          .split('|')
          .map((c) => cleanInlineMarkers(c));
        const isSep = cells.every((c) => /^:?-{2,}:?$/.test(c));
        if (!isSep) rows.push(cells);
        i += 1;
      }
      if (rows.length > 0) blocks.push({ kind: 'table', rows });
      continue;
    }

    if (/^###+\s+/.test(trimmed)) {
      blocks.push({ kind: 'h3', text: cleanInlineMarkers(trimmed.replace(/^###+\s+/, '')) });
      i += 1;
      continue;
    }
    if (/^##\s+/.test(trimmed)) {
      blocks.push({ kind: 'h2', text: cleanInlineMarkers(trimmed.replace(/^##\s+/, '')) });
      i += 1;
      continue;
    }
    if (/^#\s+/.test(trimmed)) {
      blocks.push({ kind: 'h1', text: cleanInlineMarkers(trimmed.replace(/^#\s+/, '')) });
      i += 1;
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(cleanInlineMarkers(lines[i].trim().slice(2)));
        i += 1;
      }
      blocks.push({ kind: 'bullet', items });
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: Array<{ label: string; text: string }> = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        const m = lines[i].trim().match(/^(\d+[.)])\s+(.+)$/);
        if (m) items.push({ label: m[1], text: cleanInlineMarkers(m[2]) });
        i += 1;
      }
      blocks.push({ kind: 'ordered', items });
      continue;
    }

    if (/^>\s+/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s+/.test(lines[i].trim())) {
        quoteLines.push(cleanInlineMarkers(lines[i].trim().slice(2)));
        i += 1;
      }
      blocks.push({ kind: 'quote', text: quoteLines.join(' ') });
      continue;
    }

    const callout = detectCallout(trimmed);
    if (callout) {
      blocks.push({ kind: 'callout', label: callout.label, text: callout.text });
      i += 1;
      continue;
    }

    blocks.push({ kind: 'p', text: cleanInlineMarkers(trimmed) });
    i += 1;
  }

  return blocks;
}

/**
 * Renders publication-ready academic text with Arial, 12pt, 1.5 line spacing,
 * justified body paragraphs, generous padding, clean dividers, and subtle callouts.
 */
export function ResearchAcademicPreview({
  title,
  subtitle,
  content,
  className = '',
}: ResearchAcademicPreviewProps) {
  const blocks = parsePreviewBlocks(content);

  return (
    <article
      className={`rounded-xl border border-slate-200 bg-white px-6 py-7 sm:px-10 sm:py-9 shadow-sm text-slate-900 ${className}`}
      style={{
        fontFamily: 'Arial, sans-serif',
        fontSize: '12pt',
        lineHeight: 1.5,
      }}
    >
      {(title || subtitle) && (
        <header className="mb-5 border-b border-slate-300 pb-3 text-left">
          {subtitle && (
            <p className="mb-1 text-[10pt] font-bold uppercase tracking-wider text-[#1E3A5F]">
              {subtitle}
            </p>
          )}
          {title && (
            <h2 className="text-[15pt] font-bold text-[#1E3A5F] leading-snug text-left">
              {title}
            </h2>
          )}
        </header>
      )}

      {blocks.length === 0 ? (
        <p className="text-slate-400 italic text-left">
          No content yet. Start writing or generate a methodology draft with Kuzipa AI.
        </p>
      ) : (
        <div className="space-y-4">
          {blocks.map((block, idx) => {
            if (block.kind === 'divider') {
              return <hr key={idx} className="my-5 border-t border-slate-200" />;
            }
            if (block.kind === 'h1') {
              return (
                <h2
                  key={idx}
                  className="mt-6 border-b border-slate-200 pb-1.5 text-[14pt] font-bold text-[#1E3A5F] text-left"
                >
                  {block.text}
                </h2>
              );
            }
            if (block.kind === 'h2') {
              return (
                <h3
                  key={idx}
                  className="mt-5 text-[13pt] font-bold text-[#1E3A5F] text-left"
                >
                  {block.text}
                </h3>
              );
            }
            if (block.kind === 'h3') {
              return (
                <h4
                  key={idx}
                  className="mt-4 text-[12pt] font-bold text-slate-900 text-left"
                >
                  {block.text}
                </h4>
              );
            }
            if (block.kind === 'callout') {
              return (
                <div
                  key={idx}
                  className="rounded-r-lg border border-slate-200 border-l-4 border-l-[#1E3A5F] bg-[#F4F7FB] px-4 py-3 text-slate-800"
                  style={{ textAlign: 'justify' }}
                >
                  <span className="font-bold text-[#1E3A5F]">{block.label}: </span>
                  <span>{block.text}</span>
                </div>
              );
            }
            if (block.kind === 'quote') {
              return (
                <blockquote
                  key={idx}
                  className="rounded-r-lg border-l-4 border-l-slate-400 bg-slate-50 px-5 py-3 italic text-slate-700"
                  style={{ textAlign: 'justify' }}
                >
                  {block.text}
                </blockquote>
              );
            }
            if (block.kind === 'bullet') {
              return (
                <ul key={idx} className="list-disc pl-6 space-y-1.5 text-slate-800">
                  {block.items.map((item, ii) => (
                    <li key={ii} style={{ textAlign: 'justify' }}>
                      {item}
                    </li>
                  ))}
                </ul>
              );
            }
            if (block.kind === 'ordered') {
              return (
                <ol key={idx} className="space-y-1.5 pl-1 text-slate-800">
                  {block.items.map((item, ii) => (
                    <li key={ii} className="flex gap-2.5">
                      <span className="shrink-0 font-bold text-[#1E3A5F] text-left">
                        {item.label}
                      </span>
                      <span style={{ textAlign: 'justify' }}>{item.text}</span>
                    </li>
                  ))}
                </ol>
              );
            }
            if (block.kind === 'table') {
              const header = block.rows[0] || [];
              const bodyRows = block.rows.slice(1);
              return (
                <div key={idx} className="my-4 overflow-x-auto rounded-lg border border-slate-300">
                  <table className="w-full border-collapse text-left text-[10.5pt]">
                    <thead>
                      <tr className="bg-[#1E3A5F] text-white">
                        {header.map((cell, ci) => (
                          <th
                            key={ci}
                            className="border border-slate-300 px-3 py-2 font-bold text-left"
                          >
                            {cell}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {bodyRows.map((row, ri) => (
                        <tr
                          key={ri}
                          className={ri % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                        >
                          {row.map((cell, ci) => (
                            <td
                              key={ci}
                              className="border border-slate-200 px-3 py-2 text-slate-800 text-left align-top"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }
            return (
              <p
                key={idx}
                className="text-slate-800"
                style={{ textAlign: 'justify' }}
              >
                {block.text}
              </p>
            );
          })}
        </div>
      )}
    </article>
  );
}

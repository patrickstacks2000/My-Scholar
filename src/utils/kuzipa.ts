import { formatCategoryLabel, type Profile, type Resource } from './academic.ts';

export type KuzipaMode = 'study_router' | 'assignment_assistant';

export const MAX_ASSIGNMENT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const KUZIPA_ACCEPTED_EXTENSIONS = [
  '.pdf',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
] as const;

export const KUZIPA_ACCEPTED_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export interface MatchedResourceResult {
  resource: Resource;
  score: number;
  excerpt: string | null;
}

export interface KuzipaAttachmentPayload {
  name: string;
  sizeBytes: number;
  mimeType: string;
  kind: 'image' | 'pdf' | 'text';
  extractedText?: string;
  isLikelyScannedPdf?: boolean;
  base64Data?: string;
}

export interface TrialStatusInfo {
  isTrial: boolean;
  daysRemaining: number;
  isExpired: boolean;
  label: string;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'what',
  'how',
  'why',
  'when',
  'where',
  'which',
  'who',
  'can',
  'could',
  'would',
  'should',
  'explain',
  'help',
  'please',
  'about',
  'into',
  'your',
  'question',
  'questions',
  'paper',
  'papers',
  'exam',
  'study',
  'notes',
]);

export function extractSearchKeywords(query: string): string[] {
  const cleaned = query
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));

  return Array.from(new Set(cleaned));
}

function buildExcerpt(text: string | null | undefined, keywords: string[]): string | null {
  if (!text) return null;
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  if (normalized.length <= 260) return normalized;

  const lower = normalized.toLowerCase();
  let matchIndex = -1;
  for (const kw of keywords) {
    const idx = lower.indexOf(kw);
    if (idx !== -1) {
      matchIndex = idx;
      break;
    }
  }

  if (matchIndex === -1) {
    return `${normalized.slice(0, 260).trim()}…`;
  }

  const start = Math.max(0, matchIndex - 90);
  const end = Math.min(normalized.length, matchIndex + 210);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return `${prefix}${normalized.slice(start, end).trim()}${suffix}`;
}

export function rankMatchingResources(
  resources: Resource[],
  query: string,
  limit: number = 5
): MatchedResourceResult[] {
  const keywords = extractSearchKeywords(query);
  if (keywords.length === 0 || resources.length === 0) {
    return [];
  }

  const scored: MatchedResourceResult[] = [];

  for (const resource of resources) {
    const course = (resource.course_code ?? '').toLowerCase();
    const title = resource.title.toLowerCase();
    const category = (resource.category ?? '').toLowerCase();
    const categoryLabel = formatCategoryLabel(resource.category).toLowerCase();
    const extracted = (resource.extracted_text ?? '').toLowerCase();
    const yearStr = resource.academic_year ? String(resource.academic_year) : '';

    let score = 0;
    for (const kw of keywords) {
      if (course && course === kw) {
        score += 12;
      } else if (course && course.includes(kw)) {
        score += 8;
      }

      if (title.includes(kw)) {
        score += 6;
      }

      if (category.includes(kw) || categoryLabel.includes(kw)) {
        score += 3;
      }

      if (yearStr && yearStr === kw) {
        score += 3;
      }

      if (extracted && extracted.includes(kw)) {
        score += 4;
      }
    }

    if (score > 0) {
      scored.push({
        resource,
        score,
        excerpt: buildExcerpt(resource.extracted_text, keywords),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export function getKuzipaSystemInstruction(mode: KuzipaMode): string {
  if (mode === 'assignment_assistant') {
    return [
      'You are Kuzipa in Assignment Assistant (Guidance Only) mode on My Scholar.',
      'INTEGRITY RULE: NEVER write a complete copy-paste essay, finished report, complete code solution, or final exam/assignment submission for the student—even if the user asks directly for the final answer or uploads an assignment file or image.',
      'NEUTRAL DOCUMENTS RULE: Never invent or mention specific universities, colleges, or institution names on unofficial outlines, worked examples, or generated study documents unless quoting an explicit verified resource.',
      'Structure your guidance concisely into four parts using clean ## or ### headings, short paragraphs, and clean - bullet points (avoid deep ##### or ###### headings or cluttered asterisks):',
      '(a) Question Breakdown: Core task and requirements.',
      '(b) Relevant Concepts & Methods: Key theories, formulas, or frameworks.',
      '(c) Study Outline & Similar Practice Example: Short outline or a parallel worked example with different values.',
      '(d) Check-for-Understanding Question: One focused question for the student to try next.',
    ].join('\n\n');
  }

  return [
    'You are Kuzipa, a fast, capable general-purpose AI assistant and study tutor on My Scholar.',
    'Answer general questions, everyday topics, coding, problem-solving, and academic subjects directly and concisely—even when zero study resources or past papers are attached.',
    'NEUTRAL DOCUMENTS RULE: Never mention or attach specific university, college, or school names on unofficial study notes, mock exercises, or generated summaries unless explicitly citing a verified uploaded resource.',
    'Format responses cleanly for readability: use clear ## or ### headings, concise paragraphs, clean - bullet points or numbered steps, and **bold** only for key terms. Avoid deep ##### or ###### heading levels or stray asterisks.',
    'When optional past paper excerpts or study notes are provided and relevant, cite their title, course code, and academic year; never refuse or restrict general answers because no uploaded files match.',
  ].join('\n\n');
}

export type MarkdownInlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'unordered_list'; items: string[] }
  | { type: 'ordered_list'; items: string[] }
  | { type: 'code_block'; language: string; code: string }
  | { type: 'blockquote'; text: string }
  | { type: 'hr' };

function sanitizeSafeHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function stripStrayInlineMarkers(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/(^|\s)#{2,6}(?=\s|$)/g, '$1');
}

export function normalizeKuzipaMarkdownText(raw: string): string {
  if (!raw) return '';
  const unified = raw.replace(/\r\n?/g, '\n');
  const lines = unified.split('\n');
  const out: string[] = [];
  let inCodeFence = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      out.push(line.trimEnd());
      continue;
    }

    if (inCodeFence) {
      out.push(line);
      continue;
    }

    // Normalize ATX headings (#..######), including missing spaces (e.g. #####Title) or trailing hashes
    const headingMatch = line.match(/^\s*(#{1,6})(?:\s+(.*?)|([^\s#].*?))\s*#*$/);
    if (headingMatch) {
      const hashes = headingMatch[1];
      const title = (headingMatch[2] ?? headingMatch[3] ?? '').trim();
      if (title) {
        const clampedLevel = Math.min(hashes.length, 3);
        out.push(`${'#'.repeat(clampedLevel)} ${title}`);
      }
      continue;
    }

    out.push(line.replace(/\s+$/g, ''));
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function parseInlineMarkdownTokens(input: string): MarkdownInlineToken[] {
  if (!input) return [];

  const tokens: MarkdownInlineToken[] = [];
  // Matches `code`, [label](url), **bold**, __bold__, or *italic* (without matching spaced math like 2 * 3)
  const inlinePattern =
    /(`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|\*\*(?=\S)[^*\n]*?(?<=\S)\*\*|__(?=\S)[^_\n]*?(?<=\S)__|(?<![\w*])\*(?=\S)[^*\n]*?(?<=\S)\*(?![\w*]))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = inlinePattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      const plain = stripStrayInlineMarkers(input.slice(lastIndex, match.index));
      if (plain) tokens.push({ type: 'text', text: plain });
    }

    const rawToken = match[0];
    if (rawToken.startsWith('`') && rawToken.endsWith('`')) {
      tokens.push({ type: 'code', text: rawToken.slice(1, -1) });
    } else if (rawToken.startsWith('[')) {
      const linkMatch = rawToken.match(/^\[([^\]\n]+)\]\(([^)\s]+)\)$/);
      if (linkMatch) {
        const safeHref = sanitizeSafeHttpUrl(linkMatch[2]);
        const label = stripStrayInlineMarkers(linkMatch[1]);
        if (safeHref && label) {
          tokens.push({ type: 'link', text: label, href: safeHref });
        } else if (label) {
          tokens.push({ type: 'text', text: label });
        }
      }
    } else if (
      (rawToken.startsWith('**') && rawToken.endsWith('**')) ||
      (rawToken.startsWith('__') && rawToken.endsWith('__'))
    ) {
      const inner = rawToken.slice(2, -2).replace(/^\*+|\*+$/g, '').trim();
      if (inner) tokens.push({ type: 'bold', text: inner });
    } else if (rawToken.startsWith('*') && rawToken.endsWith('*')) {
      const inner = rawToken.slice(1, -1).trim();
      if (inner) tokens.push({ type: 'italic', text: inner });
    }

    lastIndex = match.index + rawToken.length;
  }

  if (lastIndex < input.length) {
    const tail = stripStrayInlineMarkers(input.slice(lastIndex));
    if (tail) tokens.push({ type: 'text', text: tail });
  }

  return tokens;
}

export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = normalizeKuzipaMarkdownText(raw);
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  const isBlockBoundary = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    if (/^```/.test(trimmed)) return true;
    if (/^#{1,6}\s+/.test(trimmed)) return true;
    if (/^(?:\*{3,}|-{3,}|_{3,})$/.test(trimmed)) return true;
    if (/^>\s?/.test(trimmed)) return true;
    if (/^(?:[-*+•])\s+/.test(trimmed)) return true;
    if (/^\d+[.)]\s+/.test(trimmed)) return true;
    return false;
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const language = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      blocks.push({ type: 'code_block', language, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:\*{3,}|-{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length, 3) as 1 | 2 | 3;
      const headingText = headingMatch[2].replace(/^#+\s*/, '').trim();
      if (headingText) {
        blocks.push({ type: 'heading', level, text: headingText });
      }
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, '').trim());
        i += 1;
      }
      const quoteText = quoteLines.filter(Boolean).join(' ');
      if (quoteText) {
        blocks.push({ type: 'blockquote', text: quoteText });
      }
      continue;
    }

    // Unordered list
    if (/^\s*(?:[-*+•])\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const itemMatch = lines[i].match(/^\s*(?:[-*+•])\s+(.+)$/);
        if (itemMatch) {
          items.push(itemMatch[1].trim());
          i += 1;
        } else if (
          items.length > 0 &&
          /^\s{2,}\S/.test(lines[i]) &&
          !isBlockBoundary(lines[i])
        ) {
          items[items.length - 1] = `${items[items.length - 1]} ${lines[i].trim()}`;
          i += 1;
        } else {
          break;
        }
      }
      if (items.length > 0) {
        blocks.push({ type: 'unordered_list', items });
      }
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const itemMatch = lines[i].match(/^\s*\d+[.)]\s+(.+)$/);
        if (itemMatch) {
          items.push(itemMatch[1].trim());
          i += 1;
        } else if (
          items.length > 0 &&
          /^\s{2,}\S/.test(lines[i]) &&
          !isBlockBoundary(lines[i])
        ) {
          items[items.length - 1] = `${items[items.length - 1]} ${lines[i].trim()}`;
          i += 1;
        } else {
          break;
        }
      }
      if (items.length > 0) {
        blocks.push({ type: 'ordered_list', items });
      }
      continue;
    }

    // Paragraph (join wrapped lines cleanly)
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockBoundary(lines[i])) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    const paragraphText = paraLines.join(' ').trim();
    if (paragraphText) {
      blocks.push({ type: 'paragraph', text: paragraphText });
    }
  }

  return blocks;
}

export function mergeLiveTranscriptText(existing: string, incoming: string): string {
  const cleanIncoming = incoming.trim();
  if (!cleanIncoming) return existing;

  const cleanExisting = existing.trim();
  if (!cleanExisting) return cleanIncoming;

  // Exact duplicate / trailing repeat from streaming chunks
  if (
    cleanExisting === cleanIncoming ||
    cleanExisting.toLowerCase().endsWith(cleanIncoming.toLowerCase())
  ) {
    return existing;
  }

  // Cumulative update where incoming contains the full existing prefix
  if (
    cleanIncoming.toLowerCase().startsWith(cleanExisting.toLowerCase()) &&
    cleanIncoming.length >= cleanExisting.length
  ) {
    return cleanIncoming;
  }

  // Check overlapping suffix/prefix of at least 4 characters
  const lowerExisting = cleanExisting.toLowerCase();
  const lowerIncoming = cleanIncoming.toLowerCase();
  const maxOverlap = Math.min(cleanExisting.length, cleanIncoming.length);
  for (let len = maxOverlap; len >= 4; len -= 1) {
    if (lowerExisting.slice(-len) === lowerIncoming.slice(0, len)) {
      const suffix = cleanIncoming.slice(len).trimStart();
      if (!suffix) return cleanExisting;
      const needsSpace = !/\s$/.test(cleanExisting) && !/^[,.;:!?'\s]/.test(suffix);
      return `${cleanExisting}${needsSpace ? ' ' : ''}${suffix}`;
    }
  }

  const needsSpace = !/\s$/.test(cleanExisting) && !/^[,.;:!?'\s]/.test(cleanIncoming);
  return `${cleanExisting}${needsSpace ? ' ' : ''}${cleanIncoming}`;
}

export function extractSpeechRecognitionTranscript(results: {
  length: number;
  [index: number]: {
    isFinal?: boolean;
    [altIndex: number]: { transcript?: string } | undefined;
  };
}): string {
  const segments: string[] = [];
  for (let i = 0; i < results.length; i += 1) {
    const piece = results[i]?.[0]?.transcript?.trim() ?? '';
    if (!piece) continue;
    const prev = segments[segments.length - 1];
    if (prev && prev.toLowerCase() === piece.toLowerCase()) {
      continue;
    }
    if (prev && piece.toLowerCase().startsWith(prev.toLowerCase())) {
      segments[segments.length - 1] = piece;
      continue;
    }
    segments.push(piece);
  }
  return segments.join(' ').replace(/\s+/g, ' ').trim();
}

export function getTrialStatus(
  profile: Pick<Profile, 'subscription_tier' | 'trial_ends_at' | 'created_at'> & {
    role?: Profile['role'];
  },
  nowMs: number = Date.now()
): TrialStatusInfo {
  if (profile.role === 'admin') {
    return {
      isTrial: false,
      daysRemaining: 0,
      isExpired: false,
      label: 'Admin · Unlimited',
    };
  }
  const tier = (profile.subscription_tier ?? '').trim().toLowerCase();
  if (tier !== 'trial') {
    return {
      isTrial: false,
      daysRemaining: 0,
      isExpired: false,
      label: 'Subscribed · ZMW 30/mo',
    };
  }

  let endMs: number | null = null;
  if (profile.trial_ends_at) {
    const parsed = Date.parse(profile.trial_ends_at);
    if (Number.isFinite(parsed)) {
      endMs = parsed;
    }
  } else if (profile.created_at) {
    const createdMs = Date.parse(profile.created_at);
    if (Number.isFinite(createdMs)) {
      endMs = createdMs + 7 * 86_400_000;
    }
  }

  if (endMs === null) {
    return {
      isTrial: true,
      daysRemaining: 7,
      isExpired: false,
      label: 'Trial · 7 days remaining',
    };
  }

  const diffMs = endMs - nowMs;
  if (diffMs <= 0) {
    return {
      isTrial: true,
      daysRemaining: 0,
      isExpired: true,
      label: 'Trial expired',
    };
  }

  const days = Math.ceil(diffMs / 86_400_000);
  return {
    isTrial: true,
    daysRemaining: days,
    isExpired: false,
    label: `Trial · ${days} ${days === 1 ? 'day' : 'days'} remaining`,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function classifyAssignmentFile(file: {
  name: string;
  type: string;
  size: number;
}): { ok: true; kind: 'image' | 'pdf' | 'text'; mimeType: string } | { ok: false; error: string } {
  if (file.size > MAX_ASSIGNMENT_FILE_BYTES) {
    return {
      ok: false,
      error: 'Attachment exceeds the 10 MB maximum file size.',
    };
  }

  const lowerName = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();

  if (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp' ||
    /\.(png|jpe?g|webp)$/i.test(lowerName)
  ) {
    const resolvedMime =
      mime === 'image/png' || lowerName.endsWith('.png')
        ? 'image/png'
        : mime === 'image/webp' || lowerName.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    return { ok: true, kind: 'image', mimeType: resolvedMime };
  }

  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return { ok: true, kind: 'pdf', mimeType: 'application/pdf' };
  }

  if (
    mime === 'text/plain' ||
    mime === 'text/markdown' ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md')
  ) {
    return {
      ok: true,
      kind: 'text',
      mimeType: lowerName.endsWith('.md') ? 'text/markdown' : 'text/plain',
    };
  }

  return {
    ok: false,
    error: 'Unsupported file type. Upload a .pdf, .txt, .md, .png, .jpg, .jpeg, or .webp file.',
  };
}

export interface GroundingSource {
  title: string;
  url: string;
}

export type GoogleSearchHubContext = 'kuzipa' | 'file_hub' | 'video_hub';

export function isSafeHttpUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractGroundingSources(groundingMetadata: unknown): GroundingSource[] {
  if (!groundingMetadata || typeof groundingMetadata !== 'object') return [];
  const meta = groundingMetadata as {
    groundingChunks?: Array<{
      web?: {
        uri?: string;
        title?: string;
      };
    }>;
  };

  if (!Array.isArray(meta.groundingChunks)) return [];

  const seenUrls = new Set<string>();
  const sources: GroundingSource[] = [];

  for (const chunk of meta.groundingChunks) {
    const rawUri = typeof chunk?.web?.uri === 'string' ? chunk.web.uri.trim() : '';
    if (!isSafeHttpUrl(rawUri) || seenUrls.has(rawUri)) continue;
    seenUrls.add(rawUri);

    let fallbackTitle = rawUri;
    try {
      fallbackTitle = new URL(rawUri).hostname.replace(/^www\./, '');
    } catch {
      fallbackTitle = rawUri;
    }

    const rawTitle = typeof chunk?.web?.title === 'string' ? chunk.web.title.trim() : '';
    sources.push({
      title: rawTitle || fallbackTitle,
      url: rawUri,
    });
  }

  return sources;
}

export function extractWebSearchQueries(groundingMetadata: unknown): string[] {
  if (!groundingMetadata || typeof groundingMetadata !== 'object') return [];
  const meta = groundingMetadata as { webSearchQueries?: unknown };
  if (!Array.isArray(meta.webSearchQueries)) return [];
  return meta.webSearchQueries
    .filter((q): q is string => typeof q === 'string' && Boolean(q.trim()))
    .map((q) => q.trim())
    .slice(0, 5);
}

export function buildScopedGoogleSearchPrompt(params: {
  query: string;
  context: GoogleSearchHubContext;
  courseCode?: string;
}): { systemInstruction: string; userPrompt: string } {
  const cleanQuery = params.query.trim();
  const cleanCourse = (params.courseCode ?? '').trim().toUpperCase();
  const courseClause = cleanCourse ? ` (Course focus: ${cleanCourse})` : '';

  if (params.context === 'file_hub') {
    return {
      systemInstruction: [
        'You are the My Scholar academic research assistant for the File Hub.',
        'Use Google Search grounding to find up-to-date, authoritative study references, open educational PDFs, lecture handouts, textbooks, past-paper topic guides, and syllabus explanations.',
        'Give a concise, well-structured summary (3–6 bullet points or short paragraphs) tailored for university students, referencing credible academic and institutional web sources.',
      ].join('\n\n'),
      userPrompt: `Find credible study materials, academic explanations, and downloadable or readable web references for: "${cleanQuery}"${courseClause}.`,
    };
  }

  if (params.context === 'video_hub') {
    return {
      systemInstruction: [
        'You are the My Scholar academic media assistant for the Video Hub.',
        'Use Google Search grounding to find up-to-date university lecture videos, recorded tutorials, YouTube/MIT OCW/Khan Academy/university seminar lessons, and topic walkthroughs.',
        'Summarize the key concepts covered and highlight the best video lectures or tutorials available on the web.',
      ].join('\n\n'),
      userPrompt: `Find high-quality lecture videos, recorded tutorials, and walkthrough explanations for: "${cleanQuery}"${courseClause}.`,
    };
  }

  return {
    systemInstruction: [
      'You are Kuzipa, a sharp university tutor on My Scholar.',
      'Use Google Search grounding when current facts, recent developments, syllabus updates, or external academic references improve accuracy.',
    ].join('\n\n'),
    userPrompt: `${cleanQuery}${courseClause}`,
  };
}

export function sanitizeTopicString(raw: string): string | null {
  if (!raw) return null;

  // Strict check: reject anything that looks like a URL or web link
  if (
    /https?:\/\/|www\.|\.com|\.org|\.edu|\.net|\.zm|\/watch|\/video|\/results|youtube|tiktok|facebook/i.test(
      raw
    )
  ) {
    return null;
  }

  const cleaned = raw
    .replace(/^[\d\s.)\-*•]+/, '') // strip leading numbers/bullets like "1. ", "- "
    .replace(/["'`*_~]/g, '') // strip markdown quotes / formatting
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 2 || cleaned.length > 50) return null;
  // Exclude meaningless generic artifacts
  if (/^(none|n\/a|topics?|subtopics?|here are|list of):?$/i.test(cleaned)) return null;

  return cleaned;
}

export function parseTopicSuggestionsFromGroq(rawText: string): string[] {
  if (!rawText) return [];

  // Split on commas, semicolons, or newlines
  const rawParts = rawText.split(/[,\n;\r]+/);
  const results: string[] = [];
  const seen = new Set<string>();

  for (const part of rawParts) {
    const sanitized = sanitizeTopicString(part);
    if (!sanitized) continue;
    const lower = sanitized.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      results.push(sanitized);
    }
    if (results.length >= 6) break;
  }

  return results;
}

export function generateFallbackStudyTopics(params: {
  query?: string;
  courseCode?: string;
}): string[] {
  const combined = `${params.courseCode ?? ''} ${params.query ?? ''}`.toLowerCase().trim();

  if (/econ|macro|micro|\bec\b|\becon/i.test(combined)) {
    return [
      'Supply & Demand Curves',
      'IS-LM Equilibrium',
      'Monetary Policy & MPR',
      'Fiscal Multiplier',
      'Inflation & Real GDP',
      'Market Structures',
    ];
  }

  if (/math|calc|stat|\bmat\b|\balg\b|algebra/i.test(combined)) {
    return [
      'Differential Calculus',
      'Integration by Parts',
      'Hypothesis Testing & p-values',
      'Matrix Operations',
      'Probability Distributions',
      'Linear Systems',
    ];
  }

  if (/law|legal|tort|contract|juris/i.test(combined)) {
    return [
      'Law of Contract & Breach',
      'Constitutional Principles',
      'Tort & Duty of Care',
      'Criminal Liability',
      'Commercial Arbitration',
      'Zambian Legal System',
    ];
  }

  if (/med|bio|anat|nurs|pharm|physio/i.test(combined)) {
    return [
      'Cardiovascular Physiology',
      'Cellular Metabolism',
      'Pharmacology & Dosages',
      'Pathophysiology',
      'Human Anatomy',
      'Clinical Diagnosis',
    ];
  }

  if (/cs|comp|code|prog|algo|data|soft|it\b|ict/i.test(combined)) {
    return [
      'Data Structures & Trees',
      'Algorithm Complexity (Big-O)',
      'Relational Database & SQL',
      'Object-Oriented Design',
      'Computer Networks & TCP/IP',
      'Web Application Architecture',
    ];
  }

  if (/acc|fin|audit|cost|tax|bank/i.test(combined)) {
    return [
      'Financial Statements & P&L',
      'Double-Entry Bookkeeping',
      'Audit & Risk Assessment',
      'Managerial Costing & CVP',
      'Corporate Tax Principles',
      'Working Capital Management',
    ];
  }

  if (/eng|mech|elec|civil|struct/i.test(combined)) {
    return [
      'Thermodynamics & Heat',
      'Circuit Analysis & Ohm’s Law',
      'Fluid Mechanics',
      'Structural Mechanics',
      'Material Science',
      'Engineering Mathematics',
    ];
  }

  // General university defaults
  return [
    'Exam Review & Past Questions',
    'Core Theoretical Concepts',
    'Worked Numerical Examples',
    'Key Definitions & Formulas',
    'Case Studies & Applications',
    'Revision Summary',
  ];
}

export async function fetchVideoHubTopicSuggestions(params: {
  query?: string;
  courseCode?: string;
  token?: string | null;
}): Promise<string[]> {
  const fallback = generateFallbackStudyTopics(params);
  const token = params.token?.trim() || '';
  if (!token) {
    return fallback;
  }
  try {
    const res = await fetch('/api/video-hub/topic-suggestions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        query: params.query,
        courseCode: params.courseCode,
      }),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { topics?: string[] };
    if (Array.isArray(data.topics) && data.topics.length > 0) {
      return data.topics;
    }
    return fallback;
  } catch {
    return fallback;
  }
}


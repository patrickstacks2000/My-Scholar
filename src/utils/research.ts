export type ResearchDocType = 'dissertation' | 'thesis' | 'article';
export type ResearchMethodology = 'qualitative' | 'quantitative' | 'mixed_methods';
export type AssistanceMode = 'kuzipa' | 'lecturer' | 'hybrid';
export type GuideApplicationStatus = 'pending' | 'approved' | 'rejected';
export type GuideBillingUnit = 'per_project' | 'per_session' | 'per_chapter';
export type GuideServiceKey =
  | 'dissertation_guidance'
  | 'thesis_guidance'
  | 'article_review'
  | 'methodology_design';

export const GUIDE_SERVICE_OPTIONS: Array<{
  key: GuideServiceKey;
  label: string;
  shortLabel: string;
  column:
    | 'dissertation_guidance_zmw'
    | 'thesis_guidance_zmw'
    | 'article_review_zmw'
    | 'methodology_design_zmw';
}> = [
  {
    key: 'dissertation_guidance',
    label: 'Dissertation Guidance',
    shortLabel: 'Dissertation',
    column: 'dissertation_guidance_zmw',
  },
  {
    key: 'thesis_guidance',
    label: 'Thesis Guidance',
    shortLabel: 'Thesis',
    column: 'thesis_guidance_zmw',
  },
  {
    key: 'article_review',
    label: 'Article Review / Co-writing',
    shortLabel: 'Article Review',
    column: 'article_review_zmw',
  },
  {
    key: 'methodology_design',
    label: 'Methodology Design (Qual / Quant / Mixed)',
    shortLabel: 'Methodology Design',
    column: 'methodology_design_zmw',
  },
];

export const GUIDE_BILLING_UNIT_OPTIONS: Array<{
  value: GuideBillingUnit;
  label: string;
}> = [
  { value: 'per_project', label: 'Per project' },
  { value: 'per_session', label: 'Per session' },
  { value: 'per_chapter', label: 'Per chapter' },
];

export interface ResearchDesignNotes {
  sampling: string;
  instruments: string;
  ethics: string;
  analysis_plan: string;
}

export interface ResearchProject {
  id: string;
  student_id: string;
  title: string;
  doc_type: ResearchDocType | string;
  research_question: string | null;
  methodology: ResearchMethodology | string | null;
  assistance_mode: AssistanceMode | string | null;
  design_notes: ResearchDesignNotes | Record<string, unknown> | string | null;
  guide_lecturer_id: string | null;
  selected_service: GuideServiceKey | string | null;
  quoted_rate_zmw: number | null;
  status: string;
  created_at?: string;
  updated_at?: string;
}

export interface ResearchDraft {
  id: string;
  project_id: string;
  section_key: string;
  title: string;
  content_md: string;
  version: number;
  generated_by: string | null;
  updated_at?: string;
}

export interface ResearchTemplateSection {
  section_key: string;
  title: string;
  prompt?: string;
  starter_md?: string;
}

export interface ResearchTemplate {
  id: string;
  slug: string;
  title: string;
  category: string | null;
  summary: string | null;
  locale: string | null;
  sections: ResearchTemplateSection[];
  created_at?: string;
}

export interface LecturerGuideApplication {
  id: string;
  user_id: string;
  full_name: string;
  institution: string;
  department: string | null;
  highest_degree: string;
  orcid_or_profile_url: string | null;
  expertise_areas: string[];
  methodologies: string[];
  max_mentees: number;
  bio: string | null;
  dissertation_guidance_zmw: number;
  thesis_guidance_zmw: number;
  article_review_zmw: number;
  methodology_design_zmw: number;
  billing_unit: GuideBillingUnit | string;
  pricing_notes: string | null;
  status: GuideApplicationStatus | string;
  reviewed_at: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ResearchGuideMessage {
  id: string;
  project_id: string;
  sender_id: string;
  message: string;
  created_at?: string;
}

export const EMPTY_DESIGN_NOTES: ResearchDesignNotes = {
  sampling: '',
  instruments: '',
  ethics: '',
  analysis_plan: '',
};

export const STARTER_RESEARCH_TEMPLATES: ResearchTemplate[] = [
  {
    id: 'builtin-dissertation',
    slug: 'standard-dissertation-5-chapter',
    title: '5-Chapter Dissertation Structure',
    category: 'dissertation',
    summary:
      'Classic undergraduate and postgraduate dissertation outline covering introduction through conclusions and recommendations.',
    locale: 'en',
    sections: [
      {
        section_key: 'ch1_introduction',
        title: 'Chapter 1: Introduction & Problem Statement',
        starter_md:
          '## Background of the Study\n\n## Statement of the Problem\n\n## Research Objectives\n- Primary objective:\n- Specific objectives:\n\n## Research Questions\n\n## Significance of the Study\n',
      },
      {
        section_key: 'ch2_literature_review',
        title: 'Chapter 2: Literature Review',
        starter_md:
          '## Theoretical Framework\n\n## Empirical Review\n\n## Identified Research Gap\n\n## Conceptual Framework\n',
      },
      {
        section_key: 'ch3_methodology',
        title: 'Chapter 3: Research Methodology',
        starter_md:
          '## Research Design\n\n## Target Population & Sampling\n\n## Data Collection Instruments\n\n## Data Analysis Plan\n\n## Ethical Considerations\n',
      },
      {
        section_key: 'ch4_findings',
        title: 'Chapter 4: Presentation & Analysis of Findings',
        starter_md:
          '## Response Rate & Demographics\n\n## Findings by Research Objective\n\n## Discussion of Key Patterns\n',
      },
      {
        section_key: 'ch5_conclusion',
        title: 'Chapter 5: Conclusion & Recommendations',
        starter_md:
          '## Summary of Key Findings\n\n## Conclusions\n\n## Recommendations\n\n## Areas for Further Research\n',
      },
    ],
  },
  {
    id: 'builtin-thesis',
    slug: 'postgraduate-thesis-outline',
    title: 'Postgraduate Thesis Outline',
    category: 'thesis',
    summary:
      'Structured Master’s / PhD thesis blueprint with abstract, conceptual synthesis, rigor checks, and policy implications.',
    locale: 'en',
    sections: [
      {
        section_key: 'abstract',
        title: 'Abstract',
        starter_md:
          '## Abstract\nSummarize context, research question, methodology, key results, and contribution in 250–350 words.\n',
      },
      {
        section_key: 'ch1_overview',
        title: 'Chapter 1: Study Overview & Scope',
        starter_md: '## Context\n\n## Problem & Hypotheses\n\n## Scope & Limitations\n',
      },
      {
        section_key: 'ch2_literature',
        title: 'Chapter 2: Critical Literature Review',
        starter_md: '## Key Debates\n\n## Comparative Synthesis\n\n## Research Gap\n',
      },
      {
        section_key: 'ch3_methodology',
        title: 'Chapter 3: Methodology & Rigor',
        starter_md:
          '## Philosophical Paradigm\n\n## Sampling Strategy\n\n## Validity / Reliability / Trustworthiness\n\n## Ethics Approval\n',
      },
      {
        section_key: 'ch4_results_discussion',
        title: 'Chapter 4: Results & Theoretical Discussion',
        starter_md: '## Empirical Results\n\n## Triangulation & Literature Comparison\n',
      },
      {
        section_key: 'ch5_implications',
        title: 'Chapter 5: Contributions & Implications',
        starter_md: '## Theoretical Contributions\n\n## Policy & Practice Recommendations\n',
      },
    ],
  },
  {
    id: 'builtin-article',
    slug: 'imrad-journal-article',
    title: 'IMRaD Journal Article',
    category: 'article',
    summary:
      'Concise peer-reviewed journal article template following Introduction, Methods, Results, and Discussion.',
    locale: 'en',
    sections: [
      {
        section_key: 'abstract_keywords',
        title: 'Abstract & Keywords',
        starter_md: '## Abstract\n\n**Keywords:** \n',
      },
      {
        section_key: 'introduction',
        title: 'Introduction',
        starter_md: '## Introduction\nDefine the problem, prior literature, and contribution.\n',
      },
      {
        section_key: 'methods',
        title: 'Methods',
        starter_md: '## Methods\nDescribe design, sample, instruments, ethics, and analysis.\n',
      },
      {
        section_key: 'results',
        title: 'Results',
        starter_md: '## Results\nReport findings objectively with tables/themes referenced.\n',
      },
      {
        section_key: 'discussion',
        title: 'Discussion & Conclusion',
        starter_md: '## Discussion\n\n## Limitations\n\n## Conclusion\n',
      },
    ],
  },
];

export function normalizeSlugKey(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'section';
}

export function parseCommaTags(raw: string | string[] | null | undefined): string[] {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((v) => String(v ?? '').trim()).filter(Boolean)));
  }
  return Array.from(
    new Set(
      String(raw ?? '')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
    )
  );
}

export function isSafeExternalUrl(raw: string | null | undefined): boolean {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return true;
  if (/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatOrcidOrProfileUrl(raw: string | null | undefined): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i.test(trimmed)) {
    return `https://orcid.org/${trimmed.toUpperCase()}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function parseDesignNotes(
  raw: ResearchDesignNotes | Record<string, unknown> | string | null | undefined
): ResearchDesignNotes {
  if (!raw) return { ...EMPTY_DESIGN_NOTES };
  let obj: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return {
        ...EMPTY_DESIGN_NOTES,
        analysis_plan: raw,
      };
    }
  } else if (typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  return {
    sampling: String(obj.sampling ?? ''),
    instruments: String(obj.instruments ?? ''),
    ethics: String(obj.ethics ?? ''),
    analysis_plan: String(obj.analysis_plan ?? ''),
  };
}

export function normalizeTemplateSections(raw: unknown): ResearchTemplateSection[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const results: ResearchTemplateSection[] = [];
  list.forEach((item, index) => {
    if (typeof item === 'string' && item.trim()) {
      results.push({
        section_key: normalizeSlugKey(item) || `section_${index + 1}`,
        title: item.trim(),
        starter_md: `## ${item.trim()}\n\n`,
      });
      return;
    }
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const title = String(rec.title ?? rec.name ?? `Section ${index + 1}`).trim();
      const key = String(rec.section_key ?? rec.key ?? normalizeSlugKey(title)).trim();
      const prompt = typeof rec.prompt === 'string' ? rec.prompt : undefined;
      const starter =
        typeof rec.starter_md === 'string'
          ? rec.starter_md
          : typeof rec.body === 'string'
          ? rec.body
          : `## ${title}\n\n${prompt ? `> Prompt: ${prompt}\n\n` : ''}`;
      results.push({
        section_key: normalizeSlugKey(key) || `section_${index + 1}`,
        title,
        prompt,
        starter_md: starter,
      });
    }
  });
  return results;
}

export function buildProjectMarkdownExport(
  project: ResearchProject,
  drafts: ResearchDraft[]
): string {
  const notes = parseDesignNotes(project.design_notes);
  const lines: string[] = [
    `# ${project.title}`,
    '',
    `- **Document Type:** ${project.doc_type}`,
    `- **Methodology:** ${project.methodology || 'Not selected'}`,
    `- **Assistance Mode:** ${project.assistance_mode || 'hybrid'}`,
    `- **Status:** ${project.status || 'active'}`,
  ];
  if (project.research_question?.trim()) {
    lines.push('', '## Research Question', '', project.research_question.trim());
  }
  if (notes.sampling || notes.instruments || notes.ethics || notes.analysis_plan) {
    lines.push('', '## Methodology Design Notes');
    if (notes.sampling.trim()) lines.push('', '### Sampling', notes.sampling.trim());
    if (notes.instruments.trim()) lines.push('', '### Instruments', notes.instruments.trim());
    if (notes.ethics.trim()) lines.push('', '### Ethics', notes.ethics.trim());
    if (notes.analysis_plan.trim()) lines.push('', '### Analysis Plan', notes.analysis_plan.trim());
  }
  for (const draft of drafts) {
    lines.push('', `---`, '', `# ${draft.title}`, '', draft.content_md.trim() || '_No content yet._');
  }
  return `${lines.join('\n')}\n`;
}

export function filterApprovedGuides(
  guides: LecturerGuideApplication[],
  search: string,
  methodologyFilter: string
): LecturerGuideApplication[] {
  const q = search.trim().toLowerCase();
  const meth = methodologyFilter.trim().toLowerCase();
  return guides.filter((g) => {
    if (String(g.status ?? '').toLowerCase() !== 'approved') return false;
    if (meth && meth !== 'all') {
      const methods = (g.methodologies ?? []).map((m) => m.toLowerCase());
      if (!methods.some((m) => m.includes(meth))) return false;
    }
    if (!q) return true;
    const haystack = [
      g.full_name,
      g.institution,
      g.department ?? '',
      g.highest_degree,
      g.bio ?? '',
      ...(g.expertise_areas ?? []),
      ...(g.methodologies ?? []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function validateProjectForm(params: {
  title: string;
  docType: string;
}): string | null {
  if (params.title.trim().length < 3) {
    return 'Enter a project title (at least 3 characters).';
  }
  if (!['dissertation', 'thesis', 'article'].includes(params.docType)) {
    return 'Select a valid document type (Dissertation, Thesis, or Article).';
  }
  return null;
}

export function parseZmwRate(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100) / 100;
}

export function normalizeBillingUnit(raw: string | null | undefined): GuideBillingUnit {
  if (raw === 'per_session' || raw === 'per_chapter' || raw === 'per_project') {
    return raw;
  }
  return 'per_project';
}

export function formatBillingUnitLabel(raw: string | null | undefined): string {
  switch (normalizeBillingUnit(raw)) {
    case 'per_session':
      return 'per session';
    case 'per_chapter':
      return 'per chapter';
    default:
      return 'per project';
  }
}

export function formatServiceLabel(raw: string | null | undefined): string {
  const found = GUIDE_SERVICE_OPTIONS.find((opt) => opt.key === raw);
  return found ? found.label : String(raw || 'Dissertation Guidance');
}

export function defaultServiceForDocType(docType: string | null | undefined): GuideServiceKey {
  if (docType === 'thesis') return 'thesis_guidance';
  if (docType === 'article') return 'article_review';
  return 'dissertation_guidance';
}

export function getGuideServiceRate(
  guide: Pick<
    LecturerGuideApplication,
    | 'dissertation_guidance_zmw'
    | 'thesis_guidance_zmw'
    | 'article_review_zmw'
    | 'methodology_design_zmw'
  >,
  serviceKey: GuideServiceKey | string | null | undefined
): number {
  const opt = GUIDE_SERVICE_OPTIONS.find((o) => o.key === serviceKey) ?? GUIDE_SERVICE_OPTIONS[0];
  const val = Number(guide[opt.column]);
  if (!Number.isFinite(val) || val < 0) return 0;
  return Math.round(val * 100) / 100;
}

export function formatZmwRateLabel(rate: number | null | undefined): string {
  const num = Number(rate);
  if (!Number.isFinite(num) || num <= 0) {
    return '0 ZMW / free';
  }
  const formatted = Number.isInteger(num)
    ? num.toLocaleString('en-ZM')
    : num.toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${formatted} ZMW`;
}

export function validateGuideApplicationForm(params: {
  fullName: string;
  institution: string;
  highestDegree: string;
  orcidOrProfileUrl: string;
  expertiseText: string;
  methodologies: string[];
  maxMentees: number;
  dissertationGuidanceZmw: string | number;
  thesisGuidanceZmw: string | number;
  articleReviewZmw: string | number;
  methodologyDesignZmw: string | number;
  billingUnit: string;
  pricingNotes?: string;
}): string | null {
  if (!params.fullName.trim()) return 'Enter your full name.';
  if (!params.institution.trim()) return 'Enter your institution.';
  if (!params.highestDegree.trim()) return 'Enter your highest degree (e.g. PhD, MSc).';
  if (!isSafeExternalUrl(params.orcidOrProfileUrl)) {
    return 'Enter a valid https:// profile URL or ORCID ID (e.g. 0000-0002-1825-0097).';
  }
  if (parseCommaTags(params.expertiseText).length === 0) {
    return 'Add at least one expertise tag (comma-separated).';
  }
  if (!Array.isArray(params.methodologies) || params.methodologies.length === 0) {
    return 'Select at least one methodology you supervise.';
  }
  if (!Number.isFinite(params.maxMentees) || params.maxMentees < 1 || params.maxMentees > 50) {
    return 'Max mentees must be between 1 and 50.';
  }

  const priceChecks: Array<{ label: string; raw: string | number }> = [
    { label: 'Dissertation Guidance', raw: params.dissertationGuidanceZmw },
    { label: 'Thesis Guidance', raw: params.thesisGuidanceZmw },
    { label: 'Article Review / Co-writing', raw: params.articleReviewZmw },
    { label: 'Methodology Design', raw: params.methodologyDesignZmw },
  ];
  for (const check of priceChecks) {
    const parsed = parseZmwRate(check.raw);
    if (parsed === null || parsed < 0) {
      return `Enter a valid ZMW rate (>= 0) for ${check.label}. Enter 0 if free.`;
    }
  }

  if (!['per_project', 'per_session', 'per_chapter'].includes(params.billingUnit)) {
    return 'Select a valid billing unit (per project, per session, or per chapter).';
  }

  if (params.pricingNotes && params.pricingNotes.length > 1000) {
    return 'Pricing notes must be 1,000 characters or fewer.';
  }

  return null;
}

export function validateGuideMessage(text: string): string | null {
  const clean = text.trim();
  if (!clean) return 'Write a message before sending.';
  if (clean.length > 3000) return 'Message is too long (maximum 3,000 characters).';
  return null;
}

export function buildKuzipaMethodologyPrompt(
  project: ResearchProject,
  designNotes: ResearchDesignNotes
): string {
  return [
    'You are Kuzipa AI, an academic research methodology advisor for university students.',
    `Project Title: ${project.title}`,
    `Document Type: ${project.doc_type}`,
    `Research Question: ${project.research_question || 'Not specified yet'}`,
    `Methodology: ${project.methodology || 'mixed_methods'}`,
    `Assistance Mode: ${project.assistance_mode || 'hybrid'}`,
    `Sampling Notes: ${designNotes.sampling || 'To be recommended'}`,
    `Instruments Notes: ${designNotes.instruments || 'To be recommended'}`,
    `Ethics Notes: ${designNotes.ethics || 'To be recommended'}`,
    `Analysis Plan Notes: ${designNotes.analysis_plan || 'To be recommended'}`,
    '',
    'Produce TWO clearly marked starter drafts in Markdown:',
    '1. A concise Chapter 3 / Methodology starter section (design justification, sampling, instruments, ethics, analysis plan).',
    '2. A practical Research Action Checklist & Chapter Plan (4-6 concrete steps).',
    'Be rigorous, specific, and tailored to the student’s research question.',
  ].join('\n');
}

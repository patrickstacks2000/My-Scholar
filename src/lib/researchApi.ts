import { askKuzipa, isValidUuid, logSupabaseError, supabase } from './supabase';
import type { SupportedLocale } from '../utils/i18n';
import {
  STARTER_RESEARCH_TEMPLATES,
  buildKuzipaMethodologyPrompt,
  formatBillingUnitLabel,
  formatOrcidOrProfileUrl,
  formatServiceLabel,
  formatZmwRateLabel,
  normalizeBillingUnit,
  normalizeSlugKey,
  normalizeTemplateSections,
  parseCommaTags,
  parseZmwRate,
  type AssistanceMode,
  type GuideBillingUnit,
  type GuideServiceKey,
  type LecturerGuideApplication,
  type ResearchDesignNotes,
  type ResearchDocType,
  type ResearchDraft,
  type ResearchGuideMessage,
  type ResearchMethodology,
  type ResearchProject,
  type ResearchTemplate,
  type ResearchTemplateSection,
} from '../utils/research';

const PROJECT_SELECT =
  'id, student_id, title, doc_type, research_question, methodology, assistance_mode, design_notes, guide_lecturer_id, selected_service, quoted_rate_zmw, status, created_at, updated_at';

const DRAFT_SELECT =
  'id, project_id, section_key, title, content_md, version, generated_by, updated_at';

const TEMPLATE_SELECT =
  'id, slug, title, category, summary, locale, sections, created_at';

const GUIDE_APP_SELECT =
  'id, user_id, full_name, institution, department, highest_degree, orcid_or_profile_url, expertise_areas, methodologies, max_mentees, bio, dissertation_guidance_zmw, thesis_guidance_zmw, article_review_zmw, methodology_design_zmw, billing_unit, pricing_notes, status, reviewed_at, created_at, updated_at';

function mapNonNegativeRate(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

function mapGuideApplicationRow(row: Record<string, unknown>, defaultStatus: string): LecturerGuideApplication {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    full_name: String(row.full_name || (defaultStatus === 'approved' ? 'Lecturer' : '')),
    institution: String(row.institution || ''),
    department: row.department ? String(row.department) : null,
    highest_degree: String(row.highest_degree || ''),
    orcid_or_profile_url: row.orcid_or_profile_url ? String(row.orcid_or_profile_url) : null,
    expertise_areas: parseCommaTags(row.expertise_areas as string[] | string | null),
    methodologies: parseCommaTags(row.methodologies as string[] | string | null),
    max_mentees: Number(row.max_mentees || 5),
    bio: row.bio ? String(row.bio) : null,
    dissertation_guidance_zmw: mapNonNegativeRate(row.dissertation_guidance_zmw),
    thesis_guidance_zmw: mapNonNegativeRate(row.thesis_guidance_zmw),
    article_review_zmw: mapNonNegativeRate(row.article_review_zmw),
    methodology_design_zmw: mapNonNegativeRate(row.methodology_design_zmw),
    billing_unit: normalizeBillingUnit(row.billing_unit ? String(row.billing_unit) : null),
    pricing_notes: row.pricing_notes ? String(row.pricing_notes) : null,
    status: String(row.status || defaultStatus),
    reviewed_at: row.reviewed_at ? String(row.reviewed_at) : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

const GUIDE_MESSAGE_SELECT =
  'id, project_id, sender_id, message, created_at';

async function sendInAppNotificationBestEffort(params: {
  userId: string;
  title: string;
  body: string;
  category?: string;
  actionUrl?: string;
}): Promise<void> {
  if (!isValidUuid(params.userId)) return;
  try {
    const { error } = await supabase.from('notifications').insert({
      user_id: params.userId,
      category: params.category || 'research',
      title: params.title.slice(0, 140),
      body: params.body.slice(0, 500),
      action_url: params.actionUrl || '/?section=research',
    });
    if (error) {
      logSupabaseError('notifications', 'insert', error);
    }
  } catch {
    // Non-blocking notification failure should never break primary research workflows
  }
}

export async function updateProfilePreferredLocale(
  userId: string | null | undefined,
  locale: SupportedLocale
): Promise<boolean> {
  if (!userId || !isValidUuid(userId)) return false;
  try {
    const { error } = await supabase
      .from('profiles')
      .update({ preferred_locale: locale })
      .eq('id', userId);
    if (error) {
      logSupabaseError('profiles', 'update_preferred_locale', error);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function fetchResearchProjects(userId: string): Promise<ResearchProject[]> {
  if (!isValidUuid(userId)) return [];
  const { data, error } = await supabase
    .from('research_projects')
    .select(PROJECT_SELECT)
    .or(`student_id.eq.${userId},guide_lecturer_id.eq.${userId}`)
    .order('updated_at', { ascending: false });

  if (error) {
    logSupabaseError('research_projects', 'select', error);
    throw new Error(error.message || 'Unable to load research projects.');
  }
  return (data ?? []) as ResearchProject[];
}

export async function createResearchProject(params: {
  studentId: string;
  title: string;
  docType: ResearchDocType;
  researchQuestion?: string;
  methodology?: ResearchMethodology;
  assistanceMode?: AssistanceMode;
}): Promise<ResearchProject> {
  if (!isValidUuid(params.studentId)) {
    throw new Error('Sign in with a valid account to create a research project.');
  }
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('research_projects')
    .insert({
      student_id: params.studentId,
      title: params.title.trim(),
      doc_type: params.docType,
      research_question: params.researchQuestion?.trim() || null,
      methodology: params.methodology || 'mixed_methods',
      assistance_mode: params.assistanceMode || 'hybrid',
      design_notes: {
        sampling: '',
        instruments: '',
        ethics: '',
        analysis_plan: '',
      },
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select(PROJECT_SELECT)
    .single();

  if (error || !data) {
    logSupabaseError('research_projects', 'insert', error);
    throw new Error(error?.message || 'Unable to create research project.');
  }
  return data as ResearchProject;
}

export async function updateResearchProject(
  projectId: string,
  patch: Partial<{
    title: string;
    doc_type: ResearchDocType;
    research_question: string | null;
    methodology: ResearchMethodology | null;
    assistance_mode: AssistanceMode | null;
    design_notes: ResearchDesignNotes;
    guide_lecturer_id: string | null;
    selected_service: GuideServiceKey | null;
    quoted_rate_zmw: number | null;
    status: string;
  }>
): Promise<ResearchProject> {
  if (!isValidUuid(projectId)) {
    throw new Error('Invalid project identifier.');
  }
  const { data, error } = await supabase
    .from('research_projects')
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq('id', projectId)
    .select(PROJECT_SELECT)
    .single();

  if (error || !data) {
    logSupabaseError('research_projects', 'update', error);
    throw new Error(error?.message || 'Unable to update research project.');
  }
  return data as ResearchProject;
}

export async function deleteResearchProject(projectId: string): Promise<void> {
  if (!isValidUuid(projectId)) {
    throw new Error('Invalid project identifier.');
  }
  const { error } = await supabase
    .from('research_projects')
    .delete()
    .eq('id', projectId);

  if (error) {
    logSupabaseError('research_projects', 'delete', error);
    throw new Error(error.message || 'Unable to delete research project.');
  }
}

export async function fetchResearchDrafts(projectId: string): Promise<ResearchDraft[]> {
  if (!isValidUuid(projectId)) return [];
  const { data, error } = await supabase
    .from('research_drafts')
    .select(DRAFT_SELECT)
    .eq('project_id', projectId)
    .order('updated_at', { ascending: true });

  if (error) {
    logSupabaseError('research_drafts', 'select', error);
    throw new Error(error.message || 'Unable to load section drafts.');
  }
  return (data ?? []) as ResearchDraft[];
}

async function resolveDraftAuthorId(explicitAuthorId?: string | null): Promise<string> {
  if (explicitAuthorId && isValidUuid(explicitAuthorId)) {
    return explicitAuthorId;
  }
  const { data } = await supabase.auth.getUser();
  const uid = data?.user?.id;
  if (uid && isValidUuid(uid)) {
    return uid;
  }
  throw new Error('Sign in with a valid account before saving research drafts.');
}

export async function upsertResearchDraft(params: {
  projectId: string;
  authorId?: string | null;
  sectionKey: string;
  title: string;
  contentMd: string;
  generatedBy?: string;
}): Promise<ResearchDraft> {
  if (!isValidUuid(params.projectId)) {
    throw new Error('Invalid project identifier.');
  }
  const sectionKey = normalizeSlugKey(params.sectionKey || params.title);
  const nowIso = new Date().toISOString();

  const { data: existing, error: selectError } = await supabase
    .from('research_drafts')
    .select('id, version')
    .eq('project_id', params.projectId)
    .eq('section_key', sectionKey)
    .maybeSingle();

  if (selectError) {
    logSupabaseError('research_drafts', 'select_existing', selectError);
  }

  if (existing?.id) {
    const nextVersion = Number(existing.version || 0) + 1;
    const { data, error } = await supabase
      .from('research_drafts')
      .update({
        title: params.title.trim(),
        content_md: params.contentMd,
        version: nextVersion,
        generated_by: params.generatedBy || 'user',
        updated_at: nowIso,
      })
      .eq('id', existing.id)
      .select(DRAFT_SELECT)
      .single();

    if (error || !data) {
      logSupabaseError('research_drafts', 'update', error);
      throw new Error(error?.message || 'Unable to save draft section.');
    }
    return data as ResearchDraft;
  }

  const authorId = await resolveDraftAuthorId(params.authorId);
  const { data, error } = await supabase
    .from('research_drafts')
    .insert({
      project_id: params.projectId,
      author_id: authorId,
      section_key: sectionKey,
      title: params.title.trim(),
      content_md: params.contentMd,
      version: 1,
      generated_by: params.generatedBy || 'user',
      updated_at: nowIso,
    })
    .select(DRAFT_SELECT)
    .single();

  if (error || !data) {
    logSupabaseError('research_drafts', 'insert', error);
    throw new Error(error?.message || 'Unable to create draft section.');
  }
  return data as ResearchDraft;
}

export async function instantiateTemplateIntoProject(
  projectId: string,
  sections: ResearchTemplateSection[],
  existingDrafts: ResearchDraft[],
  authorId?: string | null
): Promise<{ created: ResearchDraft[]; skippedCount: number }> {
  if (!isValidUuid(projectId)) {
    throw new Error('Invalid project identifier.');
  }
  const existingKeys = new Set(existingDrafts.map((d) => normalizeSlugKey(d.section_key)));
  const missing = sections.filter((s) => !existingKeys.has(normalizeSlugKey(s.section_key)));
  const skippedCount = sections.length - missing.length;

  if (missing.length === 0) {
    return { created: [], skippedCount };
  }

  const resolvedAuthorId = await resolveDraftAuthorId(authorId);
  const nowIso = new Date().toISOString();
  const rows = missing.map((s) => ({
    project_id: projectId,
    author_id: resolvedAuthorId,
    section_key: normalizeSlugKey(s.section_key),
    title: s.title.trim(),
    content_md: s.starter_md || `## ${s.title.trim()}\n\n`,
    version: 1,
    generated_by: 'template',
    updated_at: nowIso,
  }));

  const { data, error } = await supabase
    .from('research_drafts')
    .insert(rows)
    .select(DRAFT_SELECT);

  if (error) {
    logSupabaseError('research_drafts', 'insert_template', error);
    throw new Error(error.message || 'Unable to add template chapters.');
  }

  return { created: (data ?? []) as ResearchDraft[], skippedCount };
}

export async function fetchResearchTemplates(locale?: SupportedLocale): Promise<{
  templates: ResearchTemplate[];
  usedFallback: boolean;
}> {
  try {
    const { data, error } = await supabase
      .from('research_templates')
      .select(TEMPLATE_SELECT)
      .order('created_at', { ascending: true });

    if (error) {
      logSupabaseError('research_templates', 'select', error);
      return { templates: STARTER_RESEARCH_TEMPLATES, usedFallback: true };
    }

    const mapped: ResearchTemplate[] = (data ?? []).map((row) => ({
      id: String(row.id),
      slug: String(row.slug),
      title: String(row.title),
      category: row.category ? String(row.category) : null,
      summary: row.summary ? String(row.summary) : null,
      locale: row.locale ? String(row.locale) : 'en',
      sections: normalizeTemplateSections(row.sections),
      created_at: row.created_at ? String(row.created_at) : undefined,
    })).filter((tpl) => tpl.sections.length > 0);

    if (mapped.length === 0) {
      return { templates: STARTER_RESEARCH_TEMPLATES, usedFallback: true };
    }

    if (locale) {
      mapped.sort((a, b) => {
        const aMatch = a.locale === locale ? 0 : a.locale === 'en' ? 1 : 2;
        const bMatch = b.locale === locale ? 0 : b.locale === 'en' ? 1 : 2;
        return aMatch - bMatch;
      });
    }

    return { templates: mapped, usedFallback: false };
  } catch {
    return { templates: STARTER_RESEARCH_TEMPLATES, usedFallback: true };
  }
}

export async function fetchApprovedLecturerGuides(): Promise<LecturerGuideApplication[]> {
  const { data, error } = await supabase
    .from('lecturer_guide_applications')
    .select(GUIDE_APP_SELECT)
    .eq('status', 'approved')
    .order('full_name', { ascending: true });

  if (error) {
    logSupabaseError('lecturer_guide_applications', 'select_approved', error);
    throw new Error(error.message || 'Unable to load dissertation guides.');
  }

  return ((data ?? []) as Array<Record<string, unknown>>).map((row) =>
    mapGuideApplicationRow(row, 'approved')
  );
}

export async function fetchOwnLecturerGuideApplication(
  userId: string
): Promise<LecturerGuideApplication | null> {
  if (!isValidUuid(userId)) return null;
  const { data, error } = await supabase
    .from('lecturer_guide_applications')
    .select(GUIDE_APP_SELECT)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    logSupabaseError('lecturer_guide_applications', 'select_own', error);
    throw new Error(error.message || 'Unable to load your guide application.');
  }
  if (!data) return null;

  return mapGuideApplicationRow(data as Record<string, unknown>, 'pending');
}

export async function submitLecturerGuideApplication(params: {
  userId: string;
  existingApplicationId?: string | null;
  fullName: string;
  institution: string;
  department: string;
  highestDegree: string;
  orcidOrProfileUrl: string;
  expertiseAreas: string[];
  methodologies: string[];
  maxMentees: number;
  bio: string;
  dissertationGuidanceZmw: number;
  thesisGuidanceZmw: number;
  articleReviewZmw: number;
  methodologyDesignZmw: number;
  billingUnit: GuideBillingUnit;
  pricingNotes: string;
}): Promise<LecturerGuideApplication> {
  if (!isValidUuid(params.userId)) {
    throw new Error('Sign in with a valid account to apply as a guide.');
  }

  const dissertationRate = parseZmwRate(params.dissertationGuidanceZmw);
  const thesisRate = parseZmwRate(params.thesisGuidanceZmw);
  const articleRate = parseZmwRate(params.articleReviewZmw);
  const methodologyRate = parseZmwRate(params.methodologyDesignZmw);
  if (
    dissertationRate === null ||
    dissertationRate < 0 ||
    thesisRate === null ||
    thesisRate < 0 ||
    articleRate === null ||
    articleRate < 0 ||
    methodologyRate === null ||
    methodologyRate < 0
  ) {
    throw new Error('All ZMW service rates must be valid numbers >= 0.');
  }

  const safeProfileUrl = formatOrcidOrProfileUrl(params.orcidOrProfileUrl);
  const nowIso = new Date().toISOString();

  // Security: NEVER allow client-side status escalation. Every submission or
  // resubmission from the client is strictly forced to status: 'pending'.
  const payload = {
    full_name: params.fullName.trim(),
    institution: params.institution.trim(),
    department: params.department.trim() || null,
    highest_degree: params.highestDegree.trim(),
    orcid_or_profile_url: safeProfileUrl,
    expertise_areas: parseCommaTags(params.expertiseAreas),
    methodologies: parseCommaTags(params.methodologies),
    max_mentees: Math.max(1, Math.min(50, Math.round(params.maxMentees))),
    bio: params.bio.trim() || null,
    dissertation_guidance_zmw: dissertationRate,
    thesis_guidance_zmw: thesisRate,
    article_review_zmw: articleRate,
    methodology_design_zmw: methodologyRate,
    billing_unit: normalizeBillingUnit(params.billingUnit),
    pricing_notes: params.pricingNotes.trim() || null,
    status: 'pending' as const,
    updated_at: nowIso,
  };

  if (params.existingApplicationId && isValidUuid(params.existingApplicationId)) {
    const { data, error } = await supabase
      .from('lecturer_guide_applications')
      .update(payload)
      .eq('id', params.existingApplicationId)
      .eq('user_id', params.userId)
      .select(GUIDE_APP_SELECT)
      .single();

    if (error || !data) {
      logSupabaseError('lecturer_guide_applications', 'update', error);
      throw new Error(error?.message || 'Unable to update guide application.');
    }
    return mapGuideApplicationRow(data as Record<string, unknown>, 'pending');
  }

  const { data, error } = await supabase
    .from('lecturer_guide_applications')
    .insert({
      user_id: params.userId,
      ...payload,
      created_at: nowIso,
    })
    .select(GUIDE_APP_SELECT)
    .single();

  if (error || !data) {
    logSupabaseError('lecturer_guide_applications', 'insert', error);
    throw new Error(error?.message || 'Unable to submit guide application.');
  }
  return mapGuideApplicationRow(data as Record<string, unknown>, 'pending');
}

export async function assignGuideToProject(params: {
  projectId: string;
  guideUserId: string;
  guideName: string;
  projectTitle: string;
  studentName: string;
  selectedService: GuideServiceKey;
  quotedRateZmw: number;
  billingUnit: string;
}): Promise<ResearchProject> {
  const safeRate = parseZmwRate(params.quotedRateZmw);
  if (safeRate === null || safeRate < 0) {
    throw new Error('Quoted service rate must be a valid non-negative ZMW amount.');
  }

  const updated = await updateResearchProject(params.projectId, {
    guide_lecturer_id: params.guideUserId,
    selected_service: params.selectedService,
    quoted_rate_zmw: safeRate,
  });

  const serviceLabel = formatServiceLabel(params.selectedService);
  const rateLabel = formatZmwRateLabel(safeRate);
  const unitText = safeRate > 0 ? ` (${formatBillingUnitLabel(params.billingUnit)})` : '';

  await sendInAppNotificationBestEffort({
    userId: params.guideUserId,
    category: 'research',
    title: 'New dissertation guide request',
    body: `${params.studentName} assigned you as guide on "${params.projectTitle}" for ${serviceLabel} — ${rateLabel}${unitText}.`,
    actionUrl: '/?section=research',
  });

  return updated;
}

export async function fetchGuideMessages(projectId: string): Promise<ResearchGuideMessage[]> {
  if (!isValidUuid(projectId)) return [];
  const { data, error } = await supabase
    .from('research_guide_messages')
    .select(GUIDE_MESSAGE_SELECT)
    .eq('project_id', projectId)
    .order('created_at', { ascending: true });

  if (error) {
    logSupabaseError('research_guide_messages', 'select', error);
    throw new Error(error.message || 'Unable to load feedback thread.');
  }
  return (data ?? []) as ResearchGuideMessage[];
}

export async function sendGuideMessage(params: {
  projectId: string;
  senderId: string;
  senderName: string;
  recipientUserId?: string | null;
  projectTitle: string;
  message: string;
}): Promise<ResearchGuideMessage> {
  if (!isValidUuid(params.projectId) || !isValidUuid(params.senderId)) {
    throw new Error('Invalid project or sender identifier.');
  }
  const cleanMessage = params.message.trim();
  const { data, error } = await supabase
    .from('research_guide_messages')
    .insert({
      project_id: params.projectId,
      sender_id: params.senderId,
      message: cleanMessage,
    })
    .select(GUIDE_MESSAGE_SELECT)
    .single();

  if (error || !data) {
    logSupabaseError('research_guide_messages', 'insert', error);
    throw new Error(error?.message || 'Unable to send feedback message.');
  }

  if (params.recipientUserId && params.recipientUserId !== params.senderId) {
    await sendInAppNotificationBestEffort({
      userId: params.recipientUserId,
      category: 'research',
      title: `Research feedback on "${params.projectTitle}"`,
      body: `${params.senderName}: ${cleanMessage.slice(0, 140)}`,
      actionUrl: '/?section=research',
    });
  }

  return data as ResearchGuideMessage;
}

export async function generateMethodologyDraftsWithKuzipa(
  project: ResearchProject,
  designNotes: ResearchDesignNotes,
  authorId?: string | null
): Promise<{ draft: ResearchDraft; reply: string }> {
  const prompt = buildKuzipaMethodologyPrompt(project, designNotes);
  const response = await askKuzipa({
    mode: 'assignment_assistant',
    message: prompt,
    history: [],
    matchedResources: [],
  });

  const reply = (response.reply || '').trim();
  if (!reply) {
    throw new Error('Kuzipa AI returned an empty methodology draft. Please try again.');
  }

  const draft = await upsertResearchDraft({
    projectId: project.id,
    authorId: authorId || project.student_id,
    sectionKey: 'methodology_starter',
    title: 'Methodology Starter Draft (Kuzipa AI)',
    contentMd: reply,
    generatedBy: 'kuzipa',
  });

  return { draft, reply };
}

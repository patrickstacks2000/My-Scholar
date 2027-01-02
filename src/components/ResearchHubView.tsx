import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Compass,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Heading2,
  Heading3,
  Layers,
  List,
  ListOrdered,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Quote,
  Send,
  Sparkles,
  Table2,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import type { Profile } from '../utils/academic';
import { useLocale } from '../contexts/LocaleContext';
import { ResearchAcademicPreview } from './ResearchAcademicPreview';
import {
  computeResearchTextStats,
  countResearchTables,
  exportResearchProjectAsDocx,
  exportResearchProjectAsPdf,
  exportResearchProjectAsXlsx,
  exportResearchProjectMixedBundle,
  hasResearchTables,
} from '../utils/researchExport';
import {
  defaultServiceForDocType,
  EMPTY_DESIGN_NOTES,
  extractTopicsAndSubtopics,
  filterApprovedGuides,
  formatBillingUnitLabel,
  formatOrcidOrProfileUrl,
  formatServiceLabel,
  formatZmwRateLabel,
  getGuideServiceRate,
  GUIDE_BILLING_UNIT_OPTIONS,
  GUIDE_SERVICE_OPTIONS,
  normalizeBillingUnit,
  normalizeSlugKey,
  parseCommaTags,
  parseDesignNotes,
  parseZmwRate,
  validateGuideApplicationForm,
  validateGuideMessage,
  validateProjectForm,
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
} from '../utils/research';
import {
  assignGuideToProject,
  createResearchProject,
  deleteResearchProject,
  fetchApprovedLecturerGuides,
  fetchGuideMessages,
  fetchOwnLecturerGuideApplication,
  fetchResearchDrafts,
  fetchResearchProjects,
  fetchResearchTemplates,
  generateMethodologyDraftsWithKuzipa,
  instantiateTemplateIntoProject,
  sendGuideMessage,
  submitLecturerGuideApplication,
  updateResearchProject,
  upsertResearchDraft,
} from '../lib/researchApi';

type ResearchSubTab = 'projects' | 'templates' | 'methodology' | 'guides' | 'apply';

interface ResearchHubViewProps {
  profile: Profile;
}

const METHODOLOGY_OPTIONS: Array<{ value: ResearchMethodology; label: string; desc: string }> = [
  {
    value: 'qualitative',
    label: 'Qualitative',
    desc: 'Interviews, thematic analysis, case studies, and phenomenology.',
  },
  {
    value: 'quantitative',
    label: 'Quantitative',
    desc: 'Surveys, experiments, statistical inference, and regression models.',
  },
  {
    value: 'mixed_methods',
    label: 'Mixed Methods',
    desc: 'Integrated numeric data and qualitative insights with triangulation.',
  },
];

const ASSISTANCE_OPTIONS: Array<{ value: AssistanceMode; label: string; desc: string }> = [
  { value: 'kuzipa', label: 'Kuzipa AI', desc: 'Fast AI-assisted structure and starter drafts.' },
  { value: 'lecturer', label: 'Lecturer Guide', desc: 'Direct supervision from a vetted academic.' },
  { value: 'hybrid', label: 'Hybrid (Recommended)', desc: 'Kuzipa AI drafts reviewed by your guide.' },
];

const GUIDE_METHODOLOGY_CHOICES = ['qualitative', 'quantitative', 'mixed_methods'] as const;

export function ResearchHubView({ profile }: ResearchHubViewProps) {
  const { locale, t } = useLocale();
  const [subTab, setSubTab] = useState<ResearchSubTab>('projects');

  // Shared core state
  const [projects, setProjects] = useState<ResearchProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<ResearchDraft[]>([]);
  const [activeDraftKey, setActiveDraftKey] = useState<string | null>(null);
  const [templates, setTemplates] = useState<ResearchTemplate[]>([]);
  const [templatesUsedFallback, setTemplatesUsedFallback] = useState(false);
  const [guides, setGuides] = useState<LecturerGuideApplication[]>([]);
  const [ownApplication, setOwnApplication] = useState<LecturerGuideApplication | null>(null);
  const [guideMessages, setGuideMessages] = useState<ResearchGuideMessage[]>([]);

  // Loading & feedback
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Project creation form
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [newProjectDocType, setNewProjectDocType] = useState<ResearchDocType>('dissertation');
  const [newProjectQuestion, setNewProjectQuestion] = useState('');

  // Active project editor fields
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSectionKey, setDraftSectionKey] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [autosaveStatus, setAutosaveStatus] = useState<'idle' | 'unsaved' | 'saving' | 'saved' | 'error'>('idle');
  const [questionEdit, setQuestionEdit] = useState('');
  const [showAddSection, setShowAddSection] = useState(false);
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastSavedSnapshotRef = useRef<string>('');
  const [expandedTemplateId, setExpandedTemplateId] = useState<string | null>(null);
  const [draftViewMode, setDraftViewMode] = useState<'edit' | 'preview'>('preview');

  // Methodology designer fields
  const [methodology, setMethodology] = useState<ResearchMethodology>('mixed_methods');
  const [assistanceMode, setAssistanceMode] = useState<AssistanceMode>('hybrid');
  const [designNotes, setDesignNotes] = useState<ResearchDesignNotes>({ ...EMPTY_DESIGN_NOTES });
  const [kuzipaPreview, setKuzipaPreview] = useState<string | null>(null);

  // Guide directory & feedback thread
  const [guideSearch, setGuideSearch] = useState('');
  const [guideMethodFilter, setGuideMethodFilter] = useState<string>('all');
  const [selectedServiceByGuide, setSelectedServiceByGuide] = useState<
    Record<string, GuideServiceKey>
  >({});
  const [messageInput, setMessageInput] = useState('');

  // Lecturer guide application form
  const [appFullName, setAppFullName] = useState(profile.full_name || '');
  const [appInstitution, setAppInstitution] = useState(profile.institution_name || '');
  const [appDepartment, setAppDepartment] = useState(profile.department || '');
  const [appDegree, setAppDegree] = useState(profile.qualifications || '');
  const [appOrcidUrl, setAppOrcidUrl] = useState('');
  const [appExpertise, setAppExpertise] = useState(profile.specialization || '');
  const [appMethodologies, setAppMethodologies] = useState<string[]>(['mixed_methods']);
  const [appMaxMentees, setAppMaxMentees] = useState(5);
  const [appBio, setAppBio] = useState(profile.bio || '');
  const [appDissertationZmw, setAppDissertationZmw] = useState('0');
  const [appThesisZmw, setAppThesisZmw] = useState('0');
  const [appArticleZmw, setAppArticleZmw] = useState('0');
  const [appMethodologyZmw, setAppMethodologyZmw] = useState('0');
  const [appBillingUnit, setAppBillingUnit] = useState<GuideBillingUnit>('per_project');
  const [appPricingNotes, setAppPricingNotes] = useState('');

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId]
  );

  const activeDraft = useMemo(
    () => drafts.find((d) => d.section_key === activeDraftKey) ?? null,
    [drafts, activeDraftKey]
  );

  const assignedGuide = useMemo(() => {
    if (!activeProject?.guide_lecturer_id) return null;
    return guides.find((g) => g.user_id === activeProject.guide_lecturer_id) ?? null;
  }, [activeProject, guides]);

  const filteredGuides = useMemo(
    () => filterApprovedGuides(guides, guideSearch, guideMethodFilter),
    [guides, guideSearch, guideMethodFilter]
  );

  const projectHasTables = useMemo(() => hasResearchTables(drafts), [drafts]);
  const projectTableCount = useMemo(() => countResearchTables(drafts), [drafts]);
  const canDownloadOwnDraft = Boolean(
    activeProject && activeProject.student_id === profile.id
  );

  const showSuccess = useCallback((msg: string) => {
    setErrorMsg(null);
    setSuccessMsg(msg);
  }, []);

  const showError = useCallback((err: unknown, fallback: string) => {
    setSuccessMsg(null);
    setErrorMsg(err instanceof Error ? err.message : fallback);
  }, []);

  // Load initial workspace data
  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [projectRows, templateResult, guideRows, ownApp] = await Promise.all([
        fetchResearchProjects(profile.id).catch((err) => {
          console.warn('[ResearchHub] projects load warning:', err);
          return [] as ResearchProject[];
        }),
        fetchResearchTemplates(locale),
        fetchApprovedLecturerGuides().catch((err) => {
          console.warn('[ResearchHub] guides load warning:', err);
          return [] as LecturerGuideApplication[];
        }),
        fetchOwnLecturerGuideApplication(profile.id).catch((err) => {
          console.warn('[ResearchHub] own application load warning:', err);
          return null;
        }),
      ]);

      setProjects(projectRows);
      setActiveProjectId((curr) =>
        curr && projectRows.some((p) => p.id === curr)
          ? curr
          : projectRows[0]?.id ?? null
      );
      setTemplates(templateResult.templates);
      setTemplatesUsedFallback(templateResult.usedFallback);
      setGuides(guideRows);
      setOwnApplication(ownApp);

      if (ownApp) {
        setAppFullName(ownApp.full_name);
        setAppInstitution(ownApp.institution);
        setAppDepartment(ownApp.department || '');
        setAppDegree(ownApp.highest_degree);
        setAppOrcidUrl(ownApp.orcid_or_profile_url || '');
        setAppExpertise((ownApp.expertise_areas || []).join(', '));
        setAppMethodologies(
          ownApp.methodologies?.length ? ownApp.methodologies : ['mixed_methods']
        );
        setAppMaxMentees(ownApp.max_mentees || 5);
        setAppBio(ownApp.bio || '');
        setAppDissertationZmw(String(ownApp.dissertation_guidance_zmw ?? 0));
        setAppThesisZmw(String(ownApp.thesis_guidance_zmw ?? 0));
        setAppArticleZmw(String(ownApp.article_review_zmw ?? 0));
        setAppMethodologyZmw(String(ownApp.methodology_design_zmw ?? 0));
        setAppBillingUnit(normalizeBillingUnit(ownApp.billing_unit));
        setAppPricingNotes(ownApp.pricing_notes || '');
      }
    } catch (err) {
      showError(err, 'Could not load research workspace.');
    } finally {
      setLoading(false);
    }
  }, [profile.id, locale, showError]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  // Sync methodology fields & drafts when active project changes
  useEffect(() => {
    if (!activeProject) {
      setDrafts([]);
      setActiveDraftKey(null);
      setGuideMessages([]);
      setQuestionEdit('');
      setMethodology('mixed_methods');
      setAssistanceMode('hybrid');
      setDesignNotes({ ...EMPTY_DESIGN_NOTES });
      return;
    }

    setQuestionEdit(activeProject.research_question || '');
    const m = String(activeProject.methodology || 'mixed_methods');
    setMethodology(
      m === 'qualitative' || m === 'quantitative' || m === 'mixed_methods'
        ? m
        : 'mixed_methods'
    );
    const mode = String(activeProject.assistance_mode || 'hybrid');
    setAssistanceMode(
      mode === 'kuzipa' || mode === 'lecturer' || mode === 'hybrid' ? mode : 'hybrid'
    );
    setDesignNotes(parseDesignNotes(activeProject.design_notes));
    setKuzipaPreview(null);

    let cancelled = false;
    Promise.all([
      fetchResearchDrafts(activeProject.id).catch(() => [] as ResearchDraft[]),
      fetchGuideMessages(activeProject.id).catch(() => [] as ResearchGuideMessage[]),
    ]).then(([draftRows, msgRows]) => {
      if (cancelled) return;
      setDrafts(draftRows);
      setActiveDraftKey((prev) =>
        prev && draftRows.some((d) => d.section_key === prev)
          ? prev
          : draftRows[0]?.section_key ?? null
      );
      setGuideMessages(msgRows);
    });

    return () => {
      cancelled = true;
    };
  }, [activeProject]);

  // Populate editor inputs when active draft changes
  useEffect(() => {
    if (activeDraft) {
      setDraftTitle(activeDraft.title);
      setDraftSectionKey(activeDraft.section_key);
      setDraftContent(activeDraft.content_md);
      lastSavedSnapshotRef.current = `${activeDraft.section_key}::${activeDraft.title}::${activeDraft.content_md}`;
      setAutosaveStatus('saved');
    } else {
      setDraftTitle('');
      setDraftSectionKey('');
      setDraftContent('');
      lastSavedSnapshotRef.current = '';
      setAutosaveStatus('idle');
    }
  }, [activeDraft]);

  // Debounced autosave for active draft edits
  useEffect(() => {
    if (!activeProject || !activeDraft || !draftTitle.trim()) return;
    const currentSnapshot = `${draftSectionKey || activeDraft.section_key}::${draftTitle}::${draftContent}`;
    if (currentSnapshot === lastSavedSnapshotRef.current) return;

    setAutosaveStatus('unsaved');
    const timer = window.setTimeout(() => {
      setAutosaveStatus('saving');
      void upsertResearchDraft({
        projectId: activeProject.id,
        authorId: profile.id,
        sectionKey: draftSectionKey || activeDraft.section_key,
        title: draftTitle,
        contentMd: draftContent,
        generatedBy: activeDraft.generated_by || 'user',
      })
        .then((saved) => {
          lastSavedSnapshotRef.current = `${saved.section_key}::${saved.title}::${saved.content_md}`;
          setDrafts((prev) =>
            prev.map((d) => (d.section_key === saved.section_key ? saved : d))
          );
          setAutosaveStatus('saved');
        })
        .catch(() => {
          setAutosaveStatus('error');
        });
    }, 1800);

    return () => window.clearTimeout(timer);
  }, [activeProject, activeDraft, draftSectionKey, draftTitle, draftContent, profile.id]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateProjectForm({
      title: newProjectTitle,
      docType: newProjectDocType,
    });
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }
    setBusyAction('create-project');
    try {
      const created = await createResearchProject({
        studentId: profile.id,
        title: newProjectTitle,
        docType: newProjectDocType,
        researchQuestion: newProjectQuestion,
      });
      setProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
      setNewProjectTitle('');
      setNewProjectQuestion('');
      setShowNewProject(false);
      showSuccess(`Created "${created.title}". Start drafting or apply a template.`);
    } catch (err) {
      showError(err, 'Failed to create project.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteProject = async () => {
    if (!activeProject) return;
    if (activeProject.student_id !== profile.id) {
      setErrorMsg('Only the project owner can delete this research project.');
      return;
    }
    setBusyAction('delete-project');
    try {
      await deleteResearchProject(activeProject.id);
      setProjects((prev) => {
        const next = prev.filter((p) => p.id !== activeProject.id);
        setActiveProjectId(next[0]?.id ?? null);
        return next;
      });
      showSuccess('Project deleted.');
    } catch (err) {
      showError(err, 'Failed to delete project.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveResearchQuestion = async () => {
    if (!activeProject) return;
    setBusyAction('save-question');
    try {
      const updated = await updateResearchProject(activeProject.id, {
        research_question: questionEdit.trim() || null,
      });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      showSuccess('Research question updated.');
    } catch (err) {
      showError(err, 'Could not update research question.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newSectionTitle.trim()) return;
    setBusyAction('add-section');
    try {
      const key = normalizeSlugKey(newSectionTitle);
      const saved = await upsertResearchDraft({
        projectId: activeProject.id,
        authorId: profile.id,
        sectionKey: key,
        title: newSectionTitle.trim(),
        contentMd: `${newSectionTitle.trim()}\n\nWrite your main findings, arguments, and supporting evidence here.\n`,
        generatedBy: 'user',
      });
      setDrafts((prev) => {
        const exists = prev.some((d) => d.section_key === saved.section_key);
        return exists
          ? prev.map((d) => (d.section_key === saved.section_key ? saved : d))
          : [...prev, saved];
      });
      setActiveDraftKey(saved.section_key);
      setNewSectionTitle('');
      setShowAddSection(false);
      showSuccess(`Added section "${saved.title}".`);
    } catch (err) {
      showError(err, 'Could not add draft section.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDraft = async () => {
    if (!activeProject || !draftTitle.trim()) {
      setErrorMsg('Add a section title before saving.');
      return;
    }
    setBusyAction('save-draft');
    setAutosaveStatus('saving');
    try {
      const saved = await upsertResearchDraft({
        projectId: activeProject.id,
        authorId: profile.id,
        sectionKey: draftSectionKey || draftTitle,
        title: draftTitle,
        contentMd: draftContent,
        generatedBy: activeDraft?.generated_by || 'user',
      });
      lastSavedSnapshotRef.current = `${saved.section_key}::${saved.title}::${saved.content_md}`;
      setDrafts((prev) => {
        const exists = prev.some((d) => d.section_key === saved.section_key);
        return exists
          ? prev.map((d) => (d.section_key === saved.section_key ? saved : d))
          : [...prev, saved];
      });
      setActiveDraftKey(saved.section_key);
      setAutosaveStatus('saved');
      showSuccess(`Saved "${saved.title}" (v${saved.version}).`);
    } catch (err) {
      setAutosaveStatus('error');
      showError(err, 'Could not save draft.');
    } finally {
      setBusyAction(null);
    }
  };

  const insertDraftSnippet = (snippet: string) => {
    setDraftViewMode('edit');
    const el = editorTextareaRef.current;
    if (!el) {
      setDraftContent((prev) => (prev ? `${prev}\n${snippet}` : snippet));
      return;
    }
    const start = el.selectionStart ?? draftContent.length;
    const end = el.selectionEnd ?? draftContent.length;
    const next = draftContent.slice(0, start) + snippet + draftContent.slice(end);
    setDraftContent(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const cursor = start + snippet.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleExportProject = async (format: 'docx' | 'pdf' | 'xlsx' | 'bundle') => {
    if (!activeProject) return;
    if (drafts.length === 0) {
      setErrorMsg('Add at least one draft section before exporting your research project.');
      return;
    }
    setBusyAction(`export-${format}`);
    setErrorMsg(null);
    try {
      let filename = '';
      if (format === 'docx') {
        filename = await exportResearchProjectAsDocx(activeProject, drafts);
        showSuccess(`Exported Word document (${filename}).`);
      } else if (format === 'pdf') {
        filename = exportResearchProjectAsPdf(activeProject, drafts);
        showSuccess(`Exported PDF manuscript (${filename}).`);
      } else if (format === 'xlsx') {
        if (!hasResearchTables(drafts)) {
          setErrorMsg('Add a data table, variables matrix, or budget table before exporting to Excel.');
          return;
        }
        filename = exportResearchProjectAsXlsx(activeProject, drafts);
        showSuccess(`Downloaded Excel tables workbook (${filename}).`);
      } else {
        filename = await exportResearchProjectMixedBundle(activeProject, drafts);
        showSuccess(
          hasResearchTables(drafts)
            ? `Downloaded Word + PDF + Excel pack (${filename}).`
            : `Downloaded Word + PDF draft pack (${filename}).`
        );
      }
    } catch (err) {
      showError(err, 'Export failed. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstantiateTemplate = async (template: ResearchTemplate) => {
    if (!activeProject) {
      setErrorMsg('Create or select a project first before instantiating a template.');
      return;
    }
    setBusyAction(`tpl-${template.id}`);
    try {
      const result = await instantiateTemplateIntoProject(
        activeProject.id,
        template.sections,
        drafts,
        profile.id
      );
      if (result.created.length > 0) {
        setDrafts((prev) => [...prev, ...result.created]);
        setActiveDraftKey(result.created[0].section_key);
      }
      setSubTab('projects');
      showSuccess(
        result.created.length > 0
          ? `Added ${result.created.length} chapters from "${template.title}"${
              result.skippedCount ? ` (${result.skippedCount} already existed)` : ''
            }.`
          : `All chapters from "${template.title}" are already in this project.`
      );
    } catch (err) {
      showError(err, 'Could not instantiate template.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveMethodology = async () => {
    if (!activeProject) return;
    setBusyAction('save-methodology');
    try {
      const updated = await updateResearchProject(activeProject.id, {
        methodology,
        assistance_mode: assistanceMode,
        design_notes: designNotes,
      });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      showSuccess('Methodology design notes saved.');
    } catch (err) {
      showError(err, 'Could not save methodology design.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateWithKuzipa = async () => {
    if (!activeProject) return;
    setBusyAction('kuzipa-generate');
    setErrorMsg(null);
    try {
      // Save latest design choices first so Kuzipa & Supabase stay in sync
      const updated = await updateResearchProject(activeProject.id, {
        methodology,
        assistance_mode: assistanceMode,
        design_notes: designNotes,
      });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));

      const { draft, reply } = await generateMethodologyDraftsWithKuzipa(
        updated,
        designNotes,
        profile.id
      );
      setDrafts((prev) => {
        const exists = prev.some((d) => d.section_key === draft.section_key);
        return exists
          ? prev.map((d) => (d.section_key === draft.section_key ? draft : d))
          : [...prev, draft];
      });
      setActiveDraftKey(draft.section_key);
      setKuzipaPreview(reply);
      showSuccess('Kuzipa AI generated your Methodology Starter Draft and saved it to Drafts.');
    } catch (err) {
      showError(err, 'Kuzipa AI could not generate methodology drafts right now.');
    } finally {
      setBusyAction(null);
    }
  };

  const getSelectedServiceForGuide = (guide: LecturerGuideApplication): GuideServiceKey => {
    const existing = selectedServiceByGuide[guide.id];
    if (existing) return existing;
    if (
      activeProject?.guide_lecturer_id === guide.user_id &&
      activeProject.selected_service &&
      GUIDE_SERVICE_OPTIONS.some((o) => o.key === activeProject.selected_service)
    ) {
      return activeProject.selected_service as GuideServiceKey;
    }
    return defaultServiceForDocType(activeProject?.doc_type);
  };

  const handleAssignGuide = async (guide: LecturerGuideApplication) => {
    if (!activeProject) {
      setErrorMsg('Create or select a research project first to assign a guide.');
      return;
    }
    const selectedService = getSelectedServiceForGuide(guide);
    const quotedRateZmw = getGuideServiceRate(guide, selectedService);

    setBusyAction(`assign-${guide.id}`);
    try {
      const updated = await assignGuideToProject({
        projectId: activeProject.id,
        guideUserId: guide.user_id,
        guideName: guide.full_name,
        projectTitle: activeProject.title,
        studentName: profile.full_name || profile.username || 'A student',
        selectedService,
        quotedRateZmw,
        billingUnit: guide.billing_unit,
      });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      showSuccess(
        `Assigned ${guide.full_name} for ${formatServiceLabel(selectedService)} (${formatZmwRateLabel(
          quotedRateZmw
        )}${quotedRateZmw > 0 ? ` ${formatBillingUnitLabel(guide.billing_unit)}` : ''}).`
      );
    } catch (err) {
      showError(err, 'Could not assign guide.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    const validationErr = validateGuideMessage(messageInput);
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }
    setBusyAction('send-message');
    try {
      const recipientUserId =
        profile.id === activeProject.student_id
          ? activeProject.guide_lecturer_id
          : activeProject.student_id;

      const sent = await sendGuideMessage({
        projectId: activeProject.id,
        senderId: profile.id,
        senderName: profile.full_name || profile.username || 'Research Member',
        recipientUserId,
        projectTitle: activeProject.title,
        message: messageInput,
      });
      setGuideMessages((prev) => [...prev, sent]);
      setMessageInput('');
      showSuccess('Feedback message sent.');
    } catch (err) {
      showError(err, 'Could not send message.');
    } finally {
      setBusyAction(null);
    }
  };

  const toggleGuideMethodology = (value: string) => {
    setAppMethodologies((prev) =>
      prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]
    );
  };

  const handleSubmitGuideApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateGuideApplicationForm({
      fullName: appFullName,
      institution: appInstitution,
      highestDegree: appDegree,
      orcidOrProfileUrl: appOrcidUrl,
      expertiseText: appExpertise,
      methodologies: appMethodologies,
      maxMentees: Number(appMaxMentees),
      dissertationGuidanceZmw: appDissertationZmw,
      thesisGuidanceZmw: appThesisZmw,
      articleReviewZmw: appArticleZmw,
      methodologyDesignZmw: appMethodologyZmw,
      billingUnit: appBillingUnit,
      pricingNotes: appPricingNotes,
    });
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }
    if (ownApplication?.status === 'approved') {
      setErrorMsg('Your guide profile is already approved. Contact an admin for profile changes.');
      return;
    }

    const dissertationRate = parseZmwRate(appDissertationZmw);
    const thesisRate = parseZmwRate(appThesisZmw);
    const articleRate = parseZmwRate(appArticleZmw);
    const methodologyRate = parseZmwRate(appMethodologyZmw);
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
      setErrorMsg('All ZMW service prices must be valid numbers >= 0.');
      return;
    }

    setBusyAction('submit-guide-app');
    try {
      const saved = await submitLecturerGuideApplication({
        userId: profile.id,
        existingApplicationId: ownApplication?.id ?? null,
        fullName: appFullName,
        institution: appInstitution,
        department: appDepartment,
        highestDegree: appDegree,
        orcidOrProfileUrl: appOrcidUrl,
        expertiseAreas: parseCommaTags(appExpertise),
        methodologies: appMethodologies,
        maxMentees: Number(appMaxMentees),
        bio: appBio,
        dissertationGuidanceZmw: dissertationRate,
        thesisGuidanceZmw: thesisRate,
        articleReviewZmw: articleRate,
        methodologyDesignZmw: methodologyRate,
        billingUnit: appBillingUnit,
        pricingNotes: appPricingNotes,
      });
      setOwnApplication(saved);
      showSuccess('Application submitted for admin review (status: pending).');
    } catch (err) {
      showError(err, 'Could not submit guide application.');
    } finally {
      setBusyAction(null);
    }
  };

  const tabs: Array<{
    id: ResearchSubTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'projects', label: t('research.tab.projects'), icon: FileText },
    { id: 'templates', label: t('research.tab.templates'), icon: BookOpen },
    { id: 'methodology', label: t('research.tab.methodology'), icon: Compass },
    { id: 'guides', label: t('research.tab.guides'), icon: Users },
    { id: 'apply', label: t('research.tab.apply'), icon: GraduationCap },
  ];

  const isGuideRoleEligible = profile.role === 'lecturer' || profile.role === 'admin';

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 flex items-center justify-center gap-3 text-slate-600">
        <Loader2 className="h-5 w-5 animate-spin text-[#1E3A5F]" />
        <span className="text-sm font-medium">Loading Research Workspace…</span>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h1 className="font-display text-2xl font-bold text-slate-900">
              {t('research.title')}
            </h1>
            <p className="text-sm text-slate-600">{t('research.subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {projects.length > 0 && (
              <select
                aria-label="Active research project"
                value={activeProjectId ?? ''}
                onChange={(e) => setActiveProjectId(e.target.value || null)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 max-w-[240px] truncate focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.doc_type})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => {
                setSubTab('projects');
                setShowNewProject(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#162C49] transition-colors"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t('research.action.new_project')}</span>
            </button>
          </div>
        </div>

        {/* Sub-view Tabs */}
        <div
          role="tablist"
          aria-label="Research workspace sections"
          className="mt-5 flex items-center gap-1.5 overflow-x-auto pb-1 border-t border-slate-100 pt-4"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                  active
                    ? 'bg-[#1E3A5F] text-white'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
          <span className="flex-1">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-xs font-semibold text-red-700 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}
      {successMsg && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
          <span className="flex-1">{successMsg}</span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-xs font-semibold text-emerald-800 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* SUB-TAB 1: PROJECTS & DRAFTING */}
      {subTab === 'projects' && (
        <div className="space-y-5">
          {showNewProject && (
            <form
              onSubmit={handleCreateProject}
              className="rounded-xl border border-[#1E3A5F]/20 bg-white p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Create Research Project
                </h2>
                <button
                  type="button"
                  onClick={() => setShowNewProject(false)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <label className="block md:col-span-2 space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Project Title</span>
                  <input
                    type="text"
                    required
                    value={newProjectTitle}
                    onChange={(e) => setNewProjectTitle(e.target.value)}
                    placeholder="e.g. Mobile Learning Adoption in Zambian Universities"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Document Type</span>
                  <select
                    value={newProjectDocType}
                    onChange={(e) => setNewProjectDocType(e.target.value as ResearchDocType)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  >
                    <option value="dissertation">Dissertation</option>
                    <option value="thesis">Thesis</option>
                    <option value="article">Article</option>
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Core Research Question (Optional)
                </span>
                <textarea
                  rows={2}
                  value={newProjectQuestion}
                  onChange={(e) => setNewProjectQuestion(e.target.value)}
                  placeholder="What central question does this study investigate?"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={busyAction === 'create-project'}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162C49] disabled:opacity-60"
                >
                  {busyAction === 'create-project' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  <span>Create Project</span>
                </button>
              </div>
            </form>
          )}

          {!activeProject ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-3">
              <FilePlus2 className="h-8 w-8 mx-auto text-[#1E3A5F]" />
              <h2 className="font-display text-lg font-semibold text-slate-900">
                No research project yet
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Create a Dissertation, Thesis, or Article workspace to draft chapters, design your
                methodology with Kuzipa AI, and collaborate with a vetted guide.
              </p>
              <button
                type="button"
                onClick={() => setShowNewProject(true)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162C49]"
              >
                <Plus className="h-4 w-4" />
                <span>Create First Project</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Project Summary Strip */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-xl font-bold text-slate-900">
                        {activeProject.title}
                      </h2>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
                        {activeProject.doc_type}
                      </span>
                      <span className="rounded-md bg-[#1E3A5F]/10 px-2 py-0.5 text-xs font-semibold text-[#1E3A5F]">
                        {activeProject.methodology || 'unassigned'}
                      </span>
                    </div>
                    {assignedGuide && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                          <UserCheck className="h-3.5 w-3.5" />
                          Guide: {assignedGuide.full_name} ({assignedGuide.institution})
                        </span>
                        {activeProject.selected_service && (
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                            {formatServiceLabel(activeProject.selected_service)}
                          </span>
                        )}
                        {activeProject.quoted_rate_zmw !== null &&
                          activeProject.quoted_rate_zmw !== undefined && (
                            <span
                              className={`rounded-md px-2 py-0.5 font-semibold ${
                                Number(activeProject.quoted_rate_zmw) === 0
                                  ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                                  : 'bg-[#1E3A5F]/10 text-[#1E3A5F]'
                              }`}
                            >
                              {formatZmwRateLabel(activeProject.quoted_rate_zmw)}
                              {Number(activeProject.quoted_rate_zmw) > 0
                                ? ` · ${formatBillingUnitLabel(assignedGuide.billing_unit)}`
                                : ''}
                            </span>
                          )}
                        {Number(activeProject.quoted_rate_zmw) > 0 && (
                          <span className="text-[11px] text-slate-500">
                            Paid guidance settles via MyScholar&rsquo;s server-verified ZMW checkout.
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canDownloadOwnDraft && (
                      <>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 mr-1">
                          <Download className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
                          <span>Download My Draft:</span>
                        </span>
                        <button
                          type="button"
                          disabled={busyAction === 'export-docx'}
                          onClick={() => void handleExportProject('docx')}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 text-xs font-semibold text-[#1E3A5F] hover:bg-blue-100 disabled:opacity-50"
                          title="Download my draft as Word (.docx) — Arial 12pt, 1.5 spacing, justified"
                        >
                          {busyAction === 'export-docx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                          <span>Word (.docx)</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === 'export-pdf'}
                          onClick={() => void handleExportProject('pdf')}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-3 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
                          title="Download my draft as PDF (.pdf) — Arial 12pt, 1.5 spacing, justified"
                        >
                          {busyAction === 'export-pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                          <span>PDF (.pdf)</span>
                        </button>
                        {projectHasTables && (
                          <button
                            type="button"
                            disabled={busyAction === 'export-xlsx'}
                            onClick={() => void handleExportProject('xlsx')}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                            title={`Download ${projectTableCount} structured table${projectTableCount === 1 ? '' : 's'} as Excel (.xlsx)`}
                          >
                            {busyAction === 'export-xlsx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
                            <span>Excel (.xlsx)</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyAction === 'export-bundle'}
                          onClick={() => void handleExportProject('bundle')}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 text-xs font-semibold text-white hover:bg-[#162C49] disabled:opacity-50"
                          title={
                            projectHasTables
                              ? 'Download Word + PDF + Excel tables pack (.zip)'
                              : 'Download Word + PDF draft pack (.zip)'
                          }
                        >
                          {busyAction === 'export-bundle' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
                          <span>Mixed Pack (.zip)</span>
                        </button>
                      </>
                    )}
                    {activeProject.student_id === profile.id && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteProject()}
                        disabled={busyAction === 'delete-project'}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        title="Delete project"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={questionEdit}
                    onChange={(e) => setQuestionEdit(e.target.value)}
                    placeholder="Core research question…"
                    aria-label="Research question"
                    className="flex-1 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveResearchQuestion()}
                    disabled={busyAction === 'save-question'}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {busyAction === 'save-question' ? 'Saving…' : 'Update Question'}
                  </button>
                </div>
              </div>

              {/* Upgraded Structured Section Workspace */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Manuscript Sections ({drafts.length})
                      </h3>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {drafts.reduce((sum, d) => sum + computeResearchTextStats(d.content_md).words, 0).toLocaleString()} total words
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddSection((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#1E3A5F]/20 bg-[#1E3A5F]/5 px-2.5 py-1.5 text-xs font-semibold text-[#1E3A5F] hover:bg-[#1E3A5F]/10"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>

                  {showAddSection && (
                    <form onSubmit={handleAddSection} className="flex gap-1.5">
                      <input
                        type="text"
                        value={newSectionTitle}
                        onChange={(e) => setNewSectionTitle(e.target.value)}
                        placeholder="e.g. Chapter 1: Introduction"
                        className="flex-1 min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                      <button
                        type="submit"
                        disabled={busyAction === 'add-section'}
                        className="rounded-lg bg-[#1E3A5F] px-3 text-xs font-semibold text-white hover:bg-[#162C49]"
                      >
                        Add
                      </button>
                    </form>
                  )}

                  {drafts.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-5 text-center space-y-2">
                      <FilePlus2 className="h-6 w-6 mx-auto text-slate-400" />
                      <p className="text-xs text-slate-600">
                        No sections yet. Load a dissertation/thesis template or add a custom chapter.
                      </p>
                      <button
                        type="button"
                        onClick={() => setSubTab('templates')}
                        className="text-xs font-semibold text-[#1E3A5F] hover:underline"
                      >
                        Browse Templates →
                      </button>
                    </div>
                  ) : (
                    <ul className="space-y-2 max-h-[560px] overflow-y-auto pr-0.5">
                      {drafts.map((draft, idx) => {
                        const selected = draft.section_key === activeDraftKey;
                        const stats = computeResearchTextStats(draft.content_md);
                        const sourceLabel =
                          draft.generated_by === 'kuzipa'
                            ? 'Kuzipa AI'
                            : draft.generated_by === 'template'
                            ? 'Template'
                            : draft.generated_by === 'lecturer'
                            ? 'Guide'
                            : 'Author';
                        return (
                          <li key={draft.id}>
                            <button
                              type="button"
                              onClick={() => setActiveDraftKey(draft.section_key)}
                              className={`w-full text-left rounded-xl border px-3.5 py-3 transition-all ${
                                selected
                                  ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 ring-1 ring-[#1E3A5F]/20 text-slate-900'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-sm font-semibold leading-snug line-clamp-2">
                                  <span className="text-slate-400 font-mono text-xs mr-1.5">
                                    {String(idx + 1).padStart(2, '0')}
                                  </span>
                                  {draft.title}
                                </p>
                                <span
                                  className={`mt-1 h-2 w-2 rounded-full shrink-0 ${
                                    stats.words >= 80
                                      ? 'bg-emerald-500'
                                      : stats.words > 0
                                      ? 'bg-amber-400'
                                      : 'bg-slate-300'
                                  }`}
                                  title={
                                    stats.words >= 80
                                      ? 'Substantial draft'
                                      : stats.words > 0
                                      ? 'In progress'
                                      : 'Empty section'
                                  }
                                />
                              </div>
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500 tabular-nums">
                                <span>{stats.words} words · ~{stats.readingMinutes || 1}m read</span>
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                                  {sourceLabel} · v{draft.version}
                                </span>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  {activeDraft || draftTitle ? (
                    (() => {
                      const activeStats = computeResearchTextStats(draftContent);
                      const statusBadge =
                        autosaveStatus === 'saving'
                          ? { text: 'Saving…', cls: 'text-[#1E3A5F] bg-blue-50 border-blue-200' }
                          : autosaveStatus === 'unsaved'
                          ? { text: 'Unsaved changes', cls: 'text-amber-800 bg-amber-50 border-amber-200' }
                          : autosaveStatus === 'error'
                          ? { text: 'Autosave failed', cls: 'text-red-700 bg-red-50 border-red-200' }
                          : { text: 'All changes saved', cls: 'text-emerald-800 bg-emerald-50 border-emerald-200' };
                      return (
                        <>
                          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-100 pb-3.5">
                            <label className="flex-1 block space-y-1">
                              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                Section Heading
                              </span>
                              <input
                                type="text"
                                value={draftTitle}
                                onChange={(e) => setDraftTitle(e.target.value)}
                                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-slate-50 px-3 text-base font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                              />
                            </label>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap ${statusBadge.cls}`}
                              >
                                {autosaveStatus === 'saving' ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : autosaveStatus === 'saved' ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <Clock className="h-3 w-3" />
                                )}
                                <span>{statusBadge.text}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleSaveDraft()}
                                disabled={busyAction === 'save-draft'}
                                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                              >
                                {busyAction === 'save-draft' && (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                )}
                                <span>{t('research.action.save_draft')}</span>
                              </button>
                            </div>
                          </div>

                          {/* Methodology & Citation Callout */}
                          <div className="rounded-xl border border-[#1E3A5F]/15 bg-[#F4F7FB] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-700">
                            <div className="space-y-0.5 min-w-0">
                              <p className="font-semibold text-[#1E3A5F]">
                                Active Design: {(activeProject.methodology || 'unassigned').replace(/_/g, ' ')} · {activeProject.doc_type}
                              </p>
                              <p className="text-slate-600 truncate">
                                {activeProject.research_question || 'Tip: Add a core research question above so every chapter stays tightly aligned.'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setSubTab('methodology')}
                              className="shrink-0 rounded-lg border border-[#1E3A5F]/20 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1E3A5F] hover:bg-slate-50 whitespace-nowrap"
                            >
                              Methodology Designer
                            </button>
                          </div>

                          {/* Structured Formatting Toolbar */}
                          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1.5">
                            <button
                              type="button"
                              onClick={() => insertDraftSnippet('\n## Heading\n')}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-[#1E3A5F]"
                              title="Insert heading"
                            >
                              <Heading2 className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">Heading</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => insertDraftSnippet('\n### Subheading\n')}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-[#1E3A5F]"
                              title="Insert subheading"
                            >
                              <Heading3 className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">Subhead</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => insertDraftSnippet('\n- Key point\n')}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-[#1E3A5F]"
                              title="Insert bullet list item"
                            >
                              <List className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => insertDraftSnippet('\n1. First item\n')}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-[#1E3A5F]"
                              title="Insert numbered item"
                            >
                              <ListOrdered className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => insertDraftSnippet('\n> Quoted finding or literature excerpt.\n')}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-[#1E3A5F]"
                              title="Insert block quote"
                            >
                              <Quote className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                insertDraftSnippet(
                                  '\n| Variable | Indicator | Source |\n| --- | --- | --- |\n| Example | Score | Survey |\n'
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-[#1E3A5F]"
                              title="Insert structured data table (exports cleanly to Excel)"
                            >
                              <Table2 className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">Table</span>
                            </button>
                            <span className="mx-1 h-4 w-px bg-slate-300" aria-hidden="true" />
                            <button
                              type="button"
                              onClick={() => insertDraftSnippet(' (Author, Year, p. X)')}
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#1E3A5F] hover:text-[#1E3A5F]"
                              title="Insert APA in-text citation placeholder"
                            >
                              + APA Cite
                            </button>
                            <button
                              type="button"
                              onClick={() => insertDraftSnippet(' (Author Year: p. X)')}
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#1E3A5F] hover:text-[#1E3A5F]"
                              title="Insert Harvard in-text citation placeholder"
                            >
                              + Harvard Cite
                            </button>
                          </div>

                          {/* Edit / Academic Preview Mode Switch */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
                              <button
                                type="button"
                                onClick={() => setDraftViewMode('preview')}
                                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                                  draftViewMode === 'preview'
                                    ? 'bg-white text-[#1E3A5F] shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Academic Preview</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setDraftViewMode('edit')}
                                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                                  draftViewMode === 'edit'
                                    ? 'bg-white text-[#1E3A5F] shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Edit Draft</span>
                              </button>
                            </div>
                            <span className="text-[11px] text-slate-500">
                              Arial · 12pt · 1.5 spacing · Justified
                            </span>
                          </div>

                          {draftViewMode === 'edit' ? (
                            <textarea
                              ref={editorTextareaRef}
                              rows={18}
                              value={draftContent}
                              onChange={(e) => setDraftContent(e.target.value)}
                              placeholder="Write your research chapter clearly here. Use the toolbar above for headings, lists, structured data tables (for Excel export), and citations…"
                              aria-label="Draft section content"
                              style={{
                                fontFamily: 'Arial, sans-serif',
                                fontSize: '12pt',
                                lineHeight: 1.5,
                                textAlign: 'justify',
                              }}
                              className="w-full rounded-xl border border-slate-300 bg-white px-6 py-5 text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                            />
                          ) : (
                            <ResearchAcademicPreview
                              title={draftTitle}
                              subtitle={`${activeProject.doc_type.toUpperCase()} · ${(activeProject.methodology || 'unassigned').replace(/_/g, ' ').toUpperCase()}`}
                              content={draftContent}
                            />
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500 tabular-nums">
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="font-medium text-slate-700">
                                {activeStats.words.toLocaleString()} words
                              </span>
                              <span>{activeStats.characters.toLocaleString()} chars</span>
                              <span>~{activeStats.readingMinutes} min read</span>
                            </div>
                            <div className="flex items-center gap-3">
                              {activeDraft && <span>Version v{activeDraft.version}</span>}
                              <span>
                                {projectHasTables
                                  ? 'Download: Word · PDF · Excel · ZIP'
                                  : 'Download: Word · PDF · ZIP'}
                              </span>
                            </div>
                          </div>
                        </>
                      );
                    })()
                  ) : (
                    <div className="py-16 text-center space-y-2 text-sm text-slate-500">
                      <FileText className="h-8 w-8 mx-auto text-slate-300" />
                      <p className="font-medium text-slate-700">No section selected</p>
                      <p className="text-xs">
                        Select a section card on the left, add a custom chapter, or apply a research template.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: TEMPLATES */}
      {subTab === 'templates' && (
        <div className="space-y-4">
          {templatesUsedFallback && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              Showing built-in starter templates while your Supabase <code>research_templates</code>{' '}
              table has no rows yet. Selecting any template still creates real drafts in your
              project.
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {templates.map((tpl) => {
              const isExpanded = expandedTemplateId === tpl.id;
              const totalSubtopics = tpl.sections.reduce(
                (acc, sec) => acc + extractTopicsAndSubtopics(sec.starter_md || '').length,
                0
              );

              return (
                <div
                  key={tpl.id}
                  className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4 hover:border-slate-300 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="inline-block rounded-md bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-700">
                          {tpl.category || 'general'}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F]">
                          <Layers className="h-3 w-3" />
                          <span>{tpl.sections.length} Sections</span>
                        </span>
                        {totalSubtopics > 0 && (
                          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                            {totalSubtopics} Subtopics
                          </span>
                        )}
                      </div>
                      <h3 className="font-display text-lg font-bold text-slate-900">{tpl.title}</h3>
                    </div>
                  </div>

                  {tpl.summary && (
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{tpl.summary}</p>
                  )}

                  {/* Section & Subtopic Outline */}
                  <div className="flex-1 space-y-2 border-t border-slate-100 pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Table of Contents & Outline
                      </span>
                      <button
                        type="button"
                        onClick={() => setExpandedTemplateId(isExpanded ? null : tpl.id)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E3A5F] hover:underline"
                      >
                        <span>{isExpanded ? 'Collapse Outline' : 'View Full Topics & Subtopics'}</span>
                        {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    {isExpanded ? (
                      <div className="max-h-72 overflow-y-auto space-y-3 rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-700">
                        {tpl.sections.map((sec, secIdx) => {
                          const subheadings = extractTopicsAndSubtopics(sec.starter_md || '');
                          return (
                            <div key={sec.section_key} className="space-y-1">
                              <div className="flex items-start gap-2 font-semibold text-slate-900">
                                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#1E3A5F] text-[10px] text-white">
                                  {secIdx + 1}
                                </span>
                                <span>{sec.title}</span>
                              </div>
                              {subheadings.length > 0 && (
                                <ul className="pl-6 space-y-0.5 text-[11px] text-slate-600">
                                  {subheadings.map((h, hIdx) => (
                                    <li key={hIdx} className="flex items-start gap-1.5">
                                      <span className="text-slate-400 mt-0.5">↳</span>
                                      <span className={h.level === 3 ? 'pl-2 text-slate-500' : 'font-medium'}>
                                        {h.title}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <ul className="space-y-1.5 text-xs text-slate-700">
                        {tpl.sections.slice(0, 4).map((sec) => (
                          <li key={sec.section_key} className="flex items-center gap-2 truncate">
                            <ClipboardList className="h-3.5 w-3.5 text-[#1E3A5F] shrink-0" />
                            <span className="truncate">{sec.title}</span>
                          </li>
                        ))}
                        {tpl.sections.length > 4 && (
                          <li className="text-[11px] text-slate-500 pl-5">
                            + {tpl.sections.length - 4} more chapters, references, & appendices
                          </li>
                        )}
                      </ul>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!activeProject || busyAction === `tpl-${tpl.id}`}
                    onClick={() => void handleInstantiateTemplate(tpl)}
                    className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162C49] disabled:opacity-50 transition-colors shadow-sm"
                  >
                    {busyAction === `tpl-${tpl.id}` ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FilePlus2 className="h-4 w-4" />
                    )}
                    <span>
                      {activeProject
                        ? `Use Template in Project (${tpl.sections.length} Chapters)`
                        : 'Select or Create Project First'}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: METHODOLOGY DESIGNER */}
      {subTab === 'methodology' && (
        <div className="space-y-4">
          {!activeProject ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
              Create or select a research project first to design its methodology.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-6">
              <div className="space-y-1">
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Methodology Designer — {activeProject.title}
                </h2>
                <p className="text-sm text-slate-600">
                  Configure your study approach, document sampling and ethics plans, and generate
                  starter drafts using Kuzipa AI.
                </p>
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Research Methodology
                </span>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {METHODOLOGY_OPTIONS.map((opt) => {
                    const selected = methodology === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setMethodology(opt.value)}
                        className={`text-left rounded-xl border p-4 transition-colors ${
                          selected
                            ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 ring-1 ring-[#1E3A5F]'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <p className="text-sm font-semibold text-slate-900">{opt.label}</p>
                        <p className="mt-1 text-xs text-slate-600">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Assistance Mode
                </span>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {ASSISTANCE_OPTIONS.map((opt) => {
                    const selected = assistanceMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setAssistanceMode(opt.value)}
                        className={`text-left rounded-xl border p-3.5 transition-colors ${
                          selected
                            ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 ring-1 ring-[#1E3A5F]'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <p className="text-sm font-semibold text-slate-900">{opt.label}</p>
                        <p className="mt-0.5 text-xs text-slate-600">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Sampling Strategy</span>
                  <textarea
                    rows={3}
                    value={designNotes.sampling}
                    onChange={(e) => setDesignNotes((n) => ({ ...n, sampling: e.target.value }))}
                    placeholder="Population, sample size, stratified/purposive sampling…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">
                    Data Collection Instruments
                  </span>
                  <textarea
                    rows={3}
                    value={designNotes.instruments}
                    onChange={(e) =>
                      setDesignNotes((n) => ({ ...n, instruments: e.target.value }))
                    }
                    placeholder="Questionnaires, interview guides, observation checklists…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">
                    Ethical Considerations
                  </span>
                  <textarea
                    rows={3}
                    value={designNotes.ethics}
                    onChange={(e) => setDesignNotes((n) => ({ ...n, ethics: e.target.value }))}
                    placeholder="Informed consent, anonymity, IRB / ethics committee approval…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Analysis Plan</span>
                  <textarea
                    rows={3}
                    value={designNotes.analysis_plan}
                    onChange={(e) =>
                      setDesignNotes((n) => ({ ...n, analysis_plan: e.target.value }))
                    }
                    placeholder="SPSS/R tests, NVivo thematic coding, triangulation plan…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => void handleSaveMethodology()}
                  disabled={busyAction === 'save-methodology'}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                >
                  {busyAction === 'save-methodology' && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  <span>Save Design Notes</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleGenerateWithKuzipa()}
                  disabled={busyAction === 'kuzipa-generate'}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162C49] disabled:opacity-60"
                >
                  {busyAction === 'kuzipa-generate' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  <span>{t('research.action.generate_kuzipa')}</span>
                </button>
              </div>

              {kuzipaPreview && (
                <div className="space-y-3 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[#1E3A5F] inline-flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5" />
                      Saved Kuzipa AI Methodology Starter Draft
                    </p>
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] text-slate-500">
                        Arial · 12pt · 1.5 spacing · Justified
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setDraftViewMode('preview');
                          setSubTab('projects');
                        }}
                        className="text-xs font-semibold text-[#1E3A5F] hover:underline"
                      >
                        Open in Drafts &amp; Download →
                      </button>
                    </div>
                  </div>
                  <ResearchAcademicPreview
                    subtitle="Kuzipa AI · Methodology Starter Draft"
                    title={activeProject.title}
                    content={kuzipaPreview}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: DISSERTATION GUIDES & FEEDBACK THREAD */}
      {subTab === 'guides' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="search"
                  value={guideSearch}
                  onChange={(e) => setGuideSearch(e.target.value)}
                  placeholder="Search by expertise, institution, or name…"
                  className="flex-1 min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
                <select
                  aria-label="Filter guides by methodology"
                  value={guideMethodFilter}
                  onChange={(e) => setGuideMethodFilter(e.target.value)}
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                >
                  <option value="all">All Methodologies</option>
                  <option value="qualitative">Qualitative</option>
                  <option value="quantitative">Quantitative</option>
                  <option value="mixed_methods">Mixed Methods</option>
                </select>
              </div>
            </div>

            {filteredGuides.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
                No approved dissertation guides match your filters yet. Lecturers can apply in the
                &ldquo;Apply as a Guide&rdquo; tab.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredGuides.map((guide) => {
                  const isAssigned = activeProject?.guide_lecturer_id === guide.user_id;
                  const safeUrl = formatOrcidOrProfileUrl(guide.orcid_or_profile_url);
                  const chosenService = getSelectedServiceForGuide(guide);
                  const chosenRate = getGuideServiceRate(guide, chosenService);
                  const unitLabel = formatBillingUnitLabel(guide.billing_unit);
                  const isCurrentServiceAssigned =
                    isAssigned && activeProject?.selected_service === chosenService;

                  return (
                    <div
                      key={guide.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-display text-base font-semibold text-slate-900">
                              {guide.full_name}
                            </h3>
                            <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                              Verified Guide
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 mt-0.5">
                            {guide.highest_degree} · {guide.institution}
                            {guide.department ? ` — ${guide.department}` : ''}
                          </p>
                        </div>
                        <span className="rounded-md bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 capitalize">
                          Billed {unitLabel}
                        </span>
                      </div>

                      {guide.bio && <p className="text-sm text-slate-700">{guide.bio}</p>}

                      {/* Service Rates (ZMW) */}
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                            Service Rates ({unitLabel})
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {GUIDE_SERVICE_OPTIONS.map((svc) => {
                            const rate = getGuideServiceRate(guide, svc.key);
                            const isFree = rate === 0;
                            const isSelected = chosenService === svc.key;
                            return (
                              <div
                                key={svc.key}
                                className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
                                  isSelected
                                    ? 'border-[#1E3A5F] bg-white'
                                    : 'border-slate-200 bg-white/70'
                                }`}
                              >
                                <span className="text-slate-700 font-medium truncate">
                                  {svc.shortLabel}
                                </span>
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 font-semibold ${
                                    isFree
                                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                                      : 'text-[#1E3A5F]'
                                  }`}
                                >
                                  {formatZmwRateLabel(rate)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        {guide.pricing_notes && (
                          <p className="text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
                            {guide.pricing_notes}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {(guide.methodologies || []).map((m) => (
                          <span
                            key={m}
                            className="rounded-md bg-[#1E3A5F]/10 px-2 py-0.5 font-semibold text-[#1E3A5F]"
                          >
                            {m.replace(/_/g, ' ')}
                          </span>
                        ))}
                        {(guide.expertise_areas || []).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>

                      {/* Service selector + Assign button */}
                      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 pt-2 border-t border-slate-100">
                        <label className="flex-1 block space-y-1">
                          <span className="text-[11px] font-semibold text-slate-600">
                            Select Service for Project Quote
                          </span>
                          <select
                            aria-label={`Select service for ${guide.full_name}`}
                            value={chosenService}
                            onChange={(e) =>
                              setSelectedServiceByGuide((prev) => ({
                                ...prev,
                                [guide.id]: e.target.value as GuideServiceKey,
                              }))
                            }
                            className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                          >
                            {GUIDE_SERVICE_OPTIONS.map((svc) => {
                              const rate = getGuideServiceRate(guide, svc.key);
                              return (
                                <option key={svc.key} value={svc.key}>
                                  {svc.label} — {formatZmwRateLabel(rate)}
                                  {rate > 0 ? ` (${unitLabel})` : ''}
                                </option>
                              );
                            })}
                          </select>
                        </label>
                        <button
                          type="button"
                          disabled={
                            !activeProject ||
                            isCurrentServiceAssigned ||
                            busyAction === `assign-${guide.id}`
                          }
                          onClick={() => void handleAssignGuide(guide)}
                          className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                            isCurrentServiceAssigned
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-default'
                              : 'bg-[#1E3A5F] text-white hover:bg-[#162C49] disabled:opacity-50'
                          }`}
                        >
                          {busyAction === `assign-${guide.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : isCurrentServiceAssigned ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              <span>Assigned</span>
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>
                                {isAssigned
                                  ? 'Update Service'
                                  : `${t('research.action.assign_guide')} (${formatZmwRateLabel(
                                      chosenRate
                                    )})`}
                              </span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
                        <span>Max mentees: {guide.max_mentees}</span>
                        {chosenRate > 0 ? (
                          <span className="text-[11px] text-slate-500">
                            Checkout verified server-side via MyScholar ZMW Payments
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                            0 ZMW / free
                          </span>
                        )}
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#1E3A5F] hover:underline"
                          >
                            <span>ORCID / Profile</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Feedback Thread Panel */}
          <div className="lg:col-span-5">
            <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col gap-3">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <MessageSquare className="h-4 w-4 text-[#1E3A5F]" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Project Feedback Thread</h3>
                  <p className="text-xs text-slate-500 truncate">
                    {activeProject ? activeProject.title : 'Select a project'}
                  </p>
                </div>
              </div>

              {!activeProject ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Create or select a research project to message your guide.
                </p>
              ) : (
                <>
                  <div className="max-h-[340px] min-h-[180px] overflow-y-auto space-y-2.5 pr-1">
                    {guideMessages.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No messages yet. Assign a guide and post your first research update.
                      </p>
                    ) : (
                      guideMessages.map((msg) => {
                        const mine = msg.sender_id === profile.id;
                        return (
                          <div
                            key={msg.id}
                            className={`rounded-lg px-3 py-2 text-sm ${
                              mine
                                ? 'bg-[#1E3A5F] text-white ml-6'
                                : 'bg-slate-100 text-slate-900 mr-6'
                            }`}
                          >
                            <p className="whitespace-pre-wrap">{msg.message}</p>
                            {msg.created_at && (
                              <p
                                className={`mt-1 text-[10px] ${
                                  mine ? 'text-slate-200' : 'text-slate-500'
                                }`}
                              >
                                {new Date(msg.created_at).toLocaleString()}
                              </p>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  <form onSubmit={handleSendMessage} className="space-y-2 pt-2 border-t border-slate-100">
                    <textarea
                      rows={2}
                      value={messageInput}
                      onChange={(e) => setMessageInput(e.target.value)}
                      placeholder="Ask for methodology feedback or share chapter progress…"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                    <button
                      type="submit"
                      disabled={busyAction === 'send-message'}
                      className="w-full inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 text-sm font-semibold text-white hover:bg-[#162C49] disabled:opacity-60"
                    >
                      {busyAction === 'send-message' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      <span>{t('research.action.send_message')}</span>
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 5: APPLY AS A GUIDE */}
      {subTab === 'apply' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5 max-w-3xl">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Apply as a Dissertation Guide
              </h2>
              <p className="text-sm text-slate-600">
                Submit your academic credentials for vetting. All applications begin as{' '}
                <strong>pending</strong> and are reviewed by an administrator.
              </p>
            </div>
            {ownApplication && (
              <span
                className={`rounded-md border px-2.5 py-1 text-xs font-semibold uppercase tracking-wide ${
                  ownApplication.status === 'approved'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : ownApplication.status === 'rejected'
                      ? 'border-red-200 bg-red-50 text-red-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                Status: {ownApplication.status}
              </span>
            )}
          </div>

          {!isGuideRoleEligible && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
              Your current role is <strong>{profile.role}</strong>. You may still submit credentials
              if you are faculty; final vetting is handled by MyScholar admins.
            </div>
          )}

          <form onSubmit={handleSubmitGuideApplication} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Full Name *</span>
                <input
                  type="text"
                  required
                  value={appFullName}
                  onChange={(e) => setAppFullName(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Institution *</span>
                <input
                  type="text"
                  required
                  value={appInstitution}
                  onChange={(e) => setAppInstitution(e.target.value)}
                  placeholder="e.g. University of Zambia"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Department</span>
                <input
                  type="text"
                  value={appDepartment}
                  onChange={(e) => setAppDepartment(e.target.value)}
                  placeholder="e.g. Computer Science"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Highest Degree *</span>
                <input
                  type="text"
                  required
                  value={appDegree}
                  onChange={(e) => setAppDegree(e.target.value)}
                  placeholder="e.g. PhD, MSc, MBA"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">ORCID or Profile URL</span>
                <input
                  type="text"
                  value={appOrcidUrl}
                  onChange={(e) => setAppOrcidUrl(e.target.value)}
                  placeholder="0000-0002-1825-0097 or https://…"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Max Mentees (1–50) *</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  required
                  value={appMaxMentees}
                  onChange={(e) => setAppMaxMentees(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                Expertise Areas (comma-separated) *
              </span>
              <input
                type="text"
                required
                value={appExpertise}
                onChange={(e) => setAppExpertise(e.target.value)}
                placeholder="e.g. Public Health, Econometrics, Software Engineering"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </label>

            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-slate-700">
                Supervised Methodologies *
              </legend>
              <div className="flex flex-wrap gap-2">
                {GUIDE_METHODOLOGY_CHOICES.map((m) => {
                  const active = appMethodologies.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleGuideMethodology(m)}
                      className={`min-h-[38px] rounded-lg border px-3 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {m.replace(/_/g, ' ')}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">Short Bio</span>
              <textarea
                rows={3}
                value={appBio}
                onChange={(e) => setAppBio(e.target.value)}
                placeholder="Summarize your supervision track record and research focus…"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </label>

            {/* Required Service Pricing (ZMW) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-4">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Service Pricing (ZMW) *
                </h3>
                <p className="text-xs text-slate-600">
                  Enter your rate in Zambian Kwacha for each service (must be 0 or higher). Enter{' '}
                  <strong>0</strong> to offer a service free of charge.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">
                    Dissertation Guidance (ZMW) *
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={appDissertationZmw}
                    onChange={(e) => setAppDissertationZmw(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">
                    Thesis Guidance (ZMW) *
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={appThesisZmw}
                    onChange={(e) => setAppThesisZmw(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">
                    Article Review / Co-writing (ZMW) *
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={appArticleZmw}
                    onChange={(e) => setAppArticleZmw(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">
                    Methodology Design — Qual / Quant / Mixed (ZMW) *
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={appMethodologyZmw}
                    onChange={(e) => setAppMethodologyZmw(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Billing Unit *</span>
                  <select
                    required
                    value={appBillingUnit}
                    onChange={(e) => setAppBillingUnit(e.target.value as GuideBillingUnit)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  >
                    {GUIDE_BILLING_UNIT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex items-end pb-1">
                  <p className="text-[11px] text-slate-600">
                    Student payments for paid services go through MyScholar&rsquo;s server-verified
                    ZMW checkout gateway.
                  </p>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Pricing Notes (Optional)
                </span>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={appPricingNotes}
                  onChange={(e) => setAppPricingNotes(e.target.value)}
                  placeholder="e.g. Includes initial proposal review and 2 check-in sessions…"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="submit"
                disabled={
                  busyAction === 'submit-guide-app' || ownApplication?.status === 'approved'
                }
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 text-sm font-semibold text-white hover:bg-[#162C49] disabled:opacity-50"
              >
                {busyAction === 'submit-guide-app' && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                <span>
                  {ownApplication?.status === 'approved'
                    ? 'Already Approved'
                    : ownApplication
                      ? 'Resubmit Application (Pending)'
                      : t('research.action.apply_submit')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

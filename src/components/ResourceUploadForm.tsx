import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  FileText,
  Film,
  Globe,
  Link2,
  Loader2,
  MapPin,
  PlaySquare,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  checkDuplicateStudySubmission,
  createStudyResource,
  fetchInstitutionsAndPrograms,
  uploadFileToScholarFiles,
} from '../lib/supabase';
import {
  FILE_HUB_CATEGORIES,
  STUDY_MATERIAL_ACCEPT,
  VIDEO_FILE_ACCEPT,
  VIDEO_HUB_CATEGORIES,
  canUploadResources,
  filterProgramsByInstitution,
  parseYouTubeUrl,
  toYouTubeWatchUrl,
  validateResourceUploadForm,
  validateStudyMaterialFile,
  validateVideoUploadFile,
  type ApprovalStatus,
  type HubType,
  type Institution,
  type OriginScope,
  type Profile,
  type Program,
  type Resource,
  type ResourceAttachment,
} from '../utils/academic';
import {
  FILE_HUB_UPLOAD_INSTITUTION_TAGS,
  deriveLinkDisplayName,
  findInstitutionIdForTag,
  normalizeInstitutionTag,
  type FileHubInstitutionTag,
} from '../utils/fileHubSearch';
import { formatFileSize } from '../utils/kuzipa';
import { dispatchOpenLegalDocument } from '../utils/legalDocs';
import { extractPdfText } from '../utils/pdfExtractor';
import { computeFilesPrimarySha256 } from '../utils/fileHash';

interface ResourceUploadFormProps {
  profile: Profile;
  initialHubType?: HubType;
  onSuccess: (created: Resource) => void;
  onCancel?: () => void;
}

function guessLinkMimeType(url: string): string {
  const lower = url.toLowerCase().split('?')[0];
  if (lower.endsWith('.pptx')) {
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  }
  if (lower.endsWith('.ppt')) return 'application/vnd.ms-powerpoint';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/pdf';
}

export function ResourceUploadForm({
  profile,
  initialHubType = 'file',
  onSuccess,
  onCancel,
}: ResourceUploadFormProps) {
  const isDirectPublisher = canUploadResources(profile);
  const isStudentContributor = !isDirectPublisher;

  const [hubType, setHubType] = useState<HubType>(initialHubType);
  const [originScope, setOriginScope] = useState<OriginScope>('local');
  const [category, setCategory] = useState<string>(
    initialHubType === 'video' ? 'lecture_recording' : 'past_paper'
  );
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [institutionTag, setInstitutionTag] = useState<FileHubInstitutionTag>('UNZA');
  const [institutionId, setInstitutionId] = useState<string>(profile.institution_id ?? '');
  const [programId, setProgramId] = useState<string>(profile.program_id ?? '');
  const [courseCode, setCourseCode] = useState('');
  const [academicYear, setAcademicYear] = useState(String(new Date().getFullYear()));
  const [title, setTitle] = useState('');

  // File Hub multi-file + external PDF link states
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [externalFileLinks, setExternalFileLinks] = useState<string[]>(['']);
  const [extractingText, setExtractingText] = useState(false);
  const [extractionProgress, setExtractionProgress] = useState<string | null>(null);
  const [extractionNotice, setExtractionNotice] = useState<string | null>(null);

  // Video Hub multi-link + video file states
  const [videoUrl, setVideoUrl] = useState('');
  const [primaryVideoLabel, setPrimaryVideoLabel] = useState('');
  const [extraVideoEntries, setExtraVideoEntries] = useState<
    Array<{ url: string; label: string }>
  >([]);
  const [selectedVideoFiles, setSelectedVideoFiles] = useState<File[]>([]);
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('');

  // Shared extracted_text (PDF extracted text or Video topic summary/transcript)
  const [extractedText, setExtractedText] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [confirmedRights, setConfirmedRights] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadCatalog = async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const data = await fetchInstitutionsAndPrograms();
      setInstitutions(data.institutions);
      setPrograms(data.programs);

      if (profile.institution_id) {
        const matched = data.institutions.find((i) => i.id === profile.institution_id);
        if (matched) {
          setInstitutionTag(normalizeInstitutionTag(matched.short_code || matched.name));
        }
      } else if (data.institutions.length > 0 && !institutionId) {
        const defaultUnza = findInstitutionIdForTag(data.institutions, 'UNZA');
        if (defaultUnza) {
          setInstitutionId(defaultUnza);
        }
      }
    } catch (err) {
      setCatalogError(
        err instanceof Error ? err.message : 'Unable to load institutions and programs.'
      );
    } finally {
      setLoadingCatalog(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  const availablePrograms = filterProgramsByInstitution(programs, institutionId);
  const categoryOptions = hubType === 'file' ? FILE_HUB_CATEGORIES : VIDEO_HUB_CATEGORIES;

  const handleHubTypeChange = (nextHub: HubType) => {
    setHubType(nextHub);
    setCategory(nextHub === 'file' ? 'past_paper' : 'lecture_recording');
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleOriginScopeChange = (nextOrigin: OriginScope) => {
    setOriginScope(nextOrigin);
    setErrorMessage(null);
  };

  const handleInstitutionTagChange = (nextTag: FileHubInstitutionTag) => {
    setInstitutionTag(nextTag);
    const matchedInstId = findInstitutionIdForTag(institutions, nextTag) ?? '';
    setInstitutionId(matchedInstId);
    const matchingPrograms = filterProgramsByInstitution(programs, matchedInstId);
    if (!matchingPrograms.some((p) => p.id === programId)) {
      setProgramId('');
    }
  };

  const handleFilesChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    setErrorMessage(null);
    setExtractionNotice(null);

    if (picked.length === 0) return;

    const validNew: File[] = [];
    for (const file of picked) {
      const err = validateStudyMaterialFile(file);
      if (err) {
        setErrorMessage(err);
        return;
      }
      validNew.push(file);
    }

    const merged = [...selectedFiles];
    for (const file of validNew) {
      const duplicate = merged.some(
        (existing) => existing.name === file.name && existing.size === file.size
      );
      if (!duplicate) merged.push(file);
    }
    setSelectedFiles(merged);

    if (!title.trim() && merged[0]) {
      setTitle(
        merged[0].name
          .replace(/\.[a-z0-9]+$/i, '')
          .replace(/[_-]+/g, ' ')
          .trim()
      );
    }

    const pdfFiles = validNew.filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );

    if (pdfFiles.length > 0) {
      setExtractingText(true);
      setExtractionProgress('Reading PDF pages…');
      try {
        const extractedParts: string[] = [];
        let totalPages = 0;
        let anyScanned = false;

        for (const pdf of pdfFiles) {
          const result = await extractPdfText(pdf, (page, total) => {
            setExtractionProgress(`Extracting ${pdf.name}: page ${page} of ${total}…`);
          });
          totalPages += result.pageCount;
          if (result.isLikelyScanned) anyScanned = true;
          if (result.text.trim()) {
            extractedParts.push(
              pdfFiles.length > 1 ? `[${pdf.name}]\n${result.text}` : result.text
            );
          }
        }

        const combined = extractedParts.join('\n\n').trim();
        if (combined) {
          setExtractedText((prev) => (prev.trim() ? `${prev.trim()}\n\n${combined}` : combined));
        }

        if (anyScanned && !combined) {
          setExtractionNotice(
            `Scanned ${totalPages} PDF page(s), but very little selectable text was found. Paste key questions or topics below for Kuzipa AI Search.`
          );
        } else {
          setExtractionNotice(
            `Extracted text from ${totalPages} PDF page(s). You can review or edit it below before saving.`
          );
        }
      } catch {
        setExtractionNotice(
          'Automatic PDF text extraction could not read one of the files. You can still upload all files and enter topics below.'
        );
      } finally {
        setExtractingText(false);
        setExtractionProgress(null);
      }
    }
  };

  const handleRemoveStudyFile = (idx: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleVideoUrlChange = (rawValue: string) => {
    setVideoUrl(rawValue);
    const parsed = parseYouTubeUrl(rawValue);
    if (parsed.isYouTube && parsed.thumbnailUrl) {
      setThumbnailUrl(parsed.thumbnailUrl);
    }
  };

  const handleVideoFilesChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    setErrorMessage(null);
    if (picked.length === 0) return;

    for (const vf of picked) {
      const err = validateVideoUploadFile(vf);
      if (err) {
        setErrorMessage(err);
        return;
      }
    }

    setSelectedVideoFiles((prev) => {
      const next = [...prev];
      for (const vf of picked) {
        if (!next.some((existing) => existing.name === vf.name && existing.size === vf.size)) {
          next.push(vf);
        }
      }
      return next;
    });

    if (!title.trim() && picked[0]) {
      setTitle(
        picked[0].name
          .replace(/\.[a-z0-9]+$/i, '')
          .replace(/[_-]+/g, ' ')
          .trim()
      );
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSuccessMessage(null);

    const cleanedExternalLinks = externalFileLinks.map((u) => u.trim()).filter(Boolean);
    const extraVideoItems = extraVideoEntries
      .map((entry) => ({ url: entry.url.trim(), label: entry.label.trim() }))
      .filter((entry) => Boolean(entry.url));
    const allVideoUrls = [videoUrl.trim(), ...extraVideoItems.map((e) => e.url)].filter(Boolean);

    const effectiveInstitutionId = originScope === 'local' ? institutionId : '';
    const effectiveProgramId = originScope === 'local' ? programId : '';
    const effectiveInstitutionTag = originScope === 'local' ? institutionTag : 'Other';
    const parsedAcademicYear = academicYear.trim() ? Number(academicYear.trim()) : null;

    const validationError = validateResourceUploadForm({
      hubType,
      category,
      institutionId: effectiveInstitutionId,
      institutionTag: effectiveInstitutionTag,
      originScope,
      programId: effectiveProgramId,
      courseCode,
      academicYear,
      title,
      file: selectedFiles[0] ?? null,
      files: selectedFiles,
      externalLinks: cleanedExternalLinks,
      videoUrl,
      videoUrls: allVideoUrls,
      videoFiles: selectedVideoFiles,
      durationMinutes,
    });

    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    if (!confirmedRights) {
      setErrorMessage(
        'Please confirm your upload rights and agree to the Copyright & Takedown Policy before submitting.'
      );
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setUploadProgress('Computing file fingerprint (SHA-256)…');

    try {
      const candidateFiles = hubType === 'file' ? selectedFiles : selectedVideoFiles;
      const candidateFileNames = candidateFiles.map((f) => f.name);
      const candidateUrls = hubType === 'file' ? cleanedExternalLinks : allVideoUrls;
      const fileSha256 = await computeFilesPrimarySha256(candidateFiles);

      setUploadProgress('Checking for duplicate submissions…');
      const duplicateCheck = await checkDuplicateStudySubmission({
        userId: profile.id,
        courseCode,
        fileNames: candidateFileNames,
        urls: candidateUrls,
        fileSha256,
      });

      if (duplicateCheck.isDuplicate) {
        setErrorMessage(
          duplicateCheck.reason ||
            'This file or URL has already been submitted for this course. Duplicate uploads cannot earn +2 free days.'
        );
        setSubmitting(false);
        setUploadProgress(null);
        return;
      }

      setUploadProgress(null);
      const shortCode = originScope === 'international' ? 'INTL' : institutionTag;
      const approvalStatus: ApprovalStatus = isDirectPublisher ? 'approved' : 'pending';

      let mediaUrl = '';
      let primaryVideoUrl: string | null = null;
      let externalUrl: string | null = null;
      let resolvedThumbnailUrl: string | null = thumbnailUrl.trim() || null;
      let durationSeconds: number | null = null;
      let attachmentsJson: ResourceAttachment[] = [];
      let playlistItemsJson: ResourceAttachment[] = [];

      if (hubType === 'file') {
        const uploadedList: ResourceAttachment[] = [];
        for (let i = 0; i < selectedFiles.length; i += 1) {
          const f = selectedFiles[i];
          setUploadProgress(`Uploading file ${i + 1} of ${selectedFiles.length}: ${f.name}…`);
          const uploaded = await uploadFileToScholarFiles({
            file: f,
            institutionShortCode: shortCode,
            courseCode,
          });
          uploadedList.push({
            ...uploaded,
            is_external: false,
            institution_tag: effectiveInstitutionTag,
          });
        }

        const linkAttachments: ResourceAttachment[] = cleanedExternalLinks.map((rawUrl, idx) => ({
          name: deriveLinkDisplayName(rawUrl, title, idx),
          url: rawUrl,
          type: guessLinkMimeType(rawUrl),
          size_bytes: 0,
          is_external: true,
          institution_tag: effectiveInstitutionTag,
        }));

        attachmentsJson = [...uploadedList, ...linkAttachments];
        mediaUrl = uploadedList[0]?.url ?? linkAttachments[0]?.url ?? '';
        externalUrl = linkAttachments[0]?.url ?? null;
        resolvedThumbnailUrl = null;
      } else {
        const videoEntries: ResourceAttachment[] = [];

        const rawVideoEntries: Array<{ url: string; label: string }> = [];
        if (videoUrl.trim()) {
          rawVideoEntries.push({
            url: videoUrl.trim(),
            label: primaryVideoLabel.trim() || `${title.trim()} (Part 1)`,
          });
        }
        for (let idx = 0; idx < extraVideoItems.length; idx += 1) {
          const extra = extraVideoItems[idx];
          rawVideoEntries.push({
            url: extra.url,
            label: extra.label || `Part ${rawVideoEntries.length + 1}`,
          });
        }

        for (const item of rawVideoEntries) {
          const parsed = parseYouTubeUrl(item.url);
          const resolvedPlayUrl = parsed.isYouTube ? parsed.embedUrl : item.url;
          const resolvedExternalUrl = toYouTubeWatchUrl(item.url) ?? item.url;
          if (!mediaUrl) {
            mediaUrl = resolvedPlayUrl;
            primaryVideoUrl = resolvedExternalUrl;
            externalUrl = resolvedExternalUrl;
            if (parsed.thumbnailUrl && !resolvedThumbnailUrl) {
              resolvedThumbnailUrl = parsed.thumbnailUrl;
            }
          }
          videoEntries.push({
            name: item.label,
            url: resolvedPlayUrl,
            type: 'video/external',
            size_bytes: 0,
            is_external: true,
            institution_tag: effectiveInstitutionTag,
          });
        }

        for (let i = 0; i < selectedVideoFiles.length; i += 1) {
          const vf = selectedVideoFiles[i];
          setUploadProgress(
            `Uploading video ${i + 1} of ${selectedVideoFiles.length}: ${vf.name}…`
          );
          const uploadedVideo = await uploadFileToScholarFiles({
            file: vf,
            institutionShortCode: shortCode,
            courseCode,
          });
          if (!mediaUrl) {
            mediaUrl = uploadedVideo.url;
            primaryVideoUrl = uploadedVideo.url;
            externalUrl = uploadedVideo.url;
          }
          videoEntries.push({
            ...uploadedVideo,
            institution_tag: effectiveInstitutionTag,
          });
        }

        playlistItemsJson = videoEntries;
        attachmentsJson = videoEntries;

        if (durationMinutes.trim()) {
          durationSeconds = Math.round(Number(durationMinutes) * 60);
        }
      }

      const guaranteedMediaUrl =
        mediaUrl.trim() ||
        primaryVideoUrl?.trim() ||
        externalUrl?.trim() ||
        attachmentsJson.find((item) => item.url?.trim())?.url?.trim() ||
        playlistItemsJson.find((item) => item.url?.trim())?.url?.trim() ||
        'https://myscholar.app';

      setUploadProgress(
        isStudentContributor ? 'Submitting contribution for review…' : 'Saving resource metadata…'
      );
      const created = await createStudyResource({
        title,
        hubType,
        category,
        institutionId: effectiveInstitutionId || null,
        programId: effectiveProgramId || null,
        courseCode,
        academicYear: parsedAcademicYear,
        mediaUrl: guaranteedMediaUrl,
        videoUrl: primaryVideoUrl,
        playlistItemsJson,
        thumbnailUrl: resolvedThumbnailUrl,
        durationSeconds,
        extractedText,
        attachmentsJson,
        externalUrl,
        uploadedBy: profile.id,
        contributorId: profile.id,
        submittedByUserId: profile.id,
        submittedByRole: profile.role,
        rewardGranted: false,
        originScope,
        approvalStatus,
        fileSha256,
      });

      const createdWithMeta: Resource = {
        ...created,
        institution_tag: effectiveInstitutionTag,
        origin_scope: created.origin_scope ?? originScope,
        approval_status: created.approval_status ?? approvalStatus,
        submitted_by_user_id: created.submitted_by_user_id ?? profile.id,
        submitted_by_role: created.submitted_by_role ?? profile.role,
        reward_granted: created.reward_granted ?? false,
      };

      setSuccessMessage(
        isStudentContributor
          ? `"${created.title}" has been submitted for Admin review! Once approved, +2 free days will be added to your account.`
          : `"${created.title}" has been published to the ${hubType === 'file' ? 'File Hub' : 'Video Hub'}.`
      );
      setTitle('');
      setCourseCode('');
      setSelectedFiles([]);
      setExternalFileLinks(['']);
      setVideoUrl('');
      setPrimaryVideoLabel('');
      setExtraVideoEntries([]);
      setSelectedVideoFiles([]);
      setThumbnailUrl('');
      setDurationMinutes('');
      setExtractedText('');
      setExtractionNotice(null);
      setConfirmedRights(false);
      onSuccess(createdWithMeta);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to upload study material.'
      );
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2
            className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600"
            aria-hidden="true"
          />
          <span>{successMessage}</span>
        </div>
      )}

      {catalogError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <span>{catalogError}</span>
          <button
            type="button"
            onClick={loadCatalog}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {isStudentContributor && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs sm:text-sm text-amber-950">
          <Award className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
          <span>
            <strong>Student Contribution Mode:</strong> Submit helpful past papers, study materials,
            textbooks, or lecture videos. Once approved by an Admin,{' '}
            <strong>+2 free days</strong> will be added to your account.
          </span>
        </div>
      )}

      {/* 1. Hub Type Toggle */}
      <fieldset>
        <legend className="block text-sm font-medium text-slate-800 mb-2">
          Destination Hub
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            aria-pressed={hubType === 'file'}
            onClick={() => handleHubTypeChange('file')}
            className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
              hubType === 'file'
                ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.04] text-slate-900'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
            }`}
          >
            <FileText
              className={`h-4 w-4 shrink-0 ${
                hubType === 'file' ? 'text-[#1E3A5F]' : 'text-slate-500'
              }`}
              aria-hidden="true"
            />
            <span className="text-sm font-medium">
              File Hub (Past Papers, Slides &amp; Books)
            </span>
          </button>

          <button
            type="button"
            aria-pressed={hubType === 'video'}
            onClick={() => handleHubTypeChange('video')}
            className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
              hubType === 'video'
                ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.04] text-slate-900'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
            }`}
          >
            <PlaySquare
              className={`h-4 w-4 shrink-0 ${
                hubType === 'video' ? 'text-[#1E3A5F]' : 'text-slate-500'
              }`}
              aria-hidden="true"
            />
            <span className="text-sm font-medium">Video Hub (Links / Video Files)</span>
          </button>
        </div>
      </fieldset>

      {hubType === 'video' ? (
        <div className="space-y-4 border-t border-slate-200 pt-5">
          <div>
            <label
              htmlFor="upload-title"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Video Name
            </label>
            <input
              id="upload-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. EC201 Lecture 3 — Supply & Demand"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          <div>
            <label
              htmlFor="upload-video-url"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Video Link (YouTube, TikTok, Facebook, or any web link)
            </label>
            <div className="relative">
              <Link2
                className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="upload-video-url"
                type="url"
                value={videoUrl}
                onChange={(e) => handleVideoUrlChange(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... or TikTok / Facebook link"
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="upload-course-code"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Course / Topic Tag (Optional)
            </label>
            <input
              id="upload-course-code"
              type="text"
              value={courseCode}
              onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
              placeholder="e.g. EC201 or Macroeconomics"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          <details className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <summary className="cursor-pointer text-xs font-semibold text-slate-700 select-none">
              More Options (Topic Category, Multi-Part Links, Video File Upload, Notes)
            </summary>

            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="upload-category"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Topic Category
                  </label>
                  <select
                    id="upload-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                  >
                    {categoryOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="upload-duration-minutes"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Duration in Minutes (Optional)
                  </label>
                  <input
                    id="upload-duration-minutes"
                    type="number"
                    min={1}
                    step="0.5"
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                    placeholder="e.g. 42"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="upload-primary-video-label"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Part 1 Label (Optional)
                </label>
                <input
                  id="upload-primary-video-label"
                  type="text"
                  value={primaryVideoLabel}
                  onChange={(e) => setPrimaryVideoLabel(e.target.value)}
                  placeholder="e.g. Part 1 — Core Concepts"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>

              <div className="space-y-2.5">
                {extraVideoEntries.map((entry, idx) => (
                  <div
                    key={`extra-video-${idx}`}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                  >
                    <input
                      type="text"
                      aria-label={`Part ${idx + 2} label`}
                      value={entry.label}
                      onChange={(e) => {
                        const label = e.target.value;
                        setExtraVideoEntries((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, label } : item))
                        );
                      }}
                      placeholder={`Part ${idx + 2} video name`}
                      className="sm:col-span-5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                    <div className="sm:col-span-7 flex items-center gap-2">
                      <input
                        type="url"
                        aria-label={`Additional video link ${idx + 2}`}
                        value={entry.url}
                        onChange={(e) => {
                          const url = e.target.value;
                          setExtraVideoEntries((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, url } : item))
                          );
                        }}
                        placeholder={`Part ${idx + 2} link (https://...)`}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setExtraVideoEntries((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Remove additional video link"
                        className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setExtraVideoEntries((prev) => [...prev, { url: '', label: '' }])
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F] hover:text-[#162C49]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add another video link</span>
                </button>
              </div>

              <div>
                <label
                  htmlFor="upload-video-files"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Or Upload Video File(s) (MP4, WebM, MOV — max 50 MB each)
                </label>
                <input
                  id="upload-video-files"
                  type="file"
                  multiple
                  accept={VIDEO_FILE_ACCEPT}
                  onChange={handleVideoFilesChange}
                  className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-4 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-100 cursor-pointer"
                />
                {selectedVideoFiles.length > 0 && (
                  <ul className="mt-2.5 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                    {selectedVideoFiles.map((vf, idx) => (
                      <li
                        key={`${vf.name}-${vf.size}-${idx}`}
                        className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <Film className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                          <span className="font-medium text-slate-900 truncate">{vf.name}</span>
                          <span className="font-mono text-slate-500 tabular-nums shrink-0">
                            {formatFileSize(vf.size)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedVideoFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove ${vf.name}`}
                          className="p-1 text-slate-500 hover:text-red-700 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <label
                  htmlFor="upload-video-summary"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Topic Summary / Notes (Optional)
                </label>
                <textarea
                  id="upload-video-summary"
                  rows={2}
                  value={extractedText}
                  onChange={(e) => setExtractedText(e.target.value)}
                  placeholder="Optional key concepts or notes covered in this video."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>
          </details>
        </div>
      ) : (
        <>
          {/* File Hub Origin, Institution, Category, Course Code & Title */}
          <fieldset>
            <legend className="block text-sm font-medium text-slate-800 mb-2">
              Material Scope
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                aria-pressed={originScope === 'local'}
                onClick={() => handleOriginScopeChange('local')}
                className={`flex items-center gap-3 rounded-lg border px-4 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                  originScope === 'local'
                    ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.04] text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                }`}
              >
                <MapPin
                  className={`h-4 w-4 shrink-0 ${
                    originScope === 'local' ? 'text-[#1E3A5F]' : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <span className="text-sm font-medium">Zambian University / ECZ</span>
              </button>

              <button
                type="button"
                aria-pressed={originScope === 'international'}
                onClick={() => handleOriginScopeChange('international')}
                className={`flex items-center gap-3 rounded-lg border px-4 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                  originScope === 'international'
                    ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.04] text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                }`}
              >
                <Globe
                  className={`h-4 w-4 shrink-0 ${
                    originScope === 'international' ? 'text-[#1E3A5F]' : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <span className="text-sm font-medium">International / General</span>
              </button>
            </div>
          </fieldset>

          {originScope === 'local' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="upload-institution-tag"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Institution (Optional)
                </label>
                <select
                  id="upload-institution-tag"
                  disabled={loadingCatalog}
                  value={institutionTag}
                  onChange={(e) => handleInstitutionTagChange(e.target.value as FileHubInstitutionTag)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
                >
                  {FILE_HUB_UPLOAD_INSTITUTION_TAGS.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="upload-program"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Academic Program (Optional)
                </label>
                <select
                  id="upload-program"
                  disabled={loadingCatalog || !institutionId}
                  value={programId}
                  onChange={(e) => setProgramId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50 disabled:text-slate-500"
                >
                  <option value="">All / Not specific to one program</option>
                  {availablePrograms.map((prog) => (
                    <option key={prog.id} value={prog.id}>
                      {prog.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="upload-category"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Category
              </label>
              <select
                id="upload-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              >
                {categoryOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="upload-course-code"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Course Code (Optional)
              </label>
              <input
                id="upload-course-code"
                type="text"
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
                placeholder="e.g. EC201"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div>
              <label
                htmlFor="upload-academic-year"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Academic Year (Optional)
              </label>
              <input
                id="upload-academic-year"
                type="number"
                min={1990}
                max={2100}
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                placeholder="2025"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="upload-title"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Document / Book Name
            </label>
            <input
              id="upload-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. EC201 Final Exam Past Papers & Marking Key"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          <div className="space-y-4 border-t border-slate-200 pt-5">
            <div>
              <label
                htmlFor="upload-study-files"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Upload Study Files (Select multiple: PDF, PPT/PPTX, DOC/DOCX, TXT, PNG/JPG/WebP — max 20 MB each)
              </label>
              <input
                id="upload-study-files"
                type="file"
                multiple
                accept={STUDY_MATERIAL_ACCEPT}
                onChange={handleFilesChange}
                className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border file:border-slate-300 file:bg-slate-50 file:px-4 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-100 cursor-pointer"
              />

              {selectedFiles.length > 0 && (
                <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50">
                  {selectedFiles.map((file, idx) => (
                    <li
                      key={`${file.name}-${file.size}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <FileText className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                        <span className="font-medium text-slate-900 truncate">{file.name}</span>
                        <span className="font-mono text-slate-500 tabular-nums shrink-0">
                          {formatFileSize(file.size)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveStudyFile(idx)}
                        aria-label={`Remove ${file.name}`}
                        className="p-1 text-slate-500 hover:text-red-700 rounded"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {extractingText && extractionProgress && (
                <p className="mt-2 inline-flex items-center gap-2 text-xs text-[#1E3A5F]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>{extractionProgress}</span>
                </p>
              )}
              {!extractingText && extractionNotice && (
                <p className="mt-2 text-xs text-slate-600">{extractionNotice}</p>
              )}
            </div>

            <div className="space-y-2">
              <label className="block text-sm font-medium text-slate-800">
                Direct PDF / Document Link(s) (Optional if uploading files above)
              </label>
              {externalFileLinks.map((linkVal, idx) => (
                <div key={`ext-doc-link-${idx}`} className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Link2
                      className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="url"
                      aria-label={`Document or PDF link ${idx + 1}`}
                      value={linkVal}
                      onChange={(e) => {
                        const val = e.target.value;
                        setExternalFileLinks((prev) => prev.map((v, i) => (i === idx ? val : v)));
                      }}
                      placeholder="https://example.com/lecture-notes.pdf"
                      className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />
                  </div>
                  {externalFileLinks.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExternalFileLinks((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Remove document link ${idx + 1}`}
                      className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() => setExternalFileLinks((prev) => [...prev, ''])}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F] hover:text-[#162C49]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add another document link</span>
              </button>
            </div>

            <div>
              <label
                htmlFor="upload-extracted-text"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Extracted Text / Study Topics (Optional)
              </label>
              <textarea
                id="upload-extracted-text"
                rows={3}
                value={extractedText}
                onChange={(e) => setExtractedText(e.target.value)}
                placeholder="Text extracted from uploaded PDFs appears here automatically."
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </div>
        </>
      )}

      {uploadProgress && (
        <p className="inline-flex items-center gap-2 text-xs text-[#1E3A5F]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>{uploadProgress}</span>
        </p>
      )}

      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3">
        <label
          htmlFor="upload-copyright-consent"
          className="flex items-start gap-2.5 text-xs text-slate-700 leading-relaxed cursor-pointer"
        >
          <input
            id="upload-copyright-consent"
            type="checkbox"
            checked={confirmedRights}
            onChange={(e) => setConfirmedRights(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F] shrink-0"
          />
          <span>
            I confirm that I own the rights to this material or have permission to share it for
            educational use, that it is not a leaked live exam or pirated textbook, and I agree to
            the{' '}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                dispatchOpenLegalDocument('copyright');
              }}
              className="font-semibold text-[#1E3A5F] underline underline-offset-2 hover:text-[#162C49]"
            >
              Copyright &amp; Takedown Policy
            </button>{' '}
            and admin moderation.
          </span>
        </label>
      </div>

      {/* Actions */}
      <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={submitting || extractingText || !confirmedRights}
          className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] focus-visible:ring-offset-2"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>
                {isStudentContributor ? 'Submitting Contribution…' : 'Publishing Material…'}
              </span>
            </>
          ) : (
            <>
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>
                {isStudentContributor
                  ? 'Submit Contribution (+2 Days Reward)'
                  : hubType === 'video'
                    ? 'Add Video Lesson'
                    : 'Publish Study Material'}
              </span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}

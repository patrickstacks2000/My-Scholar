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
  uploadVideoToSocialHubFiles,
  type CreateStudyResourceInput,
} from '../lib/supabase';
import {
  FILE_HUB_CATEGORIES,
  MAX_STUDY_FILES_PER_UPLOAD,
  MAX_VIDEO_FILE_SIZE_BYTES,
  STUDY_MATERIAL_ACCEPT,
  VIDEO_FILE_ACCEPT,
  VIDEO_HUB_CATEGORIES,
  calculateContributionRewardPreview,
  canUploadResources,
  deriveSeparateResourceTitle,
  filterProgramsByInstitution,
  generateResourceBundleId,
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
  type ResourceSourceType,
  type ResourceUploadMode,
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
import { computeFileSha256Hex, computeFilesPrimarySha256 } from '../utils/fileHash';

interface ResourceUploadFormProps {
  profile: Profile;
  initialHubType?: HubType;
  onSuccess: (created: Resource) => void;
  onSuccessBatch?: (created: Resource[]) => void;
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
  onSuccessBatch,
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

  const [institutionTag, setInstitutionTag] = useState<FileHubInstitutionTag>('Other');
  const [institutionId, setInstitutionId] = useState<string>(profile.institution_id ?? '');
  const [programId, setProgramId] = useState<string>(profile.program_id ?? '');
  const [courseCode, setCourseCode] = useState('');
  const [academicYear, setAcademicYear] = useState(String(new Date().getFullYear()));
  const [title, setTitle] = useState('');

  // File Hub multi-file + external PDF link states
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadMode, setUploadMode] = useState<ResourceUploadMode>('separate');
  const [externalFileLinks, setExternalFileLinks] = useState<string[]>(['']);
  const [extractingText, setExtractingText] = useState(false);
  const [extractionProgress, setExtractionProgress] = useState<string | null>(null);
  const [extractionNotice, setExtractionNotice] = useState<string | null>(null);

  // Video Hub source mode: 50 MB direct upload vs Large-File External Link (> 50 MB)
  const [videoSourceMode, setVideoSourceMode] = useState<ResourceSourceType>('uploaded_file');
  const [videoUrl, setVideoUrl] = useState('');
  const [selectedVideoFiles, setSelectedVideoFiles] = useState<File[]>([]);
  const [oversizedVideoFileName, setOversizedVideoFileName] = useState<string | null>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('');

  // Optional paid material flag (lecturers & admins only)
  const [isPaidMaterial, setIsPaidMaterial] = useState(false);
  const [priceZmwInput, setPriceZmwInput] = useState('');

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
  const isMultiFileUpload = hubType === 'file' && selectedFiles.length > 1;
  const cleanedLinkCount =
    hubType === 'file' ? externalFileLinks.map((u) => u.trim()).filter(Boolean).length : 0;
  const rewardPreview = calculateContributionRewardPreview({
    fileCount: hubType === 'file' ? selectedFiles.length : Math.max(selectedVideoFiles.length, videoUrl.trim() ? 1 : 0),
    linkCount: isMultiFileUpload && uploadMode === 'separate' ? cleanedLinkCount : 0,
    uploadMode: isMultiFileUpload ? uploadMode : 'separate',
  });
  const effectivePreviewRewardDays =
    isMultiFileUpload || cleanedLinkCount > 1
      ? Math.max(2, rewardPreview.rewardDays)
      : 2;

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
    if (merged.length > MAX_STUDY_FILES_PER_UPLOAD) {
      setErrorMessage(
        `You can upload up to ${MAX_STUDY_FILES_PER_UPLOAD} study files at a time. Remove a file or upload this one separately.`
      );
      return;
    }
    if (selectedFiles.length <= 1 && merged.length > 1) {
      setUploadMode('separate');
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
    setErrorMessage(null);
    const parsed = parseYouTubeUrl(rawValue);
    if (parsed.isYouTube && parsed.thumbnailUrl) {
      setThumbnailUrl(parsed.thumbnailUrl);
    }
  };

  const handleVideoFilesChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    setErrorMessage(null);
    setOversizedVideoFileName(null);
    if (picked.length === 0) return;

    const firstFile = picked[0];
    if (firstFile.size > MAX_VIDEO_FILE_SIZE_BYTES) {
      setOversizedVideoFileName(firstFile.name);
      setSelectedVideoFiles([]);
      setErrorMessage(
        `"${firstFile.name}" (${formatFileSize(firstFile.size)}) exceeds the 50 MB direct upload limit. Switch to the Large-File External Link tab instead.`
      );
      return;
    }

    const err = validateVideoUploadFile(firstFile);
    if (err) {
      setErrorMessage(err);
      return;
    }

    setSelectedVideoFiles([firstFile]);

    if (!title.trim()) {
      setTitle(
        firstFile.name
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
    const activeVideoUrls =
      hubType === 'video' && videoSourceMode === 'external_link' && videoUrl.trim()
        ? [videoUrl.trim()]
        : [];
    const activeVideoFiles =
      hubType === 'video' && videoSourceMode === 'uploaded_file' ? selectedVideoFiles : [];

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
      videoUrl: videoSourceMode === 'external_link' ? videoUrl : '',
      videoUrls: activeVideoUrls,
      videoFiles: activeVideoFiles,
      videoSourceType: hubType === 'video' ? videoSourceMode : undefined,
      durationMinutes,
    });

    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    const parsedPaidPrice = Number(priceZmwInput);
    if (isDirectPublisher && isPaidMaterial) {
      if (!Number.isFinite(parsedPaidPrice) || parsedPaidPrice <= 0) {
        setErrorMessage('Enter a valid positive ZMW price for paid material.');
        return;
      }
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
      const candidateFiles = hubType === 'file' ? selectedFiles : activeVideoFiles;
      const candidateFileNames = candidateFiles.map((f) => f.name);
      const candidateUrls = hubType === 'file' ? cleanedExternalLinks : activeVideoUrls;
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
      const totalFileHubEntries =
        hubType === 'file' ? selectedFiles.length + cleanedExternalLinks.length : 0;
      const isSeparateMultiFile =
        hubType === 'file' &&
        uploadMode === 'separate' &&
        totalFileHubEntries > 1;
      const isBundledMultiFile =
        hubType === 'file' &&
        uploadMode === 'bundle' &&
        totalFileHubEntries > 1;

      const hydrateRow = (
        row: Resource,
        fallbackSourceType: ResourceSourceType | null,
        fallbackSizeBytes: number | null,
        fallbackMode: ResourceUploadMode,
        fallbackBundleId: string | null,
        fallbackCount: number,
        fallbackRewardDays = 2
      ): Resource => {
        const expectedPaid = isDirectPublisher && isPaidMaterial;
        const expectedPrice = expectedPaid && parsedPaidPrice ? parsedPaidPrice : 0;
        return {
          ...row,
          institution_tag: effectiveInstitutionTag,
          origin_scope: row.origin_scope ?? originScope,
          approval_status: row.approval_status ?? approvalStatus,
          source_type: row.source_type ?? fallbackSourceType,
          file_size_bytes: row.file_size_bytes ?? fallbackSizeBytes,
          submitted_by_user_id: row.submitted_by_user_id ?? profile.id,
          submitted_by_role: row.submitted_by_role ?? profile.role,
          reward_granted: row.reward_granted ?? false,
          reward_days: row.reward_days ?? fallbackRewardDays,
          upload_mode: row.upload_mode ?? fallbackMode,
          bundle_id: row.bundle_id !== undefined ? row.bundle_id : fallbackBundleId,
          file_count: row.file_count ?? fallbackCount,
          is_paid: row.is_paid ?? expectedPaid,
          price_zmw:
            typeof row.price_zmw === 'number' && row.price_zmw > 0
              ? row.price_zmw
              : expectedPaid
                ? expectedPrice
                : 0,
        };
      };

      let createdList: Resource[] = [];

      if (hubType === 'file' && isSeparateMultiFile) {
        const firstFileName = selectedFiles[0]?.name ?? null;
        const totalSeparateCount = selectedFiles.length + cleanedExternalLinks.length;
        let stepIdx = 0;

        try {
          for (let i = 0; i < selectedFiles.length; i += 1) {
            const f = selectedFiles[i];
            stepIdx += 1;
            setUploadProgress(
              `Uploading separate file ${stepIdx} of ${totalSeparateCount}: ${f.name}…`
            );
            const [uploaded, perFileSha] = await Promise.all([
              uploadFileToScholarFiles({
                file: f,
                institutionShortCode: shortCode,
                courseCode,
              }),
              computeFileSha256Hex(f).catch(() => null),
            ]);
            const attachment: ResourceAttachment = {
              ...uploaded,
              is_external: false,
              institution_tag: effectiveInstitutionTag,
            };
            const singlePayload: CreateStudyResourceInput = {
              title: deriveSeparateResourceTitle(title, f.name, firstFileName),
              hubType: 'file',
              category,
              institutionId: effectiveInstitutionId || null,
              programId: effectiveProgramId || null,
              courseCode,
              academicYear: parsedAcademicYear,
              mediaUrl: uploaded.url,
              fileUrl: uploaded.url,
              storagePath: uploaded.storage_path ?? null,
              videoUrl: null,
              playlistItemsJson: [],
              thumbnailUrl: null,
              durationSeconds: null,
              extractedText,
              attachmentsJson: [],
              externalUrl: null,
              sourceType: 'uploaded_file',
              fileSizeBytes: uploaded.size_bytes ?? f.size,
              storageBucket: 'scholar-files',
              mimeType: uploaded.type,
              isPaid: isDirectPublisher && isPaidMaterial,
              priceZmw: isDirectPublisher && isPaidMaterial ? parsedPaidPrice : null,
              uploadedBy: profile.id,
              contributorId: profile.id,
              submittedByUserId: profile.id,
              submittedByRole: profile.role,
              rewardGranted: false,
              rewardDays: 2,
              originScope,
              approvalStatus,
              uploadMode: 'separate',
              bundleId: null,
              fileCount: 1,
              fileSha256: perFileSha,
            };
            const created = await createStudyResource(singlePayload);
            createdList.push(
              hydrateRow(
                created,
                'uploaded_file',
                uploaded.size_bytes ?? f.size,
                'separate',
                null,
                1,
                2
              )
            );
          }

          for (let idx = 0; idx < cleanedExternalLinks.length; idx += 1) {
            const rawUrl = cleanedExternalLinks[idx];
            stepIdx += 1;
            const linkAttachment: ResourceAttachment = {
              name: deriveLinkDisplayName(rawUrl, title, idx),
              url: rawUrl,
              type: guessLinkMimeType(rawUrl),
              size_bytes: 0,
              is_external: true,
              institution_tag: effectiveInstitutionTag,
            };
            setUploadProgress(
              `Saving separate link ${stepIdx} of ${totalSeparateCount}: ${linkAttachment.name}…`
            );
            const singlePayload: CreateStudyResourceInput = {
              title: deriveSeparateResourceTitle(title, linkAttachment.name, firstFileName),
              hubType: 'file',
              category,
              institutionId: effectiveInstitutionId || null,
              programId: effectiveProgramId || null,
              courseCode,
              academicYear: parsedAcademicYear,
              mediaUrl: rawUrl,
              fileUrl: rawUrl,
              storagePath: null,
              videoUrl: null,
              playlistItemsJson: [],
              thumbnailUrl: null,
              durationSeconds: null,
              extractedText,
              attachmentsJson: [],
              externalUrl: rawUrl,
              sourceType: 'external_link',
              fileSizeBytes: null,
              storageBucket: null,
              mimeType: linkAttachment.type,
              isPaid: isDirectPublisher && isPaidMaterial,
              priceZmw: isDirectPublisher && isPaidMaterial ? parsedPaidPrice : null,
              uploadedBy: profile.id,
              contributorId: profile.id,
              submittedByUserId: profile.id,
              submittedByRole: profile.role,
              rewardGranted: false,
              rewardDays: 2,
              originScope,
              approvalStatus,
              uploadMode: 'separate',
              bundleId: null,
              fileCount: 1,
              fileSha256: null,
            };
            const created = await createStudyResource(singlePayload);
            createdList.push(
              hydrateRow(created, 'external_link', null, 'separate', null, 1, 2)
            );
          }
        } catch (partialErr) {
          if (createdList.length > 0 && onSuccessBatch) {
            onSuccessBatch(createdList);
          }
          const detail =
            partialErr instanceof Error ? partialErr.message : 'Unable to save remaining files.';
          throw new Error(
            createdList.length > 0
              ? `Saved ${createdList.length} of ${totalSeparateCount} separate entries before stopping: ${detail}`
              : detail
          );
        }
      } else {
        let mediaUrl = '';
        let storagePath: string | null = null;
        let primaryVideoUrl: string | null = null;
        let externalUrl: string | null = null;
        let resolvedThumbnailUrl: string | null = thumbnailUrl.trim() || null;
        let durationSeconds: number | null = null;
        let attachmentsJson: ResourceAttachment[] = [];
        let sourceType: ResourceSourceType | null = null;
        let fileSizeBytes: number | null = null;
        let storageBucket: 'scholar-files' | 'social-hub-files' | null = null;
        let mimeType: string | null = null;
        const bundleId = isBundledMultiFile ? generateResourceBundleId() : null;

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
          storagePath = uploadedList[0]?.storage_path ?? null;
          externalUrl = linkAttachments[0]?.url ?? null;
          sourceType = uploadedList.length > 0 ? 'uploaded_file' : 'external_link';
          fileSizeBytes =
            uploadedList.reduce((sum, item) => sum + (item.size_bytes || 0), 0) || null;
          storageBucket = uploadedList.length > 0 ? 'scholar-files' : null;
          mimeType = uploadedList[0]?.type ?? linkAttachments[0]?.type ?? null;
          resolvedThumbnailUrl = null;
        } else {
          sourceType = videoSourceMode;

          if (videoSourceMode === 'uploaded_file') {
            const vf = activeVideoFiles[0];
            if (vf.size > MAX_VIDEO_FILE_SIZE_BYTES) {
              throw new Error(
                `"${vf.name}" (${formatFileSize(vf.size)}) exceeds the 50 MB direct upload limit. Switch to the Large-File External Link tab instead.`
              );
            }
            setUploadProgress(`Uploading video file (${formatFileSize(vf.size)}): ${vf.name}…`);
            const uploadedVideo = await uploadVideoToSocialHubFiles({
              file: vf,
              institutionShortCode: shortCode,
              courseCode,
            });
            mediaUrl = uploadedVideo.url;
            storagePath = uploadedVideo.storage_path ?? null;
            primaryVideoUrl = uploadedVideo.url;
            externalUrl = null;
            fileSizeBytes = vf.size;
            storageBucket = 'social-hub-files';
            mimeType = uploadedVideo.type;
            attachmentsJson = [
              {
                ...uploadedVideo,
                is_external: false,
                institution_tag: effectiveInstitutionTag,
              },
            ];
          } else {
            const cleanLink = activeVideoUrls[0];
            const parsed = parseYouTubeUrl(cleanLink);
            const resolvedPlayUrl = parsed.isYouTube ? parsed.embedUrl : cleanLink;
            const resolvedExternalUrl = toYouTubeWatchUrl(cleanLink) ?? cleanLink;
            mediaUrl = resolvedPlayUrl;
            storagePath = null;
            primaryVideoUrl = resolvedExternalUrl;
            externalUrl = resolvedExternalUrl;
            fileSizeBytes = null;
            storageBucket = null;
            mimeType = 'video/external';
            if (parsed.thumbnailUrl && !resolvedThumbnailUrl) {
              resolvedThumbnailUrl = parsed.thumbnailUrl;
            }
            attachmentsJson = [
              {
                name: title.trim(),
                url: resolvedExternalUrl,
                type: 'video/external',
                size_bytes: 0,
                is_external: true,
                institution_tag: effectiveInstitutionTag,
              },
            ];
          }

          if (durationMinutes.trim()) {
            durationSeconds = Math.round(Number(durationMinutes) * 60);
          }
        }

        const guaranteedMediaUrl =
          mediaUrl.trim() ||
          primaryVideoUrl?.trim() ||
          externalUrl?.trim() ||
          attachmentsJson.find((item) => item.url?.trim())?.url?.trim() ||
          'https://myscholar.app';

        setUploadProgress(
          isStudentContributor ? 'Submitting contribution for review…' : 'Saving resource metadata…'
        );

        const resolvedMode: ResourceUploadMode = isBundledMultiFile ? 'bundle' : 'separate';
        const resolvedFileCount = isBundledMultiFile
          ? Math.max(selectedFiles.length, attachmentsJson.length)
          : 1;

        const singleInput: CreateStudyResourceInput = {
          title,
          hubType,
          category,
          institutionId: effectiveInstitutionId || null,
          programId: effectiveProgramId || null,
          courseCode,
          academicYear: parsedAcademicYear,
          mediaUrl: guaranteedMediaUrl,
          fileUrl: guaranteedMediaUrl,
          storagePath,
          videoUrl: primaryVideoUrl,
          playlistItemsJson: [],
          thumbnailUrl: resolvedThumbnailUrl,
          durationSeconds,
          extractedText,
          attachmentsJson: isBundledMultiFile ? attachmentsJson : [],
          externalUrl,
          sourceType,
          fileSizeBytes,
          storageBucket,
          mimeType,
          isPaid: isDirectPublisher && isPaidMaterial,
          priceZmw: isDirectPublisher && isPaidMaterial ? parsedPaidPrice : null,
          uploadedBy: profile.id,
          contributorId: profile.id,
          submittedByUserId: profile.id,
          submittedByRole: profile.role,
          rewardGranted: false,
          rewardDays: 2,
          originScope,
          approvalStatus,
          uploadMode: resolvedMode,
          bundleId,
          fileCount: resolvedFileCount,
          fileSha256,
        };

        const created = await createStudyResource(singleInput);
        createdList = [
          hydrateRow(
            created,
            sourceType,
            fileSizeBytes,
            resolvedMode,
            bundleId,
            resolvedFileCount,
            2
          ),
        ];
      }

      const primaryCreated = createdList[0];
      const potentialDays = isSeparateMultiFile ? createdList.length * 2 : 2;
      const paidTag =
        isDirectPublisher && isPaidMaterial && parsedPaidPrice
          ? ` (Paid · ZMW ${parsedPaidPrice.toFixed(2)})`
          : '';
      setSuccessMessage(
        isStudentContributor
          ? isSeparateMultiFile
            ? `Submitted ${createdList.length} separate files for Admin review! Once approved, up to +${potentialDays} free days (+2 per approved file) will be added to your account.`
            : isBundledMultiFile
              ? `"${primaryCreated.title}" bundle (${primaryCreated.file_count ?? selectedFiles.length} files) has been submitted for Admin review! Once approved, +2 free days will be added to your account.`
              : `"${primaryCreated.title}" has been submitted for Admin review! Once approved, +2 free days will be added to your account.`
          : isSeparateMultiFile
            ? `Published ${createdList.length} separate study materials${paidTag} to the File Hub.`
            : isBundledMultiFile
              ? `"${primaryCreated.title}" bundle (${primaryCreated.file_count ?? selectedFiles.length} files)${paidTag} has been published to the File Hub.`
              : `"${primaryCreated.title}"${paidTag} has been published to the ${hubType === 'file' ? 'File Hub' : 'Video Hub'}.`
      );
      setTitle('');
      setCourseCode('');
      setSelectedFiles([]);
      setUploadMode('separate');
      setExternalFileLinks(['']);
      setVideoUrl('');
      setSelectedVideoFiles([]);
      setOversizedVideoFileName(null);
      setThumbnailUrl('');
      setDurationMinutes('');
      setExtractedText('');
      setExtractionNotice(null);
      setIsPaidMaterial(false);
      setPriceZmwInput('');
      setConfirmedRights(false);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('myscholar:resources-updated', { detail: { hubType } })
        );
      }
      if (onSuccessBatch) {
        onSuccessBatch(createdList);
      }
      onSuccess(primaryCreated);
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
          data-testid="upload-status"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          data-testid="upload-status"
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
            <span className="text-sm font-medium">Video Hub (Max 50 MB File / Large-File Link)</span>
          </button>
        </div>
      </fieldset>

      {hubType === 'video' ? (
        <div className="space-y-4 border-t border-slate-200 pt-5">
          {/* Source Mode Tabs: 50 MB Direct File Upload vs Large-File External Link */}
          <fieldset>
            <legend className="block text-sm font-medium text-slate-800 mb-2">
              Video Source
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                aria-pressed={videoSourceMode === 'uploaded_file'}
                onClick={() => {
                  setVideoSourceMode('uploaded_file');
                  setErrorMessage(null);
                  setOversizedVideoFileName(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors ${
                  videoSourceMode === 'uploaded_file'
                    ? 'bg-white text-[#1E3A5F] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Film className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Upload Video File (Max 50 MB)</span>
              </button>

              <button
                type="button"
                aria-pressed={videoSourceMode === 'external_link'}
                onClick={() => {
                  setVideoSourceMode('external_link');
                  setErrorMessage(null);
                  setOversizedVideoFileName(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors ${
                  videoSourceMode === 'external_link'
                    ? 'bg-white text-[#1E3A5F] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Link2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Large-File External Link (&gt; 50 MB)</span>
              </button>
            </div>
          </fieldset>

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

          {videoSourceMode === 'uploaded_file' ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="upload-video-files"
                  className="block text-sm font-medium text-slate-800"
                >
                  Select Video File (MP4, WebM, MOV — max 50 MB)
                </label>
                <span className="text-xs font-mono text-slate-500">50 MB limit</span>
              </div>
              <input
                id="upload-video-files"
                type="file"
                accept={VIDEO_FILE_ACCEPT}
                onChange={handleVideoFilesChange}
                className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-4 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-100 cursor-pointer"
              />
              <p className="text-xs text-slate-500">
                Files up to 50 MB are uploaded to secure storage and streamed via authenticated signed playback links. Larger files should use the Large-File External Link tab.
              </p>

              {oversizedVideoFileName && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                  <span>
                    <strong>{oversizedVideoFileName}</strong> exceeds 50 MB.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setVideoSourceMode('external_link');
                      setOversizedVideoFileName(null);
                      setErrorMessage(null);
                    }}
                    className="rounded-md bg-[#1E3A5F] px-3 py-1.5 font-semibold text-white hover:bg-[#162C49]"
                  >
                    Switch to Large-File External Link Tab
                  </button>
                </div>
              )}

              {selectedVideoFiles.length > 0 && (
                <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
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
                        onClick={() => setSelectedVideoFiles([])}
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
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-2.5">
              <label
                htmlFor="upload-video-url"
                className="block text-sm font-medium text-slate-800"
              >
                Large-File External Video Link (&gt; 50 MB)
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
                  placeholder="https://drive.google.com/... or direct cloud file link (> 50 MB)"
                  className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
              <p className="text-xs text-slate-500">
                Use this tab for recordings larger than 50 MB hosted on Google Drive, OneDrive, Vimeo, or your institutional media server.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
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
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div>
              <label
                htmlFor="upload-category"
                className="block text-sm font-medium text-slate-800 mb-1.5"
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
                htmlFor="upload-academic-year"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Academic Year
              </label>
              <input
                id="upload-academic-year"
                type="number"
                min={1990}
                max={2100}
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                placeholder="2026"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </div>

          <details className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <summary className="cursor-pointer text-xs font-semibold text-slate-700 select-none">
              Additional Details (Duration &amp; Topic Notes)
            </summary>

            <div className="mt-4 space-y-4">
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
                Upload Study Files (Select multiple: PDF, PPT/PPTX, DOC/DOCX, TXT, PNG/JPG/WebP — max 20 MB each, up to 10 files)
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

              {selectedFiles.length > 1 && (
                <fieldset className="mt-3 rounded-xl border border-[#1E3A5F]/20 bg-[#1E3A5F]/[0.03] p-3.5 space-y-2.5">
                  <legend className="text-xs font-semibold text-slate-900 px-1">
                    Upload Mode ({selectedFiles.length} files selected)
                  </legend>
                  <div className="grid grid-cols-1 gap-2">
                    <label
                      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                        uploadMode === 'separate'
                          ? 'border-[#1E3A5F] bg-white text-slate-900'
                          : 'border-slate-200 bg-white/70 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="multi-file-upload-mode"
                        value="separate"
                        checked={uploadMode === 'separate'}
                        onChange={() => setUploadMode('separate')}
                        className="mt-0.5 h-4 w-4 text-[#1E3A5F] focus:ring-[#1E3A5F] shrink-0"
                      />
                      <span className="text-xs leading-relaxed">
                        <strong className="block text-slate-900">
                          {isStudentContributor
                            ? 'Separate files (+2 days per approved file)'
                            : 'Separate files (1 entry per file)'}
                        </strong>
                        <span className="text-slate-600">
                          Creates {selectedFiles.length} individual entries, each with its own file link.
                        </span>
                      </span>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                        uploadMode === 'bundle'
                          ? 'border-[#1E3A5F] bg-white text-slate-900'
                          : 'border-slate-200 bg-white/70 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="multi-file-upload-mode"
                        value="bundle"
                        checked={uploadMode === 'bundle'}
                        onChange={() => setUploadMode('bundle')}
                        className="mt-0.5 h-4 w-4 text-[#1E3A5F] focus:ring-[#1E3A5F] shrink-0"
                      />
                      <span className="text-xs leading-relaxed">
                        <strong className="block text-slate-900">
                          One topic / bundle (single entry)
                        </strong>
                        <span className="text-slate-600">
                          {isStudentContributor
                            ? `Groups all ${selectedFiles.length} files under one bundle ID (+2 free days once for the bundle).`
                            : `Groups all ${selectedFiles.length} files into a single bundled entry.`}
                        </span>
                      </span>
                    </label>
                  </div>

                  {isStudentContributor && (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                      <Award className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                      <span>
                        <strong>Reward preview:</strong> {rewardPreview.summary}.
                      </span>
                    </div>
                  )}
                </fieldset>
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

      {isDirectPublisher && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-3 space-y-2.5">
          <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={isPaidMaterial}
              onChange={(e) => setIsPaidMaterial(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
            />
            <span>Mark as Paid Material (requires individual purchase, not included in ZMW 30 monthly subscription)</span>
          </label>
          {isPaidMaterial && (
            <div className="max-w-xs">
              <label htmlFor="upload-paid-price" className="block text-xs font-medium text-slate-700 mb-1">
                Material Unlock Price (ZMW)
              </label>
              <input
                id="upload-paid-price"
                type="number"
                min={1}
                step="0.5"
                value={priceZmwInput}
                onChange={(e) => setPriceZmwInput(e.target.value)}
                placeholder="e.g. 25"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          )}
        </div>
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
            onChange={(e) => {
              setConfirmedRights(e.target.checked);
              if (e.target.checked) {
                setErrorMessage((prev) =>
                  prev && prev.includes('Copyright') ? null : prev
                );
              }
            }}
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

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs sm:text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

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
          disabled={submitting || (hubType === 'file' && extractingText)}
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
                  ? `Submit Contribution (+${effectivePreviewRewardDays} Days Reward)`
                  : hubType === 'video'
                    ? 'Add Video Lesson'
                    : isMultiFileUpload && uploadMode === 'separate'
                      ? `Publish ${selectedFiles.length} Separate Files`
                      : isMultiFileUpload && uploadMode === 'bundle'
                        ? `Publish Bundle (${selectedFiles.length} Files)`
                        : 'Publish Study Material'}
              </span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}

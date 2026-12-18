import { normalizeResourceAttachments, type Resource } from './academic.ts';

export interface UploadCandidate {
  courseCode?: string | null;
  fileNames?: string[];
  urls?: string[];
  fileSha256?: string | null;
}

export interface DuplicateUploadMatch {
  reason: 'duplicate_sha256' | 'duplicate_url' | 'duplicate_file_course';
  matchedResourceId: string;
  matchedTitle: string;
  detail: string;
}

export function normalizeUrlForDedupe(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '');
    const sortedParams = new URLSearchParams(parsed.search);
    sortedParams.sort();
    const search = sortedParams.toString();
    return `${parsed.protocol.toLowerCase()}//${host}${pathname}${search ? `?${search}` : ''}`;
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, '');
  }
}

export function normalizeFileNameForDedupe(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const withoutTsPrefix = trimmed.replace(/^\d{10,}_/, '');
  return withoutTsPrefix
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9._-]+/g, '_');
}

export function normalizeCourseCodeForDedupe(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

export function normalizeSha256ForDedupe(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(cleaned) ? cleaned : '';
}

export function extractUrlsFromResource(resource: Partial<Resource>): string[] {
  const urls = new Set<string>();
  const rawFields = [
    resource.external_url,
    resource.external_pdf_url,
    resource.media_url,
    resource.video_url,
    resource.file_url,
  ];
  for (const field of rawFields) {
    const norm = normalizeUrlForDedupe(field);
    if (norm && norm !== 'https://myscholar.app') {
      urls.add(norm);
    }
  }
  const attachments = normalizeResourceAttachments(resource as Resource);
  for (const att of attachments) {
    const norm = normalizeUrlForDedupe(att.url);
    if (norm && norm !== 'https://myscholar.app') {
      urls.add(norm);
    }
  }
  return Array.from(urls);
}

export function extractFileNamesFromResource(resource: Partial<Resource>): string[] {
  const names = new Set<string>();
  const attachments = normalizeResourceAttachments(resource as Resource);
  for (const att of attachments) {
    if (!att.is_external) {
      const normName = normalizeFileNameForDedupe(att.name);
      if (normName) names.add(normName);
    }
  }
  for (const rawUrl of [resource.media_url, resource.file_url]) {
    if (typeof rawUrl === 'string' && rawUrl.trim()) {
      try {
        const pathname = new URL(rawUrl.trim()).pathname;
        const base = decodeURIComponent(pathname.split('/').pop() || '');
        const normBase = normalizeFileNameForDedupe(base);
        if (normBase && normBase.includes('.')) {
          names.add(normBase);
        }
      } catch {
        // ignore URL parse error
      }
    }
  }
  return Array.from(names);
}

export function findDuplicateUploadMatch(
  candidate: UploadCandidate,
  existingResources: Array<Partial<Resource> & { id: string; title: string }>
): DuplicateUploadMatch | null {
  const candidateSha = normalizeSha256ForDedupe(candidate.fileSha256);
  const candidateCourse = normalizeCourseCodeForDedupe(candidate.courseCode);
  const candidateFileKeys = (candidate.fileNames ?? [])
    .map((f) => normalizeFileNameForDedupe(f))
    .filter(Boolean);
  const candidateUrls = (candidate.urls ?? [])
    .map((u) => normalizeUrlForDedupe(u))
    .filter((u) => Boolean(u) && u !== 'https://myscholar.app');

  for (const existing of existingResources) {
    if (existing.approval_status === 'rejected') continue;

    if (candidateSha) {
      const existingSha = normalizeSha256ForDedupe(existing.file_sha256);
      if (existingSha && existingSha === candidateSha) {
        return {
          reason: 'duplicate_sha256',
          matchedResourceId: existing.id,
          matchedTitle: existing.title,
          detail: `This exact file has already been uploaded ("${existing.title}", matching SHA-256 fingerprint). Duplicate files cannot claim +2 free days twice.`,
        };
      }
    }

    if (candidateUrls.length > 0) {
      const existingUrls = new Set(extractUrlsFromResource(existing));
      for (const u of candidateUrls) {
        if (existingUrls.has(u)) {
          return {
            reason: 'duplicate_url',
            matchedResourceId: existing.id,
            matchedTitle: existing.title,
            detail: `This link has already been submitted ("${existing.title}"). Duplicate URLs cannot claim +2 free days twice.`,
          };
        }
      }
    }

    if (candidateFileKeys.length > 0 && candidateCourse) {
      const existingCourse = normalizeCourseCodeForDedupe(existing.course_code);
      if (existingCourse === candidateCourse) {
        const existingFiles = new Set(extractFileNamesFromResource(existing));
        for (const fn of candidateFileKeys) {
          if (existingFiles.has(fn)) {
            return {
              reason: 'duplicate_file_course',
              matchedResourceId: existing.id,
              matchedTitle: existing.title,
              detail: `A file with this name already exists under ${candidateCourse} ("${existing.title}"). Duplicate uploads cannot claim +2 free days twice.`,
            };
          }
        }
      }
    }
  }

  return null;
}

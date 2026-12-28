import {
  FILE_HUB_CATEGORIES,
  formatCategoryLabel,
  normalizeResourceAttachments,
  normalizeResourceVideos,
  resourceMatchesSavedCourses,
  type Institution,
  type OriginScope,
  type Profile,
  type ProfileCourseEntry,
  type Resource,
} from './academic.ts';

export const FILE_HUB_INSTITUTION_FILTERS = [
  'All',
  'UNZA',
  'ZCASU',
  'UNILUS',
  'CBU',
  'Mulungushi',
  'Cavendish',
  'ECZ',
  'Other',
] as const;

export type FileHubInstitutionFilter = (typeof FILE_HUB_INSTITUTION_FILTERS)[number];
export type FileHubInstitutionTag = Exclude<FileHubInstitutionFilter, 'All'>;

export const FILE_HUB_UPLOAD_INSTITUTION_TAGS: FileHubInstitutionTag[] = [
  'UNZA',
  'ZCASU',
  'UNILUS',
  'CBU',
  'Mulungushi',
  'Cavendish',
  'ECZ',
  'Other',
];

export type OriginScopeFilter = 'all' | 'local' | 'international';
export type FileHubContentType = 'past_paper' | 'study_material' | 'books';
export type FileHubContentTypeFilter = 'all' | FileHubContentType;

export const FILE_HUB_CONTENT_TYPES: Array<{
  id: FileHubContentTypeFilter;
  label: string;
  description: string;
}> = [
  {
    id: 'all',
    label: 'All Materials',
    description: 'Past papers, study materials, and open textbooks',
  },
  {
    id: 'past_paper',
    label: 'Past Papers',
    description: 'Zambian university & international exam papers',
  },
  {
    id: 'study_material',
    label: 'Study Material',
    description: 'Lecture slides, notes, syllabi, and study guides',
  },
  {
    id: 'books',
    label: 'Books',
    description: 'Zambian & international textbooks and reference books',
  },
];

export function classifyFileHubContentType(
  category: string | null | undefined
): FileHubContentType {
  const clean = (category ?? '').trim().toLowerCase();
  if (clean === 'past_paper') return 'past_paper';
  if (clean === 'textbook' || clean === 'reference_book' || clean === 'book') {
    return 'books';
  }
  return 'study_material';
}

export function getCategoriesForContentType(
  contentType: FileHubContentTypeFilter
): Array<{ value: string; label: string }> {
  if (contentType === 'all') return FILE_HUB_CATEGORIES;
  return FILE_HUB_CATEGORIES.filter(
    (c) => classifyFileHubContentType(c.value) === contentType
  );
}

const ZAMBIAN_INSTITUTION_TAGS = new Set<FileHubInstitutionTag>([
  'UNZA',
  'ZCASU',
  'UNILUS',
  'CBU',
  'Mulungushi',
  'Cavendish',
  'ECZ',
]);

export function normalizeInstitutionTag(
  raw: string | null | undefined
): FileHubInstitutionTag {
  const clean = (raw ?? '').trim().toUpperCase();
  if (!clean) return 'Other';
  if (clean === 'UNZA' || clean.includes('UNIVERSITY OF ZAMBIA')) return 'UNZA';
  if (clean === 'CBU' || clean.includes('COPPERBELT')) return 'CBU';
  if (clean === 'UNILUS' || clean.includes('UNIVERSITY OF LUSAKA')) return 'UNILUS';
  if (clean === 'ZCASU' || clean === 'ZCAS' || clean.includes('ZCAS')) return 'ZCASU';
  if (clean === 'MU' || clean === 'MULUNGUSHI' || clean.includes('MULUNGUSHI')) {
    return 'Mulungushi';
  }
  if (clean === 'CAVENDISH' || clean.includes('CAVENDISH')) return 'Cavendish';
  if (clean === 'ECZ' || clean.includes('EXAMINATIONS COUNCIL')) return 'ECZ';
  return 'Other';
}

export function findInstitutionIdForTag(
  institutions: Institution[],
  tag: FileHubInstitutionTag
): string | null {
  if (tag === 'ECZ' || tag === 'Other') return null;

  const targetCodes: Record<FileHubInstitutionTag, string[]> = {
    UNZA: ['UNZA'],
    CBU: ['CBU'],
    UNILUS: ['UNILUS'],
    ZCASU: ['ZCASU', 'ZCAS'],
    Mulungushi: ['MU', 'MULUNGUSHI'],
    Cavendish: ['CAVENDISH'],
    ECZ: [],
    Other: [],
  };

  const candidates = targetCodes[tag];
  const match = institutions.find((inst) => {
    const code = (inst.short_code ?? '').trim().toUpperCase();
    const name = inst.name.trim().toUpperCase();
    return candidates.some((c) => code === c || name.includes(c));
  });
  return match?.id ?? null;
}

export function resolveResourceInstitutionTag(
  resource: Resource,
  institutions: Institution[]
): FileHubInstitutionTag {
  if (resource.institution_tag && resource.institution_tag.trim()) {
    return normalizeInstitutionTag(resource.institution_tag);
  }

  for (const list of [resource.attachments_json, resource.playlist_items_json]) {
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item && typeof item === 'object') {
          const tag = (item as Record<string, unknown>).institution_tag;
          if (typeof tag === 'string' && tag.trim()) {
            return normalizeInstitutionTag(tag);
          }
        }
      }
    }
  }

  if (resource.institution_id) {
    const inst = institutions.find((i) => i.id === resource.institution_id);
    if (inst) {
      return normalizeInstitutionTag(inst.short_code || inst.name);
    }
  }

  const hay = `${resource.title} ${resource.course_code ?? ''}`.toUpperCase();
  if (/\bECZ\b/.test(hay)) return 'ECZ';
  if (/\bUNZA\b/.test(hay)) return 'UNZA';
  if (/\bCBU\b/.test(hay)) return 'CBU';
  if (/\bUNILUS\b/.test(hay)) return 'UNILUS';
  if (/\bZCASU?\b/.test(hay)) return 'ZCASU';
  if (/\bMULUNGUSHI\b/.test(hay)) return 'Mulungushi';
  if (/\bCAVENDISH\b/.test(hay)) return 'Cavendish';

  return 'Other';
}

export function resolveResourceOriginScope(
  resource: Resource,
  institutions: Institution[]
): OriginScope {
  if (resource.origin_scope === 'international') return 'international';
  if (resource.origin_scope === 'local') return 'local';

  const tag = resolveResourceInstitutionTag(resource, institutions);
  if (ZAMBIAN_INSTITUTION_TAGS.has(tag) || Boolean(resource.institution_id)) {
    return 'local';
  }
  return 'local';
}

export function sortResourcesLocalFirst(
  resources: Resource[],
  institutions: Institution[]
): Resource[] {
  const localItems: Resource[] = [];
  const internationalItems: Resource[] = [];
  for (const item of resources) {
    if (resolveResourceOriginScope(item, institutions) === 'international') {
      internationalItems.push(item);
    } else {
      localItems.push(item);
    }
  }
  return [...localItems, ...internationalItems];
}

export const SEED_UNILUS_LINK_STUB_IDS = new Set<string>([
  'c00dacff-9b56-4350-90eb-b7d4e14a5cb9', // UNILUS Constitutional Law Final Exam Past Paper (2019)
  'ee57d98e-9fa5-44ee-aea5-44add0e7a2c3', // University of Lusaka (UNILUS) Past Papers & Notes — Studocu
  '4f409b6b-0cce-4418-92d2-76c52a6c9b9b', // University of Lusaka (UNILUS) Course Documents — Course Hero
]);

export type FileHubUserProfile = Pick<
  Profile,
  | 'role'
  | 'institution_id'
  | 'institution_name'
  | 'program_id'
  | 'program_name'
  | 'enrolled_courses'
  | 'teachable_courses'
  | 'courses_taught'
> & { id?: string | null };

const GENERIC_EXTERNAL_LINK_TOKENS = new Set<string>([
  'the',
  'and',
  'for',
  'with',
  'past',
  'paper',
  'papers',
  'exam',
  'exams',
  'final',
  'note',
  'notes',
  'study',
  'material',
  'materials',
  'book',
  'books',
  'course',
  'courses',
  'document',
  'documents',
  'university',
  'college',
  'lecture',
  'slides',
  'guide',
  'pdf',
  'all',
]);

export function isExternalLinkStub(resource: Resource): boolean {
  // Video Hub entries intentionally link to YouTube / Drive lectures
  if (resource.hub_type === 'video') return false;

  if (SEED_UNILUS_LINK_STUB_IDS.has(resource.id)) return true;

  const url = (
    resource.external_url ||
    resource.external_pdf_url ||
    resource.media_url ||
    ''
  ).toLowerCase();
  const title = (resource.title || '').toLowerCase();

  // Known external aggregators / scrapers
  if (
    url.includes('studocu.com') ||
    url.includes('coursehero.com') ||
    url.includes('scribd.com') ||
    title.includes('studocu') ||
    title.includes('course hero')
  ) {
    return true;
  }

  // Real files uploaded by users/lecturers/admins are not stubs
  if (
    resource.source_type === 'uploaded_file' ||
    Boolean(
      resource.uploaded_by ||
      resource.contributor_id ||
      resource.submitted_by_user_id ||
      resource.file_sha256
    )
  ) {
    return false;
  }

  // Files with non-external attachments
  const attachments = normalizeResourceAttachments(resource);
  const hasUploadedFile = attachments.some(
    (a) => !a.is_external && (a.size_bytes > 0 || (a.url && !a.url.startsWith('http')))
  );
  if (hasUploadedFile) return false;

  // Stubs without attachments that link to external pages (not direct document downloads)
  if (url.startsWith('http://') || url.startsWith('https://')) {
    const isDocFile = /\.(pdf|docx?|pptx?|xlsx?|txt|zip)(\?.*)?$/i.test(url);
    if (!isDocFile) {
      return true;
    }
  }

  return false;
}

function isSupabaseStorageUrl(url: string | null | undefined): boolean {
  const clean = (url ?? '').trim().toLowerCase();
  if (!clean) return false;
  return (
    clean.includes('/storage/v1/object/') ||
    clean.includes('/scholar-files/') ||
    clean.includes('/social-hub-files/') ||
    clean.includes('myscholar.zm/storage/')
  );
}

/**
 * Returns true when a resource represents a real file uploaded into My Scholar
 * storage rather than an external URL, web link, or aggregator stub.
 */
export function isLocallyUploadedResource(resource: Resource): boolean {
  if (isExternalLinkStub(resource)) return false;

  const attachments = normalizeResourceAttachments(resource);
  const hasRealUploadedAttachment = attachments.some(
    (a) =>
      !a.is_external &&
      (a.size_bytes > 0 ||
        Boolean(a.storage_path?.trim()) ||
        isSupabaseStorageUrl(a.url) ||
        Boolean(a.url && !a.url.startsWith('http')))
  );

  // Explicit external-link entries only count as local uploads if they also carry an uploaded file
  if (resource.source_type === 'external_link') {
    return hasRealUploadedAttachment;
  }

  if (
    resource.source_type === 'uploaded_file' ||
    Boolean(resource.file_sha256?.trim()) ||
    Boolean(resource.storage_path?.trim()) ||
    (typeof resource.file_size_bytes === 'number' && resource.file_size_bytes > 0)
  ) {
    return true;
  }

  if (hasRealUploadedAttachment) return true;

  const directUrl = resource.file_url || resource.media_url || '';
  if (isSupabaseStorageUrl(directUrl)) {
    return true;
  }

  return false;
}

export function resourceMatchesUserProgramOrInstitution(
  item: Resource,
  institutions: Institution[],
  profile?: FileHubUserProfile | null,
  savedCourses?: ProfileCourseEntry[]
): boolean {
  if (!profile) return false;

  // Always show files uploaded by the current user themselves
  if (
    profile.id &&
    (item.uploaded_by === profile.id ||
      item.contributor_id === profile.id ||
      item.submitted_by_user_id === profile.id)
  ) {
    return true;
  }

  // Saved enrolled / teachable course match
  if (savedCourses && savedCourses.length > 0 && resourceMatchesSavedCourses(item, savedCourses)) {
    return true;
  }

  // Legacy courses_taught array (string entries like "LAW101 - Constitutional Law")
  if (Array.isArray(profile.courses_taught) && profile.courses_taught.length > 0) {
    const itemHay = `${item.course_code ?? ''} ${item.title} ${item.extracted_text ?? ''}`.toLowerCase();
    const matchedTaught = profile.courses_taught.some((entry) => {
      const clean = String(entry ?? '').trim().toLowerCase();
      if (clean.length < 3) return false;
      const codePrefix = clean.split(/[\s\-:]+/)[0];
      if (codePrefix && codePrefix.length >= 3 && itemHay.includes(codePrefix)) {
        return true;
      }
      return itemHay.includes(clean);
    });
    if (matchedTaught) return true;
  }

  // Program match
  if (profile.program_id && item.program_id && item.program_id === profile.program_id) {
    return true;
  }
  if (profile.program_name && profile.program_name.trim().length >= 3) {
    const pName = profile.program_name.toLowerCase().trim();
    const itemHay = `${item.title} ${item.course_code ?? ''} ${item.extracted_text ?? ''}`.toLowerCase();
    if (itemHay.includes(pName)) {
      return true;
    }
  }

  // Institution match
  if (
    profile.institution_id &&
    item.institution_id &&
    item.institution_id === profile.institution_id
  ) {
    return true;
  }
  const userInstTag = profile.institution_name
    ? normalizeInstitutionTag(profile.institution_name)
    : null;
  if (userInstTag && userInstTag !== 'Other') {
    const itemInstTag = resolveResourceInstitutionTag(item, institutions);
    if (itemInstTag === userInstTag) {
      return true;
    }
  }

  return false;
}

function externalLinkMatchesExplicitQuery(
  item: Resource,
  query: string,
  courseFilter: string
): boolean {
  const titleLower = (item.title ?? '').toLowerCase();
  const codeLower = (item.course_code ?? '').toLowerCase();
  const instLower = (item.institution_tag ?? '').toLowerCase();
  const urlLower = (
    item.external_url ||
    item.external_pdf_url ||
    item.media_url ||
    ''
  ).toLowerCase();

  // Exact course-code filter match (e.g. L112)
  if (courseFilter && codeLower && codeLower.includes(courseFilter)) {
    return true;
  }

  if (!query) return false;

  const isUnilusStub =
    SEED_UNILUS_LINK_STUB_IDS.has(item.id) ||
    instLower === 'unilus' ||
    titleLower.includes('unilus') ||
    titleLower.includes('university of lusaka');

  // If the user explicitly searches for the provider (Studocu / Course Hero / Scribd)
  if (
    (query.includes('studocu') && (urlLower.includes('studocu') || titleLower.includes('studocu'))) ||
    ((query.includes('course hero') || query.includes('coursehero')) &&
      (urlLower.includes('coursehero') || titleLower.includes('course hero'))) ||
    (query.includes('scribd') && (urlLower.includes('scribd') || titleLower.includes('scribd')))
  ) {
    return true;
  }

  // If it's a UNILUS stub, require explicit UNILUS / Lusaka / specific course code / subject match
  if (isUnilusStub) {
    const mentionsOtherUniversity =
      /\b(unza|cbu|zcas|zcasu|mulungushi|cavendish|ecz|copperbelt)\b/.test(query);
    if (mentionsOtherUniversity && !query.includes('unilus') && !query.includes('lusaka')) {
      return false;
    }
    if (query.includes('unilus') || query.includes('lusaka')) {
      return true;
    }
    if (codeLower && codeLower !== 'gen101' && query.includes(codeLower)) {
      return true;
    }
    if (query.includes('constitutional') && titleLower.includes('constitutional')) {
      return true;
    }
    return false;
  }

  // For any other external web stub, require at least one specific (non-generic) token match
  const specificTokens = query
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !GENERIC_EXTERNAL_LINK_TOKENS.has(tok));
  if (specificTokens.length === 0) {
    return false;
  }
  const hay = `${titleLower} ${codeLower} ${instLower} ${urlLower}`;
  return specificTokens.every((tok) => hay.includes(tok));
}

export function scoreResourcePriority(
  item: Resource,
  institutions: Institution[],
  profile?: FileHubUserProfile | null,
  savedCourses?: ProfileCourseEntry[]
): number {
  let score = 0;

  // Real locally uploaded files get baseline priority ahead of non-uploaded links
  if (isLocallyUploadedResource(item)) {
    score += 50;
  }

  // Saved / enrolled / taught courses match (highest academic priority)
  if (savedCourses && savedCourses.length > 0) {
    if (resourceMatchesSavedCourses(item, savedCourses)) {
      score += 100;
    }
  }

  // Program match
  if (profile?.program_id && item.program_id && item.program_id === profile.program_id) {
    score += 40;
  } else if (profile?.program_name && profile.program_name.trim()) {
    const pName = profile.program_name.toLowerCase().trim();
    const itemHay = `${item.title} ${item.course_code ?? ''} ${item.extracted_text ?? ''}`.toLowerCase();
    if (itemHay.includes(pName)) {
      score += 35;
    }
  }

  // Institution match
  const itemInstTag = resolveResourceInstitutionTag(item, institutions);
  const userInstName = profile?.institution_name ? normalizeInstitutionTag(profile.institution_name) : null;
  if (profile?.institution_id && item.institution_id && item.institution_id === profile.institution_id) {
    score += 30;
  } else if (userInstName && userInstName !== 'Other' && itemInstTag === userInstName) {
    score += 25;
  }

  // Local Zambian scope
  if (resolveResourceOriginScope(item, institutions) === 'local') {
    score += 10;
  }

  return score;
}

export function sortResourcesSmartPriority(
  resources: Resource[],
  institutions: Institution[],
  profile?: FileHubUserProfile | null,
  savedCourses?: ProfileCourseEntry[]
): Resource[] {
  return [...resources].sort((a, b) => {
    const localUploadA = isLocallyUploadedResource(a) ? 1 : 0;
    const localUploadB = isLocallyUploadedResource(b) ? 1 : 0;
    if (localUploadB !== localUploadA) {
      return localUploadB - localUploadA;
    }
    const scoreA = scoreResourcePriority(a, institutions, profile, savedCourses);
    const scoreB = scoreResourcePriority(b, institutions, profile, savedCourses);
    if (scoreB !== scoreA) {
      return scoreB - scoreA;
    }
    const originA = resolveResourceOriginScope(a, institutions) === 'local' ? 1 : 0;
    const originB = resolveResourceOriginScope(b, institutions) === 'local' ? 1 : 0;
    if (originB !== originA) {
      return originB - originA;
    }
    const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
    return dateB - dateA;
  });
}

export interface FileHubFilterCriteria {
  search: string;
  contentType?: FileHubContentTypeFilter;
  originScope?: OriginScopeFilter;
  institutionTag: FileHubInstitutionFilter;
  category: string;
  courseCode: string;
  academicYear: string;
  profile?: FileHubUserProfile | null;
  savedCourses?: ProfileCourseEntry[];
}

export function filterFileHubResources(
  resources: Resource[],
  institutions: Institution[],
  criteria: FileHubFilterCriteria
): Resource[] {
  const query = criteria.search.trim().toLowerCase();
  const courseFilter = criteria.courseCode.trim().toLowerCase();
  const contentTypeFilter = criteria.contentType ?? 'all';
  const originFilter = criteria.originScope ?? 'all';
  const hasActiveQuery = Boolean(query || courseFilter);

  const matched = resources.filter((item) => {
    const isStub = isExternalLinkStub(item);

    // 1. Default view (empty search / course filter):
    // Hide external aggregator link stubs (Studocu, Course Hero, Scribd, UNILUS fallbacks),
    // but show all real approved File Hub materials immediately without requiring a search query.
    if (!hasActiveQuery && isStub) {
      return false;
    }

    // 2. Active search / course filter:
    // External web links (Studocu / Course Hero / Scribd / UNILUS stubs) ONLY surface
    // when the user explicitly types a matching query or course code.
    if (hasActiveQuery && isStub) {
      if (!externalLinkMatchesExplicitQuery(item, query, courseFilter)) {
        return false;
      }
    }

    const itemOrigin = resolveResourceOriginScope(item, institutions);
    if (originFilter !== 'all' && itemOrigin !== originFilter) {
      return false;
    }

    if (contentTypeFilter !== 'all') {
      if (classifyFileHubContentType(item.category) !== contentTypeFilter) {
        return false;
      }
    }

    const itemInstitution = resolveResourceInstitutionTag(item, institutions);
    if (criteria.institutionTag !== 'All' && itemInstitution !== criteria.institutionTag) {
      return false;
    }

    if (criteria.category && criteria.category !== 'all') {
      if ((item.category ?? '').toLowerCase() !== criteria.category.toLowerCase()) {
        return false;
      }
    }

    if (criteria.academicYear && criteria.academicYear !== 'all') {
      if (String(item.academic_year ?? '') !== criteria.academicYear) {
        return false;
      }
    }

    if (courseFilter) {
      const code = (item.course_code ?? '').toLowerCase();
      if (!code.includes(courseFilter)) {
        return false;
      }
    }

    if (query) {
      const attachments = normalizeResourceAttachments(item);
      const attachmentNames = attachments.map((a) => a.name.toLowerCase()).join(' ');
      const hay = [
        item.title,
        item.course_code ?? '',
        item.category ?? '',
        formatCategoryLabel(item.category),
        item.extracted_text ?? '',
        itemInstitution,
        itemOrigin,
        attachmentNames,
      ]
        .join(' ')
        .toLowerCase();

      if (!hay.includes(query)) {
        const queryTokens = query.split(/\s+/).filter(Boolean);
        const matchesAll = queryTokens.length > 0 && queryTokens.every((tok) => hay.includes(tok));
        if (!matchesAll) {
          return false;
        }
      }
    }

    return true;
  });

  return sortResourcesSmartPriority(
    matched,
    institutions,
    criteria.profile,
    criteria.savedCourses
  );
}

export interface VideoHubFilterCriteria {
  search: string;
  originScope?: OriginScopeFilter;
  institutionTag: FileHubInstitutionFilter;
  category: string;
  academicYear: string;
}

export function filterVideoHubResources(
  resources: Resource[],
  institutions: Institution[],
  criteria: VideoHubFilterCriteria
): Resource[] {
  const query = criteria.search.trim().toLowerCase();
  const originFilter = criteria.originScope ?? 'all';

  const matched = resources.filter((item) => {
    const itemOrigin = resolveResourceOriginScope(item, institutions);
    if (originFilter !== 'all' && itemOrigin !== originFilter) {
      return false;
    }

    const itemInstitution = resolveResourceInstitutionTag(item, institutions);
    if (criteria.institutionTag !== 'All' && itemInstitution !== criteria.institutionTag) {
      return false;
    }

    if (criteria.category && criteria.category !== 'all') {
      const selected = criteria.category.toLowerCase().trim();
      const itemCat = (item.category ?? '').toLowerCase().trim();
      const itemCourse = (item.course_code ?? '').toLowerCase().trim();
      if (itemCat !== selected && itemCourse !== selected) {
        return false;
      }
    }

    if (criteria.academicYear && criteria.academicYear !== 'all') {
      if (String(item.academic_year ?? '') !== criteria.academicYear) {
        return false;
      }
    }

    if (query) {
      const videoEntries = normalizeResourceVideos(item);
      const entryNames = videoEntries.map((v) => v.label.toLowerCase()).join(' ');
      const hay = [
        item.title,
        item.course_code ?? '',
        item.category ?? '',
        formatCategoryLabel(item.category),
        item.extracted_text ?? '',
        itemInstitution,
        itemOrigin,
        entryNames,
      ]
        .join(' ')
        .toLowerCase();

      const queryTokens = query.split(/\s+/).filter(Boolean);
      const matchesAll = queryTokens.every((tok) => hay.includes(tok));
      if (!matchesAll) {
        return false;
      }
    }

    return true;
  });

  return [...matched].sort((a, b) => {
    const localUploadA = isLocallyUploadedResource(a) ? 1 : 0;
    const localUploadB = isLocallyUploadedResource(b) ? 1 : 0;
    if (localUploadB !== localUploadA) {
      return localUploadB - localUploadA;
    }
    const originA = resolveResourceOriginScope(a, institutions) === 'local' ? 1 : 0;
    const originB = resolveResourceOriginScope(b, institutions) === 'local' ? 1 : 0;
    if (originB !== originA) {
      return originB - originA;
    }
    const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
    return dateB - dateA;
  });
}

const INSTITUTION_SEARCH_TERMS: Record<FileHubInstitutionFilter, string> = {
  All: '',
  UNZA: 'University of Zambia UNZA',
  CBU: 'Copperbelt University CBU',
  UNILUS: 'University of Lusaka UNILUS',
  ZCASU: 'ZCAS University ZCASU',
  Mulungushi: 'Mulungushi University',
  Cavendish: 'Cavendish University Zambia',
  ECZ: 'Examinations Council of Zambia ECZ',
  Other: 'Zambia university',
};

function collectCommonQueryTerms(params: {
  query: string;
  institutionTag: FileHubInstitutionFilter;
  courseCode: string;
  category: string;
  academicYear: string;
  originScope?: OriginScopeFilter;
  contentType?: FileHubContentTypeFilter;
}): string[] {
  const parts: string[] = [];
  if (params.query.trim()) parts.push(params.query.trim());
  if (params.courseCode.trim()) parts.push(params.courseCode.trim().toUpperCase());
  if (params.originScope !== 'international') {
    const instTerm = INSTITUTION_SEARCH_TERMS[params.institutionTag];
    if (instTerm) parts.push(instTerm);
  }
  if (params.category && params.category !== 'all') {
    parts.push(formatCategoryLabel(params.category));
  } else if (params.contentType === 'past_paper') {
    parts.push('past exam paper');
  } else if (params.contentType === 'books') {
    parts.push('textbook');
  } else if (params.contentType === 'study_material') {
    parts.push('lecture notes slides');
  }
  if (params.academicYear && params.academicYear !== 'all') {
    parts.push(params.academicYear);
  }
  return parts;
}

export function buildAcZmSearchUrl(params: {
  query: string;
  institutionTag: FileHubInstitutionFilter;
  courseCode: string;
  category: string;
  academicYear: string;
  contentType?: FileHubContentTypeFilter;
}): string {
  const terms = collectCommonQueryTerms({ ...params, originScope: 'local' });
  if (terms.length === 0) {
    terms.push('past papers lecture notes');
  }
  const siteScope =
    '(site:ac.zm OR site:edu.zm OR site:unza.zm OR site:cbu.ac.zm OR site:exams-council.org.zm)';
  const fullQuery = `${siteScope} ${terms.join(' ')}`.trim();
  return `https://www.google.com/search?q=${encodeURIComponent(fullQuery)}`;
}

export function buildDirectPdfSearchUrl(params: {
  query: string;
  institutionTag: FileHubInstitutionFilter;
  courseCode: string;
  category: string;
  academicYear: string;
  originScope?: OriginScopeFilter;
  contentType?: FileHubContentTypeFilter;
}): string {
  const terms = collectCommonQueryTerms(params);
  if (terms.length === 0) {
    terms.push(
      params.originScope === 'international'
        ? 'university past exam paper lecture notes'
        : 'past exam paper lecture notes Zambia'
    );
  } else if (params.originScope !== 'international' && params.institutionTag === 'All') {
    terms.push('Zambia');
  }
  const fullQuery = `filetype:pdf ${terms.join(' ')}`.trim();
  return `https://www.google.com/search?q=${encodeURIComponent(fullQuery)}`;
}

export function buildDoabWebSearchUrl(query: string): string {
  const clean = query.trim() || 'economics computer science';
  return `https://directory.doabooks.org/discover?query=${encodeURIComponent(clean)}`;
}

export type ExternalLinkStatus = 'verified' | 'unverified' | 'dead';

export interface OpenAlexPaper {
  id: string;
  title: string;
  publicationYear: number | null;
  authorsLabel: string;
  venue: string | null;
  pdfUrl: string | null;
  landingUrl: string;
  citedByCount: number;
  abstractSnippet: string | null;
  originScope: 'international';
  sourceProvider?: 'openalex' | 'semantic_scholar';
  linkStatus?: ExternalLinkStatus;
}

export function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined,
  maxChars = 260
): string | null {
  if (!invertedIndex || typeof invertedIndex !== 'object') return null;
  const words: string[] = [];
  for (const [token, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos < 1500) {
        words[pos] = token;
      }
    }
  }
  const joined = words.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  if (!joined) return null;
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, maxChars).trimEnd()}…`;
}

function isSafeHttpUrlString(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildStudentCourseSearchQuery(params: {
  search?: string;
  programName?: string | null;
  courseCode?: string;
  fallback?: string;
}): string {
  const searchPart = (params.search ?? '').trim();
  const coursePart = (params.courseCode ?? '').trim();
  const programPart = (params.programName ?? '').trim();

  if (searchPart && coursePart) {
    return searchPart.toLowerCase().includes(coursePart.toLowerCase())
      ? searchPart
      : `${coursePart} ${searchPart}`;
  }
  if (searchPart) return searchPart;
  if (coursePart && programPart) return `${coursePart} ${programPart}`;
  if (coursePart) return coursePart;
  if (programPart) return programPart;
  return params.fallback ?? 'university study';
}

function createTimedSignal(
  timeoutMs: number,
  outerSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const onOuterAbort = () => {
    controller.abort(outerSignal?.reason);
  };

  if (outerSignal) {
    if (outerSignal.aborted) {
      onOuterAbort();
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, 'TimeoutError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (outerSignal) {
        outerSignal.removeEventListener('abort', onOuterAbort);
      }
    },
  };
}

export function sanitizeSearchKeywords(raw: string, maxWords = 6): string {
  const cleaned = raw
    .replace(/["'`“”‘’—–.,;:!?()[\]{}<>/\\|@#$%^&*_+=~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ').filter(Boolean);
  return words.slice(0, maxWords).join(' ');
}

export const HUB_EXTERNAL_FETCH_TIMEOUT_MS = 7_000;
export const FILE_HUB_CACHE_TTL_MS = 5 * 60_000;

interface TimedCacheEntry<T> {
  expiresAt: number;
  value: T;
}

const openAlexCache = new Map<string, TimedCacheEntry<{ papers: OpenAlexPaper[]; errorNotice: string | null }>>();
const openLibraryCache = new Map<string, TimedCacheEntry<{ books: OpenLibraryBook[]; errorNotice: string | null }>>();
const fileHubLiveCache = new Map<
  string,
  TimedCacheEntry<{ keywords: string; books: OpenLibraryBook[]; papers: OpenAlexPaper[] }>
>();

function readTimedCache<T>(map: Map<string, TimedCacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function writeTimedCache<T>(map: Map<string, TimedCacheEntry<T>>, key: string, value: T): void {
  if (map.size > 60) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { expiresAt: Date.now() + FILE_HUB_CACHE_TTL_MS, value });
}

export function clearFileHubSearchCaches(): void {
  openAlexCache.clear();
  openLibraryCache.clear();
  fileHubLiveCache.clear();
}

export function buildOpenAlexSearchUrl(params: {
  query: string;
  courseCode?: string;
  academicYear?: string;
  contentType?: FileHubContentTypeFilter;
  perPage?: number;
  mailto?: string;
  apiKey?: string;
}): string {
  const searchTerms = sanitizeSearchKeywords(
    [params.query.trim(), (params.courseCode ?? '').trim()].filter(Boolean).join(' ')
  );
  const finalQuery = searchTerms || 'university lecture notes';
  const url = new URL('https://api.openalex.org/works');
  url.searchParams.set('search', finalQuery);
  url.searchParams.set('per-page', String(params.perPage ?? 12));
  if (params.academicYear && /^\d{4}$/.test(params.academicYear.trim())) {
    url.searchParams.set('filter', `publication_year:${params.academicYear.trim()}`);
  }
  if (params.mailto && params.mailto.trim()) {
    url.searchParams.set('mailto', params.mailto.trim());
  }
  if (params.apiKey && params.apiKey.trim()) {
    url.searchParams.set('api_key', params.apiKey.trim());
  }
  return url.toString();
}

export function normalizeOpenAlexWorks(payload: unknown): OpenAlexPaper[] {
  if (!payload || typeof payload !== 'object') return [];
  const rawResults = (payload as { results?: unknown }).results;
  if (!Array.isArray(rawResults)) return [];

  const papers: OpenAlexPaper[] = [];
  for (const item of rawResults) {
    if (!item || typeof item !== 'object') continue;
    const work = item as Record<string, unknown>;
    const title = typeof work.title === 'string' ? work.title.trim() : '';
    if (!title) continue;

    const bestOa =
      work.best_oa_location && typeof work.best_oa_location === 'object'
        ? (work.best_oa_location as Record<string, unknown>)
        : null;
    const primary =
      work.primary_location && typeof work.primary_location === 'object'
        ? (work.primary_location as Record<string, unknown>)
        : null;
    const openAccess =
      work.open_access && typeof work.open_access === 'object'
        ? (work.open_access as Record<string, unknown>)
        : null;

    const pdfCandidates = [openAccess?.oa_url, bestOa?.pdf_url, primary?.pdf_url];
    const pdfUrl = pdfCandidates.find(isSafeHttpUrlString) ?? null;

    const landingCandidates = [
      openAccess?.oa_url,
      primary?.landing_page_url,
      bestOa?.landing_page_url,
      work.id,
    ];
    const landingUrl = landingCandidates.find(isSafeHttpUrlString) ?? '';
    if (!landingUrl) continue;

    const authorships = Array.isArray(work.authorships) ? work.authorships : [];
    const authorNames = authorships
      .map((a) => {
        if (!a || typeof a !== 'object') return '';
        const author = (a as { author?: unknown }).author;
        if (!author || typeof author !== 'object') return '';
        const name = (author as { display_name?: unknown }).display_name;
        return typeof name === 'string' ? name.trim() : '';
      })
      .filter(Boolean);

    const authorsLabel =
      authorNames.length === 0
        ? 'OpenAlex Author'
        : authorNames.length <= 2
          ? authorNames.join(', ')
          : `${authorNames[0]}, ${authorNames[1]} et al.`;

    const sourceObj =
      (bestOa?.source && typeof bestOa.source === 'object'
        ? (bestOa.source as Record<string, unknown>)
        : null) ??
      (primary?.source && typeof primary.source === 'object'
        ? (primary.source as Record<string, unknown>)
        : null);
    const venue =
      typeof sourceObj?.display_name === 'string' && sourceObj.display_name.trim()
        ? sourceObj.display_name.trim()
        : null;

    const pubYear = Number(work.publication_year);
    const citedBy = Number(work.cited_by_count ?? 0);

    papers.push({
      id: typeof work.id === 'string' ? work.id : `oa-${papers.length + 1}`,
      title,
      publicationYear: Number.isInteger(pubYear) && pubYear > 1900 ? pubYear : null,
      authorsLabel,
      venue,
      pdfUrl,
      landingUrl,
      citedByCount: Number.isFinite(citedBy) && citedBy >= 0 ? citedBy : 0,
      abstractSnippet: reconstructOpenAlexAbstract(
        work.abstract_inverted_index as Record<string, number[]> | null | undefined
      ),
      originScope: 'international',
      sourceProvider: 'openalex',
    });
  }

  return papers;
}

export async function fetchOpenAlexPapers(params: {
  query: string;
  courseCode?: string;
  academicYear?: string;
  contentType?: FileHubContentTypeFilter;
  signal?: AbortSignal;
}): Promise<{ papers: OpenAlexPaper[]; errorNotice: string | null }> {
  const url = buildOpenAlexSearchUrl(params);
  const cached = readTimedCache(openAlexCache, url);
  if (cached) {
    return cached;
  }

  const timed = createTimedSignal(HUB_EXTERNAL_FETCH_TIMEOUT_MS, params.signal);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: timed.signal,
    });

    if (response.status === 429) {
      return {
        papers: [],
        errorNotice:
          'OpenAlex public search is temporarily busy. Use the external search links below or retry in a moment.',
      };
    }

    if (!response.ok) {
      return {
        papers: [],
        errorNotice:
          'OpenAlex could not complete that search right now. Use the external search links below.',
      };
    }

    const payload = (await response.json()) as unknown;
    const result = {
      papers: normalizeOpenAlexWorks(payload),
      errorNotice: null,
    };
    writeTimedCache(openAlexCache, url, result);
    return result;
  } catch (err) {
    if (params.signal?.aborted) {
      return { papers: [], errorNotice: null };
    }
    if (timed.didTimeout() || (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))) {
      return {
        papers: [],
        errorNotice: 'OpenAlex search timed out. Use the external search links below or click Retry.',
      };
    }
    return {
      papers: [],
      errorNotice:
        'Unable to reach OpenAlex right now. Check your connection or use the external search links below.',
    };
  } finally {
    timed.cleanup();
  }
}

export interface OpenLibraryBook {
  id: string;
  title: string;
  authorsLabel: string;
  publicationYear: number | null;
  publisher: string | null;
  bookUrl: string;
  readOnlineUrl: string | null;
  subjectSnippet: string | null;
  originScope: 'international';
  linkStatus?: ExternalLinkStatus;
}

export function buildSemanticScholarSearchUrl(query: string, limit = 8): string {
  const clean = sanitizeSearchKeywords(query, 8) || 'university lecture notes';
  const url = new URL('https://api.semanticscholar.org/graph/v1/paper/search');
  url.searchParams.set('query', clean);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set(
    'fields',
    'paperId,title,year,authors,venue,url,openAccessPdf,citationCount,abstract'
  );
  return url.toString();
}

export function normalizeSemanticScholarPapers(payload: unknown): OpenAlexPaper[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const papers: OpenAlexPaper[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) continue;

    const oaPdf =
      item.openAccessPdf && typeof item.openAccessPdf === 'object'
        ? (item.openAccessPdf as { url?: unknown }).url
        : null;
    const pdfUrl = isSafeHttpUrlString(oaPdf) ? oaPdf : null;

    const paperId = typeof item.paperId === 'string' ? item.paperId.trim() : '';
    const fallbackUrl = paperId
      ? `https://www.semanticscholar.org/paper/${encodeURIComponent(paperId)}`
      : '';
    const landingUrl = isSafeHttpUrlString(item.url)
      ? item.url
      : isSafeHttpUrlString(pdfUrl)
        ? pdfUrl
        : fallbackUrl;
    if (!landingUrl || !isSafeHttpUrlString(landingUrl)) continue;

    const rawAuthors = Array.isArray(item.authors) ? item.authors : [];
    const authorNames = rawAuthors
      .map((a) =>
        a && typeof a === 'object' && typeof (a as { name?: unknown }).name === 'string'
          ? (a as { name: string }).name.trim()
          : ''
      )
      .filter(Boolean);
    const authorsLabel =
      authorNames.length === 0
        ? 'Semantic Scholar Author'
        : authorNames.length <= 2
          ? authorNames.join(', ')
          : `${authorNames[0]}, ${authorNames[1]} et al.`;

    const pubYear = Number(item.year);
    const citationCount = Number(item.citationCount ?? 0);
    const abstractText =
      typeof item.abstract === 'string' && item.abstract.trim()
        ? item.abstract.trim().length > 260
          ? `${item.abstract.trim().slice(0, 260).trimEnd()}…`
          : item.abstract.trim()
        : null;
    const venue =
      typeof item.venue === 'string' && item.venue.trim() ? item.venue.trim() : null;

    papers.push({
      id: paperId ? `s2:${paperId}` : `s2-${papers.length + 1}`,
      title,
      publicationYear: Number.isInteger(pubYear) && pubYear > 1900 ? pubYear : null,
      authorsLabel,
      venue,
      pdfUrl,
      landingUrl,
      citedByCount: Number.isFinite(citationCount) && citationCount >= 0 ? citationCount : 0,
      abstractSnippet: abstractText,
      originScope: 'international',
      sourceProvider: 'semantic_scholar',
    });
  }
  return papers;
}

export function buildOpenLibrarySearchUrl(query: string, limit = 12): string {
  const clean = query.trim() || 'university textbook';
  return `https://openlibrary.org/search.json?q=${encodeURIComponent(clean)}&limit=${limit}`;
}

export function buildOpenLibraryWebSearchUrl(query: string): string {
  const clean = query.trim() || 'university textbook';
  return `https://openlibrary.org/search?q=${encodeURIComponent(clean)}`;
}

export function buildOpenAlexWebSearchUrl(query: string): string {
  const clean = query.trim() || 'university lecture notes';
  return `https://openalex.org/works?search=${encodeURIComponent(clean)}`;
}

export function normalizeOpenLibraryBooks(payload: unknown): OpenLibraryBook[] {
  if (!payload || typeof payload !== 'object') return [];
  const docs = (payload as { docs?: unknown }).docs;
  if (!Array.isArray(docs)) return [];

  const books: OpenLibraryBook[] = [];
  for (const raw of docs) {
    if (!raw || typeof raw !== 'object') continue;
    const doc = raw as Record<string, unknown>;
    const title = typeof doc.title === 'string' ? doc.title.trim() : '';
    const key = typeof doc.key === 'string' ? doc.key.trim() : '';
    if (!title || !key) continue;
    if (!key.startsWith('/works/') && !key.startsWith('/books/')) continue;

    const bookUrl = `https://openlibrary.org${key}`;
    if (!isSafeHttpUrlString(bookUrl)) continue;

    const authorNames = Array.isArray(doc.author_name)
      ? doc.author_name.filter((a): a is string => typeof a === 'string' && Boolean(a.trim()))
      : [];
    const authorsLabel =
      authorNames.length === 0
        ? 'Open Library Author'
        : authorNames.length <= 2
          ? authorNames.join(', ')
          : `${authorNames[0]}, ${authorNames[1]} et al.`;

    const pubYearRaw = Number(doc.first_publish_year);
    const publicationYear =
      Number.isInteger(pubYearRaw) && pubYearRaw > 1400 ? pubYearRaw : null;

    const publishers = Array.isArray(doc.publisher)
      ? doc.publisher.filter((p): p is string => typeof p === 'string' && Boolean(p.trim()))
      : [];
    const publisher = publishers[0] ?? null;

    const subjects = Array.isArray(doc.subject)
      ? doc.subject.filter((s): s is string => typeof s === 'string' && Boolean(s.trim()))
      : [];
    const subjectSnippet = subjects.length > 0 ? subjects.slice(0, 3).join(' · ') : null;

    const iaIds = Array.isArray(doc.ia)
      ? doc.ia.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
      : [];
    const canReadPublicly =
      doc.ebook_access === 'public' || doc.public_scan_b === true;
    const readOnlineUrl =
      iaIds[0] && canReadPublicly
        ? `https://archive.org/details/${encodeURIComponent(iaIds[0])}`
        : null;

    books.push({
      id: key,
      title,
      authorsLabel,
      publicationYear,
      publisher,
      bookUrl,
      readOnlineUrl,
      subjectSnippet,
      originScope: 'international',
    });
  }
  return books;
}

export async function fetchOpenLibraryBooks(params: {
  query: string;
  authToken?: string | null;
  signal?: AbortSignal;
}): Promise<{ books: OpenLibraryBook[]; errorNotice: string | null }> {
  const cleanQ = params.query.trim() || 'university textbook';
  const cacheKey = cleanQ.toLowerCase();
  const cached = readTimedCache(openLibraryCache, cacheKey);
  if (cached) {
    return cached;
  }

  const timed = createTimedSignal(HUB_EXTERNAL_FETCH_TIMEOUT_MS, params.signal);
  try {
    const proxyUrl = `/api/open-library?q=${encodeURIComponent(cleanQ)}`;
    const response = await fetch(proxyUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(params.authToken ? { Authorization: `Bearer ${params.authToken}` } : {}),
      },
      signal: timed.signal,
    });

    if (!response.ok) {
      return {
        books: [],
        errorNotice:
          'Open Library search could not complete right now. Use "Browse Open Library" to search directly.',
      };
    }

    const payload = (await response.json()) as { docs?: unknown; books?: OpenLibraryBook[] };
    const books = Array.isArray(payload.books)
      ? payload.books
      : normalizeOpenLibraryBooks(payload);
    const result = {
      books: books.slice(0, 12),
      errorNotice: null,
    };
    writeTimedCache(openLibraryCache, cacheKey, result);
    return result;
  } catch (err) {
    if (params.signal?.aborted) {
      return { books: [], errorNotice: null };
    }
    if (timed.didTimeout() || (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))) {
      return {
        books: [],
        errorNotice:
          'Open Library search timed out. Use "Browse Open Library" or click Retry.',
      };
    }
    return {
      books: [],
      errorNotice:
        'Could not reach Open Library right now. Use "Browse Open Library" below.',
    };
  } finally {
    timed.cleanup();
  }
}

export class FileHubSearchError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'FileHubSearchError';
    this.status = status;
    this.code = code;
  }
}

export interface ClassifiedFileHubSearchError {
  kind: 'auth' | 'subscription' | 'http' | 'network';
  message: string;
  status?: number;
}

export function classifyFileHubSearchError(err: unknown): ClassifiedFileHubSearchError {
  if (err instanceof FileHubSearchError) {
    if (err.status === 401) {
      return {
        kind: 'auth',
        status: 401,
        message:
          err.message ||
          'Your session has expired. Please sign in again to search File Hub.',
      };
    }
    if (err.status === 402 || err.code === 'SUBSCRIPTION_EXPIRED') {
      return {
        kind: 'subscription',
        status: 402,
        message:
          'Your subscription has expired. Renew your plan in Payments to unlock full File Hub search.',
      };
    }
    return {
      kind: 'http',
      status: err.status,
      message: err.message || `Search failed with HTTP ${err.status}. Please try again.`,
    };
  }
  const msg = err instanceof Error ? err.message : '';
  return {
    kind: 'network',
    message: msg || 'Unable to reach File Hub search right now. Check your connection and retry.',
  };
}

export async function searchFileHubLive(params: {
  query: string;
  courseCode?: string;
  academicYear?: string;
  authToken?: string | null;
  signal?: AbortSignal;
}): Promise<{
  keywords: string;
  books: OpenLibraryBook[];
  papers: OpenAlexPaper[];
}> {
  const rawCombined = sanitizeSearchKeywords(
    [params.query.trim(), (params.courseCode ?? '').trim()].filter(Boolean).join(' ')
  );
  const queryToSend = rawCombined || 'university study';
  const cacheKey = `${queryToSend.toLowerCase()}|${(params.courseCode ?? '').trim().toLowerCase()}|${(params.academicYear ?? '').trim()}`;
  const cached = readTimedCache(fileHubLiveCache, cacheKey);
  if (cached) {
    return cached;
  }

  const timed = createTimedSignal(8_000, params.signal);

  try {
    const searchUrl = new URL('/api/file-hub/search', 'https://placeholder.local');
    searchUrl.searchParams.set('q', queryToSend);
    if (params.courseCode?.trim()) {
      searchUrl.searchParams.set('courseCode', params.courseCode.trim());
    }
    if (params.academicYear && /^\d{4}$/.test(params.academicYear.trim())) {
      searchUrl.searchParams.set('year', params.academicYear.trim());
    }

    const res = await fetch(`${searchUrl.pathname}${searchUrl.search}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(params.authToken ? { Authorization: `Bearer ${params.authToken}` } : {}),
      },
      signal: timed.signal,
    });

    if (!res.ok) {
      let message =
        res.status === 401
          ? 'Your session expired. Please sign in again to search File Hub.'
          : `Search request failed (HTTP ${res.status}).`;
      let code: string | undefined;
      try {
        const errPayload = (await res.json()) as { error?: string; message?: string; code?: string };
        message = errPayload.error || errPayload.message || message;
        code = errPayload.code;
      } catch {
        // Keep HTTP-derived fallback message
      }
      throw new FileHubSearchError(message, res.status, code);
    }

    const payload = (await res.json()) as {
      keywords?: string;
      books?: unknown[];
      papers?: unknown[];
    };

    const books = Array.isArray(payload.books)
      ? (payload.books as OpenLibraryBook[]).filter(
          (b) =>
            b &&
            typeof b.title === 'string' &&
            isSafeHttpUrlString(b.bookUrl) &&
            b.linkStatus !== 'dead'
        )
      : [];
    const papers = Array.isArray(payload.papers)
      ? (payload.papers as OpenAlexPaper[]).filter(
          (p) =>
            p &&
            typeof p.title === 'string' &&
            isSafeHttpUrlString(p.landingUrl) &&
            p.linkStatus !== 'dead'
        )
      : [];

    const result = {
      keywords: typeof payload.keywords === 'string' && payload.keywords.trim() ? payload.keywords.trim() : queryToSend,
      books: books.slice(0, 12),
      papers: papers.slice(0, 12),
    };
    if (books.length > 0 || papers.length > 0) {
      writeTimedCache(fileHubLiveCache, cacheKey, result);
    }
    return result;
  } catch (err) {
    if (
      params.signal?.aborted ||
      (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))
    ) {
      if (params.signal?.aborted) {
        throw err;
      }
      throw new FileHubSearchError('Search timed out. Please try again.', 504, 'TIMEOUT');
    }
    if (err instanceof FileHubSearchError) {
      throw err;
    }
    throw err;
  } finally {
    timed.cleanup();
  }
}

export interface DoabBook {
  id: string;
  title: string;
  authorsLabel: string;
  publisher: string | null;
  publicationYear: string | null;
  bookUrl: string;
  pdfUrl: string | null;
  abstractSnippet: string | null;
  originScope: 'international';
}

export function buildDoabSearchUrl(query: string): string {
  const cleanQ = query.trim() || 'economics';
  return `https://directory.doabooks.org/rest/search?query=${encodeURIComponent(
    cleanQ
  )}&expand=metadata`;
}

export function normalizeDoabBooks(payload: unknown): DoabBook[] {
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown[] }).items)
      ? (payload as { items: unknown[] }).items
      : [];

  const books: DoabBook[] = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const metaArray = Array.isArray(item.metadata) ? item.metadata : [];

    const getMetaValues = (key: string): string[] => {
      const vals: string[] = [];
      for (const m of metaArray) {
        if (!m || typeof m !== 'object') continue;
        const entry = m as Record<string, unknown>;
        if (entry.key === key && typeof entry.value === 'string' && entry.value.trim()) {
          vals.push(entry.value.trim());
        }
      }
      return vals;
    };

    const title =
      getMetaValues('dc.title')[0] ||
      (typeof item.name === 'string' ? item.name.trim() : '');
    if (!title) continue;

    const authors = [
      ...getMetaValues('dc.contributor.author'),
      ...getMetaValues('dc.contributor.editor'),
    ];
    const authorsLabel =
      authors.length === 0
        ? 'Open Textbook Author'
        : authors.length <= 2
          ? authors.join(', ')
          : `${authors[0]}, ${authors[1]} et al.`;

    const publisher = getMetaValues('dc.publisher')[0] ?? null;
    const rawYear = getMetaValues('dc.date.issued')[0] ?? null;
    const publicationYear = rawYear ? rawYear.slice(0, 4) : null;
    const abstractRaw = getMetaValues('dc.description.abstract')[0] ?? null;
    const abstractSnippet = abstractRaw
      ? abstractRaw.length > 220
        ? `${abstractRaw.slice(0, 220).trimEnd()}…`
        : abstractRaw
      : null;

    const handleStr = typeof item.handle === 'string' ? item.handle.trim() : '';
    const uriCandidate = getMetaValues('dc.identifier.uri').find(isSafeHttpUrlString);
    const linkCandidate =
      typeof item.link === 'string' && isSafeHttpUrlString(`https://directory.doabooks.org${item.link}`)
        ? `https://directory.doabooks.org${item.link}`
        : '';
    const bookUrl =
      uriCandidate ||
      (handleStr ? `https://directory.doabooks.org/handle/${handleStr}` : linkCandidate);
    if (!bookUrl || !isSafeHttpUrlString(bookUrl)) continue;

    const pdfCandidate = [
      ...getMetaValues('dc.identifier.other'),
      ...getMetaValues('oaire.citation.url'),
    ].find((u) => isSafeHttpUrlString(u) && /\.pdf(\?.*)?$/i.test(u)) ?? null;

    books.push({
      id:
        typeof item.uuid === 'string'
          ? item.uuid
          : typeof item.id === 'string' || typeof item.id === 'number'
            ? String(item.id)
            : `doab-${books.length + 1}`,
      title,
      authorsLabel,
      publisher,
      publicationYear,
      bookUrl,
      pdfUrl: pdfCandidate,
      abstractSnippet,
      originScope: 'international',
    });
  }
  return books;
}

export async function fetchDoabBooks(params: {
  query: string;
  signal?: AbortSignal;
}): Promise<{ books: DoabBook[]; errorNotice: string | null }> {
  const url = buildDoabSearchUrl(params.query);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: params.signal,
    });
    if (!res.ok) {
      return {
        books: [],
        errorNotice:
          'DOAB open books index restricted automated access from this network. Use "Search DOAB Directly" to browse free open textbooks.',
      };
    }
    const json = (await res.json()) as unknown;
    return {
      books: normalizeDoabBooks(json).slice(0, 15),
      errorNotice: null,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { books: [], errorNotice: null };
    }
    return {
      books: [],
      errorNotice:
        'Could not reach DOAB right now. Open DOAB directly via the link below to browse free textbooks.',
    };
  }
}

export function deriveLinkDisplayName(rawUrl: string, fallbackTitle: string, index: number): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const lastSegment = decodeURIComponent(parsed.pathname.split('/').pop() || '');
    if (lastSegment && lastSegment.length >= 3 && /\.[a-z0-9]{2,5}$/i.test(lastSegment)) {
      return lastSegment;
    }
    const cleanHost = parsed.hostname.replace(/^www\./, '');
    const prefix = fallbackTitle.trim() || 'External Document';
    return index === 0 ? `${prefix} (${cleanHost})` : `${prefix} · Link ${index + 1} (${cleanHost})`;
  } catch {
    return `${fallbackTitle.trim() || 'External Document'} · Link ${index + 1}`;
  }
}

export function validateExternalPdfLinks(rawLinks: string[]): string | null {
  for (const raw of rawLinks) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'External document links must start with https:// or http://.';
      }
    } catch {
      return `Invalid external link: "${trimmed}". Enter a full URL starting with https://.`;
    }
  }
  return null;
}

export interface UnzaDspaceItem {
  id: string;
  title: string;
  handleUrl: string;
  pdfBitstreamUrl: string | null;
  authorsLabel: string;
  dateIssued: string | null;
  abstractSnippet: string | null;
  originScope: 'local';
}

export function normalizeUnzaDspaceWorks(payload: unknown): UnzaDspaceItem[] {
  if (!payload || typeof payload !== 'object') return [];
  const searchResult = (
    payload as {
      _embedded?: {
        searchResult?: {
          _embedded?: { objects?: unknown[] };
        };
      };
    }
  )._embedded?.searchResult?._embedded?.objects;
  if (!Array.isArray(searchResult)) return [];

  const items: UnzaDspaceItem[] = [];
  for (const objWrapper of searchResult) {
    if (!objWrapper || typeof objWrapper !== 'object') continue;
    const indexable = (objWrapper as { indexableObject?: Record<string, unknown> })
      .indexableObject;
    if (!indexable || typeof indexable !== 'object') continue;

    const metadata = (
      indexable.metadata && typeof indexable.metadata === 'object'
        ? indexable.metadata
        : {}
    ) as Record<string, Array<{ value?: string }>>;

    const getMeta = (key: string): string => {
      const arr = metadata[key];
      if (Array.isArray(arr) && arr[0] && typeof arr[0].value === 'string') {
        return arr[0].value.trim();
      }
      return '';
    };

    const title =
      getMeta('dc.title') ||
      (typeof indexable.name === 'string' ? indexable.name.trim() : '');
    if (!title) continue;

    const author =
      getMeta('dc.contributor.author') ||
      getMeta('dc.creator') ||
      'UNZA Researcher';
    const dateIssued = getMeta('dc.date.issued') || null;
    const abstractSnippet = getMeta('dc.description.abstract') || null;
    const handle =
      getMeta('dc.identifier.uri') ||
      (typeof indexable.handle === 'string'
        ? `https://hdl.handle.net/${indexable.handle}`
        : '');
    const handleUrl = isSafeHttpUrlString(handle)
      ? handle
      : `https://dspace.unza.zm/handle/${indexable.handle ?? 'item'}`;

    const identifier = getMeta('dc.identifier.other');
    const pdfBitstreamUrl =
      isSafeHttpUrlString(identifier) && identifier.toLowerCase().endsWith('.pdf')
        ? identifier
        : null;

    items.push({
      id:
        typeof indexable.uuid === 'string'
          ? indexable.uuid
          : `unza-${items.length + 1}`,
      title,
      handleUrl,
      pdfBitstreamUrl,
      authorsLabel: author,
      dateIssued: dateIssued ? dateIssued.slice(0, 4) : null,
      abstractSnippet: abstractSnippet
        ? abstractSnippet.length > 220
          ? `${abstractSnippet.slice(0, 220).trimEnd()}…`
          : abstractSnippet
        : null,
      originScope: 'local',
    });
  }
  return items;
}

export async function fetchUnzaDspacePapers(
  query: string,
  signal?: AbortSignal
): Promise<{ papers: UnzaDspaceItem[]; errorNotice: string | null }> {
  const cleanQ = query.trim() || 'past paper';
  const url = `https://dspace.unza.zm/server/api/discover/search/objects?query=${encodeURIComponent(
    cleanQ
  )}&size=15`;
  const timed = createTimedSignal(HUB_EXTERNAL_FETCH_TIMEOUT_MS, signal);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: timed.signal,
    });
    if (!res.ok) {
      return {
        papers: [],
        errorNotice:
          'UNZA DSpace repository is temporarily unavailable or rate-limited. Showing Vault & external links.',
      };
    }
    const json = (await res.json()) as unknown;
    return {
      papers: normalizeUnzaDspaceWorks(json),
      errorNotice: null,
    };
  } catch (err) {
    if (signal?.aborted) {
      return { papers: [], errorNotice: null };
    }
    if (timed.didTimeout() || (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))) {
      return {
        papers: [],
        errorNotice: 'UNZA DSpace search timed out. Use the .ac.zm / Direct PDF search links below.',
      };
    }
    return {
      papers: [],
      errorNotice: null,
    };
  } finally {
    timed.cleanup();
  }
}


import test from 'node:test';
import assert from 'node:assert/strict';
import type { Institution, Resource } from './academic';
import {
  buildAcZmSearchUrl,
  buildDirectPdfSearchUrl,
  buildDoabSearchUrl,
  buildOpenAlexSearchUrl,
  buildOpenAlexWebSearchUrl,
  buildOpenLibrarySearchUrl,
  buildOpenLibraryWebSearchUrl,
  buildStudentCourseSearchQuery,
  classifyFileHubContentType,
  classifyFileHubSearchError,
  deriveLinkDisplayName,
  FileHubSearchError,
  FILE_HUB_INSTITUTION_FILTERS,
  clearFileHubSearchCaches,
  fetchOpenAlexPapers,
  fetchOpenLibraryBooks,
  FILE_HUB_CACHE_TTL_MS,
  filterFileHubResources,
  filterVideoHubResources,
  findInstitutionIdForTag,
  getCategoriesForContentType,
  isExternalLinkStub,
  isLocallyUploadedResource,
  resourceMatchesUserProgramOrInstitution,
  SEED_UNILUS_LINK_STUB_IDS,
  scoreResourcePriority,
  sortResourcesSmartPriority,
  normalizeDoabBooks,
  normalizeInstitutionTag,
  normalizeOpenAlexWorks,
  normalizeOpenLibraryBooks,
  normalizeUnzaDspaceWorks,
  reconstructOpenAlexAbstract,
  resolveResourceInstitutionTag,
  resolveResourceOriginScope,
  sanitizeSearchKeywords,
  validateExternalPdfLinks,
} from './fileHubSearch';

test('fetchOpenAlexPapers and fetchOpenLibraryBooks reuse 5-minute client cache cleanly', async () => {
  assert.equal(FILE_HUB_CACHE_TTL_MS, 5 * 60_000);
  clearFileHubSearchCaches();

  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetchCalls += 1;
    const url = String(input);
    if (url.includes('openalex.org')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 'https://openalex.org/W4242',
              title: 'Cached Macroeconomics Work',
              publication_year: 2025,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        docs: [
          {
            key: '/works/OL4242W',
            title: 'Cached Textbook',
            author_name: ['Author A'],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const oaFirst = await fetchOpenAlexPapers({ query: 'macroeconomics', courseCode: 'EC201' });
    const oaSecond = await fetchOpenAlexPapers({ query: 'macroeconomics', courseCode: 'EC201' });
    assert.equal(oaFirst.papers.length, 1);
    assert.equal(oaSecond.papers[0].title, 'Cached Macroeconomics Work');
    assert.equal(fetchCalls, 1);

    const olFirst = await fetchOpenLibraryBooks({ query: 'macroeconomics' });
    const olSecond = await fetchOpenLibraryBooks({ query: 'macroeconomics' });
    assert.equal(olFirst.books.length, 1);
    assert.equal(olSecond.books[0].title, 'Cached Textbook');
    assert.equal(fetchCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    clearFileHubSearchCaches();
  }
});


const MOCK_INSTITUTIONS: Institution[] = [
  { id: 'inst-unza', name: 'University of Zambia', short_code: 'UNZA' },
  { id: 'inst-cbu', name: 'Copperbelt University', short_code: 'CBU' },
  { id: 'inst-zcas', name: 'ZCAS University', short_code: 'ZCAS' },
  { id: 'inst-mu', name: 'Mulungushi University', short_code: 'MU' },
];

test('FILE_HUB_INSTITUTION_FILTERS and normalizeInstitutionTag handle Zambian institutions cleanly including Cavendish', () => {
  assert.deepEqual(FILE_HUB_INSTITUTION_FILTERS, [
    'All',
    'UNZA',
    'ZCASU',
    'UNILUS',
    'CBU',
    'Mulungushi',
    'Cavendish',
    'ECZ',
    'Other',
  ]);
  assert.equal(normalizeInstitutionTag('ZCAS'), 'ZCASU');
  assert.equal(normalizeInstitutionTag('MU'), 'Mulungushi');
  assert.equal(normalizeInstitutionTag('Cavendish University Zambia'), 'Cavendish');
  assert.equal(normalizeInstitutionTag('Examinations Council of Zambia'), 'ECZ');
  assert.equal(findInstitutionIdForTag(MOCK_INSTITUTIONS, 'ZCASU'), 'inst-zcas');
  assert.equal(findInstitutionIdForTag(MOCK_INSTITUTIONS, 'Mulungushi'), 'inst-mu');
  assert.equal(findInstitutionIdForTag(MOCK_INSTITUTIONS, 'ECZ'), null);
});


test('filterFileHubResources filters by institutionTag, category, courseCode, academicYear, and search', () => {
  const resources: Resource[] = [
    {
      id: 'r1',
      title: 'EC201 Macroeconomics Final Exam',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'EC201',
      academic_year: 2024,
      media_url: 'https://example.com/ec201.pdf',
      thumbnail_url: null,
      duration_seconds: null,
      extracted_text: 'IS-LM equilibrium and monetary policy',
      attachments_json: [{ name: 'EC201_2024.pdf', url: 'https://example.com/ec201.pdf', type: 'application/pdf', size_bytes: 1200, institution_tag: 'UNZA' }],
      program_id: null,
      institution_id: 'inst-unza',
      created_at: null,
    },
    {
      id: 'r2',
      title: 'Grade 12 Mathematics Past Paper',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'MATH12',
      academic_year: 2023,
      media_url: 'https://example.com/ecz.pdf',
      thumbnail_url: null,
      duration_seconds: null,
      attachments_json: [{ name: 'ECZ_2023.pdf', url: 'https://example.com/ecz.pdf', type: 'application/pdf', size_bytes: 900, institution_tag: 'ECZ' }],
      program_id: null,
      institution_id: null,
      created_at: null,
    },
  ];

  assert.equal(resolveResourceInstitutionTag(resources[0], MOCK_INSTITUTIONS), 'UNZA');
  assert.equal(resolveResourceInstitutionTag(resources[1], MOCK_INSTITUTIONS), 'ECZ');

  assert.deepEqual(
    filterFileHubResources(resources, MOCK_INSTITUTIONS, {
      search: '',
      institutionTag: 'ECZ',
      category: 'all',
      courseCode: '',
      academicYear: 'all',
    }).map((r) => r.id),
    ['r2']
  );

  assert.deepEqual(
    filterFileHubResources(resources, MOCK_INSTITUTIONS, {
      search: 'IS-LM',
      institutionTag: 'UNZA',
      category: 'past_paper',
      courseCode: 'ec201',
      academicYear: '2024',
    }).map((r) => r.id),
    ['r1']
  );
});

test('buildAcZmSearchUrl and buildDirectPdfSearchUrl build properly scoped Google links', () => {
  const acZmUrl = decodeURIComponent(
    buildAcZmSearchUrl({
      query: 'microeconomics',
      institutionTag: 'UNZA',
      courseCode: 'EC201',
      category: 'past_paper',
      academicYear: '2024',
    })
  );
  assert.match(acZmUrl, /site:ac\.zm/);
  assert.match(acZmUrl, /site:edu\.zm/);
  assert.match(acZmUrl, /UNZA/);
  assert.match(acZmUrl, /EC201/);

  const pdfUrl = decodeURIComponent(
    buildDirectPdfSearchUrl({
      query: 'macroeconomics',
      institutionTag: 'All',
      courseCode: '',
      category: 'lecture_slides',
      academicYear: 'all',
    })
  );
  assert.match(pdfUrl, /filetype:pdf/);
  assert.match(pdfUrl, /Zambia/);
  assert.match(pdfUrl, /Lecture Slides/);
});

test('buildOpenAlexSearchUrl, sanitizeSearchKeywords, reconstructOpenAlexAbstract, and normalizeOpenAlexWorks parse OpenAlex cleanly', () => {
  assert.equal(
    sanitizeSearchKeywords('  "EC201" — monetary policy, & inflation!! (2024) extra words here  '),
    'EC201 monetary policy inflation 2024 extra'
  );

  const url = buildOpenAlexSearchUrl({
    query: 'monetary policy',
    courseCode: 'EC201',
    academicYear: '2023',
    mailto: 'contact@example.com',
  });
  assert.match(url, /^https:\/\/api\.openalex\.org\/works\?/);
  assert.match(url, /per-page=12/);
  assert.match(url, /publication_year%3A2023/);
  assert.match(url, /mailto=contact%40example\.com/);

  const abstract = reconstructOpenAlexAbstract({
    Fiscal: [0],
    policy: [1, 4],
    stabilizes: [2],
    monetary: [3],
    cycles: [5],
  });
  assert.equal(abstract, 'Fiscal policy stabilizes monetary policy cycles');

  const papers = normalizeOpenAlexWorks({
    results: [
      {
        id: 'https://openalex.org/W123',
        title: 'Monetary Transmission in Developing Economies',
        publication_year: 2023,
        cited_by_count: 14,
        authorships: [{ author: { display_name: 'M. Banda' } }],
        open_access: { oa_url: 'https://example.org/oa-paper.pdf' },
        best_oa_location: {
          pdf_url: 'https://example.org/paper.pdf',
          landing_page_url: 'https://example.org/paper',
          source: { display_name: 'African Economic Review' },
        },
        abstract_inverted_index: { Study: [0], of: [1], Zambia: [2] },
      },
      {
        id: 'https://openalex.org/W789',
        title: 'Macroeconomics Lecture Overview',
        publication_year: 2022,
      },
      {
        id: 'not-a-url',
        title: 'Unsafe Script Item',
        best_oa_location: { pdf_url: 'javascript:alert(1)', landing_page_url: 'ftp://bad.host' },
      },
    ],
  });

  assert.equal(papers.length, 2);
  assert.equal(papers[0].title, 'Monetary Transmission in Developing Economies');
  assert.equal(papers[0].landingUrl, 'https://example.org/oa-paper.pdf');
  assert.equal(papers[0].venue, 'African Economic Review');
  assert.equal(papers[0].abstractSnippet, 'Study of Zambia');
  assert.equal(papers[1].landingUrl, 'https://openalex.org/W789');
});

test('validateExternalPdfLinks and deriveLinkDisplayName validate links strictly', () => {
  assert.equal(validateExternalPdfLinks(['https://unza.zm/papers/ec201.pdf']), null);
  assert.match(
    validateExternalPdfLinks(['ftp://bad.example/file.pdf']) ?? '',
    /https:\/\/ or http:\/\//i
  );
  assert.equal(
    deriveLinkDisplayName('https://unza.zm/docs/EC201_2024.pdf', 'Macro Paper', 0),
    'EC201_2024.pdf'
  );
  assert.equal(
    deriveLinkDisplayName('https://unza.zm/library/item/123', 'Macro Paper', 0),
    'Macro Paper (unza.zm)'
  );
});

test('normalizeUnzaDspaceWorks parses DSpace search objects cleanly', () => {
  const dspacePayload = {
    _embedded: {
      searchResult: {
        _embedded: {
          objects: [
            {
              indexableObject: {
                uuid: 'uuid-123',
                name: 'Macroeconomics Past Paper 2024',
                handle: '123456789/999',
                metadata: {
                  'dc.title': [{ value: 'Macroeconomics Past Paper 2024' }],
                  'dc.contributor.author': [{ value: 'Banda, J.' }],
                  'dc.date.issued': [{ value: '2024-10-15' }],
                  'dc.description.abstract': [{ value: 'Exam paper for EC201 macroeconomics.' }],
                  'dc.identifier.uri': [{ value: 'https://hdl.handle.net/123456789/999' }],
                },
              },
            },
          ],
        },
      },
    },
  };

  const parsed = normalizeUnzaDspaceWorks(dspacePayload);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'Macroeconomics Past Paper 2024');
  assert.equal(parsed[0].authorsLabel, 'Banda, J.');
  assert.equal(parsed[0].dateIssued, '2024');
  assert.equal(parsed[0].handleUrl, 'https://hdl.handle.net/123456789/999');
});

test('content types, local vs international origin filtering, and local-first sorting work across File Hub and Video Hub', () => {
  assert.equal(classifyFileHubContentType('past_paper'), 'past_paper');
  assert.equal(classifyFileHubContentType('lecture_slides'), 'study_material');
  assert.equal(classifyFileHubContentType('study_guide'), 'study_material');
  assert.equal(classifyFileHubContentType('textbook'), 'books');
  assert.equal(classifyFileHubContentType('reference_book'), 'books');

  assert.deepEqual(
    getCategoriesForContentType('books').map((c) => c.value),
    ['textbook', 'reference_book']
  );

  const fileItems: Resource[] = [
    {
      id: 'intl-book',
      title: 'Open Linear Algebra Textbook',
      hub_type: 'file',
      category: 'textbook',
      course_code: 'MAT201',
      academic_year: 2024,
      media_url: 'https://open.example/linalg.pdf',
      thumbnail_url: null,
      duration_seconds: null,
      origin_scope: 'international',
      program_id: null,
      institution_id: null,
      created_at: null,
    },
    {
      id: 'local-paper',
      title: 'UNZA EC201 Past Paper',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'EC201',
      academic_year: 2025,
      media_url: 'https://unza.zm/ec201.pdf',
      thumbnail_url: null,
      duration_seconds: null,
      origin_scope: 'local',
      program_id: null,
      institution_id: 'inst-unza',
      created_at: null,
    },
  ];

  assert.equal(resolveResourceOriginScope(fileItems[0], MOCK_INSTITUTIONS), 'international');
  assert.equal(resolveResourceOriginScope(fileItems[1], MOCK_INSTITUTIONS), 'local');

  // Local prioritized first when originScope === 'all'
  assert.deepEqual(
    filterFileHubResources(fileItems, MOCK_INSTITUTIONS, {
      search: '',
      contentType: 'all',
      originScope: 'all',
      institutionTag: 'All',
      category: 'all',
      courseCode: '',
      academicYear: 'all',
    }).map((r) => r.id),
    ['local-paper', 'intl-book']
  );

  assert.deepEqual(
    filterFileHubResources(fileItems, MOCK_INSTITUTIONS, {
      search: '',
      contentType: 'books',
      originScope: 'international',
      institutionTag: 'All',
      category: 'all',
      courseCode: '',
      academicYear: 'all',
    }).map((r) => r.id),
    ['intl-book']
  );

  const videoItems: Resource[] = [
    {
      id: 'vid-intl',
      title: 'MIT 18.06 Eigenvalues Lecture',
      hub_type: 'video',
      category: 'crash_course',
      course_code: 'MAT201',
      academic_year: 2024,
      media_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      thumbnail_url: null,
      duration_seconds: 1800,
      origin_scope: 'international',
      program_id: null,
      institution_id: null,
      created_at: null,
    },
    {
      id: 'vid-local',
      title: 'CBU Engineering Maths Walkthrough',
      hub_type: 'video',
      category: 'exam_walkthrough',
      course_code: 'MAT201',
      academic_year: 2025,
      media_url: 'https://www.youtube.com/watch?v=v4cd1O4zkGw',
      thumbnail_url: null,
      duration_seconds: 1200,
      origin_scope: 'local',
      program_id: null,
      institution_id: 'inst-cbu',
      created_at: null,
    },
  ];

  assert.deepEqual(
    filterVideoHubResources(videoItems, MOCK_INSTITUTIONS, {
      search: 'MAT201',
      originScope: 'all',
      institutionTag: 'All',
      category: 'all',
      academicYear: 'all',
    }).map((v) => v.id),
    ['vid-local', 'vid-intl']
  );
});

test('DOAB open textbooks parser and origin-aware search URLs generate clean outputs', () => {
  const doabUrl = buildDoabSearchUrl('macroeconomics');
  assert.match(doabUrl, /^https:\/\/directory\.doabooks\.org\/rest\/search\?query=macroeconomics/);

  const parsedBooks = normalizeDoabBooks([
    {
      uuid: 'book-1',
      handle: '20.500.12854/12345',
      metadata: [
        { key: 'dc.title', value: 'Principles of Microeconomics' },
        { key: 'dc.contributor.author', value: 'Moyo, K.' },
        { key: 'dc.publisher', value: 'Open Press' },
        { key: 'dc.date.issued', value: '2023-05-01' },
        { key: 'dc.identifier.uri', value: 'https://directory.doabooks.org/handle/20.500.12854/12345' },
        { key: 'dc.identifier.other', value: 'https://openpress.org/micro.pdf' },
      ],
    },
    {
      uuid: 'bad-book',
      metadata: [
        { key: 'dc.title', value: 'Bad Link Book' },
        { key: 'dc.identifier.uri', value: 'javascript:alert(1)' },
      ],
    },
  ]);

  assert.equal(parsedBooks.length, 1);
  assert.equal(parsedBooks[0].title, 'Principles of Microeconomics');
  assert.equal(parsedBooks[0].pdfUrl, 'https://openpress.org/micro.pdf');
  assert.equal(parsedBooks[0].originScope, 'international');

  const oaUrl = buildOpenAlexSearchUrl({ query: 'macroeconomics' });
  assert.match(oaUrl, /per-page=12/);

  const intlPdfUrl = decodeURIComponent(
    buildDirectPdfSearchUrl({
      query: 'macroeconomics',
      institutionTag: 'All',
      courseCode: 'EC201',
      category: 'all',
      academicYear: 'all',
      originScope: 'international',
      contentType: 'books',
    })
  );
  assert.match(intlPdfUrl, /filetype:pdf/);
  assert.doesNotMatch(intlPdfUrl, /Zambia/);
});

test('buildStudentCourseSearchQuery combines search, course code, and student program cleanly', () => {
  assert.equal(
    buildStudentCourseSearchQuery({
      search: '',
      programName: 'Bachelor of Accountancy',
      courseCode: '',
    }),
    'Bachelor of Accountancy'
  );
  assert.equal(
    buildStudentCourseSearchQuery({
      search: 'financial accounting',
      programName: 'Bachelor of Accountancy',
      courseCode: 'BAC1102',
    }),
    'BAC1102 financial accounting'
  );
  assert.equal(
    buildStudentCourseSearchQuery({
      search: 'BAC1102 balance sheet',
      programName: 'Bachelor of Accountancy',
      courseCode: 'bac1102',
    }),
    'BAC1102 balance sheet'
  );
  assert.equal(
    buildStudentCourseSearchQuery({
      search: '',
      programName: '',
      courseCode: '',
      fallback: 'university study',
    }),
    'university study'
  );
});

test('Open Library search URLs and book normalizer handle public scans and filter invalid URLs', () => {
  assert.equal(
    buildOpenLibrarySearchUrl('financial accounting'),
    'https://openlibrary.org/search.json?q=financial%20accounting&limit=12'
  );
  assert.equal(
    buildOpenLibraryWebSearchUrl('EC201 macroeconomics'),
    'https://openlibrary.org/search?q=EC201%20macroeconomics'
  );
  assert.equal(
    buildOpenAlexWebSearchUrl('EC201 macroeconomics'),
    'https://openalex.org/works?search=EC201%20macroeconomics'
  );

  const books = normalizeOpenLibraryBooks({
    docs: [
      {
        key: '/works/OL12345W',
        title: 'Principles of Financial Accounting',
        author_name: ['John Doe', 'Jane Banda', 'Third Author'],
        first_publish_year: 2021,
        publisher: ['Open Textbook Press'],
        subject: ['Accounting', 'Finance', 'Auditing', 'Commerce'],
        ia: ['principlesoffin00doe'],
        ebook_access: 'public',
      },
      {
        key: '/works/OL67890W',
        title: 'Corporate Finance Notes',
        author_name: ['Mary Phiri'],
        first_publish_year: 2019,
        ia: ['restrictedscan00'],
        ebook_access: 'borrowable',
        public_scan_b: false,
      },
      {
        key: '/authors/OL999A',
        title: 'Non-Book Author Record',
      },
      {
        key: '',
        title: 'Missing Key Book',
      },
    ],
  });

  assert.equal(books.length, 2);
  assert.equal(books[0].title, 'Principles of Financial Accounting');
  assert.equal(books[0].authorsLabel, 'John Doe, Jane Banda et al.');
  assert.equal(books[0].bookUrl, 'https://openlibrary.org/works/OL12345W');
  assert.equal(books[0].readOnlineUrl, 'https://archive.org/details/principlesoffin00doe');
  assert.equal(books[0].subjectSnippet, 'Accounting · Finance · Auditing');
  assert.equal(books[0].originScope, 'international');
  assert.equal(books[1].readOnlineUrl, null);
});

test('filterVideoHubResources matches immediately on multi-word query tokens and course/topic tags', () => {
  const sampleVideos: Resource[] = [
    {
      id: 'v1',
      title: 'Supply and Demand Equilibrium Analysis',
      hub_type: 'video',
      category: 'lecture_recording',
      course_code: 'EC201',
      academic_year: 2024,
      media_url: 'https://youtube.com/watch?v=1',
      thumbnail_url: null,
      duration_seconds: 1800,
      extracted_text: 'Consumer surplus and producer surplus.',
      program_id: null,
      institution_id: null,
      created_at: null,
    },
    {
      id: 'v2',
      title: 'Python Data Structures Tutorial',
      hub_type: 'video',
      category: 'tutorial_lab',
      course_code: 'CS110',
      academic_year: 2024,
      media_url: 'https://youtube.com/watch?v=2',
      thumbnail_url: null,
      duration_seconds: 1200,
      extracted_text: 'Linked lists, queues, stacks.',
      program_id: null,
      institution_id: null,
      created_at: null,
    },
  ];

  // 1. Multi-word search matching across title and course_code
  const searchResults = filterVideoHubResources(sampleVideos, [], {
    search: 'EC201 supply',
    category: 'all',
    institutionTag: 'All',
    academicYear: 'all',
  });
  assert.equal(searchResults.length, 1);
  assert.equal(searchResults[0].id, 'v1');

  // 2. Topic filter matching course_code directly
  const topicCourseResults = filterVideoHubResources(sampleVideos, [], {
    search: '',
    category: 'CS110',
    institutionTag: 'All',
    academicYear: 'all',
  });
  assert.equal(topicCourseResults.length, 1);
  assert.equal(topicCourseResults[0].id, 'v2');

  // 3. Topic filter matching category directly
  const topicCatResults = filterVideoHubResources(sampleVideos, [], {
    search: '',
    category: 'lecture_recording',
    institutionTag: 'All',
    academicYear: 'all',
  });
  assert.equal(topicCatResults.length, 1);
  assert.equal(topicCatResults[0].id, 'v1');
});

test('filterFileHubResources excludes UNILUS and aggregator stubs on empty search and prioritizes real uploads', () => {
  const seedStubs: Resource[] = [
    {
      id: 'c00dacff-9b56-4350-90eb-b7d4e14a5cb9',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'L112',
      title: 'UNILUS Constitutional Law Final Exam Past Paper (2019)',
      media_url: 'https://www.scribd.com/document/805931768/2019-final-exam-past-paper',
      attachments_json: [],
      institution_tag: 'UNILUS',
      program_id: null,
      institution_id: null,
      academic_year: null,
      thumbnail_url: null,
      duration_seconds: null,
      created_at: '2026-12-16T08:59:15.781Z',
    },
    {
      id: 'ee57d98e-9fa5-44ee-aea5-44add0e7a2c3',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'GEN101',
      title: 'University of Lusaka (UNILUS) Past Papers & Notes — Studocu',
      media_url: 'https://www.studocu.com/row/institution/university-of-lusaka/11280',
      attachments_json: [],
      institution_tag: 'UNILUS',
      program_id: null,
      institution_id: null,
      academic_year: null,
      thumbnail_url: null,
      duration_seconds: null,
      created_at: '2026-12-16T08:59:15.781Z',
    },
    {
      id: '4f409b6b-0cce-4418-92d2-76c52a6c9b9b',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'GEN101',
      title: 'University of Lusaka (UNILUS) Course Documents — Course Hero',
      media_url: 'https://www.coursehero.com/sitemap/schools/126410-University-of-Lusaka/',
      attachments_json: [],
      institution_tag: 'UNILUS',
      program_id: null,
      institution_id: null,
      academic_year: null,
      thumbnail_url: null,
      duration_seconds: null,
      created_at: '2026-12-16T08:59:15.781Z',
    },
  ];

  const realUploads: Resource[] = [
    {
      id: 'upload-cs110',
      hub_type: 'file',
      category: 'study_material',
      course_code: 'CS110',
      title: 'Data Structures Lecture 1 Slides',
      media_url: 'https://myscholar.zm/storage/cs110.pdf',
      attachments_json: [{ name: 'CS110_Lec1.pdf', url: 'https://myscholar.zm/storage/cs110.pdf', size_bytes: 4096 }],
      uploaded_by: 'user-lecturer-1',
      source_type: 'uploaded_file',
      institution_tag: 'UNZA',
      institution_id: 'inst-unza',
      program_id: 'prog-cs',
      academic_year: 2026,
      thumbnail_url: null,
      duration_seconds: null,
      created_at: '2026-12-20T10:00:00.000Z',
    },
    {
      id: 'upload-ec201',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'EC201',
      title: 'Macroeconomics Midterm Paper 2025',
      media_url: 'https://myscholar.zm/storage/ec201.pdf',
      attachments_json: [{ name: 'EC201_2025.pdf', url: 'https://myscholar.zm/storage/ec201.pdf', size_bytes: 8192 }],
      uploaded_by: 'user-student-2',
      source_type: 'uploaded_file',
      institution_tag: 'UNZA',
      institution_id: 'inst-unza',
      program_id: 'prog-econ',
      academic_year: 2025,
      thumbnail_url: null,
      duration_seconds: null,
      created_at: '2026-12-19T10:00:00.000Z',
    },
  ];

  const allResources = [...seedStubs, ...realUploads];

  // 1. Stub recognition
  assert.equal(isExternalLinkStub(seedStubs[0]), true);
  assert.equal(isExternalLinkStub(seedStubs[1]), true);
  assert.equal(isExternalLinkStub(seedStubs[2]), true);
  assert.equal(isExternalLinkStub(realUploads[0]), false);
  assert.equal(isExternalLinkStub(realUploads[1]), false);

  // 2. Empty search on an account with CS110 enrolled (UNZA): stubs are excluded,
  // all real uploads appear immediately without requiring a search, and course matches rank first.
  const defaultResults = filterFileHubResources(allResources, [], {
    search: '',
    institutionTag: 'All',
    category: 'all',
    courseCode: '',
    academicYear: 'all',
    savedCourses: [{ code: 'CS110', title: 'Data Structures' }],
    profile: {
      role: 'student',
      institution_id: 'inst-unza',
      institution_name: 'UNZA',
      program_id: 'prog-cs',
      program_name: 'Computer Science',
      enrolled_courses: [{ code: 'CS110', title: 'Data Structures' }],
      teachable_courses: [],
      courses_taught: null,
    },
  });

  assert.equal(defaultResults.length, 2);
  assert.equal(defaultResults[0].id, 'upload-cs110');
  assert.equal(defaultResults[1].id, 'upload-ec201');
  assert.ok(!defaultResults.some((r) => SEED_UNILUS_LINK_STUB_IDS.has(r.id)));

  // 2b. A UNILUS student with no real UNILUS uploads still sees real approved uploads from other
  // institutions immediately without searching — while UNILUS link stubs remain excluded.
  const unilusStudentDefault = filterFileHubResources(allResources, [], {
    search: '',
    institutionTag: 'All',
    category: 'all',
    courseCode: '',
    academicYear: 'all',
    savedCourses: [],
    profile: {
      role: 'student',
      institution_id: 'inst-unilus',
      institution_name: 'UNILUS',
      program_id: 'prog-law',
      program_name: 'Bachelor of Laws (LLB)',
      enrolled_courses: [],
      teachable_courses: [],
      courses_taught: null,
    },
  });
  assert.equal(unilusStudentDefault.length, 2);
  assert.deepEqual(
    unilusStudentDefault.map((r) => r.id),
    ['upload-cs110', 'upload-ec201']
  );
  assert.ok(!unilusStudentDefault.some((r) => SEED_UNILUS_LINK_STUB_IDS.has(r.id)));

  // 2c. Video lectures on YouTube are NOT classified as external link stubs
  const videoLecture: Resource = {
    id: 'vid-1',
    hub_type: 'video',
    category: 'lecture_recording',
    course_code: 'CS110',
    title: 'CS110 Recursion Lecture',
    media_url: 'https://www.youtube.com/watch?v=abc123def45',
    attachments_json: [],
    program_id: 'prog-cs',
    institution_id: 'inst-unza',
    academic_year: 2026,
    thumbnail_url: null,
    duration_seconds: 1200,
    created_at: '2026-12-20T12:00:00.000Z',
  };
  assert.equal(isExternalLinkStub(videoLecture), false);
  assert.equal(
    resourceMatchesUserProgramOrInstitution(videoLecture, [], {
      role: 'student',
      institution_id: 'inst-unza',
      institution_name: 'UNZA',
      program_id: 'prog-cs',
      program_name: 'Computer Science',
      enrolled_courses: [],
      teachable_courses: [],
      courses_taught: null,
    }),
    true
  );

  // 3. User with no matching uploads gets empty list (not UNILUS fallbacks)
  const emptyResults = filterFileHubResources(seedStubs, [], {
    search: '',
    institutionTag: 'All',
    category: 'all',
    courseCode: '',
    academicYear: 'all',
    savedCourses: [{ code: 'MED101', title: 'Anatomy' }],
  });
  assert.equal(emptyResults.length, 0);

  // 4. Generic searches ("past paper", "notes") or other universities ("UNZA") do NOT surface UNILUS/Studocu/Course Hero stubs
  for (const q of ['UNZA', 'past paper', 'notes', 'documents']) {
    const res = filterFileHubResources(allResources, [], {
      search: q,
      institutionTag: 'All',
      category: 'all',
      courseCode: '',
      academicYear: 'all',
    });
    assert.ok(
      !res.some((r) => SEED_UNILUS_LINK_STUB_IDS.has(r.id)),
      `Query "${q}" must not return UNILUS/Studocu/Course Hero stubs`
    );
  }

  // 5. Explicitly searching for UNILUS, Studocu, or Course Hero surfaces matching items
  const unilusResults = filterFileHubResources(allResources, [], {
    search: 'UNILUS',
    institutionTag: 'All',
    category: 'all',
    courseCode: '',
    academicYear: 'all',
  });
  assert.ok(unilusResults.length > 0);
  assert.ok(unilusResults.some((r) => r.id === 'c00dacff-9b56-4350-90eb-b7d4e14a5cb9'));

  const studocuResults = filterFileHubResources(allResources, [], {
    search: 'studocu',
    institutionTag: 'All',
    category: 'all',
    courseCode: '',
    academicYear: 'all',
  });
  assert.deepEqual(
    studocuResults.map((r) => r.id),
    ['ee57d98e-9fa5-44ee-aea5-44add0e7a2c3']
  );

  const courseHeroResults = filterFileHubResources(allResources, [], {
    search: 'course hero',
    institutionTag: 'All',
    category: 'all',
    courseCode: '',
    academicYear: 'all',
  });
  assert.deepEqual(
    courseHeroResults.map((r) => r.id),
    ['4f409b6b-0cce-4418-92d2-76c52a6c9b9b']
  );

  // 6. Explicitly filtering by course code L112 surfaces Constitutional Law past paper
  const l112Results = filterFileHubResources(allResources, [], {
    search: '',
    courseCode: 'L112',
    institutionTag: 'All',
    category: 'all',
    academicYear: 'all',
  });
  assert.equal(l112Results.length, 1);
  assert.equal(l112Results[0].id, 'c00dacff-9b56-4350-90eb-b7d4e14a5cb9');
});

test('classifyFileHubSearchError distinguishes 401, 402, HTTP 500, and network errors from empty results', () => {
  const authErr = classifyFileHubSearchError(
    new FileHubSearchError('Session expired', 401, 'SESSION_EXPIRED')
  );
  assert.equal(authErr.kind, 'auth');
  assert.equal(authErr.status, 401);

  const subErr = classifyFileHubSearchError(
    new FileHubSearchError('SUBSCRIPTION_EXPIRED', 402, 'SUBSCRIPTION_EXPIRED')
  );
  assert.equal(subErr.kind, 'subscription');
  assert.equal(subErr.status, 402);

  const httpErr = classifyFileHubSearchError(
    new FileHubSearchError('Bad gateway', 502)
  );
  assert.equal(httpErr.kind, 'http');
  assert.equal(httpErr.status, 502);

  const netErr = classifyFileHubSearchError(new Error('Failed to fetch'));
  assert.equal(netErr.kind, 'network');
  assert.match(netErr.message, /Failed to fetch/);
});

test('sortResourcesSmartPriority strictly places locally uploaded files before external links even when external links match saved courses', () => {
  const matchedExternalLink: Resource = {
    id: 'ext-matched',
    hub_type: 'file',
    category: 'past_paper',
    course_code: 'CS110',
    title: 'CS110 External Past Paper PDF',
    media_url: 'https://example.org/cs110-exam.pdf',
    external_url: 'https://example.org/cs110-exam.pdf',
    source_type: 'external_link',
    uploaded_by: 'user-lecturer-1',
    attachments_json: [
      {
        name: 'cs110-exam.pdf',
        url: 'https://example.org/cs110-exam.pdf',
        type: 'application/pdf',
        size_bytes: 0,
        is_external: true,
      },
    ],
    institution_tag: 'UNZA',
    institution_id: 'inst-unza',
    program_id: 'prog-cs',
    academic_year: 2026,
    thumbnail_url: null,
    duration_seconds: null,
    created_at: '2026-12-27T12:00:00.000Z',
  };

  const unrelatedLocalUpload: Resource = {
    id: 'local-upload-other-course',
    hub_type: 'file',
    category: 'lecture_notes',
    course_code: 'BIO101',
    title: 'Cell Biology Lecture Notes',
    media_url: 'https://vppnkktmckbnjehzpnbq.supabase.co/storage/v1/object/public/scholar-files/bio101.pdf',
    source_type: 'uploaded_file',
    uploaded_by: 'user-lecturer-2',
    file_size_bytes: 204800,
    attachments_json: [
      {
        name: 'bio101.pdf',
        url: 'https://vppnkktmckbnjehzpnbq.supabase.co/storage/v1/object/public/scholar-files/bio101.pdf',
        type: 'application/pdf',
        size_bytes: 204800,
        is_external: false,
      },
    ],
    institution_tag: 'CBU',
    institution_id: 'inst-cbu',
    program_id: 'prog-bio',
    academic_year: 2025,
    thumbnail_url: null,
    duration_seconds: null,
    created_at: '2026-12-20T12:00:00.000Z',
  };

  const legacyLocalUpload: Resource = {
    id: 'legacy-upload-no-source-type',
    hub_type: 'file',
    category: 'past_paper',
    course_code: 'EC201',
    title: 'Macroeconomics 2024 Exam',
    media_url: 'https://example.org/ec201.pdf',
    attachments_json: [
      {
        name: 'ec201.pdf',
        url: 'https://example.org/ec201.pdf',
        type: 'application/pdf',
        size_bytes: 15000,
      },
    ],
    institution_tag: 'UNZA',
    institution_id: 'inst-unza',
    program_id: null,
    academic_year: 2024,
    thumbnail_url: null,
    duration_seconds: null,
    created_at: '2026-12-21T12:00:00.000Z',
  };

  assert.equal(isLocallyUploadedResource(matchedExternalLink), false);
  assert.equal(isLocallyUploadedResource(unrelatedLocalUpload), true);
  assert.equal(isLocallyUploadedResource(legacyLocalUpload), true);

  const profile = {
    role: 'student' as const,
    institution_id: 'inst-unza',
    institution_name: 'UNZA',
    program_id: 'prog-cs',
    program_name: 'Computer Science',
    enrolled_courses: [{ code: 'CS110', title: 'Data Structures' }],
    teachable_courses: [],
    courses_taught: null,
  };
  const savedCourses = [{ code: 'CS110', title: 'Data Structures' }];

  // Even though the external link has a higher saved-course/program score,
  // both locally uploaded files strictly sort ahead of it.
  assert.ok(
    scoreResourcePriority(matchedExternalLink, MOCK_INSTITUTIONS, profile, savedCourses) >
      scoreResourcePriority(unrelatedLocalUpload, MOCK_INSTITUTIONS, profile, savedCourses)
  );

  const sorted = filterFileHubResources(
    [matchedExternalLink, unrelatedLocalUpload, legacyLocalUpload],
    MOCK_INSTITUTIONS,
    {
      search: '',
      institutionTag: 'All',
      category: 'all',
      courseCode: '',
      academicYear: 'all',
      profile,
      savedCourses,
    }
  );

  assert.deepEqual(
    sorted.map((r) => r.id),
    ['legacy-upload-no-source-type', 'local-upload-other-course', 'ext-matched']
  );
});

test('filterVideoHubResources ranks locally uploaded videos before external video links', () => {
  const externalVideo: Resource = {
    id: 'vid-ext',
    title: 'UNZA Macroeconomics YouTube Lecture',
    hub_type: 'video',
    category: 'lecture_recording',
    course_code: 'EC201',
    academic_year: 2026,
    media_url: 'https://www.youtube.com/watch?v=abc123def45',
    external_url: 'https://www.youtube.com/watch?v=abc123def45',
    source_type: 'external_link',
    origin_scope: 'local',
    thumbnail_url: null,
    duration_seconds: 1200,
    program_id: null,
    institution_id: 'inst-unza',
    created_at: '2026-12-27T12:00:00.000Z',
  };
  const uploadedVideo: Resource = {
    id: 'vid-local-upload',
    title: 'CBU Engineering Maths Lab Recording',
    hub_type: 'video',
    category: 'tutorial_lab',
    course_code: 'MAT201',
    academic_year: 2025,
    media_url: 'https://vppnkktmckbnjehzpnbq.supabase.co/storage/v1/object/public/social-hub-files/lab.mp4',
    source_type: 'uploaded_file',
    origin_scope: 'international',
    file_size_bytes: 1024000,
    thumbnail_url: null,
    duration_seconds: 600,
    program_id: null,
    institution_id: null,
    created_at: '2026-12-10T12:00:00.000Z',
  };

  const ordered = filterVideoHubResources([externalVideo, uploadedVideo], MOCK_INSTITUTIONS, {
    search: '',
    originScope: 'all',
    institutionTag: 'All',
    category: 'all',
    academicYear: 'all',
  });

  assert.deepEqual(
    ordered.map((v) => v.id),
    ['vid-local-upload', 'vid-ext']
  );
});

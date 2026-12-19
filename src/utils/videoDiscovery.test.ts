import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnchoredSubtopicQuery,
  buildInternetArchiveAcademicQuery,
  canonicalizeVideoUrl,
  extractMeaningfulKeywords,
  filterAndMergeDiscoveredVideos,
  getShortSourceBadge,
  isTitleRelevantToQuery,
  runMultiSourceVideoDiscovery,
} from './videoDiscovery.ts';
import { getEmbeddableVideoInfo } from './academic.ts';

test('extractMeaningfulKeywords removes stop words and short tokens', () => {
  assert.deepEqual(
    extractMeaningfulKeywords('The Supply and Demand with Price Equilibrium in MK'),
    ['supply', 'demand', 'price', 'equilibrium']
  );
});

test('isTitleRelevantToQuery blocks government meetings and unrelated clips', () => {
  assert.equal(
    isTitleRelevantToQuery('City Council Regular Meeting on Business Environment', 'Business Environment'),
    false
  );
  assert.equal(
    isTitleRelevantToQuery('CSPAN Board Meeting Transcript - Economics', 'Economics'),
    false
  );
  assert.equal(
    isTitleRelevantToQuery('Public Meeting: Town Council Budget Hearing', 'Accounting'),
    false
  );
  assert.equal(
    isTitleRelevantToQuery('Introduction to Business Environment & Strategy Lecture', 'Business Environment Exam Review & Past Questions'),
    true
  );
  // Must not match only the generic word "exam" or "review" when subject keywords exist
  assert.equal(
    isTitleRelevantToQuery('Driving Test Exam Review Tips', 'Business Environment Exam Review & Past Questions'),
    false
  );
  // Still works when the user searches generic study terms directly
  assert.equal(
    isTitleRelevantToQuery('Final Exam Review Session Part 1', 'Exam Review'),
    true
  );
});

test('buildInternetArchiveAcademicQuery scopes to education and excludes meetings', () => {
  const q = buildInternetArchiveAcademicQuery('Business Environment');
  assert.match(q, /title:\("Business Environment"\)/);
  assert.match(q, /subject:\("education" OR "lecture" OR "course" OR "tutorial" OR "exam"\)/);
  assert.match(q, /mediatype:movies/);
  assert.match(q, /NOT \(title:"city council"/);
  assert.match(q, /title:"CSPAN"/);
});

test('filterAndMergeDiscoveredVideos dedupes URLs, caps at 16, and returns helpful empty note', () => {
  const emptyRes = filterAndMergeDiscoveredVideos('Microeconomics', [
    {
      id: 'bad-1',
      title: 'City Council Meeting on Zoning',
      topic: 'Microeconomics',
      source: 'Internet Archive',
      url: 'https://archive.org/details/city-council-1',
    },
    {
      id: 'bad-2',
      title: 'Cooking Pasta at Home',
      topic: 'Microeconomics',
      source: 'Dailymotion Education',
      url: 'https://www.dailymotion.com/video/abc123',
    },
  ]);
  assert.deepEqual(emptyRes, {
    items: [],
    note: 'Add YOUTUBE_API_KEY for full YouTube lecture coverage.',
  });

  const manyCandidates = Array.from({ length: 22 }, (_, i) => ({
    id: `yt-${i}`,
    title: `Microeconomics Lecture ${i + 1}`,
    topic: 'Microeconomics',
    source: 'YouTube',
    url: `https://www.youtube.com/watch?v=microVid${String(i).padStart(3, '0')}`,
  }));
  // Duplicate with youtu.be shortlink
  manyCandidates.unshift({
    id: 'yt-dup',
    title: 'Microeconomics Lecture 1 Short',
    topic: 'Microeconomics',
    source: 'YouTube',
    url: 'https://youtu.be/microVid000',
  });

  const merged = filterAndMergeDiscoveredVideos('Microeconomics', manyCandidates, 16);
  assert.equal(merged.items.length, 16);
  assert.equal(merged.note, undefined);
  assert.equal(
    merged.items.filter((i) => canonicalizeVideoUrl(i.url) === 'yt:microvid000').length,
    1
  );
});

test('buildAnchoredSubtopicQuery anchors chips to current search or program name', () => {
  assert.equal(
    buildAnchoredSubtopicQuery({
      currentSearch: '',
      programName: 'Business Environment',
      subtopic: 'Exam Review & Past Questions',
    }),
    'Business Environment Exam Review & Past Questions'
  );
  assert.equal(
    buildAnchoredSubtopicQuery({
      currentSearch: 'Macroeconomics',
      programName: 'Business Environment',
      subtopic: 'Exam Review & Past Questions',
    }),
    'Macroeconomics Exam Review & Past Questions'
  );
  assert.equal(
    buildAnchoredSubtopicQuery({
      currentSearch: 'Business Environment',
      programName: 'Business Environment',
      subtopic: 'Business Environment Revision',
    }),
    'Business Environment Revision'
  );
});

test('Dailymotion embeds and short source badges map cleanly', () => {
  assert.deepEqual(
    getEmbeddableVideoInfo('https://www.dailymotion.com/video/x8abcde'),
    {
      kind: 'dailymotion',
      embedUrl: 'https://www.dailymotion.com/embed/video/x8abcde',
    }
  );
  assert.equal(getShortSourceBadge('YouTube'), 'YouTube');
  assert.equal(getShortSourceBadge('Dailymotion Education'), 'Dailymotion');
  assert.equal(getShortSourceBadge('Internet Archive'), 'Internet Archive');
  assert.equal(getShortSourceBadge('ECON-101'), null);
});

test('runMultiSourceVideoDiscovery returns only YouTube results when YouTube succeeds', async () => {
  const calledUrls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    calledUrls.push(url);
    if (url.includes('googleapis.com/youtube')) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: { videoId: 'ytEdu001' },
              snippet: { title: 'Business Environment Full Lecture', channelTitle: 'EduChannel' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    throw new Error(`Fallback source should not be called when YouTube succeeds: ${url}`);
  };

  const res = await runMultiSourceVideoDiscovery('Business Environment', {
    youtubeApiKey: 'test-key-123',
    fetchImpl: fakeFetch,
  });

  assert.equal(calledUrls.length, 1);
  assert.match(calledUrls[0], /googleapis\.com\/youtube\/v3\/search/);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].source, 'YouTube');
  assert.equal(res.note, undefined);
});

test('runMultiSourceVideoDiscovery applies strict multi-keyword check on fallback sources', async () => {
  const calledUrls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    calledUrls.push(url);
    if (url.includes('api.dailymotion.com')) {
      return new Response(
        JSON.stringify({
          list: [
            // Only matches 1 of 2 subject words -> rejected by strict fallback filter
            { id: 'dmWeird1', title: 'Weird Environment Prank Clip', url: 'https://www.dailymotion.com/video/dmWeird1' },
            // Matches both subject words -> accepted
            { id: 'dmGood1', title: 'Business Environment Lecture 1', url: 'https://www.dailymotion.com/video/dmGood1' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    throw new Error(`Internet Archive should not be called when Dailymotion returns valid items: ${url}`);
  };

  const res = await runMultiSourceVideoDiscovery('Business Environment', {
    youtubeApiKey: '',
    fetchImpl: fakeFetch,
  });

  assert.equal(calledUrls.length, 1);
  assert.match(calledUrls[0], /api\.dailymotion\.com/);
  assert.deepEqual(
    res.items.map((i) => i.id),
    ['dm-dmGood1']
  );
  assert.match(res.note ?? '', /YOUTUBE_API_KEY/);
});

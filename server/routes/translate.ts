import { Router, type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';

type TargetLocale = 'bem' | 'nya' | 'toi' | 'sn' | 'fr';

const LOCALE_NAMES: Record<TargetLocale, string> = {
  bem: 'Bemba (Ichibemba, Zambia)',
  nya: 'Nyanja (Chinyanja / Chichewa, Zambia)',
  toi: 'Tonga (Chitonga, Zambia)',
  sn: 'Shona (ChiShona, Zimbabwe)',
  fr: 'French (Français)',
};

const VALID_TARGETS = new Set<TargetLocale>(['bem', 'nya', 'toi', 'sn', 'fr']);
const MAX_BATCH_ITEMS = 45;
const MAX_ITEM_LENGTH = 400;
const MAX_CACHE_ENTRIES = 5000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 45;

const serverCache = new Map<string, string>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function cacheKey(locale: TargetLocale, text: string): string {
  return `${locale}::${text}`;
}

function setCacheEntry(locale: TargetLocale, text: string, translated: string): void {
  if (serverCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = serverCache.keys().next().value;
    if (oldestKey) serverCache.delete(oldestKey);
  }
  serverCache.set(cacheKey(locale, text), translated);
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function parseJsonStringArray(raw: string): string[] | null {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) {
      return parsed.map((v) => String(v ?? ''));
    }
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { translations?: unknown[] }).translations)) {
      return (parsed as { translations: unknown[] }).translations.map((v) => String(v ?? ''));
    }
  } catch {
    return null;
  }
  return null;
}

async function translateBatchWithGemini(
  targetLocale: TargetLocale,
  texts: string[],
  apiKey: string
): Promise<string[] | null> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const prompt = [
    `Translate each English UI string in the JSON array below into natural, concise ${LOCALE_NAMES[targetLocale]}.`,
    'Rules:',
    '- Return ONLY a JSON array of strings with the EXACT same length and order as the input.',
    '- Keep brand/product/proper names unchanged: MyScholar, Kuzipa, Kuzipa AI, ORCID, Google, Airtel Money, MTN, Zamtel, ZMW, Supabase, Markdown.',
    '- Keep numbers, currency codes, symbols, course codes, emails, and URLs unchanged.',
    '- Do NOT translate proper human names.',
    '- Keep UI buttons and labels short and natural.',
    '',
    JSON.stringify(texts),
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      temperature: 0.1,
    },
  });

  const rawText = (response.text ?? '').trim();
  const parsed = parseJsonStringArray(rawText);
  if (parsed && parsed.length === texts.length) {
    return parsed;
  }
  return null;
}

async function translateBatchWithGroq(
  targetLocale: TargetLocale,
  texts: string[],
  groqKey: string
): Promise<string[] | null> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${groqKey}`,
    },
    body: JSON.stringify({
      model: 'llama-3.1-8b-instant',
      temperature: 0.1,
      messages: [
        {
          role: 'system',
          content: `You translate English educational app UI strings into natural, concise ${LOCALE_NAMES[targetLocale]}. Preserve brand names (MyScholar, Kuzipa AI, ORCID, Google, ZMW, Airtel Money, MTN, Zamtel), numbers, course codes, and symbols. Return ONLY a raw JSON array of translated strings of the exact same length and order.`,
        },
        {
          role: 'user',
          content: JSON.stringify(texts),
        },
      ],
    }),
  });

  if (!res.ok) return null;
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content ?? '';
  const parsed = parseJsonStringArray(content);
  if (parsed && parsed.length === texts.length) {
    return parsed;
  }
  return null;
}

const translateRouter = Router();

translateRouter.post('/api/translate', async (req: Request, res: Response) => {
  const ip =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.ip) || 'unknown';

  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Too many translation requests. Please try again shortly.' });
    return;
  }

  const body = (req.body ?? {}) as { targetLocale?: unknown; texts?: unknown };
  const targetRaw = typeof body.targetLocale === 'string' ? body.targetLocale.trim().toLowerCase() : '';
  if (!VALID_TARGETS.has(targetRaw as TargetLocale)) {
    res.status(400).json({ error: 'Unsupported targetLocale.' });
    return;
  }
  const targetLocale = targetRaw as TargetLocale;

  if (!Array.isArray(body.texts)) {
    res.status(400).json({ error: 'texts must be an array of strings.' });
    return;
  }

  const uniqueTexts = Array.from(
    new Set(
      body.texts
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.replace(/\s+/g, ' ').trim())
        .filter((item) => item.length > 0 && item.length <= MAX_ITEM_LENGTH)
    )
  ).slice(0, MAX_BATCH_ITEMS);

  if (uniqueTexts.length === 0) {
    res.json({ translations: {}, cachedCount: 0, generatedCount: 0 });
    return;
  }

  const translations: Record<string, string> = {};
  const missing: string[] = [];

  for (const text of uniqueTexts) {
    const cached = serverCache.get(cacheKey(targetLocale, text));
    if (cached) {
      translations[text] = cached;
    } else {
      missing.push(text);
    }
  }

  const cachedCount = uniqueTexts.length - missing.length;
  let generatedCount = 0;

  if (missing.length > 0) {
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    const groqKey = process.env.GROQ_API_KEY?.trim();
    let results: string[] | null = null;

    if (geminiKey) {
      try {
        results = await translateBatchWithGemini(targetLocale, missing, geminiKey);
      } catch (err) {
        console.warn('[translate] Gemini translation fallback:', err instanceof Error ? err.message : err);
      }
    }
    if (!results && groqKey) {
      try {
        results = await translateBatchWithGroq(targetLocale, missing, groqKey);
      } catch (err) {
        console.warn('[translate] Groq translation fallback:', err instanceof Error ? err.message : err);
      }
    }

    if (results) {
      for (let i = 0; i < missing.length; i += 1) {
        const src = missing[i];
        const out = (results[i] ?? '').trim() || src;
        translations[src] = out;
        setCacheEntry(targetLocale, src, out);
        generatedCount += 1;
      }
    }
  }

  res.json({
    translations,
    cachedCount,
    generatedCount,
  });
});

export default translateRouter;

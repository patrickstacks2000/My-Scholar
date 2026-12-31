import { translateUiText, type SupportedLocale } from './i18n';

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'CODE',
  'PRE',
  'TEXTAREA',
  'SELECT',
  'OPTION',
  'SVG',
  'PATH',
]);

const REMOTE_CACHE_PREFIX = 'myscholar_i18n_remote_cache_v1_';
const MAX_LOCAL_CACHE_KEYS = 1500;
const BATCH_DEBOUNCE_MS = 120;
const MAX_BATCH_SIZE = 40;

const originalTextMap = new WeakMap<Text, string>();
const lastAppliedTextMap = new WeakMap<Text, string>();

const originalAttrMap = new WeakMap<
  Element,
  { placeholder?: string; title?: string; ariaLabel?: string }
>();
const lastAppliedAttrMap = new WeakMap<
  Element,
  { placeholder?: string; title?: string; ariaLabel?: string }
>();

const remoteCacheByLocale = new Map<string, Map<string, string>>();
const pendingByLocale = new Map<string, Set<string>>();
const inFlightByLocale = new Map<string, Set<string>>();
const attemptedByLocale = new Map<string, Set<string>>();
const debounceTimers = new Map<string, number>();

function getLocaleMap(store: Map<string, Map<string, string>>, locale: string): Map<string, string> {
  let map = store.get(locale);
  if (!map) {
    map = new Map();
    if (store === remoteCacheByLocale) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          const raw = window.localStorage.getItem(`${REMOTE_CACHE_PREFIX}${locale}`);
          if (raw) {
            const parsed = JSON.parse(raw) as Record<string, string>;
            if (parsed && typeof parsed === 'object') {
              for (const [k, v] of Object.entries(parsed)) {
                if (typeof v === 'string' && v.trim()) {
                  map.set(k, v);
                }
              }
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
    }
    store.set(locale, map);
  }
  return map;
}

function getLocaleSet(store: Map<string, Set<string>>, locale: string): Set<string> {
  let set = store.get(locale);
  if (!set) {
    set = new Set();
    store.set(locale, set);
  }
  return set;
}

function persistRemoteCache(locale: string): void {
  const map = remoteCacheByLocale.get(locale);
  if (!map) return;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const entries = Array.from(map.entries()).slice(-MAX_LOCAL_CACHE_KEYS);
      window.localStorage.setItem(
        `${REMOTE_CACHE_PREFIX}${locale}`,
        JSON.stringify(Object.fromEntries(entries))
      );
    }
  } catch {
    // Ignore quota/storage errors
  }
}

export function isTranslatableUiString(raw: string): boolean {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length < 2 || clean.length > 360) return false;
  if (!/[A-Za-z]{2,}/.test(clean)) return false;
  // Skip emails, URLs, and handles
  if (/^https?:\/\//i.test(clean) || /^www\./i.test(clean)) return false;
  if (/@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(clean)) return false;
  // Skip UUIDs
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) return false;
  // Skip pure course codes (e.g. "CS101", "MAT 201", "BIO-1102")
  if (/^[A-Z]{2,5}[\s-]?\d{3,4}[A-Z]?$/.test(clean)) return false;
  // Skip pure dates / times / numbers / currency tags like "ZMW 30/mo"
  if (/^[\d\s.,/:;%+\-–—()[\]$€£·]+$/.test(clean)) return false;
  // Skip file names ending in common extensions
  if (/^[^\s]+\.(pdf|docx?|pptx?|xlsx?|csv|txt|md|png|jpe?g|webp|mp4|zip)$/i.test(clean)) {
    return false;
  }
  return true;
}

function shouldSkipElement(el: Element | null): boolean {
  let curr: Element | null = el;
  while (curr) {
    if (SKIP_TAGS.has(curr.tagName)) return true;
    if (curr.hasAttribute('data-no-translate')) return true;
    if ((curr as HTMLElement).isContentEditable) return true;
    curr = curr.parentElement;
  }
  return false;
}

function resolveWithCache(locale: SupportedLocale, rawText: string): {
  value: string;
  matched: boolean;
  normalizedCore: string;
} {
  if (locale === 'en') {
    return { value: rawText, matched: true, normalizedCore: '' };
  }
  const matchWs = rawText.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!matchWs) return { value: rawText, matched: true, normalizedCore: '' };
  const [, leading, core, trailing] = matchWs;
  if (!core) return { value: rawText, matched: true, normalizedCore: '' };

  const normalizedCore = core.replace(/\s+/g, ' ').trim();

  // Layer 1: Instant curated dictionary & dynamic templates
  const dictVal = translateUiText(locale, rawText);
  if (dictVal !== rawText) {
    return { value: dictVal, matched: true, normalizedCore };
  }

  // Layer 2: Persistent remote translation cache
  const cache = getLocaleMap(remoteCacheByLocale, locale);
  const cached = cache.get(normalizedCore);
  if (cached) {
    return { value: `${leading}${cached}${trailing}`, matched: true, normalizedCore };
  }

  return { value: rawText, matched: false, normalizedCore };
}

function queueRemoteTranslation(
  locale: SupportedLocale,
  normalizedCore: string,
  onBatchComplete?: (completedLocale: SupportedLocale) => void
): void {
  if (locale === 'en') return;
  if (!isTranslatableUiString(normalizedCore)) return;

  const cache = getLocaleMap(remoteCacheByLocale, locale);
  if (cache.has(normalizedCore)) return;

  const inFlight = getLocaleSet(inFlightByLocale, locale);
  const attempted = getLocaleSet(attemptedByLocale, locale);
  if (inFlight.has(normalizedCore) || attempted.has(normalizedCore)) return;

  const pending = getLocaleSet(pendingByLocale, locale);
  pending.add(normalizedCore);

  if (typeof window === 'undefined' || debounceTimers.has(locale)) return;

  const timer = window.setTimeout(() => {
    debounceTimers.delete(locale);
    void flushRemoteTranslations(locale, onBatchComplete);
  }, BATCH_DEBOUNCE_MS);
  debounceTimers.set(locale, timer);
}

async function flushRemoteTranslations(
  locale: SupportedLocale,
  onBatchComplete?: (completedLocale: SupportedLocale) => void
): Promise<void> {
  if (locale === 'en') return;
  const pending = getLocaleSet(pendingByLocale, locale);
  if (pending.size === 0) return;

  const batch = Array.from(pending).slice(0, MAX_BATCH_SIZE);
  batch.forEach((item) => pending.delete(item));

  const inFlight = getLocaleSet(inFlightByLocale, locale);
  const attempted = getLocaleSet(attemptedByLocale, locale);
  batch.forEach((item) => inFlight.add(item));

  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetLocale: locale, texts: batch }),
    });

    if (res.ok) {
      const data = (await res.json()) as { translations?: Record<string, string> };
      const map = data.translations ?? {};
      const cache = getLocaleMap(remoteCacheByLocale, locale);
      let updatedCount = 0;

      for (const src of batch) {
        const translated = typeof map[src] === 'string' ? map[src].trim() : '';
        if (translated) {
          cache.set(src, translated);
          updatedCount += 1;
        }
        attempted.add(src);
      }

      if (updatedCount > 0) {
        persistRemoteCache(locale);
        onBatchComplete?.(locale);
      }
    } else {
      batch.forEach((item) => attempted.add(item));
    }
  } catch {
    batch.forEach((item) => attempted.add(item));
  } finally {
    batch.forEach((item) => inFlight.delete(item));
    // If more strings remain queued, schedule the next batch right away
    if (pending.size > 0 && typeof window !== 'undefined' && !debounceTimers.has(locale)) {
      const timer = window.setTimeout(() => {
        debounceTimers.delete(locale);
        void flushRemoteTranslations(locale, onBatchComplete);
      }, 60);
      debounceTimers.set(locale, timer);
    }
  }
}

function translateTextNode(
  node: Text,
  locale: SupportedLocale,
  onBatchComplete?: (completedLocale: SupportedLocale) => void
): void {
  const parent = node.parentElement;
  if (!parent || shouldSkipElement(parent)) return;

  const currentVal = node.nodeValue;
  if (currentVal === null || !currentVal.trim()) return;

  const lastApplied = lastAppliedTextMap.get(node);
  let sourceText: string;

  if (lastApplied !== undefined && currentVal === lastApplied) {
    sourceText = originalTextMap.get(node) ?? currentVal;
  } else {
    sourceText = currentVal;
    originalTextMap.set(node, currentVal);
  }

  const resolved = resolveWithCache(locale, sourceText);
  if (node.nodeValue !== resolved.value) {
    node.nodeValue = resolved.value;
  }
  lastAppliedTextMap.set(node, resolved.value);

  if (!resolved.matched && locale !== 'en') {
    queueRemoteTranslation(locale, resolved.normalizedCore, onBatchComplete);
  }
}

function translateElementAttrs(
  el: Element,
  locale: SupportedLocale,
  onBatchComplete?: (completedLocale: SupportedLocale) => void
): void {
  if (el.hasAttribute('data-no-translate')) return;
  const tag = el.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CODE' || tag === 'PRE') return;
  if (el.closest('[data-no-translate]')) return;

  const orig = originalAttrMap.get(el) ?? {};
  const last = lastAppliedAttrMap.get(el) ?? {};

  const applyAttr = (
    attrName: 'placeholder' | 'title' | 'aria-label',
    key: 'placeholder' | 'title' | 'ariaLabel'
  ) => {
    const cur = el.getAttribute(attrName);
    if (cur === null || !cur.trim()) return;
    let source: string;
    if (last[key] !== undefined && cur === last[key]) {
      source = orig[key] ?? cur;
    } else {
      source = cur;
      orig[key] = cur;
    }
    const resolved = resolveWithCache(locale, source);
    if (cur !== resolved.value) {
      el.setAttribute(attrName, resolved.value);
    }
    last[key] = resolved.value;

    if (!resolved.matched && locale !== 'en') {
      queueRemoteTranslation(locale, resolved.normalizedCore, onBatchComplete);
    }
  };

  applyAttr('placeholder', 'placeholder');
  applyAttr('title', 'title');
  applyAttr('aria-label', 'ariaLabel');

  originalAttrMap.set(el, orig);
  lastAppliedAttrMap.set(el, last);
}

export function translateDocumentTree(
  root: ParentNode,
  locale: SupportedLocale,
  onBatchComplete?: (completedLocale: SupportedLocale) => void
): void {
  if (typeof document === 'undefined' || !root) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    translateTextNode(node as Text, locale, onBatchComplete);
    node = walker.nextNode();
  }

  if (root instanceof Element) {
    translateElementAttrs(root, locale, onBatchComplete);
  }
  const attrEls = root.querySelectorAll('[placeholder], [title], [aria-label]');
  attrEls.forEach((el) => translateElementAttrs(el, locale, onBatchComplete));
}

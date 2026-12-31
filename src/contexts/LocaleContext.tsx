import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyDocumentLocale,
  normalizeLocale,
  persistStoredLocale,
  readStoredLocale,
  translate,
  type SupportedLocale,
  type TranslationKey,
} from '../utils/i18n';
import { translateDocumentTree } from '../utils/domTranslator';
import { updateProfilePreferredLocale } from '../lib/researchApi';

interface LocaleContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => Promise<void>;
  t: (key: TranslationKey, fallback?: string) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

interface LocaleProviderProps {
  userId?: string | null;
  profileLocale?: string | null;
  onLocaleSynced?: (locale: SupportedLocale) => void;
  children: React.ReactNode;
}

export function LocaleProvider({
  userId,
  profileLocale,
  onLocaleSynced,
  children,
}: LocaleProviderProps) {
  const [locale, setLocaleState] = useState<SupportedLocale>(() => {
    if (profileLocale && profileLocale.trim()) {
      return normalizeLocale(profileLocale);
    }
    return readStoredLocale();
  });

  const applyingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const activeLocaleRef = useRef<SupportedLocale>(locale);
  activeLocaleRef.current = locale;

  useEffect(() => {
    if (profileLocale && profileLocale.trim()) {
      const normalized = normalizeLocale(profileLocale);
      setLocaleState(normalized);
      persistStoredLocale(normalized);
      applyDocumentLocale(normalized);
    }
  }, [profileLocale]);

  useEffect(() => {
    applyDocumentLocale(locale);
    if (typeof document === 'undefined' || !document.body) return;

    const handleBatchComplete = (completedLocale: SupportedLocale) => {
      if (activeLocaleRef.current !== completedLocale) return;
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        runTranslate();
      });
    };

    const runTranslate = () => {
      if (applyingRef.current) return;
      applyingRef.current = true;
      try {
        translateDocumentTree(document.body, locale, handleBatchComplete);
      } finally {
        applyingRef.current = false;
      }
    };

    runTranslate();

    const observer = new MutationObserver(() => {
      if (applyingRef.current) return;
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        runTranslate();
      });
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    return () => {
      observer.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [locale]);

  const setLocale = useCallback(
    async (next: SupportedLocale) => {
      const normalized = normalizeLocale(next);
      setLocaleState(normalized);
      persistStoredLocale(normalized);
      applyDocumentLocale(normalized);
      if (userId) {
        const ok = await updateProfilePreferredLocale(userId, normalized);
        if (ok && onLocaleSynced) {
          onLocaleSynced(normalized);
        }
      }
    },
    [userId, onLocaleSynced]
  );

  const t = useCallback(
    (key: TranslationKey, fallback?: string) => translate(locale, key, fallback),
    [locale]
  );

  const value = useMemo<LocaleContextValue>(
    () => ({ locale, setLocale, t }),
    [locale, setLocale, t]
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (ctx) return ctx;
  return {
    locale: 'en',
    setLocale: async (next: SupportedLocale) => {
      const normalized = normalizeLocale(next);
      persistStoredLocale(normalized);
      applyDocumentLocale(normalized);
    },
    t: (key: TranslationKey, fallback?: string) => translate('en', key, fallback),
  };
}

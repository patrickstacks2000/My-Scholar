import React from 'react';
import { ChevronDown, Globe } from 'lucide-react';
import { SUPPORTED_LOCALES, type SupportedLocale } from '../utils/i18n';
import { useLocale } from '../contexts/LocaleContext';

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useLocale();
  const activeOption =
    SUPPORTED_LOCALES.find((opt) => opt.code === locale) ?? SUPPORTED_LOCALES[0];

  return (
    <div
      data-no-translate="true"
      className="relative inline-flex items-center shrink-0 min-h-[38px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors focus-within:ring-2 focus-within:ring-[#1E3A5F]"
      title={`${t('header.language')}: ${activeOption.nativeLabel}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-slate-800 whitespace-nowrap"
      >
        <Globe className="h-3.5 w-3.5 text-[#1E3A5F] shrink-0" />
        <span>{activeOption.shortLabel}</span>
        <ChevronDown className="h-3 w-3 text-slate-400 shrink-0" />
      </div>
      <select
        aria-label={t('header.language')}
        data-testid="language-switcher"
        value={locale}
        onChange={(e) => {
          void setLocale(e.target.value as SupportedLocale);
        }}
        className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
      >
        {SUPPORTED_LOCALES.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.shortLabel} · {opt.nativeLabel}
          </option>
        ))}
      </select>
    </div>
  );
}

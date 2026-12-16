import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Globe,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { searchWithGoogleGrounding, type GoogleSearchResponse } from '../lib/supabase';
import type { GoogleSearchHubContext } from '../utils/grounding';

interface GoogleSearchPanelProps {
  context: Extract<GoogleSearchHubContext, 'file_hub' | 'video_hub'>;
  initialQuery?: string;
  onClose?: () => void;
}

function getHostnameLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

export function GoogleSearchPanel({
  context,
  initialQuery = '',
  onClose,
}: GoogleSearchPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [courseCode, setCourseCode] = useState('');
  const [searching, setSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<GoogleSearchResponse | null>(null);

  useEffect(() => {
    if (initialQuery && !query) {
      setQuery(initialQuery);
    }
  }, [initialQuery]);

  const isVideoHub = context === 'video_hub';
  const heading = isVideoHub
    ? 'Google Search · Lecture Videos & Walkthroughs'
    : 'Google Search · Academic References & Study Guides';
  const description = isVideoHub
    ? 'Search the live web for university lecture recordings, YouTube walkthroughs, and concept tutorials using Google Search grounding.'
    : 'Search the live web for open textbooks, lecture handouts, syllabus summaries, and scholarly references using Google Search grounding.';

  const suggestedQueries = isVideoHub
    ? [
        'IS-LM model macroeconomics university lecture',
        'Eigenvalues and eigenvectors worked examples video',
        'Contract law offer and acceptance lecture',
      ]
    : [
        'Keynesian multiplier lecture notes PDF',
        'Zambian company law fiduciary duties summary',
        'Hypothesis testing z-test vs t-test study guide',
      ];

  const runSearch = async (overrideQuery?: string) => {
    const trimmedQuery = (overrideQuery ?? query).trim();
    if (!trimmedQuery || searching) return;

    if (overrideQuery) {
      setQuery(overrideQuery);
    }

    setSearching(true);
    setErrorMessage(null);

    try {
      const response = await searchWithGoogleGrounding({
        query: trimmedQuery,
        context,
        courseCode: courseCode.trim() || undefined,
      });
      setResult(response);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to complete Google Search right now.'
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch();
  };

  return (
    <section
      aria-label={heading}
      data-testid={`google-search-panel-${context}`}
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[#1E3A5F]">
            <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
              {heading}
            </h2>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-slate-600">{description}</p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Search panel"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-7 relative">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label={
              isVideoHub
                ? 'Search Google for lecture videos and tutorials'
                : 'Search Google for study materials and references'
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isVideoHub
                ? 'e.g. Econometrics OLS assumptions lecture video…'
                : 'e.g. Monetary policy transmission mechanism notes…'
            }
            className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
        </div>

        <div className="sm:col-span-3">
          <input
            type="text"
            aria-label="Optional course code filter"
            value={courseCode}
            onChange={(e) => setCourseCode(e.target.value)}
            placeholder="Course (optional, e.g. EC201)"
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
        </div>

        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={searching || !query.trim()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {searching ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Searching…</span>
              </>
            ) : (
              <>
                <Globe className="h-4 w-4" aria-hidden="true" />
                <span>Search</span>
              </>
            )}
          </button>
        </div>
      </form>

      {!result && !searching && !errorMessage && (
        <div className="space-y-2 pt-1">
          <p className="text-xs font-medium text-slate-500">Quick Academic Web Searches</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {suggestedQueries.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => runSearch(example)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs text-slate-700 hover:border-[#1E3A5F] hover:bg-white hover:text-slate-900 transition-colors"
              >
                {example}
              </button>
            ))}
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={searching || !query.trim()}
              onClick={() => runSearch()}
              className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-4 pt-2 border-t border-slate-200">
          <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span className="font-semibold text-slate-800">Grounded Web Summary</span>
              {result.searchQueries.length > 0 && (
                <span className="truncate max-w-full">
                  Web queries: {result.searchQueries.join(' · ')}
                </span>
              )}
            </div>
            <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
              {result.answer}
            </div>
          </div>

          {result.sources.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-600">
                Verified Web Sources ({result.sources.length})
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {result.sources.map((src) => (
                  <a
                    key={src.url}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-3 hover:border-[#1E3A5F] hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-medium text-slate-900 line-clamp-1">
                        {src.title}
                      </p>
                      <p className="mt-0.5 text-[11px] font-mono text-slate-500 truncate">
                        {getHostnameLabel(src.url)}
                      </p>
                    </div>
                    <ExternalLink
                      className="h-4 w-4 text-[#1E3A5F] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  </a>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              No external web source URLs were returned for this query. Try adding specific course topics or keywords.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

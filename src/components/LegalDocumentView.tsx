import React, { useEffect } from 'react';
import { ArrowLeft, ExternalLink, Mail, MapPin, Phone, X } from 'lucide-react';
import {
  LEGAL_DOCUMENTS,
  OPERATOR_DETAILS,
  getLegalDocument,
  type LegalDocId,
} from '../utils/legalDocs';
import { BrandLogo } from './BrandLogo';
import { LegalFooterBar } from './LegalFooterBar';

function LegalDocumentArticle({ docId }: { docId: LegalDocId }) {
  const doc = getLegalDocument(docId);

  return (
    <article className="space-y-6 text-slate-800 max-w-3xl">
      <header className="border-b border-slate-200 pb-5 space-y-3">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 [text-wrap:balance]">
          {doc.title}
        </h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm text-slate-600">
          <span>
            <strong className="font-semibold text-slate-800">Effective Date:</strong>{' '}
            {doc.effectiveDate}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="font-semibold text-slate-800">Operator:</strong>{' '}
            {OPERATOR_DETAILS.platformName} ({OPERATOR_DETAILS.representative})
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>{OPERATOR_DETAILS.location}</span>
          </span>
          <a
            href={`mailto:${OPERATOR_DETAILS.supportEmail}`}
            className="inline-flex items-center gap-1.5 text-[#1E3A5F] font-medium hover:underline"
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{OPERATOR_DETAILS.supportEmail}</span>
          </a>
          <a
            href={`tel:${OPERATOR_DETAILS.phone}`}
            className="inline-flex items-center gap-1.5 text-[#1E3A5F] hover:underline font-mono tabular-nums"
          >
            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{OPERATOR_DETAILS.phone}</span>
          </a>
          <a
            href={`mailto:${OPERATOR_DETAILS.supportEmail}?subject=${encodeURIComponent(
              'Account & Personal Data Deletion Request'
            )}`}
            className="inline-flex items-center gap-1.5 text-red-700 hover:underline font-medium"
          >
            <span>Request Account &amp; Data Deletion</span>
          </a>
        </div>
      </header>

      <div className="space-y-6">
        {doc.sections.map((section) => (
          <section key={section.heading} className="space-y-2.5">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {section.heading}
            </h2>
            {section.paragraphs?.map((para, idx) => (
              <p key={idx} className="text-sm sm:text-[15px] leading-relaxed text-slate-700">
                {para}
              </p>
            ))}
            {section.bullets && section.bullets.length > 0 && (
              <ul className="list-disc pl-5 space-y-1.5 text-sm sm:text-[15px] leading-relaxed text-slate-700">
                {section.bullets.map((bullet, idx) => (
                  <li key={idx}>
                    {bullet.label ? (
                      <>
                        <strong className="font-semibold text-slate-900">
                          {bullet.label}:{' '}
                        </strong>
                        <span>{bullet.text}</span>
                      </>
                    ) : (
                      <span>{bullet.text}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </article>
  );
}

interface LegalDocumentPageProps {
  docId: LegalDocId;
  onSelectDoc: (docId: LegalDocId) => void;
  onBackToApp: () => void;
}

export function LegalDocumentPage({
  docId,
  onSelectDoc,
  onBackToApp,
}: LegalDocumentPageProps) {
  return (
    <div className="min-h-screen bg-[#F8F9FB] flex flex-col">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-5 sm:px-8 py-3.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackToApp}
            className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] rounded-lg"
          >
            <BrandLogo size="sm" subtitle="Legal & Policy Center" />
          </button>

          <button
            type="button"
            onClick={onBackToApp}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to My Scholar</span>
          </button>
        </div>
      </header>

      <main className="flex-1 px-5 sm:px-8 py-8">
        <div className="max-w-5xl mx-auto space-y-6">
          <nav
            aria-label="Legal documents"
            className="flex flex-wrap gap-1.5 p-1 bg-slate-200/75 rounded-xl w-fit"
          >
            {LEGAL_DOCUMENTS.map((doc) => {
              const active = doc.id === docId;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => onSelectDoc(doc.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {doc.shortLabel}
                </button>
              );
            })}
          </nav>

          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-10">
            <LegalDocumentArticle docId={docId} />
          </div>
        </div>
      </main>

      <LegalFooterBar onOpenLegal={onSelectDoc} />
    </div>
  );
}

interface LegalDocumentModalProps {
  docId: LegalDocId | null;
  onSelectDoc: (docId: LegalDocId) => void;
  onOpenStandaloneRoute?: (docId: LegalDocId) => void;
  onClose: () => void;
}

export function LegalDocumentModal({
  docId,
  onSelectDoc,
  onOpenStandaloneRoute,
  onClose,
}: LegalDocumentModalProps) {
  useEffect(() => {
    if (!docId) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [docId, onClose]);

  if (!docId) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="My Scholar Legal Policy"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/65 overflow-y-auto"
    >
      <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl overflow-hidden my-auto max-h-[90vh] flex flex-col">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <BrandLogo size="sm" subtitle="Legal & Compliance" />
          <div className="flex items-center gap-2 shrink-0">
            {onOpenStandaloneRoute && (
              <button
                type="button"
                onClick={() => onOpenStandaloneRoute(docId)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <span>Open Full Page</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close policy dialog"
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="px-5 sm:px-6 py-2.5 border-b border-slate-100 bg-slate-50/70 flex flex-wrap gap-1.5 shrink-0">
          {LEGAL_DOCUMENTS.map((doc) => {
            const active = doc.id === docId;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => onSelectDoc(doc.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1E3A5F] text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                {doc.shortLabel}
              </button>
            );
          })}
        </div>

        <div className="p-5 sm:p-8 overflow-y-auto">
          <LegalDocumentArticle docId={docId} />
        </div>

        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

import React from 'react';
import { LEGAL_DOCUMENTS, OPERATOR_DETAILS, type LegalDocId } from '../utils/legalDocs';

interface LegalFooterBarProps {
  onOpenLegal: (docId: LegalDocId) => void;
  compact?: boolean;
}

export function LegalFooterBar({ onOpenLegal, compact = false }: LegalFooterBarProps) {
  return (
    <footer
      aria-label="Legal and support links"
      className={`border-t border-slate-200 bg-white/80 text-xs text-slate-600 ${
        compact ? 'px-4 py-3' : 'px-5 sm:px-8 py-4'
      }`}
    >
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {LEGAL_DOCUMENTS.map((doc, idx) => (
            <React.Fragment key={doc.id}>
              {idx > 0 && (
                <span aria-hidden="true" className="text-slate-400">
                  •
                </span>
              )}
              <button
                type="button"
                onClick={() => onOpenLegal(doc.id)}
                className="font-medium text-slate-700 hover:text-[#1E3A5F] hover:underline underline-offset-4 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] rounded"
              >
                {doc.shortLabel}
              </button>
            </React.Fragment>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
          <span className="font-medium text-slate-700">Support:</span>
          <a
            href={`mailto:${OPERATOR_DETAILS.email}`}
            className="hover:text-[#1E3A5F] hover:underline underline-offset-4 break-all sm:break-normal"
          >
            {OPERATOR_DETAILS.email}
          </a>
          <span aria-hidden="true" className="text-slate-400">
            |
          </span>
          <a
            href={`tel:${OPERATOR_DETAILS.phone}`}
            className="font-mono tabular-nums hover:text-[#1E3A5F] hover:underline underline-offset-4 whitespace-nowrap"
          >
            {OPERATOR_DETAILS.phone}
          </a>
        </div>
      </div>
    </footer>
  );
}

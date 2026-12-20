import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  FlaskConical,
  HelpCircle,
  Square,
  Table2,
} from 'lucide-react';
import type { ShortCourseSlide } from '../utils/shortCourses';

interface SlideStructuredBlocksProps {
  slide: ShortCourseSlide;
}

export function SlideStructuredBlocks({ slide }: SlideStructuredBlocksProps) {
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [showSelfCheck, setShowSelfCheck] = useState(false);
  const [showRubric, setShowRubric] = useState(false);

  useEffect(() => {
    setCheckedItems({});
    setShowSelfCheck(false);
    setShowRubric(false);
  }, [slide.id]);

  const toggleItem = (idx: number) => {
    setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const hasAny =
    Boolean(slide.commonPitfalls && slide.commonPitfalls.length > 0) ||
    Boolean(slide.workedExample) ||
    Boolean(slide.comparisonTable && slide.comparisonTable.rows.length > 0) ||
    Boolean(slide.checklist && slide.checklist.length > 0) ||
    Boolean(slide.practicePrompt);

  if (!hasAny) return null;

  return (
    <div className="space-y-5">
      {slide.workedExample && (
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#1E3A5F] bg-blue-50/45 p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#1E3A5F]">
            <FlaskConical className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Step-by-Step Worked Example · {slide.workedExample.title || 'Case Study'}</span>
          </div>
          {slide.workedExample.problem && (
            <p className="text-sm sm:text-[15px] text-slate-900 font-medium leading-relaxed">
              {slide.workedExample.problem}
            </p>
          )}
          {slide.workedExample.steps.length > 0 && (
            <ol className="space-y-2 text-sm text-slate-700 list-decimal pl-5">
              {slide.workedExample.steps.map((step, idx) => (
                <li key={idx} className="leading-relaxed">
                  {step}
                </li>
              ))}
            </ol>
          )}
          {slide.workedExample.solution && (
            <div className="rounded-lg border border-blue-200/80 bg-white px-4 py-3 text-sm text-[#1E3A5F]">
              <span className="font-semibold">Solution / Check: </span>
              <span>{slide.workedExample.solution}</span>
            </div>
          )}
        </div>
      )}

      {slide.comparisonTable && slide.comparisonTable.rows.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50/80">
            <Table2 className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              {slide.comparisonTable.caption || 'Comparison & Reference Table'}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm border-collapse">
              <thead>
                <tr className="bg-[#1E3A5F] text-white">
                  {slide.comparisonTable.headers.map((header, hIdx) => (
                    <th key={hIdx} className="px-4 py-2.5 font-semibold whitespace-nowrap">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {slide.comparisonTable.rows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className={`border-t border-slate-200 ${
                      rIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'
                    }`}
                  >
                    {slide.comparisonTable!.headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-4 py-2.5 text-slate-700 align-top">
                        {row[cIdx] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {slide.commonPitfalls && slide.commonPitfalls.length > 0 && (
        <div className="rounded-xl border border-amber-200 border-l-4 border-l-amber-500 bg-amber-50/55 p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span>Common Pitfalls &amp; Watch-Outs</span>
          </div>
          <ul className="space-y-1.5 text-sm text-amber-950 list-disc pl-5 leading-relaxed">
            {slide.commonPitfalls.map((pitfall, idx) => (
              <li key={idx}>{pitfall}</li>
            ))}
          </ul>
        </div>
      )}

      {slide.checklist && slide.checklist.length > 0 && (
        <div className="rounded-xl border border-emerald-200 border-l-4 border-l-[#059669] bg-emerald-50/45 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-emerald-900">
              <ClipboardCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Verification Checklist</span>
            </span>
            <span className="text-[11px] font-mono text-emerald-800 tabular-nums">
              {Object.values(checkedItems).filter(Boolean).length}/{slide.checklist.length} checked
            </span>
          </div>
          <ul className="space-y-2">
            {slide.checklist.map((item, idx) => {
              const checked = Boolean(checkedItems[idx]);
              return (
                <li key={idx}>
                  <button
                    type="button"
                    onClick={() => toggleItem(idx)}
                    className={`w-full flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left text-xs sm:text-sm transition-colors ${
                      checked
                        ? 'border-emerald-300 bg-emerald-100/70 text-emerald-950'
                        : 'border-emerald-200/80 bg-white text-slate-800 hover:bg-emerald-50'
                    }`}
                  >
                    {checked ? (
                      <CheckSquare className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <Square className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <span className={checked ? 'line-through opacity-80' : ''}>{item}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {slide.practicePrompt && (
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-emerald-600 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setShowSelfCheck((prev) => !prev)}
            aria-expanded={showSelfCheck}
            className="w-full flex items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-slate-50 transition-colors"
          >
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-800">
              <HelpCircle className="h-4 w-4 text-[#059669] shrink-0" aria-hidden="true" />
              <span>Self-Check Question &amp; Reflection Prompt</span>
            </span>
            {showSelfCheck ? (
              <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
            )}
          </button>

          {showSelfCheck && (
            <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-3 bg-slate-50/40">
              <p className="text-sm sm:text-[15px] font-medium text-slate-900 leading-relaxed">
                {slide.practicePrompt.prompt}
              </p>
              {slide.practicePrompt.hint && (
                <p className="text-xs sm:text-sm text-slate-600 italic leading-relaxed">
                  Hint: {slide.practicePrompt.hint}
                </p>
              )}
              {slide.practicePrompt.rubric && (
                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowRubric((prev) => !prev)}
                    aria-expanded={showRubric}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <span>Reveal Self-Check Rubric</span>
                    {showRubric ? (
                      <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    )}
                  </button>
                  {showRubric && (
                    <div className="px-4 pb-3.5 pt-2 text-xs sm:text-sm text-slate-700 border-t border-slate-100 leading-relaxed">
                      {slide.practicePrompt.rubric}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

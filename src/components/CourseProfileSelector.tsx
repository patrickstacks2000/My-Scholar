import React, { useState } from 'react';
import { BookMarked, Plus, X } from 'lucide-react';
import { normalizeCourseEntries, type ProfileCourseEntry } from '../utils/academic';

const SUGGESTED_COURSE_PRESETS: ProfileCourseEntry[] = [
  { code: 'FIN-101', title: 'Excel Foundations & Formulas' },
  { code: 'COM-102', title: 'Business Writing & Executive Briefs' },
  { code: 'AI-103', title: 'Applied Prompt Engineering' },
  { code: 'DAT-104', title: 'Intro to SQL & Relational Queries' },
  { code: 'ACC-105', title: 'Basic Bookkeeping & Ledgers' },
  { code: 'DAT-201', title: 'Power BI / Visual Reporting' },
  { code: 'OPS-202', title: 'Project Scope, Budgets & Risk' },
  { code: 'MKT-204', title: 'Digital Funnels & ROI Analytics' },
  { code: 'RES-205', title: 'SPSS & STATA Data Cleaning' },
  { code: 'DAT-206', title: 'Python for Data & CSV Automation' },
  { code: 'FIN-301', title: '3-Statement Financial Modeling' },
  { code: 'POL-302', title: 'M&E Logframes & Donor Reporting' },
  { code: 'HLT-303', title: 'Health Claims, Tariffs & Denials' },
  { code: 'AGR-304', title: 'Agribusiness Unit Economics' },
  { code: 'SYS-601', title: 'Digital Literacy & Research Systems' },
];

interface CourseProfileSelectorProps {
  mode: 'student' | 'lecturer';
  courses: ProfileCourseEntry[];
  onChange: (next: ProfileCourseEntry[]) => void;
  compact?: boolean;
  idPrefix?: string;
}

export function CourseProfileSelector({
  mode,
  courses,
  onChange,
  compact = false,
  idPrefix = 'course-profile',
}: CourseProfileSelectorProps) {
  const [customCode, setCustomCode] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);

  const normalized = normalizeCourseEntries(courses);
  const selectedCodeSet = new Set(normalized.map((c) => c.code.toUpperCase()));

  const handleTogglePreset = (preset: ProfileCourseEntry) => {
    setInlineError(null);
    const code = preset.code.toUpperCase();
    if (selectedCodeSet.has(code)) {
      onChange(normalized.filter((c) => c.code.toUpperCase() !== code));
    } else {
      onChange([...normalized, preset]);
    }
  };

  const handleAddCustom = () => {
    const cleanCode = customCode.trim().toUpperCase().replace(/\s+/g, '');
    const cleanTitle = customTitle.trim();
    if (!cleanCode || cleanCode.length < 2) {
      setInlineError('Enter a valid course code (e.g. EC201 or FIN-101).');
      return;
    }
    setInlineError(null);
    const next = normalizeCourseEntries([
      ...normalized.filter((c) => c.code.toUpperCase() !== cleanCode),
      { code: cleanCode, title: cleanTitle || cleanCode },
    ]);
    onChange(next);
    setCustomCode('');
    setCustomTitle('');
  };

  const handleRemove = (codeToRemove: string) => {
    onChange(normalized.filter((c) => c.code.toUpperCase() !== codeToRemove.toUpperCase()));
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleAddCustom();
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-medium text-slate-900">
            <BookMarked className="h-4 w-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
            <span>
              {mode === 'lecturer'
                ? 'Courses Taught (Optional)'
                : 'Enrolled Courses (Optional)'}
            </span>
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            {mode === 'lecturer'
              ? 'Select or add courses you teach to tailor File Hub, Video Hub, Exam Folder, and Short Courses.'
              : 'Pick or add your courses to see personalized filter shortcuts across hubs and Kuzipa AI.'}
          </p>
        </div>
        {normalized.length > 0 && (
          <span className="shrink-0 rounded-md bg-white border border-slate-200 px-2 py-0.5 text-xs font-mono font-medium text-slate-700 tabular-nums">
            {normalized.length} saved
          </span>
        )}
      </div>

      {normalized.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Selected courses">
          {normalized.map((course) => (
            <span
              key={course.code}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#1E3A5F]/25 bg-white px-2.5 py-1 text-xs text-slate-800"
            >
              <span className="font-mono font-semibold text-[#1E3A5F]">{course.code}</span>
              {course.title && course.title !== course.code && (
                <span className="text-slate-600 max-w-[180px] truncate">{course.title}</span>
              )}
              <button
                type="button"
                onClick={() => handleRemove(course.code)}
                aria-label={`Remove ${course.code}`}
                className="ml-0.5 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-red-600"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-12' : 'sm:grid-cols-12'} gap-2`}>
        <div className="sm:col-span-4">
          <label htmlFor={`${idPrefix}-code`} className="sr-only">
            Course Code
          </label>
          <input
            id={`${idPrefix}-code`}
            type="text"
            value={customCode}
            onChange={(e) => setCustomCode(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Code (e.g. EC201)"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
        </div>
        <div className="sm:col-span-5">
          <label htmlFor={`${idPrefix}-title`} className="sr-only">
            Course Title (Optional)
          </label>
          <input
            id={`${idPrefix}-title`}
            type="text"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Title (optional, e.g. Microeconomics)"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
        </div>
        <div className="sm:col-span-3">
          <button
            type="button"
            onClick={handleAddCustom}
            className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-[#1E3A5F] bg-white px-3 py-2 text-xs sm:text-sm font-medium text-[#1E3A5F] hover:bg-[#1E3A5F] hover:text-white transition-colors whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Add Course</span>
          </button>
        </div>
      </div>

      {inlineError && (
        <p role="alert" className="text-xs text-red-700">
          {inlineError}
        </p>
      )}

      <div>
        <p className="text-[11px] font-medium text-slate-500 mb-1.5">Quick-add course tracks:</p>
        <div className="flex flex-wrap gap-1.5">
          {(compact ? SUGGESTED_COURSE_PRESETS.slice(0, 8) : SUGGESTED_COURSE_PRESETS).map(
            (preset) => {
              const active = selectedCodeSet.has(preset.code.toUpperCase());
              return (
                <button
                  key={preset.code}
                  type="button"
                  onClick={() => handleTogglePreset(preset)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-[#1E3A5F]'
                  }`}
                  title={preset.title}
                >
                  {preset.code}
                </button>
              );
            }
          )}
        </div>
      </div>
    </div>
  );
}

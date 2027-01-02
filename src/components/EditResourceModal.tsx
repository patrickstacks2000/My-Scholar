import React, { useEffect, useState } from 'react';
import { Loader2, Save, X } from 'lucide-react';
import type { Resource } from '../utils/academic';

interface CategoryOption {
  value: string;
  label: string;
}

interface EditResourceModalProps {
  resource: Resource | null;
  categories: CategoryOption[];
  saving: boolean;
  error: string | null;
  canSetPaid?: boolean;
  onClose: () => void;
  onSave: (payload: {
    title: string;
    course_code: string;
    category: string;
    academic_year: number | null;
    is_paid?: boolean;
    price_zmw?: number | null;
  }) => Promise<void>;
}

export function EditResourceModal({
  resource,
  categories,
  saving,
  error,
  canSetPaid = false,
  onClose,
  onSave,
}: EditResourceModalProps) {
  const [title, setTitle] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [category, setCategory] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [isPaid, setIsPaid] = useState(false);
  const [priceZmwInput, setPriceZmwInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!resource) return;
    setTitle(resource.title || '');
    setCourseCode(resource.course_code || '');
    setCategory(resource.category || categories[0]?.value || 'past_paper');
    setAcademicYear(resource.academic_year ? String(resource.academic_year) : '');
    setIsPaid(Boolean(resource.is_paid));
    setPriceZmwInput(
      resource.is_paid && Number(resource.price_zmw ?? 0) > 0
        ? String(Number(resource.price_zmw))
        : ''
    );
    setLocalError(null);
  }, [resource, categories]);

  useEffect(() => {
    if (!resource) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [resource, saving, onClose]);

  if (!resource) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (cleanTitle.length < 2) {
      setLocalError('Title must be at least 2 characters.');
      return;
    }
    let parsedYear: number | null = null;
    if (academicYear.trim()) {
      const n = Number(academicYear.trim());
      if (!Number.isInteger(n) || n < 1990 || n > 2035) {
        setLocalError('Enter a valid academic year (e.g. 2025) or leave blank.');
        return;
      }
      parsedYear = n;
    }
    let parsedPrice: number | null = null;
    if (canSetPaid && isPaid) {
      const n = Number(priceZmwInput.trim());
      if (!Number.isFinite(n) || n < 1 || n > 5000) {
        setLocalError('Enter a paid material unlock price between ZMW 1 and ZMW 5,000.');
        return;
      }
      parsedPrice = Math.round(n * 100) / 100;
    }
    setLocalError(null);
    await onSave({
      title: cleanTitle,
      course_code: courseCode.trim().toUpperCase(),
      category: category.trim(),
      academic_year: parsedYear,
      ...(canSetPaid
        ? {
            is_paid: isPaid,
            price_zmw: isPaid ? parsedPrice : 0,
          }
        : {}),
    });
  };

  const displayError = localError || error;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-resource-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
          <h2 id="edit-resource-modal-title" className="font-display text-base font-semibold text-slate-900">
            Edit {resource.hub_type === 'video' ? 'Video' : 'Study Material'}
          </h2>
          <button
            type="button"
            aria-label="Close edit modal"
            disabled={saving}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {displayError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
            >
              {displayError}
            </div>
          )}

          <div>
            <label htmlFor="edit-res-title" className="block text-xs font-medium text-slate-700 mb-1">
              Title
            </label>
            <input
              id="edit-res-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-res-code" className="block text-xs font-medium text-slate-700 mb-1">
                Course Code
              </label>
              <input
                id="edit-res-code"
                type="text"
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
                placeholder="e.g. EC201"
                maxLength={24}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase text-slate-900 placeholder:normal-case placeholder:font-sans focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>

            <div>
              <label htmlFor="edit-res-year" className="block text-xs font-medium text-slate-700 mb-1">
                Academic Year
              </label>
              <input
                id="edit-res-year"
                type="number"
                min={1990}
                max={2035}
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                placeholder="2025"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="edit-res-category" className="block text-xs font-medium text-slate-700 mb-1">
              Category
            </label>
            <select
              id="edit-res-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            >
              {categories.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          {canSetPaid && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-3 space-y-2.5">
              <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPaid}
                  onChange={(e) => setIsPaid(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
                />
                <span>Mark as Paid Material (requires separate unlock)</span>
              </label>
              {isPaid && (
                <div className="max-w-xs">
                  <label htmlFor="edit-res-price" className="block text-xs font-medium text-slate-700 mb-1">
                    Material Unlock Price (ZMW)
                  </label>
                  <input
                    id="edit-res-price"
                    type="number"
                    min={1}
                    max={5000}
                    step="0.5"
                    value={priceZmwInput}
                    onChange={(e) => setPriceZmwInput(e.target.value)}
                    placeholder="e.g. 25"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                  />
                </div>
              )}
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{saving ? 'Saving…' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

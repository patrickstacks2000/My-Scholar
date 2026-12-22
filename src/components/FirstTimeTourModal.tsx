import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Compass, Lightbulb, X } from 'lucide-react';
import type { WorkspaceSection } from './AppShell';

export type TourRole = 'student' | 'lecturer';

export interface TourStep {
  id: string;
  title: string;
  targetTab: string;
  targetSection: WorkspaceSection;
  summary: string;
  tip: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'courses',
    title: '1. Set Your Courses First',
    targetTab: 'Profile & Signup',
    targetSection: 'profile',
    summary:
      'Add your enrolled courses (students) or teachable courses (lecturers) so search results, Quizlets, practice exams, and Kuzipa prompts match your syllabus.',
    tip: 'You can switch courses anytime in Profile without locking out other subjects.',
  },
  {
    id: 'nav',
    title: '2. Navigate Core Hubs Fast',
    targetTab: 'Dashboard → Social Hub → Lecturer Marketplace',
    targetSection: 'social',
    summary:
      'Dashboard gives your daily study hub, Social Hub sits right below it for peer discussions, and Lecturer Marketplace follows for vetted tuition.',
    tip: 'Use the top-left menu button on mobile or smaller screens to reopen any tab.',
  },
  {
    id: 'videos',
    title: '3. Video Hub Uploads & Large Links',
    targetTab: 'Video Hub',
    targetSection: 'videos',
    summary:
      'Verified students and lecturers can upload MP4, WebM, or MOV lectures up to 50 MB directly. For larger files, use the External Link tab instead.',
    tip: 'All submissions go through Admin Portal approval before appearing publicly.',
  },
  {
    id: 'courses-exams',
    title: '4. Short Courses & Practice Exams',
    targetTab: 'Short Courses & Exams',
    targetSection: 'courses',
    summary:
      'Explore multi-slide short courses and course-scoped practice exams (75% pass mark; final exams allow 1 attempt).',
    tip: 'Check module outlines before enrolling so you pick the right depth.',
  },
  {
    id: 'billing',
    title: '5. Subscriptions vs. Paid Materials',
    targetTab: 'Payments',
    targetSection: 'payments',
    summary:
      'Manual payments require a mandatory Reference / SMS Code for admin verification. A ZMW 30 subscription does not grant free access to paid courses or locked materials.',
    tip: 'Keep your payment reference handy until your receipt shows Verified.',
  },
];

export const TOUR_VERSION = 'v1';

export function getTourStepsForRole(role: TourRole = 'student'): TourStep[] {
  if (role === 'lecturer') {
    return TOUR_STEPS.map((step) => {
      if (step.id === 'courses') {
        return {
          ...step,
          summary:
            'Add your teachable courses in Profile so students discover your expertise and your uploads, Short Courses, and Kuzipa tools match your syllabus.',
        };
      }
      if (step.id === 'courses-exams') {
        return {
          ...step,
          summary:
            'Build multi-slide Short Courses in Course Studio (14–17+ slides per module with workbook outlines) and guide students on 75% pass-mark single-attempt finals.',
        };
      }
      return step;
    });
  }
  return TOUR_STEPS;
}

export function getTourStorageKey(userId?: string | null): string {
  return `myscholar:startup_tour:${TOUR_VERSION}:${userId ?? 'anon'}`;
}

export function hasDismissedTourLocally(userId?: string | null): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(getTourStorageKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function setTourDismissedLocally(userId?: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(getTourStorageKey(userId), '1');
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function isForcedTourPreview(search?: string): boolean {
  try {
    const qs =
      search ?? (typeof window !== 'undefined' ? window.location.search : '');
    return new URLSearchParams(qs).get('tour') === '1';
  } catch {
    return false;
  }
}

export function shouldAutoOpenTour(params: {
  userId?: string | null;
  startupTourDismissedAt?: string | null;
  legacyTourDismissed?: boolean | null;
  dismissedInSession?: boolean;
  search?: string;
}): boolean {
  if (isForcedTourPreview(params.search)) return false;
  if (params.dismissedInSession) return false;
  if (params.startupTourDismissedAt) return false;
  if (params.legacyTourDismissed === true) return false;
  if (hasDismissedTourLocally(params.userId)) return false;
  return true;
}

interface FirstTimeTourModalProps {
  userId?: string | null;
  role?: TourRole;
  isOpen: boolean;
  onClose: () => void;
  onNavigate?: (tabKey: string) => void;
  onPersistDismiss?: () => Promise<void> | void;
}

export const FirstTimeTourModal: React.FC<FirstTimeTourModalProps> = ({
  userId,
  role = 'student',
  isOpen,
  onClose,
  onNavigate,
  onPersistDismiss,
}) => {
  const [stepIndex, setStepIndex] = useState(0);

  const steps = getTourStepsForRole(role);

  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
    }
  }, [isOpen, userId]);

  const dismissAndClose = (targetSection?: WorkspaceSection) => {
    // Optimistically mark dismissed locally first so slow networks never reopen it.
    setTourDismissedLocally(userId);
    onClose();
    if (targetSection && onNavigate) {
      onNavigate(targetSection);
    }
    try {
      const maybePromise = onPersistDismiss?.();
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        void (maybePromise as Promise<void>).catch(() => {
          // Local dismissal already persisted
        });
      }
    } catch {
      // Local dismissal already persisted
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismissAndClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, userId, onPersistDismiss, onClose]);

  if (!isOpen) return null;

  const step = steps[stepIndex] ?? steps[0];
  const isLast = stepIndex === steps.length - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="my-scholar-tour-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700">
              <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                My Scholar Quick Tour · {role === 'lecturer' ? 'Lecturer' : 'Student'}
              </span>
            </div>
            <h2
              id="my-scholar-tour-title"
              className="font-display mt-1.5 text-xl font-bold tracking-tight text-slate-900"
            >
              {step.title}
            </h2>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              Section: {step.targetTab}
            </p>
          </div>
          <button
            type="button"
            onClick={() => dismissAndClose()}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            aria-label="Close tour"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-700">{step.summary}</p>

        <div className="mt-3.5 flex items-start gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3.5 text-xs leading-relaxed text-emerald-950">
          <Lightbulb className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
          <div>
            <strong className="font-semibold text-emerald-900">Tip:</strong> {step.tip}
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-1.5">
            {steps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStepIndex(idx)}
                aria-label={`Go to step ${idx + 1}`}
                aria-current={idx === stepIndex ? 'step' : undefined}
                className={`h-2 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                  idx === stepIndex ? 'w-6 bg-[#1E3A5F]' : 'w-2 bg-slate-200 hover:bg-slate-300'
                }`}
              />
            ))}
          </div>
          <span className="text-xs font-medium text-slate-500">
            Step {stepIndex + 1} of {steps.length}
          </span>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={stepIndex === 0}
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => dismissAndClose()}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              Don&apos;t show again
            </button>
            {onNavigate && (
              <button
                type="button"
                onClick={() => dismissAndClose(step.targetSection)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E3A5F]/25 bg-[#1E3A5F]/5 px-3.5 py-2 text-sm font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
              >
                <span>Open section</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!isLast && (
              <button
                type="button"
                onClick={() => dismissAndClose()}
                className="rounded-lg px-3 py-2 text-sm font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
              >
                Skip
              </button>
            )}
            {!isLast ? (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(steps.length - 1, i + 1))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-5 py-2 text-sm font-semibold text-white hover:bg-[#162C49] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
              >
                <span>Next</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => dismissAndClose()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Finish</span>
              </button>
            )}
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          You can replay this guide anytime from <strong>Replay Tour</strong> in the sidebar or Profile.
        </p>
      </div>
    </div>
  );
};

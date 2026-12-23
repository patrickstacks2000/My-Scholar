import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { HubType, Profile, Resource } from '../utils/academic';
import { ResourceUploadForm } from './ResourceUploadForm';

interface UploadResourceModalProps {
  open: boolean;
  profile: Profile;
  initialHubType?: HubType;
  onClose: () => void;
  onUploaded: (created: Resource) => void;
  onUploadedBatch?: (created: Resource[]) => void;
}

export function UploadResourceModal({
  open,
  profile,
  initialHubType = 'file',
  onClose,
  onUploaded,
  onUploadedBatch,
}: UploadResourceModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/60 overflow-y-auto"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2
              id="upload-modal-title"
              className="font-display text-lg font-semibold text-slate-900"
            >
              {profile.role === 'student'
                ? initialHubType === 'video'
                  ? 'Add Video Link (+2 Days Reward)'
                  : 'Contribute Material (+2 Days Reward)'
                : initialHubType === 'video'
                  ? 'Add Video Link'
                  : 'Add Study Material / Link'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {profile.role === 'student'
                ? initialHubType === 'video'
                  ? 'Add a study video name and link (YouTube, TikTok, Facebook, or any web link). Earn +2 free days once approved.'
                  : 'Add past papers, study materials, or books. Earn +2 free days once approved.'
                : initialHubType === 'video'
                  ? 'Add a video using its name and link (YouTube, TikTok, Facebook, or any web link).'
                  : 'Upload files or add a direct link to File Hub.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close upload modal"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto">
          <ResourceUploadForm
            profile={profile}
            initialHubType={initialHubType}
            onCancel={onClose}
            onSuccessBatch={onUploadedBatch}
            onSuccess={(created) => {
              onUploaded(created);
              onClose();
            }}
          />
        </div>
      </div>
    </div>
  );
}

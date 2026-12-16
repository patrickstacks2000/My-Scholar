import React from 'react';
import { ArrowRight } from 'lucide-react';
import type { Profile, Resource } from '../utils/academic';
import type { WorkspaceSection } from './AppShell';
import { ResourceUploadForm } from './ResourceUploadForm';

interface UploadResourceViewProps {
  profile: Profile;
  onNavigate: (section: WorkspaceSection) => void;
  onUploaded?: (created: Resource) => void;
}

export function UploadResourceView({
  profile,
  onNavigate,
  onUploaded,
}: UploadResourceViewProps) {
  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Upload Study Material
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Publish PDFs, lecture slides, documents, or video lessons to your program catalog.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('files')}
          className="inline-flex items-center gap-1.5 self-start sm:self-auto text-sm font-medium text-[#1E3A5F] hover:text-[#162C49] whitespace-nowrap"
        >
          <span>View File Hub</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <ResourceUploadForm
          profile={profile}
          onSuccess={(created) => {
            onUploaded?.(created);
          }}
        />
      </div>
    </div>
  );
}

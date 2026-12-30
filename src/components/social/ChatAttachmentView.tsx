import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, FileText, Image as ImageIcon, Music, X } from 'lucide-react';
import { attachmentFileExtension, type ExtractedAttachment } from '../../utils/chatAttachments';
import { formatFileSize } from '../../utils/social';

interface ChatAttachmentViewProps {
  attachment: ExtractedAttachment;
  ownMessage: boolean;
}

const UNPREVIEWABLE_IMAGE_EXTENSIONS = new Set(['heic', 'heif', 'avif']);

function AttachmentIcon({ attachment }: { attachment: ExtractedAttachment }) {
  if (attachment.kind === 'audio') return <Music className="h-4 w-4" aria-hidden="true" />;
  if (UNPREVIEWABLE_IMAGE_EXTENSIONS.has(attachmentFileExtension(attachment.name))) {
    return <ImageIcon className="h-4 w-4" aria-hidden="true" />;
  }
  return <FileText className="h-4 w-4" aria-hidden="true" />;
}

function AttachmentPreviewModal({
  attachment,
  onClose,
}: {
  attachment: ExtractedAttachment;
  onClose: () => void;
}) {
  const extension = attachmentFileExtension(attachment.name);
  const isImage = attachment.kind === 'image';
  const isPdf = extension === 'pdf';
  const isText = extension === 'txt';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${attachment.name}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <p className="min-w-0 truncate text-sm font-semibold text-slate-900" title={attachment.name}>
            {attachment.name}
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-slate-100 p-2 sm:p-4">
          {isImage ? (
            <img
              src={attachment.url}
              alt={attachment.name}
              className="mx-auto max-h-[70vh] w-auto rounded-lg object-contain"
            />
          ) : isPdf || isText ? (
            <iframe
              src={attachment.url}
              title={attachment.name}
              className="h-[65vh] w-full rounded-lg border-0 bg-white"
            />
          ) : (
            <div className="px-4 py-10 text-center text-sm text-slate-600">
              This file type can’t be previewed here. Open or download it to view the contents.
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <a
            href={attachment.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Open in new tab
          </a>
          <a
            href={attachment.url}
            download={attachment.name}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-2 text-xs font-semibold text-white hover:bg-[#162C49]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download
          </a>
        </div>
      </div>
    </div>
  );
}

export function ChatAttachmentView({ attachment, ownMessage }: ChatAttachmentViewProps) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const extension = attachmentFileExtension(attachment.name);
  const sizeLabel = formatFileSize(attachment.size);

  useEffect(() => {
    if (!previewOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreviewOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewOpen]);

  const previewModal = previewOpen ? (
    <AttachmentPreviewModal attachment={attachment} onClose={() => setPreviewOpen(false)} />
  ) : null;

  if (attachment.kind === 'image') {
    return (
      <>
        <button
          type="button"
          onClick={() => setPreviewOpen(true)}
          aria-label={`Preview image ${attachment.name}`}
          className="block w-full overflow-hidden rounded-xl border border-black/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <img
            src={attachment.url}
            alt={attachment.name}
            className="max-h-56 w-full object-cover"
            loading="lazy"
          />
        </button>
        {previewModal}
      </>
    );
  }

  if (attachment.kind === 'audio') {
    return (
      <div
        className={`rounded-xl border px-2.5 py-2 ${
          ownMessage ? 'border-white/25 bg-white/10' : 'border-slate-200 bg-slate-50'
        }`}
      >
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium">
          <Music className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate" title={attachment.name}>
            {attachment.name}
          </span>
          {sizeLabel ? <span className="shrink-0 opacity-75">{sizeLabel}</span> : null}
        </div>
        <audio controls preload="metadata" src={attachment.url} className="w-full max-w-[240px]">
          Your browser cannot play this voice note.
        </audio>
      </div>
    );
  }

  const buttonBase = ownMessage
    ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50';

  return (
    <>
      <div
        className={`rounded-xl border px-3 py-2 ${
          ownMessage ? 'border-white/25 bg-white/10' : 'border-slate-200 bg-slate-50'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              ownMessage ? 'bg-white/15' : 'bg-white text-[#1E3A5F]'
            }`}
          >
            <AttachmentIcon attachment={attachment} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium" title={attachment.name}>
              {attachment.name}
            </span>
            <span className="block text-[10px] uppercase tracking-wide opacity-70">
              {extension || 'file'}
              {sizeLabel ? ` · ${sizeLabel}` : ''}
            </span>
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${buttonBase}`}
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Preview
          </button>
          <a
            href={attachment.url}
            download={attachment.name}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${buttonBase}`}
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Download
          </a>
        </div>
      </div>
      {previewModal}
    </>
  );
}

import React, { useState, useRef, useEffect } from 'react';
import { Camera, ImagePlus, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { SOCIAL_BUCKET, extractStoragePath, resolveMediaUrl } from '../../lib/scholarMedia';
import {
  compressImageFileForUpload,
  isHeicOrHeifFile,
  resolveImageUploadContentType,
} from '../../utils/imageUpload';
import { Avatar } from './Avatar';
import {
  MAX_FILE_SIZE,
  ALLOWED_FILE_TYPES,
  AVATAR_ACCEPT_STRING,
  IMAGE_PROCESSING_DEFAULTS,
} from './types';

interface ScholarAvatarUploadProps {
  userId: string;
  fallbackLabel?: string;
  currentAvatarValue?: string | null;
  onUpload: (storagePath: string) => void;
  size?: number;
  disabled?: boolean;
  isPrivateBucket?: boolean;
}

export const AvatarUpload = ({
  userId,
  fallbackLabel = 'U',
  currentAvatarValue,
  onUpload,
  size = 150,
  disabled = false,
  isPrivateBucket = false,
}: ScholarAvatarUploadProps) => {
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [displayUrl, setDisplayUrl] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void resolveMediaUrl(currentAvatarValue, {
      bucket: SOCIAL_BUCKET,
      isPrivateBucket,
    }).then((url) => {
      if (active) setDisplayUrl(url);
    });
    return () => {
      active = false;
    };
  }, [currentAvatarValue, isPrivateBucket]);

  const validateFile = (file: File): string | null => {
    const mime = (file.type || '').toLowerCase().trim();
    const isAllowedMime =
      ALLOWED_FILE_TYPES.includes(mime) ||
      ((mime === '' || mime === 'application/octet-stream') &&
        (/\.(jpe?g|png|gif|webp|heic|heif)$/i.test(file.name) || isHeicOrHeifFile(file)));
    if (!isAllowedMime) {
      return 'Please select a JPG, PNG, GIF, WEBP, or HEIC/HEIF photo.';
    }
    if (file.size <= 0) {
      return 'Selected photo appears empty.';
    }
    if (file.size > MAX_FILE_SIZE) {
      return `File size must be under ${MAX_FILE_SIZE / 1024 / 1024}MB.`;
    }
    return null;
  };

  const isOwnedAvatarPath = (path: string | null): path is string =>
    Boolean(path && userId && path.startsWith(`avatars/${userId}/`));

  const handleUpload = async (file: File) => {
    const validationError = validateFile(file);
    if (validationError) {
      setStatusMessage({ type: 'error', text: validationError });
      return;
    }

    const preview = isHeicOrHeifFile(file) ? null : URL.createObjectURL(file);
    if (preview) setPreviewUrl(preview);
    setStatusMessage(null);
    setUploading(true);
    setUploadProgress(25);

    try {
      const processedFile = await compressImageFileForUpload(file, {
        maxDimension: IMAGE_PROCESSING_DEFAULTS.maxWidth,
        maxBytes: 1024 * 1024,
        initialQuality: IMAGE_PROCESSING_DEFAULTS.quality,
        outputMime: 'image/webp',
      });
      setUploadProgress(55);

      const contentType = resolveImageUploadContentType(processedFile);
      const extMatch = processedFile.name.match(/\.([a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'webp';
      const filePath = `avatars/${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from(SOCIAL_BUCKET)
        .upload(filePath, processedFile, {
          contentType,
          upsert: false,
        });

      if (uploadError) throw uploadError;
      setUploadProgress(80);

      const { error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_url: filePath })
        .eq('id', userId);

      if (updateError) throw updateError;

      const oldPath = extractStoragePath(currentAvatarValue, SOCIAL_BUCKET);
      if (isOwnedAvatarPath(oldPath) && oldPath !== filePath) {
        await supabase.storage.from(SOCIAL_BUCKET).remove([oldPath]).catch(() => null);
      }

      setUploadProgress(100);
      onUpload(filePath);
      setStatusMessage({ type: 'success', text: 'Profile picture saved.' });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not upload avatar.',
      });
    } finally {
      if (preview) URL.revokeObjectURL(preview);
      setPreviewUrl(null);
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!currentAvatarValue || !userId) return;
    setUploading(true);
    setStatusMessage(null);
    try {
      const oldPath = extractStoragePath(currentAvatarValue, SOCIAL_BUCKET);
      if (isOwnedAvatarPath(oldPath)) {
        await supabase.storage.from(SOCIAL_BUCKET).remove([oldPath]);
      }
      const { error } = await supabase
        .from('profiles')
        .update({ avatar_url: null })
        .eq('id', userId);
      if (error) throw error;

      onUpload('');
      setStatusMessage({ type: 'success', text: 'Avatar removed.' });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not remove avatar.',
      });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col items-center space-y-4">
      <input
        ref={galleryInputRef}
        type="file"
        accept={AVATAR_ACCEPT_STRING}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleUpload(file);
        }}
        className="hidden"
        disabled={disabled || uploading}
      />

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleUpload(file);
        }}
        className="hidden"
        disabled={disabled || uploading}
      />

      <div className="relative">
        <Avatar
          src={previewUrl || displayUrl || undefined}
          size={size}
          fallback={fallbackLabel}
          className="border-2 border-slate-200"
        />
        {uploading && uploadProgress > 0 && uploadProgress < 100 && (
          <div className="absolute inset-0 bg-black/50 rounded-full flex items-center justify-center text-white text-xs font-medium">
            {uploadProgress}%
          </div>
        )}
      </div>

      {uploading && uploadProgress > 0 && (
        <div className="w-full max-w-[140px] h-2 rounded-full bg-slate-200 overflow-hidden">
          <div
            className="h-full bg-[#1E3A5F] transition-all duration-200"
            style={{ width: `${Math.min(100, Math.max(0, uploadProgress))}%` }}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => galleryInputRef.current?.click()}
          disabled={disabled || uploading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          <ImagePlus className="h-4 w-4" aria-hidden="true" />
          <span>{uploading ? 'Uploading...' : 'Choose Photo'}</span>
        </button>

        <button
          type="button"
          onClick={() => cameraInputRef.current?.click()}
          disabled={disabled || uploading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          <Camera className="h-4 w-4" aria-hidden="true" />
          <span>Take Selfie</span>
        </button>

        {currentAvatarValue && (
          <button
            type="button"
            onClick={() => void handleRemoveAvatar()}
            disabled={disabled || uploading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>Remove</span>
          </button>
        )}
      </div>

      {statusMessage && (
        <p
          role="status"
          className={`text-xs ${
            statusMessage.type === 'error' ? 'text-red-600' : 'text-emerald-700'
          }`}
        >
          {statusMessage.text}
        </p>
      )}
    </div>
  );
};

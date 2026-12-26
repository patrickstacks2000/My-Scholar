export const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_FILE_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
];

export const IMAGE_PROCESSING_DEFAULTS = {
  maxWidth: 512,
  maxHeight: 512,
  quality: 0.85,
  format: 'webp' as const,
};

export interface ImageCompressionOptions {
  maxDimension?: number;
  maxBytes?: number;
  initialQuality?: number;
  outputMime?: 'image/jpeg' | 'image/webp';
}

export function isHeicOrHeifFile(file: { name?: string | null; type?: string | null }): boolean {
  const lowerName = (file.name ?? '').toLowerCase();
  const lowerType = (file.type ?? '').toLowerCase().trim();
  return (
    lowerType === 'image/heic' ||
    lowerType === 'image/heif' ||
    lowerType === 'image/heic-sequence' ||
    lowerType === 'image/heif-sequence' ||
    lowerName.endsWith('.heic') ||
    lowerName.endsWith('.heif')
  );
}

export function isRasterImageFile(file: { name?: string | null; type?: string | null }): boolean {
  const lowerType = (file.type ?? '').toLowerCase().trim();
  if (lowerType.startsWith('image/')) return true;
  const lowerName = (file.name ?? '').toLowerCase();
  return /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(lowerName);
}

export function resolveImageUploadContentType(file: { name?: string | null; type?: string | null }): string {
  const mime = (file.type ?? '').toLowerCase().trim();
  if (mime && mime !== 'application/octet-stream') {
    return mime;
  }
  const lowerName = (file.name ?? '').toLowerCase();
  if (lowerName.endsWith('.heic')) return 'image/heic';
  if (lowerName.endsWith('.heif')) return 'image/heif';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Image format could not be decoded in canvas.'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: 'image/jpeg' | 'image/webp',
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Image compression failed.'))),
      mime,
      quality
    );
  });
}

/**
 * Compresses raster images client-side before upload.
 * Non-image files (PDF/DOC/DOCX) pass through unchanged.
 * HEIC/HEIF files pass through unchanged when the browser lacks native HEIC canvas decoding.
 */
export async function compressImageFileForUpload(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<File> {
  if (!isRasterImageFile(file)) {
    return file;
  }

  const maxDimension = options.maxDimension ?? 1600;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const outputMime = options.outputMime ?? 'image/jpeg';
  let quality = options.initialQuality ?? 0.85;
  const isHeic = isHeicOrHeifFile(file);

  let img: HTMLImageElement;
  try {
    img = await loadImageElement(file);
  } catch (err) {
    if (isHeic) {
      // Browser (e.g. Chrome/Android) cannot decode HEIC onto canvas natively:
      // preserve the validated HEIC/HEIF file cleanly for direct upload.
      return file;
    }
    throw err;
  }

  const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((img.width || maxDimension) * scale));
  canvas.height = Math.max(1, Math.round((img.height || maxDimension) * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return file;
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  let blob = await canvasToBlob(canvas, outputMime, quality);

  while (blob.size > maxBytes && quality > 0.45) {
    quality = Math.max(0.45, quality - 0.1);
    blob = await canvasToBlob(canvas, outputMime, quality);
  }

  while (blob.size > maxBytes && canvas.width > 480) {
    canvas.width = Math.max(480, Math.round(canvas.width * 0.75));
    canvas.height = Math.max(360, Math.round(canvas.height * 0.75));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    blob = await canvasToBlob(canvas, outputMime, 0.75);
  }

  // If compression unexpectedly grew a small PNG/WebP and original is already under limit, keep original
  if (blob.size >= file.size && file.size <= maxBytes && !isHeic) {
    return file;
  }

  const ext = outputMime === 'image/webp' ? 'webp' : 'jpg';
  const baseName = (file.name || 'upload').replace(/\.[^.]+$/, '') || 'upload';
  return new File([blob], `${baseName}.${ext}`, { type: outputMime });
}

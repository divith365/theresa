const MAX_TEACHER_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB
const TEACHER_TARGET_MAX_DIM = 512;

const MAX_NOTICE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const NOTICE_TARGET_MAX_DIM = 1600;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Invalid image file.'));
    image.src = src;
  });
}

function renderResizedCanvas(img: HTMLImageElement, maxDim: number): HTMLCanvasElement {
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas not supported in this browser.');
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);
  return canvas;
}

/**
 * Validates a teacher profile photo (JPG/PNG/WebP, <= 2 MB), resizes to <= 512px,
 * and compresses to WebP (with JPEG fallback if browser lacks WebP encoding).
 */
export async function processTeacherPhoto(file: File): Promise<string> {
  const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  if (!validTypes.includes(file.type.toLowerCase())) {
    throw new Error('Only JPG, PNG, and WebP images are allowed.');
  }
  if (file.size > MAX_TEACHER_PHOTO_BYTES) {
    throw new Error('Image must be 2 MB or smaller.');
  }

  const dataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(dataUrl);
  const canvas = renderResizedCanvas(img, TEACHER_TARGET_MAX_DIM);

  const webpUrl = canvas.toDataURL('image/webp', 0.82);
  if (webpUrl.startsWith('data:image/webp')) {
    return webpUrl;
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function compressImageToWebp(
  file: File,
  options: { maxDim: number; maxBytes: number; quality: number; fallbackName: string; convertNonWebp?: boolean }
): Promise<File> {
  if (file.size > options.maxBytes) {
    throw new Error(`Attachment must be ${Math.round(options.maxBytes / (1024 * 1024))} MB or smaller.`);
  }

  const dataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(dataUrl);
  const canvas = renderResizedCanvas(img, options.maxDim);

  let targetExt = 'webp';
  let targetMime = 'image/webp';
  let blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/webp', options.quality)
  );

  if (!blob || blob.type !== 'image/webp') {
    blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', options.quality)
    );
    targetExt = 'jpg';
    targetMime = 'image/jpeg';
  }

  if (!blob) {
    return file;
  }

  const isAlreadyTarget = file.type.toLowerCase() === targetMime;
  if (isAlreadyTarget && blob.size >= file.size) {
    return file;
  }
  if (!options.convertNonWebp && blob.size >= file.size) {
    return file;
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || options.fallbackName;
  return new File([blob], `${baseName}.${targetExt}`, { type: targetMime });
}

/**
 * Compresses a notice image attachment (JPG/PNG/WebP) to WebP (<= 1600px) client-side
 * to save storage and bandwidth. Falls back to original file if compression doesn't reduce size.
 */
export async function compressNoticeImageToWebp(file: File): Promise<File> {
  return compressImageToWebp(file, {
    maxDim: NOTICE_TARGET_MAX_DIM,
    maxBytes: MAX_NOTICE_IMAGE_BYTES,
    quality: 0.82,
    fallbackName: 'notice-image',
  });
}

const MAX_RECEIPT_RAW_BYTES = 15 * 1024 * 1024; // 15 MB raw camera photo before resize/compression

/**
 * Resizes (<= 1400px) and compresses student fee receipt images (JPG/PNG/WebP) into WebP
 * (or JPEG fallback) before upload, stepping down dimensions/quality until <= 650 KB.
 */
export async function compressReceiptImageToWebp(file: File): Promise<File> {
  if (file.size > MAX_RECEIPT_RAW_BYTES) {
    throw new Error('Image file must be 15 MB or smaller.');
  }

  const attempts = [
    { maxDim: 1400, quality: 0.78 },
    { maxDim: 1080, quality: 0.68 },
    { maxDim: 900, quality: 0.56 },
  ];

  let out = file;
  for (const attempt of attempts) {
    out = await compressImageToWebp(file, {
      maxDim: attempt.maxDim,
      maxBytes: MAX_RECEIPT_RAW_BYTES,
      quality: attempt.quality,
      fallbackName: 'fee-receipt',
      convertNonWebp: true,
    });
    if (out.size <= 650 * 1024) {
      break;
    }
  }
  return out;
}


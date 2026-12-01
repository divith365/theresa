const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
const TARGET_MAX_DIM = 512;

/**
 * Validates a teacher profile photo (JPG/PNG, <= 2 MB) and resizes it client-side to <= 512px.
 */
export async function processTeacherPhoto(file: File): Promise<string> {
  const validTypes = ['image/jpeg', 'image/jpg', 'image/png'];
  if (!validTypes.includes(file.type.toLowerCase())) {
    throw new Error('Only JPG and PNG images are allowed.');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('Image must be 2 MB or smaller.');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Invalid image file.'));
    image.src = dataUrl;
  });

  const scale = Math.min(1, TARGET_MAX_DIM / Math.max(img.width, img.height));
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

  return canvas.toDataURL('image/jpeg', 0.85);
}

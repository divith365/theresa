import { type AttachmentType, type Env, HttpError } from './types';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export function detectFileSignature(bytes: Uint8Array): {
  contentType: string;
  attachmentType: AttachmentType;
} | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: 'image/jpeg', attachmentType: 'IMAGE' };
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { contentType: 'image/png', attachmentType: 'IMAGE' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { contentType: 'image/webp', attachmentType: 'IMAGE' };
  }
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return { contentType: 'application/pdf', attachmentType: 'PDF' };
  }
  return null;
}

export function sanitizeFilename(name: string, fallback = 'attachment'): string {
  const base = name.split(/[/\\]/).pop() || fallback;
  return base.replace(/[^\w.\-() ]+/g, '_').slice(0, 120) || fallback;
}

export async function saveCompressedFileToR2(
  env: Env,
  r2Prefix: string,
  file: File
): Promise<{
  r2Key: string;
  attachmentType: AttachmentType;
  attachmentName: string;
  contentType: string;
}> {
  if (!env.ATTACHMENTS) {
    throw new HttpError(500, 'Attachment storage (R2 ATTACHMENTS) is not configured.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new HttpError(400, 'File exceeds the 5 MB size limit.');
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const detected = detectFileSignature(bytes);
  if (!detected) {
    throw new HttpError(400, 'Invalid file type. Only JPG, PNG, WebP, and PDF files are allowed.');
  }

  let dataToStore: ArrayBuffer = buffer;
  let storedEncoding = 'identity';
  if (detected.attachmentType === 'PDF' && typeof CompressionStream !== 'undefined') {
    try {
      const compressedStream = new Blob([buffer])
        .stream()
        .pipeThrough(new CompressionStream('gzip'));
      const compressedBuf = await new Response(compressedStream).arrayBuffer();
      if (compressedBuf.byteLength < buffer.byteLength) {
        dataToStore = compressedBuf;
        storedEncoding = 'gzip';
      }
    } catch {
      // Fallback to uncompressed PDF if CompressionStream fails
    }
  }

  const safeName = sanitizeFilename(file.name);
  const r2Key = `${r2Prefix}/${Date.now()}-${safeName}`;
  await env.ATTACHMENTS.put(r2Key, dataToStore, {
    httpMetadata: {
      contentType: detected.contentType,
    },
    customMetadata: {
      originalName: safeName,
      storedEncoding,
    },
  });

  return {
    r2Key,
    attachmentType: detected.attachmentType,
    attachmentName: safeName,
    contentType: detected.contentType,
  };
}

export async function readR2ObjectBytes(obj: R2ObjectBody): Promise<Uint8Array> {
  if (obj.customMetadata?.storedEncoding === 'gzip' && typeof DecompressionStream !== 'undefined') {
    const decompressed = obj.body.pipeThrough(
      new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>
    );
    return new Uint8Array(await new Response(decompressed).arrayBuffer());
  }
  return new Uint8Array(await obj.arrayBuffer());
}

export function serveR2ObjectResponse(
  obj: R2ObjectBody,
  filename: string,
  fallbackContentType: string,
  forceDownload: boolean
): Response {
  const disposition = forceDownload ? 'attachment' : 'inline';
  const contentType = obj.httpMetadata?.contentType || fallbackContentType;
  const bodyStream =
    obj.customMetadata?.storedEncoding === 'gzip' && typeof DecompressionStream !== 'undefined'
      ? obj.body.pipeThrough(
          new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>
        )
      : obj.body;

  return new Response(bodyStream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `${disposition}; filename="${filename.replace(/"/g, '')}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
    },
  });
}

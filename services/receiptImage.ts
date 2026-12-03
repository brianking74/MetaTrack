// ============================================================
// Receipt image optimisation (A1, now required by OneDrive mode)
// ============================================================
// Phone photos of receipts are routinely 3-8 MB, which is wasteful to
// store and would push against platform limits when the receipt travels
// through the server-side upload function (Netlify functions accept
// ~6 MB payloads). Images are therefore downscaled and re-encoded in
// the browser BEFORE upload:
//   - longest edge capped at 2048 px (ample for A4/A5 receipts)
//   - re-encoded as JPEG quality 0.85 on a white background
// Files that cannot be compressed or are already small pass through
// unchanged: PDFs, HEIC/HEIF (canvas cannot decode them reliably), GIFs
// and anything under 400 KB.
// Compression is strictly best-effort: any failure returns the ORIGINAL
// file, so a submission can never fail because of this step.

const MAX_EDGE = 2048;
const MIN_COMPRESS_BYTES = 400 * 1024;
const JPEG_QUALITY = 0.85;

export const compressReceiptImage = async (file: File): Promise<File> => {
  try {
    const mime = (file.type || '').toLowerCase();
    if (!mime.startsWith('image/') || /heic|heif|gif/.test(mime)) return file;
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
    if (file.size <= MIN_COMPRESS_BYTES) return file;

    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#ffffff'; // receipts on transparent backgrounds stay readable
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();

    const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob || blob.size >= file.size) return file;

    const base = file.name.replace(/\.[^.]+$/, '') || 'receipt';
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
};

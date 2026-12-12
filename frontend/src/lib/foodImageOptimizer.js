const MAX_EDGE_PX = 960;
const WEBP_QUALITY = 0.82;

export function getFoodImageDimensions(width, height, maxEdge = MAX_EDGE_PX) {
  const safeWidth = Number(width);
  const safeHeight = Number(height);
  if (!Number.isFinite(safeWidth) || !Number.isFinite(safeHeight) || safeWidth <= 0 || safeHeight <= 0) {
    return null;
  }
  const scale = Math.min(1, maxEdge / Math.max(safeWidth, safeHeight));
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale))
  };
}

/** Resizes and encodes large menu uploads as WebP when the browser supports it. */
export async function optimizeFoodImage(file) {
  if (!file || typeof globalThis.createImageBitmap !== 'function' || typeof document === 'undefined' || typeof globalThis.File === 'undefined') {
    return file;
  }

  let bitmap;
  try {
    bitmap = await globalThis.createImageBitmap(file);
    const dimensions = getFoodImageDimensions(bitmap.width, bitmap.height);
    if (!dimensions) return file;
    const needsResize = dimensions.width !== bitmap.width || dimensions.height !== bitmap.height;
    const needsCompression = file.size > 90 * 1024;
    if (!needsResize && !needsCompression && file.type === 'image/webp') return file;

    const canvas = document.createElement('canvas');
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, dimensions.width, dimensions.height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', WEBP_QUALITY));
    if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) return file;

    const stem = String(file.name || 'menu-image').replace(/\.[^.]+$/u, '') || 'menu-image';
    return new globalThis.File([blob], `${stem}.webp`, { type: 'image/webp', lastModified: file.lastModified });
  } catch {
    // Keep uploads reliable when decoding or canvas encoding is unavailable.
    return file;
  } finally {
    bitmap?.close?.();
  }
}

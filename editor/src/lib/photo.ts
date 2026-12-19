// Photos picked from the computer are shrunk and saved as JPEG before they go
// into the shop's files, so a 12 MB phone picture doesn't slow the site down.
const MAX_SIDE = 1600;
const QUALITY = 0.86;

export interface Photo {
  /** For showing it straight away. */
  dataUrl: string;
  /** The file's bytes, for saving. */
  base64: string;
}

export async function preparePhoto(file: File): Promise<Photo> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error("That file isn't a picture this app can read. Try a JPEG or PNG.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d')!;
  // JPEG has no transparency; see-through areas become white instead of black.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const dataUrl = canvas.toDataURL('image/jpeg', QUALITY);
  return { dataUrl, base64: dataUrl.slice(dataUrl.indexOf(',') + 1) };
}

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  svg: 'image/svg+xml', avif: 'image/avif',
};

/** A picture already in the shop's files, ready for an <img>. */
export function asDataUrl(path: string, base64: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return `data:${TYPES[ext] ?? 'application/octet-stream'};base64,${base64}`;
}

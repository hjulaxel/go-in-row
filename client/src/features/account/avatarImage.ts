/**
 * Turn the picture a player picked into what PUT /api/me/avatar takes: a
 * centred square, AVATAR_UPLOAD_SIZE pixels, as WebP (JPEG where the browser
 * can't write WebP), under AVATAR_MAX_BYTES. Any image the browser can open
 * works (HEIC on Safari, GIF, …); phone photos come out upright.
 */
import { AVATAR_MAX_BYTES, AVATAR_UPLOAD_SIZE } from '@gir/shared';

/** Bigger files are refused before decoding (a photo is a few MB). */
export const AVATAR_PICK_MAX_BYTES = 25 * 1024 * 1024;

export class AvatarImageError extends Error {}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function prepareAvatar(file: File): Promise<Blob> {
  if (file.size > AVATAR_PICK_MAX_BYTES) throw new AvatarImageError('That file is too big. Pick a picture under 25 MB.');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new AvatarImageError('That file isn’t a picture this browser can open.');
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = AVATAR_UPLOAD_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new AvatarImageError('Your browser couldn’t process the picture.');
  // Transparent parts sit on the site's dark surface (JPEG has no transparency).
  ctx.fillStyle = '#19292e';
  ctx.fillRect(0, 0, AVATAR_UPLOAD_SIZE, AVATAR_UPLOAD_SIZE);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_UPLOAD_SIZE, AVATAR_UPLOAD_SIZE);
  bitmap.close();

  for (const [type, quality] of [
    ['image/webp', 0.86],
    ['image/jpeg', 0.88],
    ['image/jpeg', 0.7],
  ] as const) {
    const blob = await toBlob(canvas, type, quality);
    // Browsers that can't write WebP hand back a PNG instead: skip to JPEG.
    if (blob && blob.type === type && blob.size <= AVATAR_MAX_BYTES) return blob;
  }
  throw new AvatarImageError('Couldn’t shrink that picture. Try another one.');
}

import { encodePhoto } from './photoBudget';

/**
 * Downscale and re-encode a chosen photo to a JPEG data URL of about 150 KB, on the phone (see photoBudget.ts).
 * Phone photos are 3-8 MB. Falls back to the original file's data URL if the browser can't decode or encode it.
 */
export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not read the image file.'));
    reader.readAsDataURL(file);
  });
}

export async function compressImageToDataUrl(file: File): Promise<string> {
  const original = await readAsDataUrl(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('unreadable'));
      el.src = original;
    });

    const compressed = encodePhoto(img, img.width, img.height);
    // Never return something bigger than what we started with.
    return compressed.length < original.length ? compressed : original;
  } catch {
    return original;
  }
}

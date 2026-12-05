/**
 * Every photo the app stores is kept to about 150 KB. A report photo is saved as text inside the database and
 * downloaded again by anyone who opens the station, and station photos are downloaded by every visitor, so
 * their size is the app's data bill.
 */
export const PHOTO_BUDGET = 150 * 1024;

export type PhotoStep = { maxDimension: number; quality: number };

/** Best first: lower the quality, then the pixel size, until the photo fits. */
export const PHOTO_STEPS: readonly PhotoStep[] = [
  { maxDimension: 1280, quality: 0.72 },
  { maxDimension: 1280, quality: 0.6 },
  { maxDimension: 1280, quality: 0.5 },
  { maxDimension: 1024, quality: 0.5 },
  { maxDimension: 1024, quality: 0.42 },
  { maxDimension: 800, quality: 0.5 },
  { maxDimension: 800, quality: 0.4 },
];

/** The first encoding that fits the budget; if none does, the smallest one tried. */
export function encodeWithinBudget<T>(
  encode: (maxDimension: number, quality: number) => T,
  sizeOf: (encoded: T) => number,
  budget: number = PHOTO_BUDGET,
): T {
  let smallest: T | undefined;
  for (const step of PHOTO_STEPS) {
    const encoded = encode(step.maxDimension, step.quality);
    if (sizeOf(encoded) <= budget) return encoded;
    if (smallest === undefined || sizeOf(encoded) < sizeOf(smallest)) smallest = encoded;
  }
  return smallest as T;
}

/** Width and height with the long side no bigger than `maxDimension`. Small photos are left as they are. */
export function scaleToFit(width: number, height: number, maxDimension: number): { width: number; height: number } {
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** A base64 data URL as a file body, for uploading to storage. Null when it is not one. */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl);
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: match[1] });
}

/** A picture (camera frame, canvas or loaded image) as a JPEG data URL within the budget. */
export function encodePhoto(source: CanvasImageSource, width: number, height: number, budget: number = PHOTO_BUDGET): string {
  return encodeWithinBudget(
    (maxDimension, quality) => {
      const size = scaleToFit(width, height, maxDimension);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('This phone could not process the photo.');
      // White under a see-through PNG: JPEG has no transparency and would turn it black.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.drawImage(source, 0, 0, size.width, size.height);
      return canvas.toDataURL('image/jpeg', quality);
    },
    (url) => url.length,
    budget,
  );
}

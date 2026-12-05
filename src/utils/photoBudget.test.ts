import { describe, expect, it } from 'vitest';
import { PHOTO_BUDGET, PHOTO_STEPS, dataUrlToBlob, encodeWithinBudget, scaleToFit } from './photoBudget';

/** A stand-in encoder: the "photo" grows with the pixel size and the quality, as a real JPEG does. */
const fakeEncode = (bytesAtFullSize: number) => (maxDimension: number, quality: number) =>
  Math.round(bytesAtFullSize * (maxDimension / 1280) ** 2 * (quality / 0.72));

describe('PHOTO_BUDGET', () => {
  it('is 150 KB of stored text', () => {
    expect(PHOTO_BUDGET).toBe(150 * 1024);
  });

  it('tries the best quality first and only ever gets smaller', () => {
    expect(PHOTO_STEPS[0]).toEqual({ maxDimension: 1280, quality: 0.72 });
    for (let i = 1; i < PHOTO_STEPS.length; i += 1) {
      const [a, b] = [PHOTO_STEPS[i - 1], PHOTO_STEPS[i]];
      expect(b.maxDimension).toBeLessThanOrEqual(a.maxDimension);
      expect(b.maxDimension < a.maxDimension || b.quality < a.quality).toBe(true);
    }
  });
});

describe('encodeWithinBudget', () => {
  it('keeps the first, best encoding when it already fits', () => {
    const calls: [number, number][] = [];
    const result = encodeWithinBudget((d, q) => { calls.push([d, q]); return 90_000; }, (n) => n);
    expect(result).toBe(90_000);
    expect(calls).toEqual([[1280, 0.72]]);
  });

  it('steps down until the photo fits the budget', () => {
    const result = encodeWithinBudget(fakeEncode(450_000), (n) => n);
    expect(result).toBeLessThanOrEqual(PHOTO_BUDGET);
  });

  it('returns the smallest it managed when nothing fits, rather than failing', () => {
    const result = encodeWithinBudget(fakeEncode(5_000_000), (n) => n);
    const last = PHOTO_STEPS[PHOTO_STEPS.length - 1];
    expect(result).toBe(fakeEncode(5_000_000)(last.maxDimension, last.quality));
  });
});

describe('scaleToFit', () => {
  it('shrinks the long side to the limit and keeps the shape', () => {
    expect(scaleToFit(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
    expect(scaleToFit(3000, 4000, 800)).toEqual({ width: 600, height: 800 });
  });
  it('never enlarges a small photo', () => {
    expect(scaleToFit(640, 480, 1280)).toEqual({ width: 640, height: 480 });
  });
});

describe('dataUrlToBlob', () => {
  it('turns a data URL into a file body of the same type and bytes', async () => {
    const blob = dataUrlToBlob('data:image/jpeg;base64,' + Buffer.from('hello photo').toString('base64'));
    expect(blob?.type).toBe('image/jpeg');
    expect(await blob?.text()).toBe('hello photo');
  });
  it('is null for anything that is not a base64 data URL', () => {
    expect(dataUrlToBlob('https://example.com/a.jpg')).toBeNull();
    expect(dataUrlToBlob('data:text/plain,hello')).toBeNull();
  });
});

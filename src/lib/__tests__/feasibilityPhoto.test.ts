import { describe, expect, it } from 'vitest';
import { fitWithin, isAcceptedPhoto, photoLabel, photoOutputFormat, PHOTO_MAX_INPUT_BYTES } from '../feasibilityPhoto';

describe('fitWithin', () => {
  it('shrinks the longest side to the limit, keeping the ratio', () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ w: 2000, h: 1500 });
    expect(fitWithin(3000, 4000, 2000)).toEqual({ w: 1500, h: 2000 });
  });

  it('never enlarges a small image', () => {
    expect(fitWithin(800, 600, 2000)).toEqual({ w: 800, h: 600 });
  });
});

describe('photoLabel', () => {
  it('drops the extension and turns underscores into spaces', () => {
    expect(photoLabel('facade_sud_2026.JPG')).toBe('facade sud 2026');
    expect(photoLabel('IMG.0001.jpeg')).toBe('IMG.0001');
  });
});

describe('photoOutputFormat', () => {
  it('keeps a PNG as PNG', () => {
    expect(photoOutputFormat({ type: 'image/png', name: 'plan.png' })).toBe('png');
    expect(photoOutputFormat({ type: '', name: 'Schema.PNG' })).toBe('png');
  });

  it('re-encodes other images as JPEG', () => {
    expect(photoOutputFormat({ type: 'image/jpeg', name: 'facade.jpg' })).toBe('jpeg');
    expect(photoOutputFormat({ type: 'image/webp', name: 'vue.webp' })).toBe('jpeg');
    expect(photoOutputFormat({ type: 'image/heic', name: 'IMG_1.heic' })).toBe('jpeg');
  });
});

describe('isAcceptedPhoto', () => {
  it('accepts PNG and other images within the size limit', () => {
    expect(isAcceptedPhoto({ type: 'image/png', name: 'plan.png', size: 1_000 })).toBe(true);
    expect(isAcceptedPhoto({ type: '', name: 'capture.png', size: 1_000 })).toBe(true);
    expect(isAcceptedPhoto({ type: 'image/jpeg', name: 'a.jpg', size: 1_000 })).toBe(true);
  });

  it('refuses non-images and oversized files', () => {
    expect(isAcceptedPhoto({ type: 'application/pdf', name: 'a.pdf', size: 1_000 })).toBe(false);
    expect(isAcceptedPhoto({ type: '', name: 'notes.txt', size: 1_000 })).toBe(false);
    expect(isAcceptedPhoto({ type: 'image/png', name: 'big.png', size: PHOTO_MAX_INPUT_BYTES + 1 })).toBe(false);
  });
});

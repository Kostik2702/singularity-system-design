import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHex } from './contrast';

describe('contrastRatio (WCAG)', () => {
  it('black on white is 21', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });

  it('identical colours give 1', () => {
    expect(contrastRatio('#5b9dff', '#5b9dff')).toBeCloseTo(1, 5);
  });

  it('is symmetric', () => {
    expect(contrastRatio('#1a1d22', '#e6e9ee')).toBeCloseTo(
      contrastRatio('#e6e9ee', '#1a1d22'),
      10,
    );
  });

  it('matches a known reference value (#777777 on white = 4.48)', () => {
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('is case-insensitive and rejects non-#rrggbb input', () => {
    expect(parseHex('#FFFFFF')).toEqual([255, 255, 255]);
    expect(() => parseHex('white')).toThrow();
    expect(() => parseHex('#fff')).toThrow();
  });
});

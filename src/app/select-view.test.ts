import { describe, expect, it } from 'vitest';
import { selectView } from './select-view';

describe('selectView', () => {
  it('returns gallery when the gallery parameter is present', () => {
    expect(selectView('?gallery')).toBe('gallery');
    expect(selectView('?gallery=1')).toBe('gallery');
    expect(selectView('?x=1&gallery')).toBe('gallery');
  });

  it('returns app without parameters', () => {
    expect(selectView('')).toBe('app');
    expect(selectView('?')).toBe('app');
  });

  it('returns app for other parameters, including lookalikes', () => {
    expect(selectView('?other')).toBe('app');
    expect(selectView('?galleryx')).toBe('app');
    expect(selectView('?x=gallery')).toBe('app');
  });
});

import { describe, expect, it } from 'vitest';
import { formatDate } from './format-date';

const ISO = '2026-03-05T12:00:00.000Z';

describe('formatDate', () => {
  it('formats the date in the given language and style', () => {
    expect(formatDate(ISO, 'en', 'long', '—')).toBe(
      new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(new Date(ISO)),
    );
    expect(formatDate(ISO, 'ru', 'medium', '—')).toBe(
      new Intl.DateTimeFormat('ru', { dateStyle: 'medium' }).format(new Date(ISO)),
    );
  });

  it('the long and the medium style differ', () => {
    expect(formatDate(ISO, 'en', 'long', '—')).not.toBe(formatDate(ISO, 'en', 'medium', '—'));
  });

  it('returns the fallback for a value that is not a date, whatever the fallback is', () => {
    expect(formatDate('not a date', 'en', 'long', '—')).toBe('—');
    expect(formatDate('not a date', 'en', 'medium', 'not a date')).toBe('not a date');
    expect(formatDate('', 'en', 'medium', 'x')).toBe('x');
  });

  it('does not use the fallback for a valid date', () => {
    expect(formatDate(ISO, 'en', 'medium', 'FALLBACK')).not.toContain('FALLBACK');
  });
});

import { describe, expect, it } from 'vitest';
import { formatDate } from './format-date';

const ISO = '2026-03-05T12:00:00.000Z';

describe('formatDate', () => {
  it('formats the date in the given language and style', () => {
    expect(formatDate(ISO, { language: 'en', dateStyle: 'long', fallback: '—' })).toBe(
      new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(new Date(ISO)),
    );
    expect(formatDate(ISO, { language: 'ru', dateStyle: 'medium', fallback: '—' })).toBe(
      new Intl.DateTimeFormat('ru', { dateStyle: 'medium' }).format(new Date(ISO)),
    );
  });

  it('the long and the medium style differ', () => {
    expect(formatDate(ISO, { language: 'en', dateStyle: 'long', fallback: '—' })).not.toBe(
      formatDate(ISO, { language: 'en', dateStyle: 'medium', fallback: '—' }),
    );
  });

  it('returns the fallback for a value that is not a date, whatever the fallback is', () => {
    expect(formatDate('not a date', { language: 'en', dateStyle: 'long', fallback: '—' })).toBe(
      '—',
    );
    expect(
      formatDate('not a date', { language: 'en', dateStyle: 'medium', fallback: 'not a date' }),
    ).toBe('not a date');
    expect(formatDate('', { language: 'en', dateStyle: 'medium', fallback: 'x' })).toBe('x');
  });

  it('does not use the fallback for a valid date', () => {
    expect(
      formatDate(ISO, { language: 'en', dateStyle: 'medium', fallback: 'FALLBACK' }),
    ).not.toContain('FALLBACK');
  });
});

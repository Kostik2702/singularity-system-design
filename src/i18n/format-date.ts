import type { DateStyle } from '@/common/types/i18n/format-date';

/**
 * A value that is not a date comes back as `fallback`, because the callers differ: the title block
 * shows a dash, the project list the raw ISO string.
 */
export function formatDate(
  iso: string,
  language: string,
  dateStyle: DateStyle,
  fallback: string,
): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return fallback;
  }

  return new Intl.DateTimeFormat(language, { dateStyle }).format(date);
}

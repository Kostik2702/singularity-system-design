import type { DateStyle } from '../common/types/i18n/format-date';

/**
 * The date in `language`. A value that is not a date comes back as `fallback`: the title block shows a
 * dash, the project list the raw ISO string (open question Q10 in docs/refactoring/plan.md).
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

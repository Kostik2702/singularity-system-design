import type { ValueOf } from '@/common/types/shared/value-of';
import type { DATE_STYLE } from '@/common/constants/i18n/date-style';

export type DateStyle = ValueOf<typeof DATE_STYLE>;

/** `fallback` stands for a value that is not a date. */
export interface DateFormatting {
  language: string;
  dateStyle: DateStyle;
  fallback: string;
}

import type { Language } from '@/common/types/i18n/languages';
import { LANGUAGE } from '@/common/constants/shared/language';

export const LANGUAGES = [LANGUAGE.en, LANGUAGE.ru, LANGUAGE.uk] as const;

// Not translated: each language is shown under its own name
export const LANGUAGE_NAMES: Record<Language, string> = {
  en: 'English',
  ru: 'Русский',
  uk: 'Українська',
};

export function isLanguage(value: string | null | undefined): value is Language {
  return (LANGUAGES as readonly string[]).includes(value ?? '');
}

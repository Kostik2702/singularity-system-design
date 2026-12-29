import type { LANGUAGES } from '../../../i18n/languages';
// Только типы: сами строки пространства contracts грузит namespaces.ts отдельным чанком.
import type contractsEn from '../../../i18n/locales/contracts/en.json';
import type en from '../../../i18n/locales/en.json';

export type Language = (typeof LANGUAGES)[number];

/** A translation file loaded as a chunk of its own. */
export interface TranslationModule {
  default: object;
}

/** The strings `t()` takes its keys from, by namespace. A `type`: i18next reads it as a record of namespaces. */
export type TranslationResources = {
  translation: typeof en;
  contracts: typeof contractsEn;
};

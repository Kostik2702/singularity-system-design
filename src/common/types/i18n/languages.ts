import type { LANGUAGES } from '@/i18n/languages';
// Type imports only: `namespaces.ts` loads the `contracts` strings as a separate chunk.
import type contractsEn from '@/i18n/locales/contracts/en.json';
import type en from '@/i18n/locales/en.json';

export type Language = (typeof LANGUAGES)[number];

export interface TranslationModule {
  default: object;
}

/** A `type`, not an `interface`: i18next reads it as a record of namespaces. */
export interface TranslationResources {
  translation: typeof en;
  contracts: typeof contractsEn;
}

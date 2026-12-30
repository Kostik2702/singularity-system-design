import i18next from 'i18next';
import type { Language, TranslationModule } from '@/common/types/i18n/languages';
import { LANGUAGE } from '@/common/constants/shared/language';
import { isLanguage } from './languages';

/** Not in the initial bundle: each language is a chunk of its own. */
export const CONTRACTS_NAMESPACE = 'contracts';

const FALLBACK: Language = LANGUAGE.en;

// the bundler cuts chunks by the literal paths in `import()`
const LOADERS: Record<Language, () => Promise<TranslationModule>> = {
  en: () => import('./locales/contracts/en.json'),
  ru: () => import('./locales/contracts/ru.json'),
  uk: () => import('./locales/contracts/uk.json'),
};

const loading = new Map<Language, Promise<boolean>>();
let isFollowingLanguage = false;
// Set while `setLanguage` switches: it has waited for the file or seen it fail, so the listener skips it.
let isSettled = false;

/** `true` when this call added the bundle. */
function load(language: Language): Promise<boolean> {
  if (i18next.hasResourceBundle(language, CONTRACTS_NAMESPACE)) {
    return Promise.resolve(false);
  }

  let pending = loading.get(language);

  if (pending === undefined) {
    pending = LOADERS[language]()
      .then((module) => {
        i18next.addResourceBundle(language, CONTRACTS_NAMESPACE, module.default, true, true);

        return true;
      })
      .finally(() => loading.delete(language));

    loading.set(language, pending);
  }

  return pending;
}

function currentLanguage(): Language {
  return isLanguage(i18next.language) ? i18next.language : FALLBACK;
}

function refused(language: Language, reason: unknown): void {
  console.error(`Contracts translation "${language}" is not loaded`, reason);
}

/**
 * `null` when there is nothing to wait for: nobody has asked for the contract strings, or they are
 * loaded. The promise never rejects: a refusal is one record in the console.
 */
export function contractsWait(language: Language): Promise<void> | null {
  if (!isFollowingLanguage || i18next.hasResourceBundle(language, CONTRACTS_NAMESPACE)) {
    return null;
  }

  return load(language).then(
    () => undefined,
    (reason: unknown) => refused(language, reason),
  );
}

/** Only for a language whose strings `contractsWait` has already awaited. */
export function changeSettled(language: Language): ReturnType<typeof i18next.changeLanguage> {
  isSettled = true;

  try {
    return i18next.changeLanguage(language);
  } finally {
    isSettled = false;
  }
}

function followLanguage(): void {
  if (isFollowingLanguage) {
    return;
  }

  isFollowingLanguage = true;

  i18next.on('languageChanged', (language: string) => {
    if (isSettled || !isLanguage(language)) {
      return;
    }

    void load(language).then(
      (isAdded) => {
        // A loaded bundle does not redraw the screen, a change to the same language does.
        // Only for an added bundle: otherwise that change would call this handler again.
        if (isAdded && i18next.language === language) {
          void i18next.changeLanguage(language);
        }
      },
      (reason: unknown) => refused(language, reason),
    );
  });
}

/**
 * Loads `contracts` for `language` (default: the current one) and en, then follows the interface
 * language. Rejects only when both loads have ended, so the caller can tell whether en is there.
 */
export async function ensureContractsNamespace(language?: string): Promise<void> {
  followLanguage();
  const wantedLanguage =
    language !== undefined && isLanguage(language) ? language : currentLanguage();

  for (const result of await Promise.allSettled([load(FALLBACK), load(wantedLanguage)])) {
    if (result.status === 'rejected') {
      throw result.reason;
    }
  }
}

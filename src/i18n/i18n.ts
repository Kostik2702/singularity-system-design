import i18next, { type PostProcessorModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import type {
  Language,
  TranslationModule,
  TranslationResources,
} from '@/common/types/i18n/languages';
import { LANGUAGE } from '@/common/constants/shared/language';
import { I18N_NAMESPACE } from '@/common/constants/i18n/i18n-namespace';
import en from './locales/en.json';
import { LANGUAGES, isLanguage } from './languages';
import { changeSettled, contractsWait } from './namespaces';

const FALLBACK = LANGUAGE.en satisfies Language;
const PSEUDO = 'qps';
const PSEUDO_PROCESSOR = 'pseudo';
const NS = I18N_NAMESPACE.translation;

/** How long startup waits for a translation file before it shows the screen without it. */
export const STARTUP_LIMIT_MS = 3000;

// Keys are typed by en.json, so a typo in `t('...')` fails typecheck. The ru/uk plural forms
// (_few, _many) are not in the types: the locale test compares them.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: typeof I18N_NAMESPACE.translation;
    resources: TranslationResources;
  }
}

// en is bundled as the fallback. Loaded languages are added here to survive a repeated `init`.
const resources: Record<string, Record<string, object>> = { [FALLBACK]: { [NS]: en } };

// the bundler cuts chunks by the literal paths in `import()`
const LOADERS: Record<Exclude<Language, typeof FALLBACK>, () => Promise<TranslationModule>> = {
  ru: () => import('./locales/ru.json'),
  uk: () => import('./locales/uk.json'),
};

const loading = new Map<Language, Promise<void>>();
// Files given up on: waiting for one of them again would double the startup limit.
const expired = new Set<Language>();
// Number of the last choice: a file that arrives after a later choice does not change the screen.
let choice = 0;

function preferredTags(): readonly string[] {
  if (typeof navigator === 'undefined') {
    return [];
  }

  if (navigator.languages && navigator.languages.length > 0) {
    return navigator.languages;
  }

  return [navigator.language];
}

export function detectLanguage(): Language {
  for (const tag of preferredTags()) {
    const base = tag?.toLowerCase().split(/[-_]/)[0] ?? '';

    if (isLanguage(base)) {
      return base;
    }
  }

  return FALLBACK;
}

/** A pseudo-language for tests, so only the address can switch it on. */
function isPseudoRequested(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  return new URLSearchParams(window.location.search).get('lang') === PSEUDO;
}

const pseudoProcessor: PostProcessorModule = {
  type: 'postProcessor',
  name: PSEUDO_PROCESSOR,
  process: (value: string) => `⟦${value}⟧`,
};

let hasAttachedPlugins = false;

// The only writer of `<html lang>`: a screen reader picks its voice by it.
// The event comes both at `init` and at every language change.
function syncHtmlLang(lng: string): void {
  if (typeof document === 'undefined') {
    return;
  }

  document.documentElement.lang = isLanguage(lng) ? lng : FALLBACK;
}

/**
 * `null` means the system language. Synchronous, so a language whose strings are not loaded yet is
 * not switched on and the screen stays in en: `setLanguage` loads it.
 */
export function initI18n(lang: Language | null): typeof i18next {
  if (!hasAttachedPlugins) {
    i18next.use(initReactI18next).use(pseudoProcessor);
    i18next.on('languageChanged', syncHtmlLang);
    hasAttachedPlugins = true;
  }

  choice += 1;
  const wanted = lang ?? detectLanguage();

  void i18next.init({
    resources,
    lng: resources[wanted]?.[NS] ? wanted : FALLBACK,
    fallbackLng: FALLBACK,
    supportedLngs: [...LANGUAGES],
    initAsync: false,
    interpolation: { escapeValue: false },
    returnNull: false,
    postProcess: isPseudoRequested() ? [PSEUDO_PROCESSOR] : false,
  });

  return i18next;
}

function load(lang: keyof typeof LOADERS): Promise<void> {
  let pending = loading.get(lang);

  if (pending === undefined) {
    pending = LOADERS[lang]()
      .then((module) => {
        i18next.addResourceBundle(lang, NS, module.default);
      })
      .finally(() => loading.delete(lang));
    loading.set(lang, pending);
  }

  return pending;
}

function within(pending: Promise<void>, lang: Language, limitMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      expired.add(lang);
      reject(new Error(`no answer in ${limitMs} ms`));
    }, limitMs);

    pending.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * The only way to change the language. Never rejects: without the main file the old language stays.
 * `limitMs` is for startup only: a late file changes nothing, but the next choice of it is instant.
 */
export function setLanguage(lang: Language, limitMs?: number): Promise<unknown> {
  const mine = ++choice;
  // asked at the change, not at the choice: the contracts view may have opened while the file loaded
  const change = (): Promise<unknown> | undefined => {
    if (mine !== choice) {
      return undefined;
    }

    const waiting = contractsWait(lang);

    if (waiting === null) {
      return changeSettled(lang);
    }

    return waiting.then(() => (mine === choice ? changeSettled(lang) : undefined));
  };

  if (lang === FALLBACK || i18next.hasResourceBundle(lang, NS)) {
    return Promise.resolve(change());
  }

  const refused = (reason: unknown): void => {
    console.error(`Translation "${lang}" is not loaded`, reason);
  };

  if (limitMs !== undefined && expired.has(lang)) {
    refused(new Error('no answer earlier'));

    return Promise.resolve();
  }

  const pending = load(lang);
  const awaited = limitMs === undefined ? pending : within(pending, lang, limitMs);

  return awaited.then(change, refused);
}

// Loading and error screens show text before the settings are known, so the import alone gives en.
// `main.tsx` turns on the system language before the first render, `boot` the language of the settings.
initI18n(null);

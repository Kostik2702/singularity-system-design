import i18next, { type PostProcessorModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
// Только типы: сами строки пространства contracts грузит namespaces.ts отдельным чанком.
import type contractsEn from './locales/contracts/en.json';
import { LANGUAGES, isLanguage } from './languages';
import type { Language } from './languages';

const FALLBACK = 'en' satisfies Language;
const PSEUDO = 'qps';
const PSEUDO_PROCESSOR = 'pseudo';
const NS = 'translation';
/** Сколько запуск ждёт файл перевода, прежде чем показать экран без него. */
export const STARTUP_LIMIT_MS = 3000;

// Ключи типизируются по en.json: опечатка в t('...') ловится typecheck.
// Формы числительных ru/uk (_few, _many) в типы не входят, их сверяет тест локалей.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof en; contracts: typeof contractsEn };
  }
}

// en вшит: он запасной. Остальные языки дописываются сюда после загрузки и переживают повторный `init`.
const resources: Record<string, Record<string, object>> = { [FALLBACK]: { [NS]: en } };

// Литералы в `import()` нужны сборщику: по ним он режет чанки.
const LOADERS: Record<Exclude<Language, typeof FALLBACK>, () => Promise<{ default: object }>> = {
  ru: () => import('./locales/ru.json'),
  uk: () => import('./locales/uk.json'),
};

const loading = new Map<Language, Promise<void>>();
// Файлы, которых уже не дождались: второе ожидание того же файла удвоило бы предел запуска.
const expired = new Set<Language>();
// Номер последнего выбора языка: файл, пришедший после более позднего выбора, экран не меняет.
let choice = 0;

/** Язык системы из navigator.languages (по порядку предпочтений), иначе en. */
export function detectLanguage(): Language {
  const preferred =
    typeof navigator === 'undefined'
      ? []
      : navigator.languages && navigator.languages.length > 0
        ? navigator.languages
        : [navigator.language];
  for (const tag of preferred) {
    const base = tag?.toLowerCase().split(/[-_]/)[0] ?? '';
    if (isLanguage(base)) return base;
  }
  return FALLBACK;
}

/** Тестовый псевдоязык: только параметр адреса ?lang=qps, любое другое значение игнорируется. */
function isPseudoRequested(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('lang') === PSEUDO;
}

const pseudoProcessor: PostProcessorModule = {
  type: 'postProcessor',
  name: PSEUDO_PROCESSOR,
  process: (value: string) => `⟦${value}⟧`,
};

let pluginsAttached = false;

// Единственное место, где язык попадает в <html lang>: экранный диктор выбирает голос по нему.
// Событие приходит и при init, и при каждой смене языка.
function syncHtmlLang(lng: string): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = isLanguage(lng) ? lng : FALLBACK;
}

/**
 * Инициализирует переводы. `null` - определить язык системы. Синхронно: язык, строки которого ещё не
 * загружены, не включается (экран остаётся на en), его загружает `setLanguage`.
 */
export function initI18n(lang: Language | null): typeof i18next {
  if (!pluginsAttached) {
    i18next.use(initReactI18next).use(pseudoProcessor);
    i18next.on('languageChanged', syncHtmlLang);
    pluginsAttached = true;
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
 * Единственный вход для смены языка. Уже загруженный язык включается в этом же вызове; иначе сначала
 * приходят строки, потом меняется язык (и `<html lang>`), из нескольких выборов остаётся последний.
 * Не отклоняется: без файла на экране остаётся прежний язык, причина - в консоли. `limitMs` задаёт
 * только запуск; опоздавший файл экран не меняет, но следующий выбор этого языка мгновенный.
 */
export function setLanguage(lang: Language, limitMs?: number): Promise<unknown> {
  const mine = ++choice;
  if (lang === FALLBACK || i18next.hasResourceBundle(lang, NS)) return i18next.changeLanguage(lang);
  const refused = (reason: unknown): void => {
    console.error(`Translation "${lang}" is not loaded`, reason);
  };
  if (limitMs !== undefined && expired.has(lang)) {
    refused(new Error('no answer earlier'));
    return Promise.resolve();
  }
  const pending = load(lang);
  const awaited = limitMs === undefined ? pending : within(pending, lang, limitMs);
  return awaited.then(() => (mine === choice ? i18next.changeLanguage(lang) : undefined), refused);
}

// Экраны загрузки и ошибки показывают тексты до того, как известны настройки. Импорт модуля даёт en;
// язык системы включает `main.tsx` перед первым рендером, язык настройки - `boot`.
initI18n(null);

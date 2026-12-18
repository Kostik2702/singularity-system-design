import i18next, { type PostProcessorModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import ru from './locales/ru.json';
import uk from './locales/uk.json';
// Только типы: сами строки пространства contracts грузит namespaces.ts отдельным чанком.
import type contractsEn from './locales/contracts/en.json';
import { LANGUAGES, isLanguage } from './languages';
import type { Language } from './languages';

const FALLBACK: Language = 'en';
const PSEUDO = 'qps';
const PSEUDO_PROCESSOR = 'pseudo';

// Ключи типизируются по en.json: опечатка в t('...') ловится typecheck.
// Формы числительных ru/uk (_few, _many) в типы не входят, их сверяет тест локалей.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof en; contracts: typeof contractsEn };
  }
}

const resources = {
  en: { translation: en },
  ru: { translation: ru },
  uk: { translation: uk },
};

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

/** Инициализирует переводы. `null` - определить язык системы. Синхронно: переводы вшиты в сборку. */
export function initI18n(lang: Language | null): typeof i18next {
  if (!pluginsAttached) {
    i18next.use(initReactI18next).use(pseudoProcessor);
    i18next.on('languageChanged', syncHtmlLang);
    pluginsAttached = true;
  }
  void i18next.init({
    resources,
    lng: lang ?? detectLanguage(),
    fallbackLng: FALLBACK,
    supportedLngs: [...LANGUAGES],
    initAsync: false,
    interpolation: { escapeValue: false },
    returnNull: false,
    postProcess: isPseudoRequested() ? [PSEUDO_PROCESSOR] : false,
  });
  return i18next;
}

export function setLanguage(lang: Language): Promise<unknown> {
  return i18next.changeLanguage(lang);
}

// Экраны загрузки и ошибки показывают тексты до того, как известны настройки; `boot` потом только
// переключает язык через `setLanguage`. Импорт модуля идёт раньше первого рендера.
initI18n(null);

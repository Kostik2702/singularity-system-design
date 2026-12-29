import i18next from 'i18next';
import type { Language, TranslationModule } from '../common/types/i18n/languages';
import { LANGUAGE } from '../common/constants/shared/language';
import { isLanguage } from './languages';

/** Пространство строк вида контрактов: не входит в начальный бандл, каждый язык - отдельный чанк. */
export const CONTRACTS_NS = 'contracts';

const FALLBACK: Language = LANGUAGE.en;

// Литералы в `import()` нужны сборщику: по ним он режет чанки.
const LOADERS: Record<Language, () => Promise<TranslationModule>> = {
  en: () => import('./locales/contracts/en.json'),
  ru: () => import('./locales/contracts/ru.json'),
  uk: () => import('./locales/contracts/uk.json'),
};

const loading = new Map<Language, Promise<boolean>>();
let followingLanguage = false;
// Смена через `setLanguage`: файл уже дождались или он отказал, второй раз слушатель его не читает.
let settled = false;

/** Загружает пакет языка; `true`, если пакет добавлен этим вызовом, `false`, если уже был. */
function load(lng: Language): Promise<boolean> {
  if (i18next.hasResourceBundle(lng, CONTRACTS_NS)) {
    return Promise.resolve(false);
  }

  let pending = loading.get(lng);

  if (pending === undefined) {
    pending = LOADERS[lng]()
      .then((module) => {
        i18next.addResourceBundle(lng, CONTRACTS_NS, module.default, true, true);

        return true;
      })
      .finally(() => loading.delete(lng));
    loading.set(lng, pending);
  }

  return pending;
}

function currentLanguage(): Language {
  return isLanguage(i18next.language) ? i18next.language : FALLBACK;
}

function refused(lng: Language, reason: unknown): void {
  console.error(`Contracts translation "${lng}" is not loaded`, reason);
}

/**
 * Чего ждать перед сменой на этот язык: `null` - ничего (строки контрактов никто не просил или они уже
 * есть), иначе обещание прихода файла. Не отклоняется: отказ - одна запись в консоль.
 */
export function contractsWait(lng: Language): Promise<void> | null {
  if (!followingLanguage || i18next.hasResourceBundle(lng, CONTRACTS_NS)) {
    return null;
  }

  return load(lng).then(
    () => undefined,
    (reason: unknown) => refused(lng, reason),
  );
}

/** Смена языка, перед которой всё нужное уже дождались (`contractsWait`). */
export function changeSettled(lng: Language): ReturnType<typeof i18next.changeLanguage> {
  settled = true;

  try {
    return i18next.changeLanguage(lng);
  } finally {
    settled = false;
  }
}

function followLanguage(): void {
  if (followingLanguage) {
    return;
  }

  followingLanguage = true;
  i18next.on('languageChanged', (lng: string) => {
    if (settled || !isLanguage(lng)) {
      return;
    }

    void load(lng).then(
      (added) => {
        // Подгруженный пакет сам не перерисовывает экран; повторная смена на тот же язык - перерисовывает.
        // Только если пакет добавлен: иначе повторная смена вызвала бы этот обработчик снова.
        if (added && i18next.language === lng) {
          void i18next.changeLanguage(lng);
        }
      },
      (reason: unknown) => refused(lng, reason),
    );
  });
}

/**
 * Загружает пространство `contracts` для языка `language` (без него - текущего) и запасного (en) и держит его
 * в ногу с языком интерфейса:
 * `setLanguage` ждёт новый пакет до смены, после `i18next.changeLanguage` он подгружается следом.
 * Отклоняется, когда кончились обе загрузки: к этому мигу видно, есть ли английские строки. Вызывается вместе
 * с чанком вида контрактов, до первого показа строк. Повторный вызов безопасен.
 */
export async function ensureContractsNamespace(language?: string): Promise<void> {
  followLanguage();
  const lng = language !== undefined && isLanguage(language) ? language : currentLanguage();

  for (const result of await Promise.allSettled([load(FALLBACK), load(lng)])) {
    if (result.status === 'rejected') {
      throw result.reason;
    }
  }
}

import i18next from 'i18next';
import { isLanguage } from './languages';
import type { Language } from './languages';

/** Пространство строк вида контрактов: не входит в начальный бандл, каждый язык - отдельный чанк. */
export const CONTRACTS_NS = 'contracts';

const FALLBACK: Language = 'en';

// Литералы в `import()` нужны сборщику: по ним он режет чанки.
const LOADERS: Record<Language, () => Promise<{ default: object }>> = {
  en: () => import('./locales/contracts/en.json'),
  ru: () => import('./locales/contracts/ru.json'),
  uk: () => import('./locales/contracts/uk.json'),
};

const loading = new Map<Language, Promise<boolean>>();
let followingLanguage = false;

/** Загружает пакет языка; `true`, если пакет добавлен этим вызовом, `false`, если уже был. */
function load(lng: Language): Promise<boolean> {
  if (i18next.hasResourceBundle(lng, CONTRACTS_NS)) return Promise.resolve(false);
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

function followLanguage(): void {
  if (followingLanguage) return;
  followingLanguage = true;
  i18next.on('languageChanged', (lng: string) => {
    if (!isLanguage(lng)) return;
    void load(lng).then((added) => {
      // Подгруженный пакет сам не перерисовывает экран; повторная смена на тот же язык - перерисовывает.
      // Только если пакет добавлен: иначе повторная смена вызвала бы этот обработчик снова.
      if (added && i18next.language === lng) void i18next.changeLanguage(lng);
    });
  });
}

/**
 * Загружает пространство `contracts` для текущего языка и запасного (en) и держит его в ногу с языком:
 * при каждой смене языка подгружается новый пакет. Вызывается вместе с чанком вида контрактов,
 * до первого показа строк. Повторный вызов безопасен.
 */
export async function ensureContractsNamespace(): Promise<void> {
  followLanguage();
  const lng = currentLanguage();
  await Promise.all([load(FALLBACK), load(lng)]);
}

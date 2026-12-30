import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The strings are replaced: the test checks loading and switching, not the words of the real files.
vi.mock('./locales/contracts/en.json', () => ({ default: { view: { title: 'Contracts' } } }));
vi.mock('./locales/contracts/ru.json', () => ({ default: { view: { title: 'Контракты' } } }));
vi.mock('./locales/contracts/uk.json', () => ({ default: { view: { title: 'Контракти' } } }));

import * as i18nModule from './index';

// `i18next` is shared by all copies of the module, so the module is not recreated: its bundles are removed
// and the language is set to `en` before each test. The language listener is installed once per module.
beforeEach(async () => {
  window.history.replaceState({}, '', '/');
  await i18nModule.setLanguage('en');
  // Let an installed language listener finish loading and redrawing before the cleanup.
  await i18nModule.ensureContractsNamespace();
  await new Promise((resolve) => setTimeout(resolve, 0));

  for (const language of ['en', 'ru', 'uk']) {
    i18nModule.i18n.removeResourceBundle(language, 'contracts');
  }
});

afterEach(() => vi.restoreAllMocks());

// A key outside the types: the test checks the mechanism, not the dictionary.
function title() {
  return (i18nModule.i18n.t as (key: string, options: object) => string)('view.title', {
    ns: 'contracts',
  });
}

describe('пространство contracts', () => {
  it('до загрузки пакета нет, после - есть для текущего языка и для запасного en', async () => {
    await i18nModule.setLanguage('ru');
    await i18nModule.ensureContractsNamespace();
    expect(i18nModule.i18n.hasResourceBundle('ru', 'contracts')).toBe(true);
    expect(i18nModule.i18n.hasResourceBundle('en', 'contracts')).toBe(true);
    expect(i18nModule.i18n.hasResourceBundle('uk', 'contracts')).toBe(false);
    expect(title()).toBe('Контракты');
  });

  it('после смены языка загружено на новом языке и строки на нём', async () => {
    await i18nModule.ensureContractsNamespace();
    expect(title()).toBe('Contracts');
    await i18nModule.setLanguage('uk');
    await vi.waitFor(() => expect(i18nModule.i18n.hasResourceBundle('uk', 'contracts')).toBe(true));
    expect(title()).toBe('Контракти');
    await i18nModule.setLanguage('ru');
    await vi.waitFor(() => expect(title()).toBe('Контракты'));
  });

  it('смена языка ждёт пакет: подписчики перерисовываются один раз', async () => {
    await i18nModule.ensureContractsNamespace();
    const seen: string[] = [];

    i18nModule.i18n.on('languageChanged', (language) => seen.push(language));
    await i18nModule.setLanguage('ru');
    await i18nModule.setLanguage('en');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['ru', 'en']);
  });

  it('смена в обход setLanguage: после подгрузки приходит ещё один languageChanged', async () => {
    await i18nModule.ensureContractsNamespace();
    const seen: string[] = [];

    i18nModule.i18n.on('languageChanged', (language) => seen.push(language));
    await i18nModule.i18n.changeLanguage('ru');
    await vi.waitFor(() => expect(seen).toEqual(['ru', 'ru']));
    expect(title()).toBe('Контракты');
  });

  it('повторный вызов безопасен и не плодит слушателей', async () => {
    await Promise.all([
      i18nModule.ensureContractsNamespace(),
      i18nModule.ensureContractsNamespace(),
    ]);
    await i18nModule.ensureContractsNamespace();
    const seen: string[] = [];

    i18nModule.i18n.on('languageChanged', (language) => seen.push(language));
    await i18nModule.setLanguage('uk');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['uk']);
  });
});

describe('пространство contracts для языка выгрузки (SSD-964)', () => {
  it('грузит названный язык и en, а не язык интерфейса', async () => {
    await i18nModule.setLanguage('uk');
    await vi.waitFor(() => expect(i18nModule.i18n.hasResourceBundle('uk', 'contracts')).toBe(true));
    i18nModule.i18n.removeResourceBundle('uk', 'contracts');
    await i18nModule.ensureContractsNamespace('ru');
    expect(i18nModule.i18n.hasResourceBundle('ru', 'contracts')).toBe(true);
    expect(i18nModule.i18n.hasResourceBundle('en', 'contracts')).toBe(true);
    expect(i18nModule.i18n.hasResourceBundle('uk', 'contracts')).toBe(false);
  });

  it('незнакомый язык - как без языка', async () => {
    await i18nModule.setLanguage('ru');
    i18nModule.i18n.removeResourceBundle('ru', 'contracts');
    await i18nModule.ensureContractsNamespace('de');
    expect(i18nModule.i18n.hasResourceBundle('ru', 'contracts')).toBe(true);
  });
});

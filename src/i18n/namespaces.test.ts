import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Строки подменены: настоящие файлы пока пустые, а тест проверяет загрузку и переключение.
vi.mock('./locales/contracts/en.json', () => ({ default: { view: { title: 'Contracts' } } }));
vi.mock('./locales/contracts/ru.json', () => ({ default: { view: { title: 'Контракты' } } }));
vi.mock('./locales/contracts/uk.json', () => ({ default: { view: { title: 'Контракти' } } }));

import * as mod from './index';

// i18next - общий для всех копий модуля пакет, поэтому модуль не пересоздаётся: перед каждым тестом
// пакеты пространства убираются, язык - en. Слушатель языка модуль ставит один раз за жизнь.
beforeEach(async () => {
  window.history.replaceState({}, '', '/');
  await mod.setLanguage('en');
  // Дать слушателю языка (если он уже стоит) дозагрузить и перерисовать, и только потом чистить.
  await mod.ensureContractsNamespace();
  await new Promise((resolve) => setTimeout(resolve, 0));

  for (const lng of ['en', 'ru', 'uk']) {
    mod.i18n.removeResourceBundle(lng, 'contracts');
  }
});
afterEach(() => vi.restoreAllMocks());

// Ключ вне типов (файлы пока пусты): тест проверяет механизм, не словарь.
function title() {
  return (mod.i18n.t as (key: string, options: object) => string)('view.title', {
    ns: 'contracts',
  });
}

describe('пространство contracts', () => {
  it('до загрузки пакета нет, после - есть для текущего языка и для запасного en', async () => {
    await mod.setLanguage('ru');
    await mod.ensureContractsNamespace();
    expect(mod.i18n.hasResourceBundle('ru', 'contracts')).toBe(true);
    expect(mod.i18n.hasResourceBundle('en', 'contracts')).toBe(true);
    expect(mod.i18n.hasResourceBundle('uk', 'contracts')).toBe(false);
    expect(title()).toBe('Контракты');
  });

  it('после смены языка загружено на новом языке и строки на нём', async () => {
    await mod.ensureContractsNamespace();
    expect(title()).toBe('Contracts');
    await mod.setLanguage('uk');
    await vi.waitFor(() => expect(mod.i18n.hasResourceBundle('uk', 'contracts')).toBe(true));
    expect(title()).toBe('Контракти');
    await mod.setLanguage('ru');
    await vi.waitFor(() => expect(title()).toBe('Контракты'));
  });

  it('смена языка ждёт пакет: подписчики перерисовываются один раз', async () => {
    await mod.ensureContractsNamespace();
    const seen: string[] = [];

    mod.i18n.on('languageChanged', (lng) => seen.push(lng));
    await mod.setLanguage('ru');
    await mod.setLanguage('en');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['ru', 'en']);
  });

  it('смена в обход setLanguage: после подгрузки приходит ещё один languageChanged', async () => {
    await mod.ensureContractsNamespace();
    const seen: string[] = [];

    mod.i18n.on('languageChanged', (lng) => seen.push(lng));
    await mod.i18n.changeLanguage('ru');
    await vi.waitFor(() => expect(seen).toEqual(['ru', 'ru']));
    expect(title()).toBe('Контракты');
  });

  it('повторный вызов безопасен и не плодит слушателей', async () => {
    await Promise.all([mod.ensureContractsNamespace(), mod.ensureContractsNamespace()]);
    await mod.ensureContractsNamespace();
    const seen: string[] = [];

    mod.i18n.on('languageChanged', (lng) => seen.push(lng));
    await mod.setLanguage('uk');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['uk']);
  });
});

describe('пространство contracts для языка выгрузки (SSD-964)', () => {
  it('грузит названный язык и en, а не язык интерфейса', async () => {
    await mod.setLanguage('uk');
    await vi.waitFor(() => expect(mod.i18n.hasResourceBundle('uk', 'contracts')).toBe(true));
    mod.i18n.removeResourceBundle('uk', 'contracts');
    await mod.ensureContractsNamespace('ru');
    expect(mod.i18n.hasResourceBundle('ru', 'contracts')).toBe(true);
    expect(mod.i18n.hasResourceBundle('en', 'contracts')).toBe(true);
    expect(mod.i18n.hasResourceBundle('uk', 'contracts')).toBe(false);
  });

  it('незнакомый язык - как без языка', async () => {
    await mod.setLanguage('ru');
    mod.i18n.removeResourceBundle('ru', 'contracts');
    await mod.ensureContractsNamespace('de');
    expect(mod.i18n.hasResourceBundle('ru', 'contracts')).toBe(true);
  });
});

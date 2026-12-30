import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectLanguage, i18n, initI18n, setLanguage } from './index';

interface NavigatorMock {
  languages?: readonly string[] | undefined;
  language?: string;
}

function mockNavigator({ languages, language = '' }: NavigatorMock): void {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages as string[]);
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(language);
}

function setUrl(search: string): void {
  window.history.replaceState({}, '', `/${search}`);
}

beforeEach(() => setUrl(''));

afterEach(() => {
  vi.restoreAllMocks();
  setUrl('');
});

describe('detectLanguage', () => {
  it.each([
    [['en-US'], 'en'],
    [['en-GB'], 'en'],
    [['ru-RU'], 'ru'],
    [['ru'], 'ru'],
    [['uk-UA'], 'uk'],
    [['UK'], 'uk'],
    [['de-DE', 'uk-UA', 'en'], 'uk'],
    [['uk-UA', 'ru-RU'], 'uk'],
    [['ru-RU', 'uk-UA'], 'ru'],
  ] as const)('%j -> %s', (languages, expected) => {
    mockNavigator({ languages });
    expect(detectLanguage()).toBe(expected);
  });

  it.each([[['de-DE']], [['fr', 'ja-JP']], [['be-BY']], [['']], [[]]] as const)(
    'неподдерживаемое %j -> en',
    (languages) => {
      mockNavigator({ languages });
      expect(detectLanguage()).toBe('en');
    },
  );

  it('без navigator.languages берёт navigator.language', () => {
    mockNavigator({ language: 'ru-RU' });
    expect(detectLanguage()).toBe('ru');
  });

  it('без всякой информации -> en', () => {
    mockNavigator({ language: '' });
    expect(detectLanguage()).toBe('en');
  });
});

describe('импорт модуля', () => {
  it('даёт переводы на en, а запуск включает язык системы, загрузив его файл', async () => {
    vi.resetModules();
    mockNavigator({ languages: ['ru-RU'] });
    const fresh = await import('./index');

    expect(fresh.i18n.isInitialized).toBe(true);
    expect(fresh.i18n.t('common.save')).toBe('Save');
    await fresh.setLanguage(fresh.detectLanguage(), fresh.STARTUP_LIMIT_MS);
    expect(fresh.i18n.t('common.save')).toBe('Сохранить');
  });
});

describe('initI18n / setLanguage', () => {
  it('null определяет язык системы', () => {
    mockNavigator({ languages: ['uk-UA'] });
    initI18n(null);
    expect(i18n.t('common.save')).toBe('Зберегти');
  });

  it('явный язык важнее языка системы', () => {
    mockNavigator({ languages: ['uk-UA'] });
    initI18n('ru');
    expect(i18n.t('common.save')).toBe('Сохранить');
  });

  it('setLanguage переключает язык', async () => {
    initI18n('en');
    expect(i18n.t('common.cancel')).toBe('Cancel');
    await setLanguage('uk');
    expect(i18n.t('common.cancel')).toBe('Скасувати');
    await setLanguage('ru');
    expect(i18n.t('common.cancel')).toBe('Отмена');
  });

  it('все общие ключи переводятся на трёх языках', () => {
    const expected = {
      en: ['Save', 'Cancel', 'Delete', 'Done'],
      ru: ['Сохранить', 'Отмена', 'Удалить', 'Готово'],
      uk: ['Зберегти', 'Скасувати', 'Видалити', 'Готово'],
    } as const;

    for (const language of ['en', 'ru', 'uk'] as const) {
      initI18n(language);
      expect([
        i18n.t('common.save'),
        i18n.t('common.cancel'),
        i18n.t('common.delete'),
        i18n.t('common.done'),
      ]).toEqual(expected[language]);
    }
  });
});

describe('формы числительных', () => {
  // The expected strings are written by hand.
  const nodes = {
    en: { 0: '0 nodes', 1: '1 node', 2: '2 nodes', 5: '5 nodes', 21: '21 nodes', 101: '101 nodes' },
    ru: {
      0: '0 узлов',
      1: '1 узел',
      2: '2 узла',
      4: '4 узла',
      5: '5 узлов',
      11: '11 узлов',
      12: '12 узлов',
      14: '14 узлов',
      21: '21 узел',
      22: '22 узла',
      25: '25 узлов',
      101: '101 узел',
      111: '111 узлов',
    },
    uk: {
      0: '0 вузлів',
      1: '1 вузол',
      2: '2 вузли',
      4: '4 вузли',
      5: '5 вузлів',
      11: '11 вузлів',
      12: '12 вузлів',
      14: '14 вузлів',
      21: '21 вузол',
      22: '22 вузли',
      25: '25 вузлів',
      101: '101 вузол',
      111: '111 вузлів',
    },
  } as const;
  const edges = {
    en: { 1: '1 edge', 2: '2 edges' },
    ru: { 1: '1 связь', 2: '2 связи', 5: '5 связей', 21: '21 связь', 11: '11 связей' },
    uk: { 1: '1 зв’язок', 2: '2 зв’язки', 5: '5 зв’язків', 21: '21 зв’язок', 11: '11 зв’язків' },
  } as const;

  for (const language of ['en', 'ru', 'uk'] as const) {
    it(`узлы, ${language}`, () => {
      initI18n(language);

      for (const [count, text] of Object.entries(nodes[language])) {
        expect(i18n.t('count.nodes', { count: Number(count) }), `${language} ${count}`).toBe(text);
      }
    });

    it(`связи, ${language}`, () => {
      initI18n(language);

      for (const [count, text] of Object.entries(edges[language])) {
        expect(i18n.t('count.edges', { count: Number(count) }), `${language} ${count}`).toBe(text);
      }
    });
  }
});

describe('псевдоязык ?lang=qps', () => {
  it('оборачивает простую строку', () => {
    setUrl('?lang=qps');
    initI18n('en');
    expect(i18n.t('common.save')).toBe('⟦Save⟧');
  });

  it('оборачивает строку с числом, форма числительных сохраняется', () => {
    setUrl('?lang=qps');
    initI18n('ru');
    expect(i18n.t('count.nodes', { count: 2 })).toBe('⟦2 узла⟧');
    expect(i18n.t('count.nodes', { count: 5 })).toBe('⟦5 узлов⟧');
  });

  it('работает при определении языка системы и после setLanguage', async () => {
    setUrl('?lang=qps');
    mockNavigator({ languages: ['uk-UA'] });
    initI18n(null);
    expect(i18n.t('common.done')).toBe('⟦Готово⟧');
    await setLanguage('en');
    expect(i18n.t('common.done')).toBe('⟦Done⟧');
  });

  it('оборачивает каждую переведённую строку, не только избранные', () => {
    setUrl('?lang=qps');
    initI18n('en');

    for (const key of ['common.save', 'common.cancel', 'common.delete', 'common.done'] as const) {
      expect(i18n.t(key)).toMatch(/^⟦.+⟧$/);
    }
  });

  it('другое значение параметра язык не меняет и строки не оборачивает', () => {
    setUrl('?lang=ru');
    initI18n('en');
    expect(i18n.t('common.save')).toBe('Save');
  });

  it('без параметра строки не оборачиваются, и после qps обёртка не остаётся', () => {
    setUrl('?lang=qps');
    initI18n('en');
    setUrl('');
    initI18n('en');
    expect(i18n.t('common.save')).toBe('Save');
  });
});

describe('<html lang>', () => {
  it('следует языку интерфейса: старт и каждая смена', async () => {
    initI18n('ru');
    expect(document.documentElement.lang).toBe('ru');

    for (const language of ['uk', 'en', 'ru'] as const) {
      await setLanguage(language);
      expect(document.documentElement.lang).toBe(language);
    }
  });

  it('при старте с языком системы ставит его, при неподдерживаемом - en', () => {
    mockNavigator({ languages: ['uk-UA'] });
    initI18n(null);
    expect(document.documentElement.lang).toBe('uk');
    mockNavigator({ languages: ['de-DE'] });
    initI18n(null);
    expect(document.documentElement.lang).toBe('en');
  });

  it('импорт модуля ставит lang=en, запуск - язык системы вместе с его строками', async () => {
    document.documentElement.lang = 'zz';
    vi.resetModules();
    mockNavigator({ languages: ['ru-RU'] });
    const fresh = await import('./index');

    expect(document.documentElement.lang).toBe('en');
    await fresh.setLanguage(fresh.detectLanguage(), fresh.STARTUP_LIMIT_MS);
    expect(document.documentElement.lang).toBe('ru');
  });
});

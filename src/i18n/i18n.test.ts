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
    'unsupported %j → en',
    (languages) => {
      mockNavigator({ languages });
      expect(detectLanguage()).toBe('en');
    },
  );

  it('without navigator.languages takes navigator.language', () => {
    mockNavigator({ language: 'ru-RU' });
    expect(detectLanguage()).toBe('ru');
  });

  it('without any information → en', () => {
    mockNavigator({ language: '' });
    expect(detectLanguage()).toBe('en');
  });
});

describe('module import', () => {
  it('gives en translations, and startup switches on the system language after loading its file', async () => {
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
  it('null detects the system language', () => {
    mockNavigator({ languages: ['uk-UA'] });
    initI18n(null);
    expect(i18n.t('common.save')).toBe('Зберегти');
  });

  it('an explicit language beats the system language', () => {
    mockNavigator({ languages: ['uk-UA'] });
    initI18n('ru');
    expect(i18n.t('common.save')).toBe('Сохранить');
  });

  it('setLanguage switches the language', async () => {
    initI18n('en');
    expect(i18n.t('common.cancel')).toBe('Cancel');
    await setLanguage('uk');
    expect(i18n.t('common.cancel')).toBe('Скасувати');
    await setLanguage('ru');
    expect(i18n.t('common.cancel')).toBe('Отмена');
  });

  it('all common keys are translated in three languages', () => {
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

describe('plural forms', () => {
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
    it(`nodes, ${language}`, () => {
      initI18n(language);

      for (const [count, text] of Object.entries(nodes[language])) {
        expect(i18n.t('count.nodes', { count: Number(count) }), `${language} ${count}`).toBe(text);
      }
    });

    it(`edges, ${language}`, () => {
      initI18n(language);

      for (const [count, text] of Object.entries(edges[language])) {
        expect(i18n.t('count.edges', { count: Number(count) }), `${language} ${count}`).toBe(text);
      }
    });
  }
});

describe('pseudo-language ?lang=qps', () => {
  it('wraps a plain string', () => {
    setUrl('?lang=qps');
    initI18n('en');
    expect(i18n.t('common.save')).toBe('⟦Save⟧');
  });

  it('wraps a string with a number, the plural form stays', () => {
    setUrl('?lang=qps');
    initI18n('ru');
    expect(i18n.t('count.nodes', { count: 2 })).toBe('⟦2 узла⟧');
    expect(i18n.t('count.nodes', { count: 5 })).toBe('⟦5 узлов⟧');
  });

  it('works with system language detection and after setLanguage', async () => {
    setUrl('?lang=qps');
    mockNavigator({ languages: ['uk-UA'] });
    initI18n(null);
    expect(i18n.t('common.done')).toBe('⟦Готово⟧');
    await setLanguage('en');
    expect(i18n.t('common.done')).toBe('⟦Done⟧');
  });

  it('wraps every translated string, not only selected ones', () => {
    setUrl('?lang=qps');
    initI18n('en');

    for (const key of ['common.save', 'common.cancel', 'common.delete', 'common.done'] as const) {
      expect(i18n.t(key)).toMatch(/^⟦.+⟧$/);
    }
  });

  it('another parameter value leaves the language alone and wraps no strings', () => {
    setUrl('?lang=ru');
    initI18n('en');
    expect(i18n.t('common.save')).toBe('Save');
  });

  it('without the parameter strings are not wrapped, and no wrapper is left after qps', () => {
    setUrl('?lang=qps');
    initI18n('en');
    setUrl('');
    initI18n('en');
    expect(i18n.t('common.save')).toBe('Save');
  });
});

describe('<html lang>', () => {
  it('follows the interface language: startup and every change', async () => {
    initI18n('ru');
    expect(document.documentElement.lang).toBe('ru');

    for (const language of ['uk', 'en', 'ru'] as const) {
      await setLanguage(language);
      expect(document.documentElement.lang).toBe(language);
    }
  });

  it('at startup with the system language sets it, with an unsupported one en', () => {
    mockNavigator({ languages: ['uk-UA'] });
    initI18n(null);
    expect(document.documentElement.lang).toBe('uk');
    mockNavigator({ languages: ['de-DE'] });
    initI18n(null);
    expect(document.documentElement.lang).toBe('en');
  });

  it('module import sets lang=en, startup the system language together with its strings', async () => {
    document.documentElement.lang = 'zz';
    vi.resetModules();
    mockNavigator({ languages: ['ru-RU'] });
    const fresh = await import('./index');

    expect(document.documentElement.lang).toBe('en');
    await fresh.setLanguage(fresh.detectLanguage(), fresh.STARTUP_LIMIT_MS);
    expect(document.documentElement.lang).toBe('ru');
  });
});

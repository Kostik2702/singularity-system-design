import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import ru from './locales/ru.json';
import uk from './locales/uk.json';
import {
  flattenTranslations,
  hasSchemaPlaceholder,
  keysSayingSchema,
} from './locales/test-support';

const PLURAL = /_(zero|one|two|few|many|other)$/;
// Exactly these plural forms are required: en has one and other, ru and uk have one, few and many.
const FORMS = {
  en: ['one', 'other'],
  ru: ['one', 'few', 'many'],
  uk: ['one', 'few', 'many'],
} as const;

const flat = {
  en: flattenTranslations(en),
  ru: flattenTranslations(ru),
  uk: flattenTranslations(uk),
};

function baseOf(key: string) {
  return key.replace(PLURAL, '');
}

function bases(language: keyof typeof flat) {
  return [...new Set(Object.keys(flat[language]).map(baseOf))].sort();
}

function formsOf(language: keyof typeof flat, base: string) {
  return Object.keys(flat[language])
    .filter((keyName) => baseOf(keyName) === base && PLURAL.test(keyName))
    .map((keyName) => keyName.slice(base.length + 1))
    .sort();
}

describe('locales', () => {
  it('contain the required common keys', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const key of ['common.save', 'common.cancel', 'common.delete', 'common.done']) {
        expect(Object.keys(flat[language]), `${language}: ${key}`).toContain(key);
      }

      expect(bases(language)).toEqual(expect.arrayContaining(['count.nodes', 'count.edges']));
    }
  });

  it('en: no text says "schema" outside a placeholder', () => {
    const offendingKeys = keysSayingSchema(flat.en);

    // Without texts or a placeholder to skip, an empty list would prove nothing
    expect(Object.keys(flat.en).length, 'no texts found').toBeGreaterThan(0);
    expect(hasSchemaPlaceholder(flat.en), 'no "{{schema}}" placeholder').toBe(true);
    expect(offendingKeys).toEqual([]);
  });

  it('have one set of keys (plural forms are compared by the base key)', () => {
    expect(bases('ru')).toEqual(bases('en'));
    expect(bases('uk')).toEqual(bases('en'));
  });

  it('have no empty values', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const [key, value] of Object.entries(flat[language])) {
        expect(typeof value, `${language}: ${key}`).toBe('string');
        expect((value as string).trim(), `${language}: ${key}`).not.toBe('');
      }
    }
  });

  it('each plural key has exactly the forms the language needs', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      const pluralBases = new Set(
        ['en', 'ru', 'uk'].flatMap((locale) =>
          Object.keys(flat[locale as keyof typeof flat])
            .filter((keyName) => PLURAL.test(keyName))
            .map(baseOf),
        ),
      );

      expect(pluralBases.size, 'no plural keys found').toBeGreaterThan(0);

      for (const base of pluralBases) {
        expect(formsOf(language, base), `${language}: ${base}`).toEqual(
          [...FORMS[language]].sort(),
        );
      }
    }
  });

  it('keys look like <area>.<name> (2-4 levels), plural forms always contain {{count}}', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const key of Object.keys(flat[language])) {
        expect(key, language).toMatch(/^[a-z]+(\.[A-Za-z]+){1,3}(_[a-z]+)?$/);

        if (PLURAL.test(key)) {
          expect(flat[language][key], `${language}: ${key}`).toContain('{{count}}');
        }
      }
    }
  });

  // Strings that are the same in every language by meaning: the product name and "ID".
  // Each new entry is a decision that a word is not translated.
  const SAME_IN_ALL_LANGUAGES = ['projects.appName', 'editor.inspector.id'];

  it('the translation exceptions exist (the list does not go stale)', () => {
    for (const key of SAME_IN_ALL_LANGUAGES) {
      expect(Object.keys(flat.en), key).toContain(key);
    }
  });

  // Only the keys present in both en and the language are compared: en has no _few and _many forms,
  // and their completeness is checked above.
  for (const language of ['ru', 'uk'] as const) {
    it(`${language}: no value is copied from en except the explicit exceptions`, () => {
      const copied = Object.keys(flat.en).filter(
        (key) =>
          key in flat[language] &&
          flat[language][key] === flat.en[key] &&
          !SAME_IN_ALL_LANGUAGES.includes(key),
      );

      expect(copied).toEqual([]);
    });

    it(`${language}: every translated value contains Cyrillic`, () => {
      const latinOnly = Object.entries(flat[language]).filter(
        ([key, value]) =>
          !SAME_IN_ALL_LANGUAGES.includes(key) && !/\p{Script=Cyrillic}/u.test(String(value)),
      );

      expect(latinOnly).toEqual([]);
    });
  }

  it('uk is not a copy of ru: only a minority of values match (common words like "Назад" happen)', () => {
    const keys = Object.keys(flat.uk).filter((key) => key in flat.ru);
    const same = keys.filter((key) => flat.uk[key] === flat.ru[key]);

    expect(keys.length).toBeGreaterThan(0);
    expect(same.length / keys.length, `matching values: ${same.join(', ')}`).toBeLessThan(0.5);

    // Control keys whose words differ between the languages.
    for (const key of ['common.save', 'common.cancel', 'common.delete']) {
      expect(flat.uk[key], key).not.toBe(flat.ru[key]);
    }
  });
});

// Keys added ahead of the features that will use them.
const EPIC_KEYS = [
  'editor.inspector.bendHint',
  'editor.canvas.addBend',
  'editor.canvas.panHint',
  'editor.status.boxSelectHint',
  'editor.screen.alerts.duplicateEdge',
  'editor.screen.alerts.duplicateEdgeRetyped',
  'editor.screen.loadingProject',
  'projects.loading',
  'editor.screen.heading',
  'editor.left.diagramsLabel',
  'editor.inspector.label',
  'projects.create.duplicate',
  'projects.create.nameRequired',
  'projects.emptyTitle',
  'projects.emptyHint',
  'projects.folderNote',
  'editor.left.nameDuplicate',
  'editor.left.newDiagramName',
  'editor.left.diagramNamePlaceholder',
  'editor.left.deleteDiagramConfirm',
  'errors.writeFailed',
  'errors.readFailed',
  'errors.folderUnavailable',
  'projects.createFailed',
  'projects.corrupted',
  'projects.newerVersion',
  'projects.unreadable',
  'closing.leaveTitle',
  'closing.leaveDescription',
  'editor.inspector.noEdges',
  'editor.inspector.selectedBreakdown',
];

describe('interface texts', () => {
  it('every key of Appendix A is in all three languages', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const key of EPIC_KEYS) {
        expect(Object.keys(flat[language]), `${language}: ${key}`).toContain(key);
      }
    }
  });

  it('en: no "«" and "»" quotes, only “ ”', () => {
    const bad = Object.entries(flat.en).filter(([, value]) => /[«»]/.test(String(value)));

    expect(bad.map(([keyName]) => keyName)).toEqual([]);
  });

  // The owner decided that messages name the type as the palette does ("Note").
  // The heading of the Markdown export (export.markdown.notes) stays a word of the language.
  for (const language of ['ru', 'uk'] as const) {
    it(`${language}: editor.screen.alerts.* messages do not call the type a "note"`, () => {
      const bad = Object.entries(flat[language]).filter(
        ([keyName, value]) =>
          keyName.startsWith('editor.screen.alerts.') && /заметк|нотатк/i.test(String(value)),
      );

      expect(bad.map(([keyName]) => keyName)).toEqual([]);
      expect(flat[language]['export.markdown.notes']).toMatch(/^(Заметки|Нотатки)$/);
    });
  }

  // A hint is a sentence, so it ends with a full stop; titles and labels do not.
  it('hints (*.hint, *Hint) end with a period in all languages', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      const hints = Object.entries(flat[language]).filter(([keyName]) =>
        /(^|\.)(hint|[a-zA-Z]*Hint)$/.test(keyName),
      );

      expect(hints.length, `${language}: no hints found`).toBeGreaterThan(8);
      const bad = hints.filter(([, hint]) => !String(hint).endsWith('.'));

      expect(bad.map(([keyName]) => `${language}: ${keyName}`)).toEqual([]);
    }
  });

  it('the autosave hint names Ctrl+S and ⌘S', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      expect(flat[language]['settings.autosave.hint'], language).toContain('Ctrl+S');
      expect(flat[language]['settings.autosave.hint'], language).toContain('⌘S');
    }
  });

  it('the Markdown format name is consistent across languages', () => {
    expect(flat.ru['export.format.markdown.title']).toBe('Спецификация в Markdown');
    expect(flat.uk['export.format.markdown.title']).toBe('Специфікація в Markdown');
    expect(flat.en['export.format.markdown.title']).toBe('Markdown specification');
  });
});

import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import ru from './locales/ru.json';
import uk from './locales/uk.json';

const PLURAL = /_(zero|one|two|few|many|other)$/;
// Формы числительных обязательны ровно в этих наборах: en - one/other, ru и uk - one/few/many.
const FORMS = {
  en: ['one', 'other'],
  ru: ['one', 'few', 'many'],
  uk: ['one', 'few', 'many'],
} as const;

function flatten(obj: object, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [keyName, value] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${keyName}` : keyName;

    if (value !== null && typeof value === 'object') {
      Object.assign(out, flatten(value, key));
    } else {
      out[key] = value;
    }
  }

  return out;
}

const flat = { en: flatten(en), ru: flatten(ru), uk: flatten(uk) };

function baseOf(key: string) {
  return key.replace(PLURAL, '');
}

function bases(lang: keyof typeof flat) {
  return [...new Set(Object.keys(flat[lang]).map(baseOf))].sort();
}

function formsOf(lang: keyof typeof flat, base: string) {
  return Object.keys(flat[lang])
    .filter((keyName) => baseOf(keyName) === base && PLURAL.test(keyName))
    .map((keyName) => keyName.slice(base.length + 1))
    .sort();
}

describe('locales', () => {
  it('содержат обязательные общие ключи', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      for (const key of ['common.save', 'common.cancel', 'common.delete', 'common.done']) {
        expect(Object.keys(flat[lang]), `${lang}: ${key}`).toContain(key);
      }

      expect(bases(lang)).toEqual(expect.arrayContaining(['count.nodes', 'count.edges']));
    }
  });

  it('имеют один набор ключей (формы числительных сверяются по базовому ключу)', () => {
    expect(bases('ru')).toEqual(bases('en'));
    expect(bases('uk')).toEqual(bases('en'));
  });

  it('не имеют пустых значений', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      for (const [key, value] of Object.entries(flat[lang])) {
        expect(typeof value, `${lang}: ${key}`).toBe('string');
        expect((value as string).trim(), `${lang}: ${key}`).not.toBe('');
      }
    }
  });

  it('у каждого ключа-числительного ровно нужные формы языка', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      const pluralBases = new Set(
        ['en', 'ru', 'uk'].flatMap((locale) =>
          Object.keys(flat[locale as keyof typeof flat])
            .filter((keyName) => PLURAL.test(keyName))
            .map(baseOf),
        ),
      );

      expect(pluralBases.size, 'числительные найдены').toBeGreaterThan(0);

      for (const base of pluralBases) {
        expect(formsOf(lang, base), `${lang}: ${base}`).toEqual([...FORMS[lang]].sort());
      }
    }
  });

  it('ключи вида <область>.<имя> (2-4 уровня), формы числительных везде содержат {{count}}', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      for (const key of Object.keys(flat[lang])) {
        expect(key, lang).toMatch(/^[a-z]+(\.[A-Za-z]+){1,3}(_[a-z]+)?$/);

        if (PLURAL.test(key)) {
          expect(flat[lang][key], `${lang}: ${key}`).toContain('{{count}}');
        }
      }
    }
  });

  // Строки, которые одинаковы во всех языках по смыслу: имя продукта и сокращение «ID».
  // Список короткий и явный: каждая новая запись - решение, что слово не переводится.
  const SAME_IN_ALL_LANGUAGES = ['projects.appName', 'editor.inspector.id'];

  it('исключения из перевода существуют (список не устаревает)', () => {
    for (const key of SAME_IN_ALL_LANGUAGES) {
      expect(Object.keys(flat.en), key).toContain(key);
    }
  });

  // Сравнение по ключам, есть и в en, и в языке: формы числительных ru/uk (_few, _many) в en нет,
  // их полнота проверена выше.
  for (const lang of ['ru', 'uk'] as const) {
    it(`${lang}: ни одно значение не скопировано из en, кроме явных исключений`, () => {
      const copied = Object.keys(flat.en).filter(
        (key) =>
          key in flat[lang] &&
          flat[lang][key] === flat.en[key] &&
          !SAME_IN_ALL_LANGUAGES.includes(key),
      );

      expect(copied).toEqual([]);
    });

    it(`${lang}: каждое переводимое значение содержит кириллицу`, () => {
      const latinOnly = Object.entries(flat[lang]).filter(
        ([key, value]) =>
          !SAME_IN_ALL_LANGUAGES.includes(key) && !/\p{Script=Cyrillic}/u.test(String(value)),
      );

      expect(latinOnly).toEqual([]);
    });
  }

  it('uk не копия ru: совпадает с ru меньшая часть значений (общие слова вроде «Назад» бывают)', () => {
    const keys = Object.keys(flat.uk).filter((key) => key in flat.ru);
    const same = keys.filter((key) => flat.uk[key] === flat.ru[key]);

    expect(keys.length).toBeGreaterThan(0);
    expect(same.length / keys.length, `совпали: ${same.join(', ')}`).toBeLessThan(0.5);

    // Контрольные ключи, где слова в языках различаются.
    for (const key of ['common.save', 'common.cancel', 'common.delete']) {
      expect(flat.uk[key], key).not.toBe(flat.ru[key]);
    }
  });
});

// Ключи, которые завела UX-12 для задач эпика SSD-336 (Приложение A спецификации): код их подхватит позже.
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

describe('тексты интерфейса', () => {
  it('каждый ключ Приложения A есть во всех трёх языках', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      for (const key of EPIC_KEYS) {
        expect(Object.keys(flat[lang]), `${lang}: ${key}`).toContain(key);
      }
    }
  });

  it('en: нет кавычек « и », только “ ”', () => {
    const bad = Object.entries(flat.en).filter(([, value]) => /[«»]/.test(String(value)));

    expect(bad.map(([keyName]) => keyName)).toEqual([]);
  });

  // Решение владельца (C-03): в сообщениях тип назван как в палитре («Note»), не «заметкой».
  // Заголовок раздела Markdown-экспорта (export.markdown.notes) остаётся словом языка.
  for (const lang of ['ru', 'uk'] as const) {
    it(`${lang}: сообщения editor.screen.alerts.* не называют тип «заметкой»`, () => {
      const bad = Object.entries(flat[lang]).filter(
        ([keyName, value]) =>
          keyName.startsWith('editor.screen.alerts.') && /заметк|нотатк/i.test(String(value)),
      );

      expect(bad.map(([keyName]) => keyName)).toEqual([]);
      expect(flat[lang]['export.markdown.notes']).toMatch(/^(Заметки|Нотатки)$/);
    });
  }

  // Правило точек: подсказка — предложение, поэтому с точкой; заголовки и подписи без точки.
  it('подсказки (*.hint, *Hint) во всех языках заканчиваются точкой', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      const hints = Object.entries(flat[lang]).filter(([keyName]) =>
        /(^|\.)(hint|[a-zA-Z]*Hint)$/.test(keyName),
      );

      expect(hints.length, `${lang}: подсказки найдены`).toBeGreaterThan(8);
      const bad = hints.filter(([, hint]) => !String(hint).endsWith('.'));

      expect(bad.map(([keyName]) => `${lang}: ${keyName}`)).toEqual([]);
    }
  });

  it('подсказка автосохранения называет Ctrl+S и ⌘S', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      expect(flat[lang]['settings.autosave.hint'], lang).toContain('Ctrl+S');
      expect(flat[lang]['settings.autosave.hint'], lang).toContain('⌘S');
    }
  });

  it('название формата Markdown согласовано между языками', () => {
    expect(flat.ru['export.format.markdown.title']).toBe('Спецификация в Markdown');
    expect(flat.uk['export.format.markdown.title']).toBe('Специфікація в Markdown');
    expect(flat.en['export.format.markdown.title']).toBe('Markdown specification');
  });
});

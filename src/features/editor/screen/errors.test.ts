import type { TFunction } from 'i18next';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project, ProjectError } from '@/common/types/storage/projects/project';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { ModelError } from '@/model/ops';
import { contractsBlockOf, noticeText, ProjectOpError, saveErrorText } from './errors';

function rejected(code: ConstructorParameters<typeof ModelError>[0]) {
  return { kind: 'rejected', error: new ModelError(code, 'x') } as const;
}

beforeAll(() => initI18n('en'));
afterAll(() => setLanguage('en'));

function text(notice: Parameters<typeof noticeText>[1]) {
  return noticeText(i18n.t as TFunction, notice);
}

describe.each(['en', 'ru', 'uk'] as const)('noticeText in %s', (language) => {
  beforeAll(() => setLanguage(language));

  it('note_edge has its own text, different from the general refusal and from the empty name one', () => {
    const noteEdge = text(rejected('note_edge'));

    expect(noteEdge).not.toBe('');
    expect(noteEdge).not.toBe(text(rejected('not_found')));
    expect(noteEdge).not.toBe(text(rejected('empty_name')));
    expect(noteEdge).not.toMatch(/editor\.screen/);
  });

  it('the other codes still get the general refusal', () => {
    expect(text(rejected('not_found'))).toBe(text(rejected('duplicate_id')));
  });

  it('the duplicate edge texts carry the names of the nodes and the type, and differ from each other', () => {
    const data = { from: 'Client', to: 'Service', type: 'Generic' } as const;
    const refused = text({ kind: 'duplicateEdge', ...data });
    const retyped = text({ kind: 'duplicateEdgeRetyped', ...data });

    for (const message of [refused, retyped]) {
      expect(message).toContain('Client');
      expect(message).toContain('Service');
      expect(message).toContain('Generic');
      expect(message).not.toMatch(/editor\.screen|\{\{/);
    }

    expect(refused).not.toBe(retyped);
  });

  it('the dropped edges text carries the number', () => {
    for (const count of [1, 2, 5, 21]) {
      expect(text({ kind: 'noteEdgesDropped', count })).toContain(String(count));
    }
  });
});

describe('texts of note_edge, quoted', () => {
  it('en', async () => {
    await setLanguage('en');
    expect(text(rejected('note_edge'))).toBe(
      'The change was not applied: a note cannot have edges.',
    );
  });

  it('ru', async () => {
    await setLanguage('ru');
    expect(text(rejected('note_edge'))).toBe(
      'Изменение не применено: к узлу Note нельзя провести связь.',
    );
  });

  it('uk', async () => {
    await setLanguage('uk');
    expect(text(rejected('note_edge'))).toBe(
      'Зміну не застосовано: до вузла Note не можна провести зв’язок.',
    );
  });
});

describe('the unsaved notice of a part that is only in the window', () => {
  const cases = [
    {
      language: 'ru',
      windowOnlyPart: 'schema',
      expected: 'Схема остаётся открытой: она есть только в этом окне, на диск не записана.',
    },
    {
      language: 'ru',
      windowOnlyPart: 'contracts',
      expected:
        'Схема остаётся открытой: её контракты есть только в этом окне, на диск не записаны.',
    },
    {
      language: 'en',
      windowOnlyPart: 'schema',
      expected:
        'The diagram stays open: it exists only in this window and has not been written to disk.',
    },
    {
      language: 'en',
      windowOnlyPart: 'contracts',
      expected:
        'The diagram stays open: its contracts exist only in this window and have not been written to disk.',
    },
    {
      language: 'uk',
      windowOnlyPart: 'schema',
      expected: 'Схема залишається відкритою: вона є лише в цьому вікні, на диск її не записано.',
    },
    {
      language: 'uk',
      windowOnlyPart: 'contracts',
      expected:
        'Схема залишається відкритою: її контракти є лише в цьому вікні, на диск їх не записано.',
    },
    {
      language: 'en',
      windowOnlyPart: 'contracts_with_sheet_edit',
      expected:
        'The diagram stays open: its contracts exist only in this window and have not been written to disk.',
    },
    {
      language: 'en',
      windowOnlyPart: undefined,
      expected: 'Unsaved changes could not be saved. The current diagram stays open.',
    },
  ] as const;

  for (const { language, windowOnlyPart, expected } of cases) {
    it(`reads in ${language} for ${windowOnlyPart ?? 'no part'}`, async () => {
      await setLanguage(language);

      expect(text({ kind: 'unsaved', windowOnlyPart })).toBe(expected);
    });
  }
});

describe('the plural of the dropped edges text', () => {
  it.each([
    ['en', 1, 'removed 1 edge attached'],
    ['en', 2, 'removed 2 edges attached'],
    ['ru', 1, 'убрана 1 связь'],
    ['ru', 2, 'убраны 2 связи'],
    ['ru', 5, 'убрано 5 связей'],
    ['ru', 21, 'убрана 21 связь'],
    ['uk', 1, 'прибрано 1 зв’язок'],
    ['uk', 3, 'прибрано 3 зв’язки'],
    ['uk', 5, 'прибрано 5 зв’язків'],
  ] as const)('%s, %i', async (language, count, expected) => {
    await setLanguage(language);
    expect(text({ kind: 'noteEdgesDropped', count })).toContain(expected);
  });
});

describe('the plural of the removed layout entries text', () => {
  it.each([
    ['en', 1, 'removed 1 saved position '],
    ['en', 2, 'removed 2 saved positions'],
    ['en', 5, 'removed 5 saved positions'],
    ['ru', 1, 'убрана 1 запись'],
    ['ru', 2, 'убраны 2 записи'],
    ['ru', 5, 'убрано 5 записей'],
    ['uk', 1, 'прибрано 1 запис '],
    ['uk', 2, 'прибрано 2 записи'],
    ['uk', 5, 'прибрано 5 записів'],
  ] as const)('%s, %i', async (language, count, expected) => {
    await setLanguage(language);
    expect(text({ kind: 'orphanLayout', count })).toContain(expected);
  });
});

describe('the phase of the failure in a notice and in the save text', () => {
  const PATH = '/notes/p/schemas/a.json';
  const io = { code: 'io', path: PATH } as const;

  beforeAll(() => setLanguage('en'));

  it('a failed load says the file could not be read, not written', () => {
    const out = text({ kind: 'load', name: 'A', error: io });

    expect(out).toBe(
      `Could not open the diagram “A”. Check that the file is in place and readable. File: ${PATH}`,
    );
    expect(out).not.toMatch(/Could not.*Could not/);
  });

  it.each([
    ['create', 'Could not create the diagram.'],
    ['rename', 'Could not rename the diagram.'],
    ['delete', 'Could not delete the diagram.'],
  ] as const)('a failed %s says the file could not be written, not read', (kind, head) => {
    const out = text({ kind, error: io });

    expect(out).toBe(`${head} Check that the folder is writable and try again. File: ${PATH}`);
    expect(out).not.toMatch(/Could not.*Could not/);
  });

  it('a failed save carries the reason of the project failure', () => {
    expect(saveErrorText(i18n.t as TFunction, new ProjectOpError(io))).toBe(
      `Could not save the diagram. Check that the folder is writable and try again. File: ${PATH}`,
    );
    expect(
      saveErrorText(i18n.t as TFunction, new ProjectOpError({ code: 'corrupt', path: PATH })),
    ).toBe(
      `Could not save the diagram. The file is damaged. Restore it from a copy or delete it. Path: ${PATH}`,
    );
  });

  it('a failed save with an error of another kind has no reason and no trailing space', () => {
    expect(saveErrorText(i18n.t as TFunction, new Error('boom'))).toBe(
      'Could not save the diagram.',
    );
    expect(saveErrorText(i18n.t as TFunction, null)).toBe('Could not save the diagram.');
  });
});

describe('no repeated "failed" in a notice, any language', () => {
  const PATH = '/notes/p/schemas/a.json';
  const repeat = {
    en: /Could not.*Could not/,
    ru: /Не удалось.*Не удалось/,
    uk: /Не вдалося.*Не вдалося/,
  };

  it.each(['en', 'ru', 'uk'] as const)('%s', async (language) => {
    await setLanguage(language);

    for (const code of ['io', 'not_found', 'corrupt', 'newer_version'] as const) {
      const error = { code, path: PATH } as const;
      const notices = [
        { kind: 'load', name: 'A', error },
        { kind: 'create', error },
        { kind: 'rename', error },
        { kind: 'delete', error },
      ] as const;

      for (const notice of notices) {
        const out = text(notice);

        expect(out, `${language} ${notice.kind} ${code}`).not.toMatch(repeat[language]);
        expect(out.endsWith(PATH)).toBe(true);
      }

      expect(saveErrorText(i18n.t as TFunction, new ProjectOpError(error))).not.toMatch(
        repeat[language],
      );
    }
  });
});

describe('contractsBlockOf: every error of loadContracts is one reason of a block', () => {
  const PATH = '/p/schemas/a.contracts.json';
  const project = {
    dir: '/p',
    manifest: {
      schemas: [
        { id: 'sch_a', name: 'Alpha', file: 'schemas/a.json' },
        { id: 'sch_pay', name: 'Payments', file: 'schemas/a.contracts.json' },
      ],
    },
  } as unknown as Project;
  const block = (error: ProjectError) => contractsBlockOf(error, project);

  it('contracts_path_conflict: conflict, the owner by id', () => {
    expect(block({ code: 'contracts_path_conflict', path: PATH, ownerName: 'Payments' })).toEqual({
      code: 'conflict',
      path: PATH,
      ownerId: 'sch_pay',
    });
  });

  it('contracts_path_conflict: two schemas with one name, the id of the error names the real owner', () => {
    const twins = {
      dir: '/p',
      manifest: {
        schemas: [
          { id: 'sch_first', name: 'Twin', file: 'schemas/first.json' },
          { id: 'sch_second', name: 'Twin', file: 'schemas/a.contracts.json' },
        ],
      },
    } as unknown as Project;

    expect(
      contractsBlockOf(
        { code: 'contracts_path_conflict', path: PATH, ownerName: 'Twin', ownerId: 'sch_second' },
        twins,
      ),
    ).toEqual({ code: 'conflict', path: PATH, ownerId: 'sch_second' });
  });

  describe('contracts_path_conflict with a shared contracts file (clash)', () => {
    const shared = (extra: Partial<ProjectError>): ProjectError => ({
      code: 'contracts_path_conflict',
      path: PATH,
      ownerName: 'Payments',
      ownerId: 'sch_pay',
      clash: 'contracts',
      ...extra,
    });

    it('the file of the error goes into the block with the clash', () => {
      expect(block(shared({ ownerFile: 'schemas/pay.json' }))).toEqual({
        code: 'conflict',
        path: PATH,
        ownerId: 'sch_pay',
        clash: 'contracts',
        ownerFile: 'schemas/pay.json',
      });
    });

    it('an error without the file: the schema file of the owner by id from the manifest', () => {
      expect(block(shared({}))).toEqual({
        code: 'conflict',
        path: PATH,
        ownerId: 'sch_pay',
        clash: 'contracts',
        ownerFile: 'schemas/a.contracts.json',
      });
    });

    it('an error without the id and the file: the entry found by name', () => {
      expect(block(shared({ ownerId: undefined }))).toEqual({
        code: 'conflict',
        path: PATH,
        ownerId: 'sch_pay',
        clash: 'contracts',
        ownerFile: 'schemas/a.contracts.json',
      });
    });

    it('no file anywhere: no clash in the block (the old text, nothing invented)', () => {
      const none = block(shared({ ownerId: 'sch_gone', ownerName: 'Gone' }));

      expect(none).toEqual({ code: 'conflict', path: PATH, ownerId: 'sch_gone' });
      expect(none).not.toHaveProperty('clash');
      expect(none).not.toHaveProperty('ownerFile');
    });

    it('an ordinary conflict never gets the clash, even with a file in the error', () => {
      const plain = block({
        code: 'contracts_path_conflict',
        path: PATH,
        ownerName: 'Payments',
        ownerId: 'sch_pay',
        ownerFile: 'schemas/pay.json',
      });

      expect(plain).toEqual({ code: 'conflict', path: PATH, ownerId: 'sch_pay' });
      expect(plain).not.toHaveProperty('ownerFile');
    });
  });

  it('corrupt carries a code of the first error, never the message of the engine', () => {
    const formatErrors = [
      { code: 'invalid_json', line: 7, message: 'Unexpected token } in JSON at position 41' },
      { code: 'invalid_json', line: 9, message: 'second' },
    ] as ProjectError['formatErrors'];

    expect(block({ code: 'corrupt', path: PATH, formatErrors })).toEqual({
      code: 'corrupt',
      path: PATH,
      reason: { kind: 'json', line: 7 },
    });
    expect(block({ code: 'corrupt', path: PATH })).toEqual({ code: 'corrupt', path: PATH });
  });

  it('corrupt: a wrong shape carries the place; the root has its own mark', () => {
    const at = (path: string | undefined) =>
      block({
        code: 'corrupt',
        path: PATH,
        formatErrors: [{ code: 'invalid_shape', path, message: 'File root must be a JSON object' }],
      });

    expect(at('formatVersion')).toEqual({
      code: 'corrupt',
      path: PATH,
      reason: { kind: 'shape', at: 'formatVersion' },
    });
    expect(at('')).toEqual({ code: 'corrupt', path: PATH, reason: { kind: 'shape', at: '' } });
    expect(at(undefined)).toEqual({
      code: 'corrupt',
      path: PATH,
      reason: { kind: 'shape', at: '' },
    });
  });

  it('corrupt: invalid JSON without a line has no detail', () => {
    const formatErrors = [{ code: 'invalid_json', message: 'raw' }] as ProjectError['formatErrors'];

    expect(block({ code: 'corrupt', path: PATH, formatErrors })).toEqual({
      code: 'corrupt',
      path: PATH,
    });
  });

  it('newer_version', () => {
    expect(block({ code: 'newer_version', path: PATH })).toEqual({
      code: 'newer_version',
      path: PATH,
    });
  });

  it.each(['schema_not_found', 'unsafe_path'] as const)(
    '%s is io with the code in detail',
    (code) => {
      expect(block({ code, path: '/p' })).toEqual({ code: 'io', path: '/p', detail: code });
    },
  );

  it.each(['io', 'not_found', 'invalid_name', 'schema_mismatch'] as const)(
    '%s is io without a detail',
    (code) => {
      expect(block({ code, path: PATH })).toEqual({ code: 'io', path: PATH });
    },
  );
});

describe('the one-time message about the copy of the contracts file', () => {
  it.each(['en', 'ru', 'uk'] as const)(
    '%s: carries the path of the copy, no raw key or placeholder',
    async (language) => {
      await setLanguage(language);
      const out = text({
        kind: 'contractsAside',
        path: '/p/schemas/a.contracts.20261218T102030Z.bak.json',
      });

      expect(out).toContain('/p/schemas/a.contracts.20261218T102030Z.bak.json');
      expect(out).not.toMatch(/\{\{|editor\.screen/);
    },
  );
});

describe('the message about contracts of edges that are not in the schema', () => {
  it.each(['en', 'ru', 'uk'] as const)('%s: a text of its own with the path', async (language) => {
    await setLanguage(language);
    const path = '/p/schemas/a.contracts.20261218T102030Z.bak.json';
    const out = text({ kind: 'contractsAside', path, hasDropped: true });

    expect(out).toContain(path);
    expect(out).not.toMatch(/\{\{|editor\.screen/);
    expect(out).not.toBe(text({ kind: 'contractsAside', path }));
  });
});

describe('the message about a contracts file that had an entry twice', () => {
  const path = '/p/schemas/a.contracts.20261218T102030Z.bak.json';
  const repeated = { kind: 'contractsAside', path, hasRepeatedKey: true } as const;

  it.each([
    [
      'ru',
      `В файле контрактов одна и та же запись повторялась, приложение прочитало только последнюю. Прежний файл сохранён рядом как ${path}; записаны контракты из приложения.`,
    ],
    [
      'en',
      `The contracts file had the same entry more than once, and the app read only the last one. The previous file has been kept next to it as ${path}; the contracts from the app were saved.`,
    ],
    [
      'uk',
      `У файлі контрактів один і той самий запис повторювався, застосунок прочитав лише останній. Попередній файл збережено поруч як ${path}; записано контракти із застосунку.`,
    ],
  ] as const)('%s: the words of the reason with the path', async (language, words) => {
    await setLanguage(language);

    expect(text(repeated)).toBe(words);
  });

  it('is named before the lost edges and the change outside the app', async () => {
    await setLanguage('en');

    const out = text({ ...repeated, hasDropped: true, isChanged: true });

    expect(out).toBe(text(repeated));
  });

  it('gives way to the owner of another file', async () => {
    await setLanguage('en');

    const out = text({ ...repeated, other: 'unknown' });

    expect(out).toBe(text({ kind: 'contractsAside', path, other: 'unknown' }));
  });
});

describe('the one-time message about "Start over" of a corrupt or foreign file', () => {
  it.each(['en', 'ru', 'uk'] as const)(
    '%s: the path of the copy, no raw key or placeholder',
    async (language) => {
      await setLanguage(language);
      const path = '/p/schemas/a.contracts.20261218T102030Z.bak.json';
      const out = text({ kind: 'contractsStartedOver', path });

      expect(out).toContain(path);
      expect(out).not.toMatch(/\{\{|editor\.screen/);
      expect(out).not.toBe(text({ kind: 'contractsAside', path }));
    },
  );
});

describe('the notice of a view that failed', () => {
  it.each(['en', 'ru', 'uk'] as const)('%s: a text of its own, no raw key', async (language) => {
    await setLanguage(language);
    const out = text({ kind: 'viewFailed' });

    expect(out).not.toBe('');
    expect(out).not.toMatch(/\{\{|app\.error/);
  });
});

describe('the messages about a copy of another file', () => {
  const path = '/p/schemas/b.contracts.20261218T102030Z.bak.json';
  const other = { owner: 'Orders', file: 'a.contracts.json' };

  it.each(['en', 'ru', 'uk'] as const)('%s: the owner, the path and the name', async (language) => {
    await setLanguage(language);
    const written = text({ kind: 'contractsAside', path, other });
    const started = text({ kind: 'contractsStartedOver', path, other });

    for (const out of [written, started]) {
      for (const part of [path, 'Orders', 'a.contracts.json']) {
        expect(out).toContain(part);
      }

      expect(out).not.toMatch(/\{\{|editor\.screen/);
    }

    expect(written).not.toBe(started);
    const nobody = text({ kind: 'contractsAside', path, other: 'unknown' });

    expect(nobody).toContain(path);
    expect(nobody).not.toMatch(/\{\{|editor\.screen/);
    expect(nobody).not.toBe(text({ kind: 'contractsAside', path }));
  });
});

describe('the messages about a copy of a sheet file', () => {
  const notice = { kind: 'sheetAside', name: 'Orders', path: '/p/schemas/a.bak.json' } as const;

  it.each([
    [
      'ru',
      'Файл схемы «Orders» изменили вне приложения, пока она была открыта. Изменённый файл сохранён рядом как /p/schemas/a.bak.json; записана схема из приложения.',
      'В файле схемы «Orders» одна и та же запись повторялась, приложение прочитало только последнюю. Прежний файл сохранён рядом как /p/schemas/a.bak.json; записана схема из приложения.',
    ],
    [
      'en',
      'The file of diagram “Orders” was changed outside the app while the diagram was open. The changed file has been kept next to it as /p/schemas/a.bak.json; the diagram from the app was saved.',
      'The file of diagram “Orders” had the same entry more than once, and the app read only the last one. The previous file has been kept next to it as /p/schemas/a.bak.json; the diagram from the app was saved.',
    ],
    [
      'uk',
      'Файл схеми «Orders» змінили поза застосунком, поки вона була відкрита. Змінений файл збережено поруч як /p/schemas/a.bak.json; записано схему із застосунку.',
      'У файлі схеми «Orders» один і той самий запис повторювався, застосунок прочитав лише останній. Попередній файл збережено поруч як /p/schemas/a.bak.json; записано схему із застосунку.',
    ],
  ])('%s: the change and the repeated key', async (language, changed, repeated) => {
    await setLanguage(language as 'en' | 'ru' | 'uk');

    const said = {
      changed: text(notice),
      repeated: text({ ...notice, hasRepeatedKey: true }),
    };

    expect(said).toEqual({ changed, repeated });
  });
});

describe('the message about a kept sheet of a schema that is not in the project', () => {
  const notice = { kind: 'deletedFileKept', name: 'Orders', path: '/p/a.json' } as const;
  const owner = '{{path}} $t(errors.fileTooNew) "<b>"';

  it.each([
    [
      'ru',
      'Схема «Orders» удалена, а файл /p/a.json оставлен: в нём лежит другая схема, «{{path}} $t(errors.fileTooNew) "<b>"», и в этом проекте её нет.',
      'Схема «Orders» удалена, а файл /p/a.json оставлен: в нём лежит не эта схема.',
    ],
    [
      'en',
      'The diagram “Orders” was deleted, but the file /p/a.json was kept: it holds another diagram, “{{path}} $t(errors.fileTooNew) "<b>"”, which is not in this project.',
      'The diagram “Orders” was deleted, but the file /p/a.json was kept: it does not hold this diagram.',
    ],
    [
      'uk',
      'Схему «Orders» видалено, а файл /p/a.json залишено: у ньому лежить інша схема, «{{path}} $t(errors.fileTooNew) "<b>"», і в цьому проєкті її немає.',
      'Схему «Orders» видалено, а файл /p/a.json залишено: у ньому лежить не ця схема.',
    ],
  ] as const)(
    'says in %s whose the file is, as written, or that it is not this one',
    async (language, named, nameless) => {
      await setLanguage(language);

      const said = {
        named: text({ ...notice, ownerId: 'sch_z', owner }),
        nameless: text({ ...notice, ownerId: 'sch_z', owner: '' }),
      };

      expect(said).toEqual({ named, nameless });
    },
  );
});

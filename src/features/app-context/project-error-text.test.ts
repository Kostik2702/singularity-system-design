import type { TFunction } from 'i18next';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ProjectErrorPhase } from '@/common/types/features/app-context/project-error-text';
import type { ProjectError, ProjectErrorCode } from '@/common/types/storage/projects/project';
import { i18n, initI18n, setLanguage } from '@/i18n';
import {
  errorReason,
  failedPathText,
  ProjectOpError,
  projectErrorText,
} from './project-error-text';

// Returns "<key>|<path>" so a test sees both the key and what was put into it.
const t = ((key: string, options?: { path?: string }) =>
  `${key}|${options?.path ?? ''}`) as unknown as TFunction;

const PATH = '/notes/a.json';

// Expectations taken from the code before the texts were gathered here: describeProjectError (read, write),
// failureReason of the close guard (write), the row of the projects list (list).
const EXPECTED: Record<ProjectErrorPhase, Record<ProjectErrorCode, string>> = {
  read: {
    not_found: `errors.readFailed|${PATH}`,
    corrupt: `errors.fileCorrupted|${PATH}`,
    newer_version: `errors.fileTooNew|${PATH}`,
    io: `errors.readFailed|${PATH}`,
    invalid_name: `errors.readFailed|${PATH}`,
    schema_not_found: `errors.readFailed|${PATH}`,
    unsafe_path: `errors.readFailed|${PATH}`,
    manifest_unreadable: `errors.manifestIo|${PATH}`,
    project_mismatch: `errors.projectMismatch|${PATH}`,
  },
  write: {
    not_found: `errors.writeFailed|${PATH}`,
    corrupt: `errors.fileCorrupted|${PATH}`,
    newer_version: `errors.fileTooNew|${PATH}`,
    io: `errors.writeFailed|${PATH}`,
    invalid_name: `errors.writeFailed|${PATH}`,
    schema_not_found: `errors.writeFailed|${PATH}`,
    unsafe_path: `errors.writeFailed|${PATH}`,
    manifest_unreadable: `errors.manifestIo|${PATH}`,
    project_mismatch: `errors.projectMismatch|${PATH}`,
  },
  list: {
    not_found: 'projects.unreadable|',
    corrupt: 'projects.corrupted|',
    newer_version: 'projects.newerVersion|',
    io: 'projects.unreadable|',
    invalid_name: 'projects.unreadable|',
    schema_not_found: 'projects.unreadable|',
    unsafe_path: 'projects.unreadable|',
    manifest_unreadable: 'projects.unreadable|',
    project_mismatch: 'projects.unreadable|',
  },
};

/** An error with the fields of a project failure that is not one. */
class LookalikeError extends Error {
  projectError = { code: 'io', path: PATH };

  constructor() {
    super('x');
  }
}

describe('projectErrorText', () => {
  const cases = (Object.keys(EXPECTED) as ProjectErrorPhase[]).flatMap((phase) =>
    (Object.keys(EXPECTED[phase]) as ProjectErrorCode[]).map(
      (code) => [phase, code, EXPECTED[phase][code]] as const,
    ),
  );

  it.each(cases)('phase %s, code %s -> %s', (phase, code, expected) => {
    expect(projectErrorText(t, { code, path: PATH }, phase)).toBe(expected);
  });

  it('the table has a row for every phase and a cell for every code', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(['list', 'read', 'write']);

    for (const phase of Object.keys(EXPECTED) as ProjectErrorPhase[]) {
      expect(Object.keys(EXPECTED[phase]).sort()).toEqual([
        'corrupt',
        'invalid_name',
        'io',
        'manifest_unreadable',
        'newer_version',
        'not_found',
        'project_mismatch',
        'schema_not_found',
        'unsafe_path',
      ]);
    }
  });
});

const PATH2 = '/p/a.json';

describe('contracts codes', () => {
  const owner = (key: string, options?: { path?: string; owner?: string }) =>
    `${key}|${options?.path}|${options?.owner}`;
  const to = owner as unknown as TFunction;

  it.each(['read', 'write'] as const)(
    'contracts_path_conflict names the owner, phase %s',
    (phase) => {
      expect(
        projectErrorText(
          to,
          { code: 'contracts_path_conflict', path: PATH, ownerName: 'Payments' },
          phase,
        ),
      ).toBe(`errors.contractsPathConflict|${PATH}|Payments`);
    },
  );

  it.each(['read', 'write'] as const)(
    'contracts_path_conflict without ownerName uses the no-owner text, phase %s',
    (phase) => {
      expect(projectErrorText(to, { code: 'contracts_path_conflict', path: PATH }, phase)).toBe(
        `errors.contractsPathConflictNoOwner|${PATH}|undefined`,
      );
    },
  );

  it.each(['read', 'write'] as const)('schema_mismatch has its own text, phase %s', (phase) => {
    expect(
      projectErrorText(to, { code: 'schema_mismatch', path: PATH, schemaId: 's2' }, phase),
    ).toBe(`errors.contractsSchemaMismatch|${PATH}|undefined`);
  });

  it('the list phase keeps the generic row', () => {
    for (const code of ['contracts_path_conflict', 'schema_mismatch'] as const) {
      expect(projectErrorText(t, { code, path: PATH }, 'list')).toBe('projects.unreadable|');
    }
  });

  it('errorReason carries them', () => {
    expect(
      errorReason(to, new ProjectOpError({ code: 'schema_mismatch', path: PATH, schemaId: 'x' })),
    ).toBe(`errors.contractsSchemaMismatch|${PATH}|undefined`);
  });

  it.each(['read', 'write'] as const)(
    'contracts_path_conflict with an empty ownerName uses the no-owner text, phase %s',
    (phase) => {
      expect(
        projectErrorText(to, { code: 'contracts_path_conflict', path: PATH, ownerName: '' }, phase),
      ).toBe(`errors.contractsPathConflictNoOwner|${PATH}|undefined`);
    },
  );

  describe('clash: contracts', () => {
    const fakeTranslate = ((
      key: string,
      options?: { path?: string; owner?: string; file?: string },
    ) => `${key}|${options?.path}|${options?.owner}|${options?.file}`) as unknown as TFunction;
    const base = {
      code: 'contracts_path_conflict',
      path: PATH,
      ownerName: 'Payments',
    } as const;

    it.each(['read', 'write'] as const)('own text with the file name only, phase %s', (phase) => {
      expect(
        projectErrorText(
          fakeTranslate,
          { ...base, clash: 'contracts', ownerFile: 'schemas/sub/pay.json' },
          phase,
        ),
      ).toBe(`errors.contractsPathConflictContracts|${PATH}|Payments|pay.json`);
    });

    it('clash without ownerFile keeps the owner text', () => {
      expect(projectErrorText(fakeTranslate, { ...base, clash: 'contracts' }, 'write')).toBe(
        `errors.contractsPathConflict|${PATH}|Payments|undefined`,
      );
    });

    it('an ordinary conflict keeps the owner text', () => {
      expect(
        projectErrorText(fakeTranslate, { ...base, ownerFile: 'schemas/pay.json' }, 'write'),
      ).toBe(`errors.contractsPathConflict|${PATH}|Payments|undefined`);
    });

    it('without ownerName the no-owner text', () => {
      expect(
        projectErrorText(
          fakeTranslate,
          { code: 'contracts_path_conflict', path: PATH, clash: 'contracts', ownerFile: 'a.json' },
          'write',
        ),
      ).toBe(`errors.contractsPathConflictNoOwner|${PATH}|undefined|undefined`);
    });

    // Expected texts are typed out from the approved mock, not read from the locale files.
    const VERBATIM = {
      en: `The path ${PATH} is the contracts file of the diagram “Payments” (pay.json). Two diagrams cannot share one contracts file. Rename the file of one of the diagrams by hand — the file and its entry in project.json — and open the project again.`,
      ru: `Путь ${PATH} — это файл контрактов схемы «Payments» (pay.json). Две схемы не могут делить один файл контрактов. Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.`,
      uk: `Шлях ${PATH} — це файл контрактів схеми «Payments» (pay.json). Дві схеми не можуть ділити один файл контрактів. Перейменуйте файл однієї зі схем вручну — сам файл і його запис у project.json — і відкрийте проєкт знову.`,
    } as const;

    it.each(['en', 'ru', 'uk'] as const)('real text in %s, word for word', (language) => {
      initI18n('en');
      setLanguage(language);
      const error = { ...base, clash: 'contracts', ownerFile: 'schemas/pay.json' } as const;

      expect(projectErrorText(i18n.t as TFunction, error, 'write')).toBe(VERBATIM[language]);
    });
  });

  // Runs after the test, also when it fails halfway; the canary below sees a language left behind.
  afterEach(() => setLanguage('en'));

  it('real texts: en and ru, not the folder advice, no placeholders left', () => {
    initI18n('en');
    {
      const conflict = {
        code: 'contracts_path_conflict',
        path: PATH2,
        ownerName: 'Payments',
      } as const;
      const mismatch = { code: 'schema_mismatch', path: PATH2, schemaId: 'x' } as const;

      setLanguage('en');
      expect(projectErrorText(i18n.t as TFunction, conflict, 'write')).toBe(
        `The path ${PATH2} is taken by the file of the diagram “Payments”. Rename the file of one of the diagrams by hand — the file and its entry in project.json — and open the project again.`,
      );
      expect(projectErrorText(i18n.t as TFunction, mismatch, 'write')).toBe(
        `The file ${PATH2} was written for another diagram. The diagram files seem to have been swapped by hand.`,
      );
      setLanguage('ru');
      expect(projectErrorText(i18n.t as TFunction, conflict, 'write')).toBe(
        `Путь ${PATH2} занят файлом схемы «Payments». Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.`,
      );
      expect(projectErrorText(i18n.t as TFunction, mismatch, 'write')).toBe(
        `Файл ${PATH2} записан для другой схемы. Похоже, файлы схем переставили вручную.`,
      );

      for (const noOwner of [
        { code: 'contracts_path_conflict', path: PATH2 },
        { code: 'contracts_path_conflict', path: PATH2, ownerName: '' },
      ] as const) {
        for (const language of ['en', 'ru', 'uk'] as const) {
          setLanguage(language);
          const out = projectErrorText(i18n.t as TFunction, noOwner, 'write');

          expect(out, language).toContain(PATH2);
          expect(out, language).not.toMatch(/[«»“”]|undefined|\{\{/);
        }
      }
    }
  });

  it('the language is back to en after the real texts test', () => {
    expect(i18n.language).toBe('en');
  });
});

describe('failedPathText', () => {
  it('read and write name the path with their own key', () => {
    expect(failedPathText(t, 'read', PATH)).toBe(`errors.readFailed|${PATH}`);
    expect(failedPathText(t, 'write', PATH)).toBe(`errors.writeFailed|${PATH}`);
  });
});

describe('errorReason', () => {
  it('says of a file that could not be read that it was reading, not writing', () => {
    const error = new ProjectOpError({ code: 'io', path: PATH, isReading: true });

    expect(errorReason(t, error)).toBe(`errors.readFailed|${PATH}`);
  });

  it('a ProjectOpError gives the text of its failure as a write', () => {
    expect(errorReason(t, new ProjectOpError({ code: 'corrupt', path: PATH }))).toBe(
      `errors.fileCorrupted|${PATH}`,
    );
    expect(errorReason(t, new ProjectOpError({ code: 'newer_version', path: PATH }))).toBe(
      `errors.fileTooNew|${PATH}`,
    );
    expect(errorReason(t, new ProjectOpError({ code: 'io', path: PATH }))).toBe(
      `errors.writeFailed|${PATH}`,
    );
  });

  it('an error that only has the shape of a project failure gives nothing', () => {
    const lookalike = new LookalikeError();

    expect(errorReason(t, lookalike)).toBe('');
  });

  it.each([new Error('boom'), null, undefined, 'text', { code: 'io', path: PATH }])(
    'a value that is not a ProjectOpError (%s) gives nothing',
    (value) => {
      expect(errorReason(t, value)).toBe('');
    },
  );
});

describe('ProjectOpError', () => {
  it('carries the failure and a name that names the class', () => {
    const error = new ProjectOpError({ code: 'io', path: PATH });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ProjectOpError');
    expect(error.projectError).toEqual({ code: 'io', path: PATH });
  });
});

describe('the real texts (ru, uk, en)', () => {
  const languages = {
    en: { not: 'Could not', repeat: /Could not.*Could not/ },
    ru: { not: 'Не удалось', repeat: /Не удалось.*Не удалось/ },
    uk: { not: 'Не вдалося', repeat: /Не вдалося.*Не вдалося/ },
  } as const;

  beforeAll(() => initI18n('en'));
  afterAll(() => setLanguage('en'));

  describe.each(['en', 'ru', 'uk'] as const)('%s', (language) => {
    beforeAll(() => setLanguage(language));
    const real = () => i18n.t as TFunction;

    it.each(['read', 'write'] as const)(
      'phase %s: the step first, the path at the end',
      (phase) => {
        for (const code of ['io', 'not_found', 'corrupt', 'newer_version'] as const) {
          const out = projectErrorText(real(), { code, path: PATH2 }, phase);

          expect(out.endsWith(PATH2), `${code}: ${out}`).toBe(true);
          expect(out.length).toBeGreaterThan(PATH2.length + 20);
          expect(out).not.toContain('{{');
        }
      },
    );

    it('phase list: io is not called damaged, corrupt is; each has a step', () => {
      const io = projectErrorText(real(), { code: 'io', path: PATH2 }, 'list');
      const corrupt = projectErrorText(real(), { code: 'corrupt', path: PATH2 }, 'list');
      const newer = projectErrorText(real(), { code: 'newer_version', path: PATH2 }, 'list');

      expect(new Set([io, corrupt, newer]).size).toBe(3);
      const damaged = { en: /damaged/i, ru: /поврежд/i, uk: /пошкодж/i }[language];

      expect(io).not.toMatch(damaged);
      expect(corrupt).toMatch(damaged);
      expect(corrupt).toContain('project.json');
    });

    it('no repeated "failed" after a heading phrase', () => {
      for (const code of ['io', 'corrupt', 'newer_version'] as const) {
        for (const phase of ['read', 'write'] as const) {
          const out = projectErrorText(real(), { code, path: PATH2 }, phase);

          expect(`${languages[language].not} x. ${out}`).not.toMatch(languages[language].repeat);
        }
      }
    });
  });
});

describe('manifest_unreadable', () => {
  const MANIFEST = '/p/project.json';

  it.each([
    ['corrupt', 'errors.manifestUnreadable'],
    ['newer_version', 'errors.manifestTooNew'],
    ['io', 'errors.manifestIo'],
  ] as const)('reason %s picks %s, phase write', (reason, key) => {
    expect(
      projectErrorText(t, { code: 'manifest_unreadable', reason, path: MANIFEST }, 'write'),
    ).toBe(`${key}|${MANIFEST}`);
  });

  it.each(['corrupt', 'newer_version', 'io'] as const)(
    'reason %s with the schema file written picks the text that says the schema file is written',
    (reason) => {
      expect(
        projectErrorText(
          t,
          { code: 'manifest_unreadable', reason, path: MANIFEST, isSchemaWritten: true },
          'write',
        ),
      ).toBe(`errors.manifestSchemaSaved|${MANIFEST}`);
    },
  );

  it('never says the file is damaged or to delete it', () => {
    const out = projectErrorText(
      t,
      { code: 'manifest_unreadable', reason: 'corrupt', path: MANIFEST },
      'write',
    );

    expect(out).not.toContain('errors.fileCorrupted');
  });

  it('errorReason carries it', () => {
    expect(
      errorReason(
        t,
        new ProjectOpError({
          code: 'manifest_unreadable',
          reason: 'newer_version',
          path: MANIFEST,
        }),
      ),
    ).toBe(`errors.manifestTooNew|${MANIFEST}`);
  });

  // The expectations are literals from the approved mock, not read from the locales.
  const manifestPath = '/home/me/payments-arch/project.json';
  const VERBATIM = {
    en: {
      corrupt: `project.json cannot be read (it may have been changed outside the app), so it was not overwritten. Your changes are still open in the app. Fix or restore the file, for example from git or a sync copy, then save again. File: ${manifestPath}`,
      newer_version: `project.json was saved by a newer version of the app, so it was not overwritten. Your changes are still open in the app. Update the app, then save again. File: ${manifestPath}`,
      io: `project.json could not be read, so it was not overwritten. Your changes are still open in the app. Check that the file is in place and readable, then save again. File: ${manifestPath}`,
      a2: `The changes to the diagram were written to its own file, but project.json cannot be read, so it was not overwritten. Its list of diagrams and modified times stay as they were. Fix or restore project.json, for example from git or a sync copy, then save again. File: ${manifestPath}`,
    },
    ru: {
      corrupt: `Файл project.json не читается (возможно, его изменили вне приложения), поэтому его не перезаписали. Ваши правки остаются открытыми в приложении. Исправьте или восстановите файл, например из git или копии синхронизации, и сохраните ещё раз. Файл: ${manifestPath}`,
      newer_version: `Файл project.json сохранён более новой версией приложения, поэтому его не перезаписали. Ваши правки остаются открытыми в приложении. Обновите приложение и сохраните ещё раз. Файл: ${manifestPath}`,
      io: `Не удалось прочитать project.json, поэтому его не перезаписали. Ваши правки остаются открытыми в приложении. Проверьте, что файл на месте и доступен для чтения, и сохраните ещё раз. Файл: ${manifestPath}`,
      a2: `Изменения схемы записаны в её файл, но project.json не читается, поэтому его не перезаписали. Список схем и время изменения в нём пока прежние. Исправьте или восстановите project.json, например из git или копии синхронизации, и сохраните ещё раз. Файл: ${manifestPath}`,
    },
    uk: {
      corrupt: `Файл project.json не читається (можливо, його змінили поза застосунком), тому його не перезаписано. Ваші зміни залишаються відкритими в застосунку. Виправте або відновіть файл, наприклад із git чи копії синхронізації, і збережіть ще раз. Файл: ${manifestPath}`,
      newer_version: `Файл project.json збережено новішою версією застосунку, тому його не перезаписано. Ваші зміни залишаються відкритими в застосунку. Оновіть застосунок і збережіть ще раз. Файл: ${manifestPath}`,
      io: `Не вдалося прочитати project.json, тому його не перезаписано. Ваші зміни залишаються відкритими в застосунку. Перевірте, що файл на місці й доступний для читання, і збережіть ще раз. Файл: ${manifestPath}`,
      a2: `Зміни схеми записано в її файл, але project.json не читається, тому його не перезаписано. Список схем і час зміни в ньому поки попередні. Виправте або відновіть project.json, наприклад із git чи копії синхронізації, і збережіть ще раз. Файл: ${manifestPath}`,
    },
  } as const;

  beforeAll(() => initI18n('en'));
  afterAll(() => setLanguage('en'));

  describe.each(['en', 'ru', 'uk'] as const)('real texts, %s', (language) => {
    beforeAll(() => setLanguage(language));
    const real = () => i18n.t as TFunction;

    it.each(['corrupt', 'newer_version', 'io'] as const)('reason %s, verbatim', (reason) => {
      expect(
        projectErrorText(
          real(),
          { code: 'manifest_unreadable', reason, path: manifestPath },
          'write',
        ),
      ).toBe(VERBATIM[language][reason]);
    });

    it('the schema file written, verbatim', () => {
      expect(
        projectErrorText(
          real(),
          {
            code: 'manifest_unreadable',
            reason: 'corrupt',
            path: manifestPath,
            isSchemaWritten: true,
          },
          'write',
        ),
      ).toBe(VERBATIM[language].a2);
    });
  });
});

interface ReservedWordCase {
  section: 'nodes' | 'edges' | 'layout';
  at: number;
  name: string;
  isId?: boolean;
}

describe('a schema file refused for reserved words only', () => {
  const word = ({ section, at, name, isId = true }: ReservedWordCase) => ({
    code: isId ? ('reserved_id' as const) : ('reserved_key' as const),
    message: '',
    reserved: { section, word: name, at },
  });
  const corrupt = (...formatErrors: ProjectError['formatErrors'] & object) =>
    ({ code: 'corrupt', path: PATH, formatErrors }) as const;
  const say = (error: ProjectError, phase: ProjectErrorPhase = 'read') => {
    initI18n('en');
    setLanguage('en');

    return projectErrorText(i18n.t as TFunction, error, phase);
  };

  const text = (section: string, name: string) =>
    `The “${section}” section has the id “${name}”, which is a reserved word. Replace it throughout the file and open the diagram again. Path: ${PATH}`;
  const damaged = `The file is damaged. Restore it from a copy or delete it. Path: ${PATH}`;

  it.each(['read', 'write'] as const)('names the section and the word, phase %s', (phase) => {
    expect(say(corrupt(word({ section: 'edges', at: 0, name: 'prototype' })), phase)).toBe(
      text('Edges', 'prototype'),
    );
  });

  it('names one word: nodes, edges, layout; by element number; the id before a key', () => {
    const layout = word({ section: 'layout', at: 0, name: '__proto__', isId: false });
    const edge = word({ section: 'edges', at: 0, name: '__proto__', isId: false });
    const tenth = word({ section: 'nodes', at: 10, name: 'constructor' });
    const key = word({ section: 'nodes', at: 2, name: '__proto__', isId: false });
    const second = word({ section: 'nodes', at: 2, name: 'prototype' });

    expect(say(corrupt(layout, edge, tenth, key, second))).toBe(text('Nodes', 'prototype'));
    expect(say(corrupt(layout, edge, tenth))).toBe(text('Nodes', 'constructor'));
    expect(say(corrupt(layout, edge))).toBe(text('Edges', '__proto__'));
    expect(say(corrupt(layout))).toBe(text('Layout', '__proto__'));
  });

  it('keeps the old text when another error stands beside it, or there are no errors', () => {
    const other = { code: 'dangling_edge' as const, message: '' };

    expect(say(corrupt(word({ section: 'nodes', at: 0, name: 'constructor' }), other))).toBe(
      damaged,
    );
    expect(say(corrupt())).toBe(damaged);
  });
});

describe('a schema removed outside this window', () => {
  it.each(['read', 'write'] as const)('%s: the reason instead of the advice to check', (phase) => {
    const error: ProjectError = { code: 'not_found', path: PATH, isRemoved: true };

    expect(projectErrorText(t, error, phase)).toBe('errors.schemaRemoved|');
  });

  it('a save that lost its schema keeps the reason of its failed write', () => {
    const error: ProjectError = { code: 'io', path: PATH, isSchemaLost: true, gone: ['sch'] };

    expect(projectErrorText(t, error, 'write')).toBe(`errors.writeFailed|${PATH}`);
  });
});

describe('schema_mismatch of a file that holds something else', () => {
  const error = {
    code: 'schema_mismatch',
    path: PATH2,
    schemaId: 'x',
    holds: { name: '', isListed: false },
  } as const;

  beforeAll(async () => {
    await initI18n('en');
  });

  afterAll(() => setLanguage('ru'));

  it.each([
    [
      'ru',
      `В файле ${PATH2} лежит не эта схема. Похоже, файлы проекта переставили вне приложения. Не удаляйте этот файл: верните файлы на свои места, например из git, и попробуйте ещё раз.`,
    ],
    [
      'en',
      `The file ${PATH2} does not hold this diagram. The project files seem to have been moved outside the app. Do not delete this file: put the files back in place, for example from git, and try again.`,
    ],
    [
      'uk',
      `У файлі ${PATH2} лежить не ця схема. Схоже, файли проєкту переставили поза застосунком. Не видаляйте цей файл: поверніть файли на свої місця, наприклад із git, і спробуйте ще раз.`,
    ],
  ] as const)('says the file does not hold this schema, in %s', (language, text) => {
    setLanguage(language);

    expect(projectErrorText(i18n.t as TFunction, error, 'write')).toBe(text);
  });
});

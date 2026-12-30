// SSD-790 (tester): S-1, S-2, S-5 (storage half), S-7, S-9. The file of «Заказы» holds something else; what the refusal
// says, in three languages, and that telling it costs no write. Expected texts: ./texts.ts (approved) and, for the texts
// that stay, the lines of the base 623fedb copied below by hand.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ProjectError } from '@/common/types/storage/project';
import { noticeText } from '@/features/editor/screen/errors';
import { i18n, initI18n } from '@/i18n';
import { deleteSchema, loadSchema, openProject, renameSchema } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import {
  Tap,
  at,
  contractsOf,
  ok,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { SCHEMA_A, SCHEMA_B, SCHEMA_D, broken, contracts, reserved, shop, whole } from './support';
import { LANGS, say } from './texts';
import type { Lang } from './texts';

const PATH = '/work/proj/schemas/a.json';
const OPEN: Record<Lang, string> = {
  ru: 'Не удалось открыть схему «Заказы».',
  en: 'Could not open the diagram “Заказы”.',
  uk: 'Не вдалося відкрити схему «Заказы».',
};
const RENAME: Record<Lang, string> = {
  ru: 'Не удалось переименовать схему.',
  en: 'Could not rename the diagram.',
  uk: 'Не вдалося перейменувати схему.',
};

function t(lang: Lang) {
  initI18n(lang);

  return i18n.t.bind(i18n);
}

function load(error: ProjectError, lang: Lang) {
  return noticeText(t(lang) as never, { kind: 'load', name: 'Заказы', error });
}

const forbidden =
  /повреждён|пошкоджен|damaged|corrupted|или удалите|удалите её|або видаліть|or delete/i;

/** The window opens the project, then the folder is changed past it. */
async function refused(
  prepare: (world: World) => Promise<unknown>,
  act: 'open' | 'rename' = 'open',
) {
  const world = await shop();
  const { st, project } = await world.open();

  await prepare(world);
  const before = await world.snap();
  let result;

  if (act === 'open') {
    result = await loadSchema(st, project, SCHEMA_A.id);
  } else {
    result = await renameSchema(
      { adapter: st, project },
      { schemaId: SCHEMA_A.id, name: 'Новое имя' },
      at,
    );
  }

  expect(await world.snap(), 'the folder is as it was').toEqual(before);

  if (result.ok) {
    return expect.fail('expected a refusal');
  }

  return { error: result.error, st, w: world };
}

function inA(content: string) {
  return (world: World) => world.put(SCHEMA_A.file, content);
}

type Row = [
  string,
  (world: World) => Promise<unknown>,
  keyof typeof import('./texts').APPROVED,
  string?,
];
const S1: Row[] = [
  ['whole B', inA(whole(SCHEMA_B.id, 'в файле')), 'schemaFileForeign', 'Оплата'],
  ['broken B', inA(broken(SCHEMA_B.id, 'в файле')), 'schemaFileForeign', 'Оплата'],
  [
    'B with the reserved word',
    inA(reserved(SCHEMA_B.id, SCHEMA_B.name)),
    'schemaFileForeign',
    'Оплата',
  ],
  ['whole outsider', inA(whole('sch_z', 'Чужая')), 'schemaFileOutsider', 'Чужая'],
  ['broken outsider', inA(broken('sch_z', 'Чужая')), 'schemaFileOutsider', 'Чужая'],
  [
    'E, recorded by git after the opening',
    async (world) => {
      await world.put(SCHEMA_A.file, whole('sch_e', 'в файле'));
      await world.edit((entries) => [
        ...entries,
        { id: 'sch_e', file: 'schemas/e.json', name: 'Из записи' },
      ]);
    },
    'schemaFileForeign',
    'Из записи',
  ],
  ['outsider with a blank name', inA(whole('sch_z', '   ')), 'schemaFileNotThis'],
  ['contracts of B', inA(contracts(SCHEMA_B.id)), 'schemaFileNotThis'],
  ['contracts of A', inA(contracts(SCHEMA_A.id)), 'schemaFileNotThis'],
  [
    'a copy of project.json',
    async (world) => world.put(SCHEMA_A.file, await world.get('project.json')),
    'schemaFileNotThis',
  ],
  // beyond the table: other JSON with an id and a name and no `nodes`, and a name that is not a string
  [
    'other JSON with id and name',
    inA(toJsonText({ id: 'x1', name: 'Не схема' })),
    'schemaFileNotThis',
  ],
  [
    'nodes, name is a number',
    inA(toJsonText({ id: 'x1', name: 7, nodes: [] })),
    'schemaFileNotThis',
  ],
  [
    'a name that looks like markup of i18n',
    inA(whole('sch_z', '{{path}} $t(errors.fileTooNew)')),
    'schemaFileOutsider',
    '{{path}} $t(errors.fileTooNew)',
  ],
];

describe('S-1: opening names the schema in the file and never says to delete it', () => {
  it.each(S1)('%s', async (_name, prepare, key, owner) => {
    const { error } = await refused(prepare);

    expect(error.code).toBe('corrupt');

    for (const lang of LANGS) {
      const told = load(error, lang);

      expect(told).toBe(`${OPEN[lang]} ${say(key, lang, { path: PATH, owner: owner ?? '' })}`);
      expect(told).not.toMatch(forbidden);
    }
  });
});

describe('S-9: a refused renaming does not say to delete a file of something else', () => {
  it.each<Row>([
    ['broken B', inA(broken(SCHEMA_B.id, SCHEMA_B.name)), 'schemaFileForeign', 'Оплата'],
    ['contracts of B', inA(contracts(SCHEMA_B.id)), 'schemaFileNotThis'],
    ['broken outsider', inA(broken('sch_z', 'Чужая')), 'schemaFileOutsider', 'Чужая'],
  ])('%s', async (_name, prepare, key, owner) => {
    const { error } = await refused(prepare, 'rename');

    for (const lang of LANGS) {
      const told = noticeText(t(lang) as never, { kind: 'rename', error });

      expect(told).toBe(`${RENAME[lang]} ${say(key, lang, { path: PATH, owner: owner ?? '' })}`);
      expect(told).not.toMatch(forbidden);
    }
  });
  it('a whole B under the name of A keeps the words of the contracts mismatch (G-14)', async () => {
    const { error } = await refused(inA(whole(SCHEMA_B.id, SCHEMA_B.name)), 'rename');

    expect(error.code).toBe('schema_mismatch');
    expect(error.holds).toBeUndefined();
  });
});

describe('G-18: the title of the owner at a refusal is the one the window shows', () => {
  const renameB = (name: string) => async (world: World) => {
    await world.put(SCHEMA_A.file, broken(SCHEMA_B.id, 'в файле'));
    await world.edit((entries) => entries.map((x) => (x.id === SCHEMA_B.id ? { ...x, name } : x)));
  };

  it('the memory of the window wins over project.json', async () => {
    const { error } = await refused(renameB('Новое'));

    expect(load(error, 'ru')).toContain('«Оплата»');
  });
  it('a blank title gives way to the stem of the file', async () => {
    const world = await shop();

    await world.edit((entries) =>
      entries.map((x) => (x.id === SCHEMA_B.id ? { ...x, name: '  ' } : x)),
    );
    const { st, project } = await world.open();

    await world.put(SCHEMA_A.file, broken(SCHEMA_B.id, 'в файле'));
    const result = await loadSchema(st, project, SCHEMA_A.id);

    expect(!result.ok && load(result.error, 'ru')).toBe(
      `${OPEN.ru} ${say('schemaFileForeign', 'ru', { path: PATH, owner: 'b' })}`,
    );
  });
  it('project.json unreadable: memory only, B still in the project', async () => {
    const { error } = await refused(async (world) => {
      await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, 'в файле'));
      await world.put('project.json', '{ no');
    });

    expect(load(error, 'ru')).toBe(
      `${OPEN.ru} ${say('schemaFileForeign', 'ru', { path: PATH, owner: 'Оплата' })}`,
    );
  });
});

// the lines of the base, by hand
const KEPT: Record<string, string> = {
  fileCorrupted: `Файл повреждён. Восстановите его из копии или удалите. Путь: ${PATH}`,
  fileTooNew: `Файл создан более новой версией приложения. Обновите приложение. Путь: ${PATH}`,
  readFailed: `Проверьте, что файл на месте и доступен для чтения. Файл: ${PATH}`,
  schemaRemoved: 'Её больше нет в проекте: схему убрали вне этого окна.',
  projectMismatch:
    'В этой папке теперь другой проект, поэтому приложение ничего в неё не записало. Несохранённые правки, если они есть, остались только в этом окне. Чтобы сохранить их, переименуйте новую папку, верните на её место прежнюю и нажмите «Сохранить». Чтобы работать с новым проектом, вернитесь к списку проектов и откройте его. Файл: /work/proj/project.json',
};
const RESERVED = new RegExp(
  `^В разделе «[^»]+» есть id «constructor», а это служебное слово\\. Замените его во всём файле и откройте схему снова\\. Путь: ${PATH}$`,
);

describe('S-2: the old words stay where there is no other owner or a stronger reason', () => {
  const base = async (error: ProjectError) => load(error, 'ru').slice(OPEN.ru.length + 1);
  const cases: [string, (world: World) => Promise<unknown>, string, ProjectError['code']][] = [
    ['not JSON', inA('{ no'), 'fileCorrupted', 'corrupt'],
    ['empty', inA(''), 'fileCorrupted', 'corrupt'],
    ['broken A', inA(broken(SCHEMA_A.id, SCHEMA_A.name)), 'fileCorrupted', 'corrupt'],
    ['U+FFFD in the id', inA(whole('sch_\uFFFD', 'X')), 'fileCorrupted', 'corrupt'],
    ['empty id, no schemaId', inA(whole('', 'X')), 'fileCorrupted', 'corrupt'],
    [
      'id is a number',
      inA(toJsonText({ id: 5, name: 'X', nodes: [] })),
      'fileCorrupted',
      'corrupt',
    ],
    ['reserved word in A', inA(reserved(SCHEMA_A.id, SCHEMA_A.name)), 'reservedId', 'corrupt'],
    [
      'A of a newer format',
      inA(whole(SCHEMA_A.id, SCHEMA_A.name, { formatVersion: 99 })),
      'fileTooNew',
      'newer_version',
    ],
    [
      'B of a newer format',
      inA(whole(SCHEMA_B.id, SCHEMA_B.name, { formatVersion: 99 })),
      'fileTooNew',
      'newer_version',
    ],
  ];

  it.each(cases)('%s', async (_name, prepare, key, code) => {
    const { error } = await refused(prepare);

    expect(error.code).toBe(code);
    expect(error.holds).toBeUndefined();

    if (key === 'reservedId') {
      expect(await base(error)).toMatch(RESERVED);
    } else {
      expect(await base(error)).toBe(KEPT[key]);
    }
  });
  it('the read fails', async () => {
    const world = await shop();
    const { st, project } = await world.open();

    st.break('readText', SCHEMA_A.file);
    const result = await loadSchema(st, project, SCHEMA_A.id);

    expect(!result.ok && (await base(result.error))).toBe(KEPT.readFailed);
  });
  it('A was removed from the project', async () => {
    const { error } = await refused(async (world) => {
      await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, SCHEMA_B.name));
      await world.edit((entries) => entries.filter((x) => x.id !== SCHEMA_A.id));
    });

    expect(error.isRemoved).toBe(true);
    expect(await base(error)).toBe(KEPT.schemaRemoved);
  });
  it('the folder holds another project', async () => {
    const { error } = await refused(async (world) => {
      await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, SCHEMA_B.name));
      await world.put('project.json', toJsonText({ ...(await world.raw()), id: 'prj_other' }));
    });

    expect(error.code).toBe('project_mismatch');
    expect(await base(error)).toBe(KEPT.projectMismatch);
  });
});

describe('S-5: nothing to say, and the handler of a kept file stays silent', () => {
  const rows: [string, (world: World) => Promise<unknown>, string | null][] = [
    ['files in place', async () => undefined, null],
    ['a whole outsider in a.json', inA(whole('sch_z', 'Чужая')), null],
    ['contracts of B at the place of a.json', inA(contracts(SCHEMA_B.id)), contracts(SCHEMA_B.id)],
    [
      'contracts of B beside a.json',
      (world) => world.put('schemas/a.contracts.json', contracts(SCHEMA_B.id)),
      null,
    ],
    [
      'another window deleted A and gave a.json to B',
      async (world) => {
        await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, SCHEMA_B.name));
        await world.edit((entries) =>
          entries
            .filter((x) => x.id !== SCHEMA_A.id)
            .map((x) => (x.id === SCHEMA_B.id ? { ...x, file: SCHEMA_A.file } : x)),
        );
      },
      whole(SCHEMA_B.id, SCHEMA_B.name),
    ],
    [
      'B record and b.json both removed outside',
      async (world) => {
        await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, SCHEMA_B.name));
        await world.edit((entries) => entries.filter((x) => x.id !== SCHEMA_B.id));
        await world.remove(SCHEMA_B.file);
      },
      whole(SCHEMA_B.id, SCHEMA_B.name),
    ],
  ];

  it.each(rows)('%s', async (_name, prepare, leftInA) => {
    const world = await shop();
    const { st, project } = await world.open();

    await prepare(world);
    const onKept = vi.fn();

    ok(await deleteSchema({ adapter: st, project }, SCHEMA_A.id, { ...at, onKept }));
    expect(onKept).not.toHaveBeenCalled();
    expect((await world.entries()).map((entry) => entry.id)).not.toContain(SCHEMA_A.id);

    if (leftInA === null) {
      expect(await world.has(SCHEMA_A.file)).toBe(false);
    } else {
      expect(await world.get(SCHEMA_A.file)).toBe(leftInA);
    }
  });
  it('the removal of a.json fails', async () => {
    const world = await shop();
    const { st, project } = await world.open();

    st.break('remove', SCHEMA_A.file);
    const onKept = vi.fn();

    ok(await deleteSchema({ adapter: st, project }, SCHEMA_A.id, { ...at, onKept }));
    expect(onKept).not.toHaveBeenCalled();
    expect(await world.get(SCHEMA_A.file)).toBe(toJsonText(schemaOf(SCHEMA_A.id, SCHEMA_A.name)));
  });

  const cleanups: string[] = [];

  afterAll(async () => {
    for (const dir of cleanups) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
  it('B is schemas/A.json, the same file for a real disk that folds case', async (ctx) => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-790-')));

    cleanups.push(root);
    const inner = new NodeFsAdapter();
    const world = await shop([SCHEMA_A, SCHEMA_D], { inner, root });

    await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, SCHEMA_B.name));

    if (!(await world.has('schemas/A.json'))) {
      ctx.skip();
    }

    await world.edit((entries) => [
      ...entries,
      { id: SCHEMA_B.id, file: 'schemas/A.json', name: SCHEMA_B.name },
    ]);
    const tap = new Tap(inner);
    const project = ok(await openProject(tap, world.dir));

    expect(project.manifest.schemas.map((entry) => entry.id)).toContain(SCHEMA_B.id);
    const onKept = vi.fn();

    ok(await deleteSchema({ adapter: tap, project }, SCHEMA_A.id, { ...at, onKept }));
    expect(onKept).not.toHaveBeenCalled();
    expect(await world.get(SCHEMA_A.file)).toBe(whole(SCHEMA_B.id, SCHEMA_B.name));
  });
});

describe('S-4 (storage half): what the handler is told', () => {
  it('a is a copy of B, the record of B removed, b.json whole: the deletion brings B back and says so', async () => {
    const world = await shop();
    const { st, project } = await world.open();

    await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, SCHEMA_B.name));
    await world.edit((entries) => entries.filter((x) => x.id !== SCHEMA_B.id));
    const onKept = vi.fn();

    ok(await deleteSchema({ adapter: st, project }, SCHEMA_A.id, { ...at, onKept }));
    expect(onKept.mock.calls).toEqual([
      [{ ownerId: SCHEMA_B.id, owner: 'Оплата', path: PATH, file: 'b.json' }],
    ]);
    expect((await world.entries()).map((entry) => entry.id)).toContain(SCHEMA_B.id);
  });
});

describe('S-7: a refusal costs only reads, a success one read', () => {
  const journal = (tap: Tap) =>
    tap.log.map((call) => `${call.op} ${call.path.replace('/work/proj/', '')}`);
  const run = async (content: string | null) => {
    const world = await shop();
    const { st, project } = await world.open();

    if (content !== null) {
      await world.put(SCHEMA_A.file, content);
    }

    st.log = [];
    await loadSchema(st, project, SCHEMA_A.id);

    return journal(st);
  };

  it('files in place: one read, also of a file of 8 MB, and nothing is encoded anew', async () => {
    expect(await run(null)).toEqual(['readText schemas/a.json']);
    const big = whole(SCHEMA_A.id, SCHEMA_A.name, { note: 'я'.repeat(4_000_000) });
    const encode = vi.spyOn(TextEncoder.prototype, 'encode');

    try {
      const world = await shop();
      const { st, project } = await world.open();

      await world.put(SCHEMA_A.file, big);
      st.log = [];
      encode.mockClear();
      await loadSchema(st, project, SCHEMA_A.id);
      expect(journal(st)).toEqual(['readText schemas/a.json']);
      expect(encode.mock.calls.filter(([text]) => (text ?? '').length > 1_000_000)).toEqual([]);
    } finally {
      encode.mockRestore();
    }
  });
  // taken from 623fedb by the probe: the same two reads for a refusal
  it('B in a.json: b.json is not read', async () => {
    expect(await run(whole(SCHEMA_B.id, SCHEMA_B.name))).toEqual([
      'readText schemas/a.json',
      'readText project.json',
    ]);
  });
  it('deleting A with a copy of B in a.json: the writes and removals of the base', async () => {
    const world = await shop();
    const { st, project } = await world.open();

    await world.put(SCHEMA_A.file, await world.get(SCHEMA_B.file));
    st.log = [];
    ok(
      await deleteSchema({ adapter: st, project }, SCHEMA_A.id, { ...at, onKept: () => undefined }),
    );
    expect(journal(st)).toEqual([
      'readText project.json',
      'writeText project.json',
      'readBytes schemas/a.json',
      'readBytes schemas/a.contracts.json',
      'remove schemas/a.contracts.json',
    ]);
    expect(contractsOf(SCHEMA_A.id)).toBeDefined();
  });
});

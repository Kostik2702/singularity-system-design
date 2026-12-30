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
import { Tap, at, contractsOf, ok, schemaOf, text } from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { A, B, D, broken, contracts, reserved, shop, whole } from './support';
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
const t = (lang: Lang) => {
  initI18n(lang);

  return i18n.t.bind(i18n);
};

const load = (error: ProjectError, lang: Lang) =>
  noticeText(t(lang) as never, { kind: 'load', name: 'Заказы', error });
const forbidden =
  /повреждён|пошкоджен|damaged|corrupted|или удалите|удалите её|або видаліть|or delete/i;

/** The window opens the project, then the folder is changed past it. */
async function refused(prepare: (w: World) => Promise<unknown>, act: 'open' | 'rename' = 'open') {
  const w = await shop();
  const { st, project } = await w.open();

  await prepare(w);
  const before = await w.snap();
  const result =
    act === 'open'
      ? await loadSchema(st, project, A.id)
      : await renameSchema({ adapter: st, project }, { schemaId: A.id, name: 'Новое имя' }, at);

  expect(await w.snap(), 'the folder is as it was').toEqual(before);

  if (result.ok) {
    return expect.fail('expected a refusal');
  }

  return { error: result.error, st, w };
}

const inA = (content: string) => (w: World) => w.put(A.file, content);

type Row = [
  string,
  (w: World) => Promise<unknown>,
  keyof typeof import('./texts').APPROVED,
  string?,
];
const S1: Row[] = [
  ['whole B', inA(whole(B.id, 'в файле')), 'schemaFileForeign', 'Оплата'],
  ['broken B', inA(broken(B.id, 'в файле')), 'schemaFileForeign', 'Оплата'],
  ['B with the reserved word', inA(reserved(B.id, B.name)), 'schemaFileForeign', 'Оплата'],
  ['whole outsider', inA(whole('sch_z', 'Чужая')), 'schemaFileOutsider', 'Чужая'],
  ['broken outsider', inA(broken('sch_z', 'Чужая')), 'schemaFileOutsider', 'Чужая'],
  [
    'E, recorded by git after the opening',
    async (w) => {
      await w.put(A.file, whole('sch_e', 'в файле'));
      await w.edit((e) => [...e, { id: 'sch_e', file: 'schemas/e.json', name: 'Из записи' }]);
    },
    'schemaFileForeign',
    'Из записи',
  ],
  ['outsider with a blank name', inA(whole('sch_z', '   ')), 'schemaFileNotThis'],
  ['contracts of B', inA(contracts(B.id)), 'schemaFileNotThis'],
  ['contracts of A', inA(contracts(A.id)), 'schemaFileNotThis'],
  [
    'a copy of project.json',
    async (w) => w.put(A.file, await w.get('project.json')),
    'schemaFileNotThis',
  ],
  // beyond the table: other JSON with an id and a name and no `nodes`, and a name that is not a string
  ['other JSON with id and name', inA(text({ id: 'x1', name: 'Не схема' })), 'schemaFileNotThis'],
  ['nodes, name is a number', inA(text({ id: 'x1', name: 7, nodes: [] })), 'schemaFileNotThis'],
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
    ['broken B', inA(broken(B.id, B.name)), 'schemaFileForeign', 'Оплата'],
    ['contracts of B', inA(contracts(B.id)), 'schemaFileNotThis'],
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
    const { error } = await refused(inA(whole(B.id, B.name)), 'rename');

    expect(error.code).toBe('schema_mismatch');
    expect(error.holds).toBeUndefined();
  });
});

describe('G-18: the title of the owner at a refusal is the one the window shows', () => {
  const renameB = (name: string) => async (w: World) => {
    await w.put(A.file, broken(B.id, 'в файле'));
    await w.edit((e) => e.map((x) => (x.id === B.id ? { ...x, name } : x)));
  };

  it('the memory of the window wins over project.json', async () => {
    const { error } = await refused(renameB('Новое'));

    expect(load(error, 'ru')).toContain('«Оплата»');
  });
  it('a blank title gives way to the stem of the file', async () => {
    const w = await shop();

    await w.edit((e) => e.map((x) => (x.id === B.id ? { ...x, name: '  ' } : x)));
    const { st, project } = await w.open();

    await w.put(A.file, broken(B.id, 'в файле'));
    const result = await loadSchema(st, project, A.id);

    expect(!result.ok && load(result.error, 'ru')).toBe(
      `${OPEN.ru} ${say('schemaFileForeign', 'ru', { path: PATH, owner: 'b' })}`,
    );
  });
  it('project.json unreadable: memory only, B still in the project', async () => {
    const { error } = await refused(async (w) => {
      await w.put(A.file, whole(B.id, 'в файле'));
      await w.put('project.json', '{ no');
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
  const cases: [string, (w: World) => Promise<unknown>, string, ProjectError['code']][] = [
    ['not JSON', inA('{ no'), 'fileCorrupted', 'corrupt'],
    ['empty', inA(''), 'fileCorrupted', 'corrupt'],
    ['broken A', inA(broken(A.id, A.name)), 'fileCorrupted', 'corrupt'],
    ['U+FFFD in the id', inA(whole('sch_\uFFFD', 'X')), 'fileCorrupted', 'corrupt'],
    ['empty id, no schemaId', inA(whole('', 'X')), 'fileCorrupted', 'corrupt'],
    ['id is a number', inA(text({ id: 5, name: 'X', nodes: [] })), 'fileCorrupted', 'corrupt'],
    ['reserved word in A', inA(reserved(A.id, A.name)), 'reservedId', 'corrupt'],
    [
      'A of a newer format',
      inA(whole(A.id, A.name, { formatVersion: 99 })),
      'fileTooNew',
      'newer_version',
    ],
    [
      'B of a newer format',
      inA(whole(B.id, B.name, { formatVersion: 99 })),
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
    const w = await shop();
    const { st, project } = await w.open();

    st.break('readText', A.file);
    const result = await loadSchema(st, project, A.id);

    expect(!result.ok && (await base(result.error))).toBe(KEPT.readFailed);
  });
  it('A was removed from the project', async () => {
    const { error } = await refused(async (w) => {
      await w.put(A.file, whole(B.id, B.name));
      await w.edit((e) => e.filter((x) => x.id !== A.id));
    });

    expect(error.isRemoved).toBe(true);
    expect(await base(error)).toBe(KEPT.schemaRemoved);
  });
  it('the folder holds another project', async () => {
    const { error } = await refused(async (w) => {
      await w.put(A.file, whole(B.id, B.name));
      await w.put('project.json', text({ ...(await w.raw()), id: 'prj_other' }));
    });

    expect(error.code).toBe('project_mismatch');
    expect(await base(error)).toBe(KEPT.projectMismatch);
  });
});

describe('S-5: nothing to say, and the handler of a kept file stays silent', () => {
  const rows: [string, (w: World) => Promise<unknown>, string | null][] = [
    ['files in place', async () => undefined, null],
    ['a whole outsider in a.json', inA(whole('sch_z', 'Чужая')), null],
    ['contracts of B at the place of a.json', inA(contracts(B.id)), contracts(B.id)],
    [
      'contracts of B beside a.json',
      (w) => w.put('schemas/a.contracts.json', contracts(B.id)),
      null,
    ],
    [
      'another window deleted A and gave a.json to B',
      async (w) => {
        await w.put(A.file, whole(B.id, B.name));
        await w.edit((e) =>
          e.filter((x) => x.id !== A.id).map((x) => (x.id === B.id ? { ...x, file: A.file } : x)),
        );
      },
      whole(B.id, B.name),
    ],
    [
      'B record and b.json both removed outside',
      async (w) => {
        await w.put(A.file, whole(B.id, B.name));
        await w.edit((e) => e.filter((x) => x.id !== B.id));
        await w.remove(B.file);
      },
      whole(B.id, B.name),
    ],
  ];

  it.each(rows)('%s', async (_name, prepare, leftInA) => {
    const w = await shop();
    const { st, project } = await w.open();

    await prepare(w);
    const onKept = vi.fn();

    ok(await deleteSchema({ adapter: st, project }, A.id, { ...at, onKept }));
    expect(onKept).not.toHaveBeenCalled();
    expect((await w.entries()).map((e) => e.id)).not.toContain(A.id);

    if (leftInA === null) {
      expect(await w.has(A.file)).toBe(false);
    } else {
      expect(await w.get(A.file)).toBe(leftInA);
    }
  });
  it('the removal of a.json fails', async () => {
    const w = await shop();
    const { st, project } = await w.open();

    st.break('remove', A.file);
    const onKept = vi.fn();

    ok(await deleteSchema({ adapter: st, project }, A.id, { ...at, onKept }));
    expect(onKept).not.toHaveBeenCalled();
    expect(await w.get(A.file)).toBe(text(schemaOf(A.id, A.name)));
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
    const w = await shop([A, D], { inner, root });

    await w.put(A.file, whole(B.id, B.name));

    if (!(await w.has('schemas/A.json'))) {
      ctx.skip();
    }

    await w.edit((e) => [...e, { id: B.id, file: 'schemas/A.json', name: B.name }]);
    const tap = new Tap(inner);
    const project = ok(await openProject(tap, w.dir));

    expect(project.manifest.schemas.map((e) => e.id)).toContain(B.id);
    const onKept = vi.fn();

    ok(await deleteSchema({ adapter: tap, project }, A.id, { ...at, onKept }));
    expect(onKept).not.toHaveBeenCalled();
    expect(await w.get(A.file)).toBe(whole(B.id, B.name));
  });
});

describe('S-4 (storage half): what the handler is told', () => {
  it('a is a copy of B, the record of B removed, b.json whole: the deletion brings B back and says so', async () => {
    const w = await shop();
    const { st, project } = await w.open();

    await w.put(A.file, whole(B.id, B.name));
    await w.edit((e) => e.filter((x) => x.id !== B.id));
    const onKept = vi.fn();

    ok(await deleteSchema({ adapter: st, project }, A.id, { ...at, onKept }));
    expect(onKept.mock.calls).toEqual([
      [{ ownerId: B.id, owner: 'Оплата', path: PATH, file: 'b.json' }],
    ]);
    expect((await w.entries()).map((e) => e.id)).toContain(B.id);
  });
});

describe('S-7: a refusal costs only reads, a success one read', () => {
  const journal = (tap: Tap) => tap.log.map((c) => `${c.op} ${c.path.replace('/work/proj/', '')}`);
  const run = async (content: string | null) => {
    const w = await shop();
    const { st, project } = await w.open();

    if (content !== null) {
      await w.put(A.file, content);
    }

    st.log = [];
    await loadSchema(st, project, A.id);

    return journal(st);
  };

  it('files in place: one read, also of a file of 8 MB, and nothing is encoded anew', async () => {
    expect(await run(null)).toEqual(['readText schemas/a.json']);
    const big = whole(A.id, A.name, { note: 'я'.repeat(4_000_000) });
    const encode = vi.spyOn(TextEncoder.prototype, 'encode');

    try {
      const w = await shop();
      const { st, project } = await w.open();

      await w.put(A.file, big);
      st.log = [];
      encode.mockClear();
      await loadSchema(st, project, A.id);
      expect(journal(st)).toEqual(['readText schemas/a.json']);
      expect(encode.mock.calls.filter(([s]) => (s ?? '').length > 1_000_000)).toEqual([]);
    } finally {
      encode.mockRestore();
    }
  });
  // taken from 623fedb by the probe: the same two reads for a refusal
  it('B in a.json: b.json is not read', async () => {
    expect(await run(whole(B.id, B.name))).toEqual([
      'readText schemas/a.json',
      'readText project.json',
    ]);
  });
  it('deleting A with a copy of B in a.json: the writes and removals of the base', async () => {
    const w = await shop();
    const { st, project } = await w.open();

    await w.put(A.file, await w.get(B.file));
    st.log = [];
    ok(await deleteSchema({ adapter: st, project }, A.id, { ...at, onKept: () => undefined }));
    expect(journal(st)).toEqual([
      'readText project.json',
      'writeText project.json',
      'readBytes schemas/a.json',
      'readBytes schemas/a.contracts.json',
      'remove schemas/a.contracts.json',
    ]);
    expect(contractsOf(A.id)).toBeDefined();
  });
});

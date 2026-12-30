// @vitest-environment node
// SSD-798, stage A (tester), from SSD-855: the entry of X comes back to project.json only with its contracts in place.
// S-29, S-30, S-32, S-35 of the ticket, `isWritten` after a repeat (K-3), and the base `unsure` on the storage.
// What other programs do comes right after the write of the contracts: before the second read of project.json.
import { describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { loadContracts, openProject } from '@/storage/projects';
import {
  T0,
  Tap,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  memoryWorld,
  ok,
  part,
  schemaOf,
  toJsonText,
} from './support';
import type { Window, World } from './support';

const XC = 'schemas/x.contracts.json';
const ZC = 'schemas/z.contracts.json';
const BAK = 'schemas/x.contracts.20260101T000000Z.bak.json';
const GONE = toJsonText(contractsOf('sch_gone', '/of/gone'));
const NEWER = toJsonText({ ...contractsOf('sch_gone'), formatVersion: 99 });
const MARKS = '<<<<<<< HEAD\n{"schemaId": "sch_x"}\n=======\n{}\n>>>>>>> theirs\n';

function dropX(world: World) {
  return world.edit((all) => all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));
}

async function copies(world: World) {
  return (await world.names()).filter((name) => name.endsWith('.bak.json'));
}

function calls(world: World, one: Window) {
  return one.st.log.map((call) => `${call.op} ${call.path.slice(world.dir.length + 1)}`);
}

function times(world: World, one: Window, line: string) {
  return calls(world, one).filter((call) => call === line).length;
}

/** Right after the contracts of X were written in the pass number `pass`. */
function afterWrite(one: Window, act: () => Promise<unknown>, pass = 1) {
  one.st.before('readText', 'project.json', pass * 2, async () => {
    await act();
  });
}

/** The path of the contract as the project opened anew reads it; null when there are no contracts. */
async function readAnew(world: World): Promise<unknown> {
  const tap = new Tap(world.inner);
  const project = ok(await openProject(tap, world.dir));
  const loaded = ok(await loadContracts({ adapter: tap, project }, SCHEMA_X.id));

  return loaded.kind === 'ours'
    ? ((loaded.doc.edges.e_1 as { path: string }[] | undefined)?.[0]?.path ?? null)
    : loaded.kind;
}

async function start() {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
  const one = await world.open();

  return { w: world, one, first: await world.snap() };
}

describe('S-29 the contracts are erased right after the write: the save puts them there again', () => {
  it.each<[string, boolean, (world: World) => Promise<unknown>, string[]]>([
    [
      'the entry is dropped and the contracts are erased',
      false,
      async (world) => {
        await dropX(world);
        await world.remove(XC);
      },
      [],
    ],
    [
      'the entry is dropped and the contracts are renamed to a copy',
      false,
      async (world) => {
        await dropX(world);
        await world.move(XC, BAK);
      },
      [BAK],
    ],
    ['the entry was gone before, the contracts are erased', true, (world) => world.remove(XC), []],
  ])('%s', async (_label, goneBefore, act, more) => {
    const { w, one, first } = await start();

    if (goneBefore) {
      await dropX(w);
    }

    let kept: Record<string, string | undefined> = {};

    afterWrite(one, async () => {
      await act(w);
      kept = part(await w.snap(), more);
    });
    const result = await one.contracts(SCHEMA_X.id, '/edit');

    expect(result).toMatchObject({ ok: true, restored: [SCHEMA_X.id], value: { aside: null } });
    expect(result).not.toHaveProperty('isLost');
    expect((await w.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id)).toMatchObject(
      {
        file: SCHEMA_X.file,
        name: SCHEMA_X.name,
      },
    );
    expect(times(w, one, `writeText ${XC}`)).toBe(2);
    const after = await w.snap();

    expect(part(after, [SCHEMA_X.file, SCHEMA_Z.file, ZC])).toEqual(
      part(first, [SCHEMA_X.file, SCHEMA_Z.file, ZC]),
    );
    expect(part(after, more)).toEqual(kept);
    expect(await copies(w)).toEqual(more.map((name) => name.slice('schemas/'.length)));
    expect((await w.entries()).find((listedEntry) => listedEntry.id === SCHEMA_Z.id)).toEqual({
      id: SCHEMA_Z.id,
      file: SCHEMA_Z.file,
      name: SCHEMA_Z.name,
    });
    expect(await readAnew(w)).toBe('/edit');
    await w.healthy();
  });
});

describe('S-30 "Start over" under the same interference: an empty file and one copy', () => {
  const BROKEN = '{oops';
  const OF_Z = toJsonText(contractsOf(SCHEMA_Z.id, '/put there'));

  it.each<[string, string | null, 'ok' | 'schema_mismatch']>([
    ['the contracts are erased', null, 'ok'],
    ['the former broken file is put back', BROKEN, 'ok'],
    ['the file of the live Z is put there', OF_Z, 'schema_mismatch'],
  ])('%s', async (_label, there, code) => {
    const { w, one } = await start();

    await w.put(XC, BROKEN);
    afterWrite(one, async () => {
      await dropX(w);

      if (there === null) {
        await w.remove(XC);
      } else {
        await w.put(XC, there);
      }
    });
    const result = await one.startOver(SCHEMA_X.id, XC);
    const all = await copies(w);

    expect(all).toHaveLength(1);
    expect(await w.get(`schemas/${all[0]!}`)).toBe(BROKEN);
    const aside = w.path(`schemas/${all[0]!}`);

    if (code === 'ok') {
      expect(result).toMatchObject({ ok: true, restored: [SCHEMA_X.id], value: { aside } });
      expect(await w.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
      expect(JSON.parse(await w.get(XC))).toMatchObject({ schemaId: SCHEMA_X.id, edges: {} });
      expect(await readAnew(w)).toBeNull();
    } else {
      expect(result).toMatchObject({ ok: false, isWritten: false, aside, error: { code } });
      expect(await w.fileOf(SCHEMA_X.id)).toBeUndefined();
      expect(await w.get(XC)).toBe(there);
    }
  });

  it('other bytes are put there: a copy of its own, the first one is told', async () => {
    const { w, one } = await start();

    await w.put(XC, BROKEN);
    afterWrite(one, async () => {
      await dropX(w);
      await w.put(XC, MARKS);
    });
    const result = await one.startOver(SCHEMA_X.id, XC);

    expect(result.ok).toBe(true);
    const all = await copies(w);
    const texts = await Promise.all(all.map((name) => w.get(`schemas/${name}`)));

    expect([...texts].sort()).toEqual([BROKEN, MARKS].sort());
    expect(result).toHaveProperty('value.aside', w.path(`schemas/${all[texts.indexOf(BROKEN)]!}`));
  });

  it('the empty file is erased in the repeat too: io on project.json, no entry, one copy', async () => {
    const { w, one } = await start();

    await w.put(XC, BROKEN);

    for (const pass of [1, 2]) {
      afterWrite(
        one,
        async () => {
          await dropX(w);
          await w.remove(XC);
        },
        pass,
      );
    }

    const result = await one.startOver(SCHEMA_X.id, XC);

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'io', path: w.path('project.json') },
    });
    expect(await w.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(await w.has(XC)).toBe(false);
    expect(times(w, one, `writeText ${XC}`)).toBe(2);
    expect(await copies(w)).toHaveLength(1);
  });
});

const OUTCOMES: [string, string, 'copied' | 'schema_mismatch' | 'newer_version'][] = [
  [
    'the contracts of the live Z',
    toJsonText(contractsOf(SCHEMA_Z.id, '/put there')),
    'schema_mismatch',
  ],
  ['the contracts of a schema not in the project', GONE, 'copied'],
  ['JSON without schemaId', '{"formatVersion": 1, "edges": {}}', 'copied'],
  ['merge markers', MARKS, 'copied'],
  ['a newer version', NEWER, 'newer_version'],
];

describe('S-32 another file is at the contracts path by the repeat', () => {
  it.each(OUTCOMES)('%s', async (_label, there, code) => {
    const { w, one, first } = await start();

    afterWrite(one, async () => {
      await dropX(w);
      await w.put(XC, there);
    });
    const result = await one.contracts(SCHEMA_X.id, '/edit');
    const all = await copies(w);

    if (code === 'copied') {
      expect(all).toHaveLength(1);
      expect(await w.get(`schemas/${all[0]!}`)).toBe(there);
      expect(result).toMatchObject({
        ok: true,
        restored: [SCHEMA_X.id],
        value: { aside: w.path(`schemas/${all[0]!}`) },
      });
      expect(await readAnew(w)).toBe('/edit');
      expect(await w.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    } else {
      expect(result).toMatchObject({ ok: false, isWritten: false, aside: null, error: { code } });
      expect((result as { error: object }).error).not.toHaveProperty('isSchemaLost');
      expect(all).toEqual([]);
      expect(await w.get(XC)).toBe(there);
      expect(await w.fileOf(SCHEMA_X.id)).toBeUndefined();
    }

    expect(part(await w.snap(), [SCHEMA_X.file, SCHEMA_Z.file, ZC])).toEqual(
      part(first, [SCHEMA_X.file, SCHEMA_Z.file, ZC]),
    );
  });

  // the rules of the bases `absent` and `leftover` stay, a live schema is refused by both on the repeat
  it.each<[string, ContractsBase]>([
    ['absent', { kind: 'absent' }],
    ['leftover', { kind: 'leftover', ownerId: 'sch_gone' }],
  ])('base `%s`: the contracts of Z stay, what is not JSON is copied', async (_label, base) => {
    for (const [there, code] of [
      [toJsonText(contractsOf(SCHEMA_Z.id, '/put there')), 'schema_mismatch'],
      [MARKS, 'copied'],
    ] as const) {
      const { w, one } = await start();

      await w.remove(XC);
      afterWrite(one, async () => {
        await dropX(w);
        await w.put(XC, there);
      });
      const result = await one.contracts(SCHEMA_X.id, '/edit', base);

      expect(result.ok).toBe(code === 'copied');
      const texts = Object.entries(await w.snap()).filter(([, content]) => content === there);

      expect(texts.map(([key]) => key)).toEqual(
        code === 'copied' ? [expect.stringMatching(/\.bak\.json$/)] : [XC],
      );
    }
  });
});

describe('S-35 the check costs one read, and only when the entry comes back', () => {
  const CONTRACTS = [
    'readText project.json',
    'readBytes schemas/x.json',
    'writeText schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
  ];
  const START_OVER = [
    'readText project.json',
    'readBytes schemas/x.json',
    'readBytes schemas/x.contracts.json',
    'list schemas',
    'writeBytes schemas/x.contracts.20261225T100000Z.bak.json',
    'writeText schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
  ];
  const checked = (lines: string[]) => [
    ...lines.slice(0, -1),
    `readBytes ${XC}`,
    'writeText project.json',
  ];
  const write = (one: Window) => one.contracts(SCHEMA_X.id, '/edit');
  const over = (one: Window) => one.startOver(SCHEMA_X.id, XC);
  const gone = (world: World) => dropX(world);
  const unread = async (world: World, one: Window) => {
    await dropX(world);
    afterWrite(one, async () => one.st.break('readBytes', XC));
  };

  type Act = (one: Window) => Promise<{ ok: boolean }>;
  it.each<[string, (world: World, one: Window) => Promise<unknown>, Act, string[]]>([
    ['the entry is there: contracts', async () => {}, write, CONTRACTS],
    ['the entry is gone, both files whole: contracts', gone, write, checked(CONTRACTS)],
    ['the entry is gone, both files whole: started over', gone, over, checked(START_OVER)],
    ['the read of the check fails: contracts', unread, write, checked(CONTRACTS)],
    ['the read of the check fails: started over', unread, over, checked(START_OVER)],
    ['the entry is there: started over', async () => {}, over, START_OVER],
  ])('%s', async (_label, arrange, act, expected) => {
    const { w, one } = await start();

    await arrange(w, one);
    expect(await act(one)).toMatchObject({ ok: true });
    expect(await w.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(calls(w, one)).toEqual(expected);
    expect(times(w, one, `writeText ${XC}`)).toBe(1);
  });
});

describe('the answer of a repeat says what lies on the disk (`written`)', () => {
  const lose = async (world: World) => {
    await dropX(world);

    if (await world.has(XC)) {
      await world.remove(XC);
    }
  };

  const ACTS: [string, (one: Window) => Promise<{ ok: boolean }>, string][] = [
    ['contracts', (one) => one.contracts(SCHEMA_X.id, '/edit'), '/edit'],
    ['started over', (one) => one.startOver(SCHEMA_X.id, XC), '"edges": {}'],
  ];

  type Row = [string, (world: World, one: Window) => void, string, boolean];
  const rows: Row[] = [
    [
      'the check passed, project.json could not be written',
      (_w, one) => one.st.break('writeText', 'project.json'),
      'io',
      true,
    ],
    [
      'the contracts were written, the second read of project.json fails',
      (_w, one) =>
        one.st.before('writeText', XC, 1, async () => one.st.break('readText', 'project.json')),
      'manifest_unreadable',
      true,
    ],
    [
      'the contracts are erased again',
      (world, one) => one.st.before('readText', 'project.json', 2, () => lose(world)),
      'io',
      false,
    ],
    [
      'project.json names another file by then',
      (world, one) =>
        one.st.before('readText', 'project.json', 2, async () => {
          await world.move(SCHEMA_X.file, 'schemas/moved.json');
          await world.remove(XC);
          await world.edit((all) => [
            ...all,
            { id: SCHEMA_X.id, file: 'schemas/moved.json', name: 'x' },
          ]);
        }),
      'io',
      false,
    ],
    [
      'the path is given to another by then',
      (world, one) =>
        one.st.before('readText', 'project.json', 2, async () => {
          await world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_y', 'x')));
          await world.edit((all) => [...all, { id: 'sch_y', file: SCHEMA_X.file, name: 'x' }]);
        }),
      'contracts_path_conflict',
      false,
    ],
    [
      'the contracts could not be written again',
      (_w, one) => one.st.break('writeText', XC),
      'io',
      false,
    ],
  ];

  it.each(rows.flatMap((row) => ACTS.map((act) => [row[0], act[0], row, act] as const)))(
    '%s: %s',
    async (_l, _a, [, inRepeat, code, written], [, act, mark]) => {
      const { w, one, first } = await start();

      afterWrite(one, async () => {
        await lose(w);
        inRepeat(w, one);
      });
      const result = await act(one);

      // `isRepeated`: another program had a hand in it, so the session trusts nothing it knew (G-39)
      expect(result).toMatchObject({
        ok: false,
        isWritten: written,
        isRepeated: true,
        error: { code },
      });
      const there = (await w.has(XC)) && (await w.get(XC)).includes(mark);

      expect(there).toBe(written);

      // no half of it is told lost: x.json is of X, or the path is another's
      if (code !== 'contracts_path_conflict') {
        expect((result as unknown as { error: object }).error).not.toHaveProperty('isSchemaLost');
        expect(Object.values(await w.snap())).toContain(first[SCHEMA_X.file]);
      }

      // the disk is left alone and works again: the next write lands and the project shows it
      one.st.mend();

      if (code === 'contracts_path_conflict') {
        return;
      }

      const next = await one.contracts(SCHEMA_X.id, '/later', { kind: 'unsure' });

      expect(next).toMatchObject({ ok: true });
      expect(await readAnew(w)).toBe('/later');
      expect(await copies(w)).toHaveLength(mark === '/edit' ? 0 : 1);
    },
  );
});

describe('base `unsure` reads the place before the write', () => {
  const UNSURE: ContractsBase = { kind: 'unsure' };

  it.each(OUTCOMES)('%s', async (_label, there, code) => {
    const { w, one } = await start();

    await w.put(XC, there);
    const before = await w.snap();
    const result = await one.contracts(SCHEMA_X.id, '/edit', UNSURE);

    if (code === 'copied') {
      expect(result).toMatchObject({ ok: true });
      const all = await copies(w);

      expect(await Promise.all(all.map((name) => w.get(`schemas/${name}`)))).toEqual([there]);
      expect(await readAnew(w)).toBe('/edit');
    } else {
      expect(result).toMatchObject({ ok: false, isWritten: false, error: { code } });
      expect(await w.snap()).toEqual(before);
    }
  });

  it('nothing is there: written, no copy', async () => {
    const { w, one } = await start();

    await w.remove(XC);
    expect(await one.contracts(SCHEMA_X.id, '/edit', UNSURE)).toMatchObject({ ok: true });
    expect(await copies(w)).toEqual([]);
  });

  it('the place cannot be read: refused, nothing is written', async () => {
    const { w, one } = await start();

    one.st.break('readBytes', XC);
    const before = await w.snap();

    expect(await one.contracts(SCHEMA_X.id, '/edit', UNSURE)).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'io', path: w.path(XC) },
    });
    expect(await w.snap()).toEqual(before);
  });

  it('project.json names another file by then: that one is read by the same rules', async () => {
    const MC = 'schemas/moved.contracts.json';

    for (const [there, code] of [
      [toJsonText(contractsOf(SCHEMA_Z.id, '/put there')), 'schema_mismatch'],
      [GONE, 'copied'],
      [toJsonText(contractsOf(SCHEMA_X.id, '/older')), 'own'],
    ] as const) {
      const { w, one } = await start();

      await w.move(SCHEMA_X.file, 'schemas/moved.json');
      await w.put(MC, there);
      await w.edit((all) =>
        all.map((listedEntry) =>
          listedEntry.id === SCHEMA_X.id
            ? { ...listedEntry, file: 'schemas/moved.json' }
            : listedEntry,
        ),
      );
      const result = await one.contracts(SCHEMA_X.id, '/edit', UNSURE);

      expect(result.ok, code).toBe(code !== 'schema_mismatch');

      if (!result.ok) {
        expect(await w.get(MC)).toBe(there);
      } else {
        expect(await readAnew(w)).toBe('/edit');
      }

      expect(await copies(w)).toHaveLength(code === 'copied' ? 1 : 0);
    }
  });
});

describe('a refusal of the first pass is no refusal of a repeat', () => {
  it.each<[string, (world: World, one: Window) => Promise<unknown>, string, boolean]>([
    [
      'the contracts cannot be written',
      async (_w, one) => one.st.break('writeText', XC),
      'io',
      false,
    ],
    [
      'project.json cannot be read',
      async (world) => world.put('project.json', '{oops'),
      'manifest_unreadable',
      false,
    ],
    [
      'project.json cannot be written',
      async (_w, one) => one.st.break('writeText', 'project.json'),
      'io',
      true,
    ],
    [
      'x.json is of Z',
      (world) => world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_Z.id, 'z'))),
      'schema_mismatch',
      false,
    ],
  ])('%s', async (_label, arrange, code, written) => {
    for (const act of [
      (one: Window) => one.contracts(SCHEMA_X.id, '/edit'),
      (one: Window) => one.startOver(SCHEMA_X.id, XC),
    ]) {
      const { w, one } = await start();

      await arrange(w, one);
      const result = await act(one);

      expect(result).toMatchObject({ ok: false, isWritten: written, error: { code } });
      expect(result).not.toHaveProperty('isRepeated');
    }
  });
});

it('the date of the entry that came back is the one of the write, its name the one of the window', async () => {
  const { w, one } = await start();

  afterWrite(one, async () => {
    await dropX(w);
    await w.remove(XC);
  });
  ok(await one.contracts(SCHEMA_X.id, '/edit'));
  const entry = (await w.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id)!;

  expect(entry.updatedAt).toBe('2026-12-25T10:00:00.000Z');
  expect(entry.updatedAt).not.toBe(T0);
});

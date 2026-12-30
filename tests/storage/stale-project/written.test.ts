// @vitest-environment node
// SSD-864 (tester): another program moves the files of X right after its contracts were written, and the repeat is
// refused. `isWritten` must say what lies in the contracts file that project.json names. Files are put and read past
// the application; the texts expected are made here, never taken from the code under test.
import { describe, expect, it } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { Meddler, writtenBy } from './meddler';
import { Tap, Window, X, Z, contractsOf, makeWorld, memoryWorld, schemaOf, text } from './support';
import type { World } from './support';

const XC = contractsFileOf(X.file);
const MOVED = 'schemas/moved.json';
const MC = 'schemas/moved.contracts.json';
const AGAIN = 'schemas/again.json';
const AC = 'schemas/again.contracts.json';
const M = 'project.json';
const EDIT = text(contractsOf(X.id, '/edit'));
const EMPTY = text({ formatVersion: 1, schemaId: X.id, edges: {} });

const point = (w: World, file: string) =>
  w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, file } : e)));
const dropEntry = (w: World) => w.edit((all) => all.filter((e) => e.id !== X.id));

async function movePair(w: World, from: string, to: string) {
  await w.move(from, to);
  await w.move(contractsFileOf(from), contractsFileOf(to));
  await point(w, to);
}

/** The reads of project.json of one write: the place, then (the contracts are on the disk) the stamp; then the repeat. */
const STAMP = 2;
const PLACE_AGAIN = 3;
const STAMP_AGAIN = 4;
const during = (one: Window, nth: number, act: () => Promise<unknown> | void) =>
  one.st.before('readText', M, nth, async () => void (await act()));
const calls = (w: World, one: Window) =>
  one.st.log.map((c) => `${c.op} ${c.path.slice(w.dir.length + 1)}`);
const edit = (one: Window) => one.contracts(X.id, '/edit');

async function started() {
  const w = await memoryWorld([X, Z]);

  return { w, one: await w.open() };
}

describe('S-1 the text of this save lies in the file named: written', () => {
  it.each<[string, string, (w: World, one: Window) => void]>([
    [
      'the files moved, the repeat cannot write',
      MC,
      (w, one) => {
        one.st.break('writeText', MC);
        during(one, STAMP, () => movePair(w, X.file, MOVED));
      },
    ],
    [
      'the files moved, the repeat cannot read project.json',
      MC,
      (w, one) => {
        during(one, STAMP, () => movePair(w, X.file, MOVED));
        during(one, PLACE_AGAIN, () => one.st.break('readText', M));
      },
    ],
    [
      'the files moved, and moved again after the write of the repeat',
      AC,
      (w, one) => {
        during(one, STAMP, () => movePair(w, X.file, MOVED));
        during(one, STAMP_AGAIN, () => movePair(w, MOVED, AGAIN));
      },
    ],
    [
      'the entry and the schema file went, the repeat cannot write',
      XC,
      (w, one) => {
        during(one, STAMP, async () => {
          await dropEntry(w);
          await w.remove(X.file);
          one.st.break('writeText', XC);
        });
      },
    ],
  ])('%s', async (_what, file, meddle) => {
    const { w, one } = await started();

    meddle(w, one);
    expect(await edit(one)).toMatchObject({ ok: false, isWritten: true, isRepeated: true });
    expect(await w.get(file)).toBe(EDIT);
  });
});

describe('S-2 something else is there: not written', () => {
  const [first] = contractsOf(X.id, '/edit').edges.e_1!;
  const other = {
    ...contractsOf(X.id),
    edges: { e_1: [{ ...(first as object), title: 'theirs' }] },
  };

  it.each<[string, string, string | null, (w: World, one: Window) => void]>([
    [
      'only the schema moved, the edit stayed under the former name',
      MC,
      null,
      (w, one) =>
        during(one, STAMP, async () => {
          await w.move(X.file, MOVED);
          await point(w, MOVED);
        }),
    ],
    [
      'the contracts of X with another title are there',
      MC,
      text(other),
      (w, one) =>
        during(one, STAMP, async () => {
          await movePair(w, X.file, MOVED);
          await w.put(MC, text(other));
        }),
    ],
    [
      'the contracts of the live Z are there',
      MC,
      text(contractsOf(Z.id)),
      (w, one) =>
        during(one, STAMP, async () => {
          await movePair(w, X.file, MOVED);
          await w.put(MC, text(contractsOf(Z.id)));
        }),
    ],
    [
      'moved twice, the edit stayed under the first new name',
      AC,
      null,
      (w, one) => {
        during(one, STAMP, () => movePair(w, X.file, MOVED));
        during(one, STAMP_AGAIN, async () => {
          await w.move(MOVED, AGAIN);
          await point(w, AGAIN);
        });
      },
    ],
  ])('%s', async (_what, file, there, meddle) => {
    const { w, one } = await started();

    one.st.break('writeText', file);
    meddle(w, one);
    expect(await edit(one)).toMatchObject({ ok: false, isWritten: false, isRepeated: true });
    expect(await w.fileOf(X.id)).toBe(file.replace('.contracts.json', '.json'));
    expect((await w.has(file)) ? await w.get(file) : null).toBe(there);
  });
});

it('S-3 the name leads out of schemas/: nothing out of the project is touched, not written', async () => {
  const { w, one } = await started();
  const outside = w.inner.join(w.root, 'outside.contracts.json');

  during(one, STAMP, async () => {
    await w.inner.writeText(outside, EDIT);
    await point(w, '../outside.json');
  });
  expect(await edit(one)).toMatchObject({
    ok: false,
    error: { code: 'unsafe_path' },
    isWritten: false,
    isRepeated: true,
  });
  expect(await w.inner.readText(outside)).toBe(EDIT);
  expect(one.st.log.filter((c) => !c.path.startsWith(`${w.dir}/`))).toEqual([]);
  expect(calls(w, one).filter((c) => c.includes('..') || c.includes('outside'))).toEqual([]);
});

it('S-4 the name differs in case only, in a storage that tells names apart: not written', async () => {
  const { w, one } = await started();

  one.st.break('writeText', 'schemas/X.contracts.json');
  during(one, STAMP, () => point(w, 'schemas/X.json'));
  expect(await edit(one)).toMatchObject({ ok: false, isWritten: false, isRepeated: true });
  expect(await w.get(XC)).toBe(EDIT);
});

describe('S-5 the file named is there and cannot be read', () => {
  it.each<[string, (one: Window) => Promise<unknown>, boolean, string]>([
    ['a save', edit, true, EDIT],
    ['"Start over"', (one) => one.startOver(X.id), false, EMPTY],
  ])('%s', async (_what, act, written, sent) => {
    const { w, one } = await started();

    during(one, STAMP, async () => {
      await movePair(w, X.file, MOVED);
      one.st.break('readBytes', MC);
    });
    expect(await act(one)).toMatchObject({ ok: false, isWritten: written, isRepeated: true });
    expect(await w.get(MC)).toBe(sent);
  });
});

it('S-7 what one operation noticed is nothing to another one', async () => {
  const [a, b] = [await started(), await started()];

  a.one.st.break('writeText', MC);
  b.one.st.break('writeText', AC);
  // both wait at the same point, so their second looks and their repeats run in turn
  let there = 0;
  let go = () => {};
  const both = new Promise<void>((resolve) => (go = resolve));
  const meet = async () => {
    there += 1;

    if (there === 2) {
      go();
    }

    await both;
  };

  during(a.one, STAMP, async () => {
    await movePair(a.w, X.file, MOVED);
    await meet();
  });
  // under the name of `b` lie its former contracts, and its text under the name of `a`: a trail of both misleads one
  during(b.one, STAMP, async () => {
    await movePair(b.w, X.file, AGAIN);
    await b.w.put(MC, await b.w.get(AC));
    await b.w.put(AC, text(contractsOf(X.id)));
    await meet();
  });
  const [ra, rb] = await Promise.all([edit(a.one), edit(b.one)]);

  expect([there, ra, rb]).toMatchObject([
    2,
    { ok: false, isWritten: true, isRepeated: true },
    { ok: false, isWritten: false, isRepeated: true },
  ]);
  a.one.st.mend();
  a.one.st.break('readText', M);
  const again = await edit(a.one);

  expect(again).toMatchObject({ ok: false, error: { code: 'manifest_unreadable' } });
  expect(again).toMatchObject({ isWritten: false });
  expect(again).not.toHaveProperty('isRepeated');
});

describe('S-17 the calls, in their order (taken from 95f93e5, before the change)', () => {
  const PLAIN = [
    `readText ${M}`,
    `readBytes ${X.file}`,
    `writeText ${XC}`,
    `readText ${M}`,
    `writeText ${M}`,
  ];
  const TO_REPEAT = [
    ...PLAIN.slice(0, 4),
    `readText ${M}`,
    `readBytes ${MOVED}`,
    `readBytes ${MC}`,
  ];
  const move = (w: World, one: Window) => during(one, STAMP, () => movePair(w, X.file, MOVED));

  it.each<[string, (w: World, one: Window) => void, string[], object]>([
    ['nobody meddles', () => {}, PLAIN, { ok: true }],
    [
      'project.json cannot be written',
      (_w, one) => one.st.break('writeText', M),
      PLAIN,
      { ok: false, isWritten: true },
    ],
    [
      'moved, the repeat passes',
      move,
      [
        ...TO_REPEAT,
        `writeText ${MC}`,
        `readText ${M}`,
        `writeText ${M}`,
        // the file left behind is looked for (`removeIfOwnedBy`)
        `readBytes ${XC}`,
      ],
      { ok: true },
    ],
    [
      'moved, the repeat wrote the file and not project.json',
      (w, one) => {
        move(w, one);
        one.st.break('writeText', M);
      },
      [...TO_REPEAT, `writeText ${MC}`, `readText ${M}`, `writeText ${M}`],
      { ok: false, isWritten: true, isRepeated: true },
    ],
    [
      'moved, the repeat cannot write: one read more',
      (w, one) => {
        move(w, one);
        one.st.break('writeText', MC);
      },
      [...TO_REPEAT, `writeText ${MC}`, `readBytes ${MC}`],
      { ok: false, isWritten: true, isRepeated: true },
    ],
    [
      'moved again after the repeat wrote: one read more',
      (w, one) => {
        move(w, one);
        during(one, STAMP_AGAIN, () => movePair(w, MOVED, AGAIN));
      },
      [...TO_REPEAT, `writeText ${MC}`, `readText ${M}`, `readBytes ${AC}`],
      { ok: false, isWritten: true, isRepeated: true },
    ],
  ])('%s', async (_what, meddle, journal, answer) => {
    const { w, one } = await started();

    meddle(w, one);
    expect(await edit(one)).toMatchObject(answer);
    expect(calls(w, one)).toEqual(journal);
  });
});

describe('S-18 every place of a change and every failure: the answer is what the disk holds', () => {
  type Act = (w: World, n: number) => Promise<unknown>;
  const now = (w: World) => w.fileOf(X.id);
  const both = (file: string) => [file, contractsFileOf(file)] as const;
  const ACTS: Record<string, Act> = {
    'moves both files': async (w, n) => {
      const file = await now(w);

      if (file === undefined || !(await w.has(file))) {
        return;
      }

      const to = `schemas/moved${n}.json`;

      await w.move(file, to);

      if (await w.has(contractsFileOf(file))) {
        await w.move(contractsFileOf(file), contractsFileOf(to));
      }

      await point(w, to);
    },
    'moves the schema alone': async (w, n) => {
      const file = await now(w);

      if (file === undefined || !(await w.has(file))) {
        return;
      }

      await w.move(file, `schemas/alone${n}.json`);
      await point(w, `schemas/alone${n}.json`);
    },
    'moves the files, the old text is there': async (w, n) => {
      await ACTS['moves both files']!(w, n);
      const file = await now(w);

      if (file !== undefined) {
        await w.put(contractsFileOf(file), text(contractsOf(X.id)));
      }
    },
    'copies the files, the first ones stay': async (w, n) => {
      const file = await now(w);

      if (file === undefined || !(await w.has(file))) {
        return;
      }

      for (const [i, from] of both(file).entries()) {
        if (await w.has(from)) {
          await w.put(both(`schemas/copy${n}.json`)[i]!, await w.get(from));
        }
      }

      await point(w, `schemas/copy${n}.json`);
    },
    'gives the path to Q': async (w, n) => {
      const file = await now(w);

      await ACTS['moves both files']!(w, n);

      if (file === undefined || (await now(w)) === file) {
        return;
      }

      await w.put(file, text(schemaOf('sch_q', 'q')));
      await w.edit((all) => [
        ...all.filter((e) => e.id !== 'sch_q'),
        { id: 'sch_q', file, name: 'q' },
      ]);
    },
    'takes the entry and the schema file': async (w) => {
      const file = await now(w);

      if (file !== undefined && (await w.has(file))) {
        await w.remove(file);
      }

      await dropEntry(w);
    },
    'takes the entry and the contracts': async (w) => {
      const file = await now(w);

      if (file !== undefined && (await w.has(contractsFileOf(file)))) {
        await w.remove(contractsFileOf(file));
      }

      await dropEntry(w);
    },
    'returns the entry': async (w) => {
      if ((await now(w)) !== undefined) {
        return;
      }

      if (!(await w.has(X.file))) {
        await w.put(X.file, text(schemaOf(X.id, 'x')));
      }

      await w.edit((all) => [...all, { id: X.id, file: X.file, name: 'x' }]);
    },
  };
  const names = Object.keys(ACTS);

  async function trial(over: boolean, acts: [number, string][], failures: number[]) {
    const inner = new MemoryStorage();

    await inner.mkdir('/work');
    const w = await makeWorld(inner, '/work', [X, Z]);
    const { project } = await w.open();
    const st = new Meddler(inner, w.dir);
    const one = new Window(new Tap(st), project);

    st.arm(
      acts.map(
        ([n, act], i) => [n, async () => void (await ACTS[act]!(w, i + 1))] as const,
      ) as never,
      failures,
    );
    const r = (await (over ? one.startOver(X.id) : edit(one))) as {
      ok: boolean;
      isWritten?: boolean;
      isRepeated?: true;
    };
    const { is } = writtenBy(st.events, await st.files(), w.dir, X.id, !over);

    return { r, is, calls: st.events.filter((e) => e.who === 'window').length };
  }

  it.each([
    ['a save', false],
    ['"Start over"', true],
  ])(
    '%s',
    async (_what, over) => {
      const bad: string[] = [];
      const seen = { true: 0, false: 0, unknown: 0 };
      const judge = async (acts: [number, string][], failures: number[]) => {
        const { r, is, calls: length } = await trial(over, acts, failures);

        if (r.ok || r.isRepeated !== true) {
          return length;
        }

        if (is === undefined) {
          seen.unknown += 1;
        } else {
          seen[`${r.isWritten === true}`] += 1;

          if (r.isWritten !== is) {
            bad.push(
              `${JSON.stringify({ acts, failures })}: written ${r.isWritten}, the disk: ${is}`,
            );
          }
        }

        return length;
      };

      for (const one of names) {
        for (let n = 1; n <= 6; n += 1) {
          const length = await judge([[n, one]], []);

          // one failure anywhere after the change
          for (let f = n; f <= length + 1; f += 1) {
            await judge([[n, one]], [f]);
          }

          // a second change anywhere after the first, and the last write refused as well as not
          for (const two of names) {
            for (let m = n + 1; m <= length + 1; m += 1) {
              await judge(
                [
                  [n, one],
                  [m, two],
                ],
                [],
              );
              await judge(
                [
                  [n, one],
                  [m, two],
                ],
                [m],
              );
            }
          }
        }
      }

      expect(bad).toEqual([]);
      expect(seen.true).toBeGreaterThanOrEqual(100);
      expect(seen.false).toBeGreaterThanOrEqual(100);
      // changed after the repeat wrote it and looked at project.json: nobody could see that (Р-23)
      expect(seen.unknown).toBeLessThan((seen.true + seen.false) / 5);
    },
    60_000,
  );
});

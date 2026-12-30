// @vitest-environment node
// SSD-796 (tester): another program changes the shared file or project.json right before every single call an operation
// makes to the storage: S-14 ... S-16, S-19 of the ticket, and a sweep over all the calls. No entry may be left out by
// what an earlier read said, and no sheet may be lost. The moments where that is not kept are typed by hand: the change
// comes between the last look and the write itself, the window every write of project.json has (SSD-789, SSD-799).
import { afterEach, describe, expect, it } from 'vitest';
import { contractsOf, ok, text } from '@tests/storage/stale-project/support';
import type { Op, Seed, Window, World } from '@tests/storage/stale-project/support';
import {
  KINDS,
  PLACE,
  SHARED,
  X,
  Y,
  Z,
  broken,
  bytesAt,
  changedOf,
  cleanup,
  copyNames,
  entryOf,
  ids,
  latin,
  onePathEach,
  openedBefore,
  put,
  putContracts,
  seed,
  setEntries,
  sheet,
} from './support';

afterEach(cleanup);
type Act = (one: Window) => Promise<{ ok: boolean }>;
const secondRead = (one: Window, run: () => Promise<void>) =>
  one.st.before('readText', 'project.json', 2, run);
const TWO = 'schemas/x-2.json';

describe('S-14 the owner changes between the two reads of one save of Y', () => {
  it.each<[string, Seed, Seed, string, string[]]>([
    ['Y, then X', Y, X, TWO, [X.id, Z.id, Y.id]],
    ['X, then Y', X, Y, SHARED, [Z.id, Y.id]],
  ])('%s', async (_l, first, then, file, left) => {
    const w = await broken();
    const one = await w.open();

    await put(w, first);
    secondRead(one, () => put(w, then));
    ok(await one.save(Y.id, 'edit'));
    expect(await ids(w)).toEqual(left);
    expect(await w.fileOf(Y.id)).toBe(file);
    expect(await w.markIn(Y.id)).toBe('edit');

    if (then === X) {
      expect(await w.get(SHARED)).toBe(sheet(X));
    } else {
      expect(await w.has(TWO)).toBe(false);
    }

    await onePathEach(w);
    await w.healthy();
  });
});

describe('S-15 the owner is there at the first read and gone at the second', () => {
  it.each<[string, Act, boolean, string[]]>([
    ['save Z', (one) => one.save(Z.id, 'edit'), true, [Z.file]],
    ['rename Z', (one) => one.rename(Z.id, 'New'), false, []],
    ['create N', (one) => one.create('N'), false, ['schemas/n.json']],
  ])('%s', async (_l, act, marked, files) => {
    const w = await broken();
    const one = await w.open();
    const before = await w.snap();

    secondRead(one, () => put(w, null));
    const answer = await act(one);

    expect(answer).toMatchObject({ ok: false, error: { code: 'manifest_unreadable' } });
    expect('isSchemaWritten' in (answer as unknown as { error: object }).error).toBe(marked);
    expect(changedOf(before, await w.snap())).toEqual([...files, SHARED].sort());

    if (marked) {
      expect(await w.get(Z.file)).toContain('"edit"');
    }

    await put(w, Y);
    ok((await act(one)) as never);
    await onePathEach(w);
    expect((await ids(w)).slice(0, 2)).toEqual([Z.id, Y.id]);
    await w.healthy();
  });
});

describe('S-16 a window from before the damage holds the schema that is left out', () => {
  it.each<[string, Seed, Seed, string[]]>([
    ['Y is in the file, X in the window', Y, X, [Z.id, Y.id, X.id]],
    ['X is in the file, Y in the window', X, Y, [X.id, Z.id, Y.id]],
  ])('%s: its edits are saved as a schema of their own', async (_l, inside, held, left) => {
    const { w, one } = await openedBefore(held, inside);
    const answer = await one.save(held.id, 'edit');

    expect(answer).toMatchObject({ ok: true, isLost: true });
    expect(await ids(w)).toEqual(left);
    expect(await w.fileOf(held.id)).toBe(TWO);
    expect(await w.get(SHARED)).toBe(sheet(inside));
    expect(await w.markIn(held.id)).toBe('edit');
    await w.healthy();
  });

  it.each<[string, Act, object]>([
    ['rename X', (one) => one.rename(X.id, 'New'), { code: 'schema_not_found' }],
    [
      'write contracts of X',
      (one) => one.contracts(X.id, '/n'),
      { code: 'contracts_path_conflict', isSchemaLost: true },
    ],
    [
      'start over X',
      (one) => one.startOver(X.id),
      { code: 'contracts_path_conflict', isSchemaLost: true },
    ],
  ])('%s: refused, every file whole', async (_l, act, error) => {
    const { w, one } = await openedBefore(X, Y);

    await putContracts(w, Y);
    const before = await w.snap();

    expect(await act(one)).toMatchObject({ ok: false, error });
    expect(await w.snap()).toEqual(before);
    expect(await copyNames(w)).toEqual([]);
  });

  it('delete X: its entry goes, the files of Y stay', async () => {
    const { w, one } = await openedBefore(X, Y);

    await putContracts(w, Y);
    const before = await w.snap();

    ok(await one.drop(X.id));
    expect(await ids(w)).toEqual([Z.id, Y.id]);
    expect(changedOf(before, await w.snap())).toEqual(['project.json']);
    await w.healthy();
  });
});

it('S-27 the entry of X comes while the project is open: a save of Z puts project.json right', async () => {
  const w = await broken({ entries: [Z, Y] });
  const one = await w.open();
  const y = await bytesAt(w, SHARED);

  await setEntries(w, [Z, Y, X]);
  ok(await one.save(Z.id, 'edit'));
  expect(await ids(w)).toEqual([Z.id, Y.id]);
  expect(await bytesAt(w, SHARED)).toBe(y);
  expect(await w.markIn(Z.id)).toBe('edit');
});

describe('S-19 another project in the folder, with a shared file of its own', () => {
  it.each([
    ['with an owner', true],
    ['gone', false],
  ])('the shared file is %s: project_mismatch, no sheet is read', async (_l, there) => {
    const w = await broken();

    await putContracts(w, Y);
    const one = await w.open();

    await w.put(
      'project.json',
      text({ ...(await w.raw()), id: 'prj_2', schemas: [entryOf(X), entryOf(Y)] }),
    );

    if (!there) {
      await put(w, null);
    }

    const before = await w.snap();

    one.st.log = [];
    const acts: Act[] = [
      (it) => it.save(Y.id, 'edit'),
      (it) => it.create('N'),
      (it) => it.contracts(Y.id, '/n'),
      (it) => it.startOver(Y.id),
      (it) => it.drop(Y.id),
    ];

    for (const act of acts) {
      expect(await act(one)).toMatchObject({ ok: false, error: { code: 'project_mismatch' } });
    }

    expect(one.st.log.filter((c) => c.path.includes('/schemas'))).toEqual([]);
    // a rename reads its own sheet first, as in a sound project
    expect(await one.rename(Y.id, 'New')).toMatchObject({ error: { code: 'project_mismatch' } });
    expect(await w.snap()).toEqual(before);
  });
});

// ---- the sweep

const W = seed('sch_w', 'W');
const OPS: Op[] = [
  'readText',
  'readBytes',
  'writeText',
  'writeBytes',
  'exists',
  'list',
  'mkdir',
  'remove',
];

/** Runs `act` with `change` made right before the `n`th call (0: never); gives the calls. */
async function pass(w: World, act: Act, change: (w: World) => Promise<void>, n: number) {
  const one = await w.open();
  const calls: string[] = [];

  for (const op of OPS) {
    const own = one.st[op].bind(one.st) as (...a: unknown[]) => Promise<unknown>;

    (one.st as unknown as Record<string, unknown>)[op] = async (...args: unknown[]) => {
      calls.push(`${op} ${String(args[0]).slice(w.dir.length + 1)}`);

      if (calls.length === n) {
        await change(w);
      }

      return own(...args);
    };
  }

  const answer = await act(one);

  return { calls, answer };
}

const JSON_READ = 'readText project.json';
const JSON_WRITE = 'writeText project.json';

/** `destroyed`: the calls right before which a sheet of X put into the shared file is lost. */
const SWEEPS: Record<string, { act: Act; destroyed: string[] }> = {
  'save Y': { act: (one) => one.save(Y.id, 'edit'), destroyed: [`writeText ${SHARED}`] },
  'save Z': { act: (one) => one.save(Z.id, 'edit'), destroyed: [] },
  'rename Y': { act: (one) => one.rename(Y.id, 'New'), destroyed: [`writeText ${SHARED}`] },
  'rename Z': { act: (one) => one.rename(Z.id, 'New'), destroyed: [] },
  'write contracts of Y': { act: (one) => one.contracts(Y.id, '/n'), destroyed: [] },
  'start over Y': { act: (one) => one.startOver(Y.id), destroyed: [] },
  'create N': { act: (one) => one.create('N'), destroyed: [] },
  'delete Z': { act: (one) => one.drop(Z.id), destroyed: [] },
  // the risk the ticket names: X comes after the last look at the shared file and before the removal of it
  'delete Y': {
    act: (one) => one.drop(Y.id),
    destroyed: [
      'writeText project.json',
      `readBytes ${SHARED}`,
      `readBytes ${PLACE}`,
      `remove ${SHARED}`,
    ],
  },
};
const numbered = (calls: string[]): string[] => calls.map((c, i) => `${i + 1} ${c}`);

describe.each(KINDS)('[%s] before every call', (kind) => {
  it.each(Object.keys(SWEEPS))('%s: the shared file becomes that of X', async (label) => {
    const { act, destroyed } = SWEEPS[label]!;
    const world = async () => {
      const w = await broken({ kind });

      await putContracts(w, Y);

      return w;
    };

    const { calls: all } = await pass(await world(), act, async () => {}, 0);
    const [lost, out]: [string[], string[]] = [[], []];

    for (let n = 1; n <= all.length; n += 1) {
      const w = await world();
      const was = await w.get('project.json');
      const { calls } = await pass(w, act, (at) => put(at, X), n);
      const at = calls[n - 1]!;
      const files = Object.values(await w.snap());

      if (!files.includes(latin(sheet(X)))) {
        lost.push(at);
      }

      if (!(await w.entries()).some((e) => e.id === X.id && e.file === SHARED)) {
        out.push(`${n} ${at}`);
      }

      // refused: project.json is as it was; written: never with two entries of one file
      if ((await w.get('project.json')) !== was) {
        await onePathEach(w);
      }

      // whatever the moment, the contracts of Y are somewhere, unless Y was deleted or they were written anew
      if (label !== 'delete Y' && !label.startsWith('write')) {
        expect(files, at).toContain(latin(text(contractsOf(Y.id))));
      }
    }

    expect(lost).toEqual(destroyed);
    // the last look at the shared file comes right before the write: the entry of X goes only when the change is later,
    // or when the sheet of X itself was written over
    const last = all.lastIndexOf(JSON_WRITE);

    expect(all.slice(last - 2, last + 1)).toEqual([JSON_READ, `readBytes ${SHARED}`, JSON_WRITE]);
    const over = all.indexOf(`writeText ${SHARED}`);

    expect(out).toEqual(numbered(all).filter((_c, i) => i >= last || i === over));
  });

  it.each(Object.keys(SWEEPS))('%s: project.json gets another entry, W', async (label) => {
    const { act } = SWEEPS[label]!;
    const change = async (w: World) => {
      const now = await w.entries();

      await w.put(W.file, sheet(W));
      await w.edit(() => [...now, entryOf(W)] as never);
    };

    const { calls: all } = await pass(await broken({ kind }), act, async () => {}, 0);
    const out: string[] = [];

    for (let n = 1; n <= all.length; n += 1) {
      const w = await broken({ kind });
      const { calls, answer } = await pass(w, act, change, n);

      expect(answer.ok, calls[n - 1]).toBe(true);

      if (!(await ids(w)).includes(W.id)) {
        out.push(`${n} ${calls[n - 1]}`);
      }

      expect(await w.get(W.file)).toBe(sheet(W));
      await w.healthy();
    }

    // between the last read of project.json and its write there is one look at the shared file and nothing else
    const last = all.lastIndexOf(JSON_WRITE);

    expect(out).toEqual(numbered(all).slice(last - 1, last + 1));
  });

  it('nothing on the disk goes while project.json is not written: every write of it fails', async () => {
    for (const label of Object.keys(SWEEPS)) {
      const w = await broken({ kind });

      await putContracts(w, Y);
      const manifest = await w.get('project.json');
      const one = await w.open();

      one.st.break('writeText', 'project.json');
      expect((await SWEEPS[label]!.act(one)).ok, label).toBe(false);
      expect(await w.get('project.json'), label).toBe(manifest);
      expect(JSON.parse(await w.get(SHARED)), label).toMatchObject({ id: Y.id });
      expect(await w.has(PLACE), label).toBe(true);
    }
  });
});

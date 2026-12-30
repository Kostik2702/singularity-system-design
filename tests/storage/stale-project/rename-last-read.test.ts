// SSD-944 (tester), S-3, S-4 and the last step of S-9 at the level of `renameSchema`: the entry of X is gone, and another
// program puts something else at x.json between two readings of it. The moment is «right after the reading number n
// ended», so it is the same instant whether the code reads the file once more or not. Every file is compared byte for
// byte with what lay there after the other program was done, in memory and on a real folder.
import { afterEach, describe, expect, it } from 'vitest';
import { renameSchema } from '@/storage/projects';
import { KINDS, cleanup, shop } from '@tests/storage/other-branch/support';
import type { Kind } from '@tests/storage/other-branch/support';
import { D, X, Z, at, contractsOf, schemaOf, text } from './support';
import type { Seed, Tap, World } from './support';

afterEach(cleanup);

const XC = 'schemas/x.contracts.json';
const drop = (w: World, ...gone: Seed[]) =>
  w.edit((all) => all.filter((e) => !gone.some((one) => one.id === e.id)));
const yOf = (more: object = {}) => text({ ...schemaOf('sch_y', 'y'), ...more });
/** `put` leaves the file as told; null erases it. */
const CONTENT: Record<string, () => string | null> = {
  'Y without an entry': () => yOf(),
  'Y with a BOM': () => `\uFEFF${yOf()}`,
  'Y of a newer version': () => yOf({ formatVersion: 999 }),
  nothing: () => null,
  'a sheet without an id': () => text({ formatVersion: 1, nodes: [], edges: [] }),
  'a text that is no JSON': () => '<<<<<<< HEAD\n{"form',
  'an empty file': () => '',
  'X of a newer version': () => text({ ...schemaOf(X.id, X.name), formatVersion: 999 }),
};

/** After the first reading: right before the second, when project.json was looked at. */
function afterRead(st: Tap, file: string, nth: number, act: () => Promise<unknown>) {
  let left = nth;

  if (nth === 1) {
    st.before('readBytes', file, 2, async () => {
      left = 0;
      await act();
    });

    return () => left <= 0;
  }

  const read = st.readBytes.bind(st);

  st.readBytes = async (path) => {
    const bytes = await read(path);

    if (path.endsWith(file) && (left -= 1) === 0) {
      await act();
    }

    return bytes;
  };

  return () => left <= 0;
}

const writes = (st: Tap) => st.log.filter((c) => /^(write|remove)/.test(c.op));

/** The entry of X is gone; `act` runs after the reading `nth` of `file` while X is renamed. */
async function rename(
  kind: Kind,
  nth: number,
  act: (w: World, st: Tap) => Promise<unknown>,
  { file = 'schemas/x.json', who = X }: { file?: string; who?: Seed } = {},
  before: (w: World) => Promise<unknown> = (w) => drop(w, X),
) {
  const w = await shop(kind, [X, Z, D]);
  const { st, project } = await w.open();

  await before(w);
  let lay: Record<string, string> = {};
  const fired = afterRead(st, file, nth, async () => {
    await act(w, st);
    lay = await w.snap();
  });
  const result = await renameSchema(
    { adapter: st, project },
    { schemaId: who.id, name: 'New' },
    at,
  );

  expect(fired()).toBe(true);

  return { w, st, result, lay, now: await w.snap() };
}

const errorOf = (r: { ok: boolean }) =>
  r.ok ? expect.fail('the rename passed') : (r as unknown as { error: object }).error;

describe.each(KINDS)('S-3 the file is judged by the last reading (%s)', (kind) => {
  it.each([1, 2])('Y with its entry comes after the reading %i: untouched', async (nth) => {
    const { result, lay, now, st } = await rename(kind, nth, async (w) => {
      await w.put(X.file, yOf());
      await w.put(XC, text(contractsOf('sch_y')));
      await w.edit((all) => [...all, { id: 'sch_y', file: X.file, name: 'y' }]);
    });

    expect(now).toEqual(lay);
    expect(errorOf(result)).toMatchObject({
      code: 'schema_not_found',
      isRemoved: true,
      gone: [X.id],
    });
    expect(writes(st)).toEqual([]);
  });

  it.each([
    [1, 'Y without an entry', 'schema_not_found', true],
    [2, 'Y without an entry', 'schema_not_found', true],
    [2, 'Y with a BOM', 'schema_not_found', true],
    [2, 'Y of a newer version', 'schema_not_found', true],
    [2, 'nothing', 'not_found', true],
    [2, 'a sheet without an id', 'corrupt', false],
    [2, 'a text that is no JSON', 'corrupt', false],
    [2, 'an empty file', 'corrupt', false],
    [2, 'X of a newer version', 'newer_version', false],
  ] as const)('after the reading %i lies %s: %s, X is lost: %s', async (nth, what, code, lost) => {
    const { result, lay, now, st } = await rename(kind, nth, async (w) => {
      const content = CONTENT[what]!();

      if (content === null) {
        await w.remove(X.file);
      } else {
        await w.put(X.file, content);
      }
    });

    expect(now).toEqual(lay);
    const error = errorOf(result);

    expect(error).toMatchObject({ code });

    if (lost) {
      expect(error).toMatchObject({ isRemoved: true, gone: [X.id] });
    } else {
      expect(error).not.toHaveProperty('isRemoved');
    }

    expect(writes(st)).toEqual([]);
  });

  it('after the reading 2 the file cannot be read: `io`, nothing is written', async () => {
    const { result, lay, now, st } = await rename(kind, 2, async (_w, tap) =>
      tap.break('readBytes', 'schemas/x.json'),
    );

    expect(now).toEqual(lay);
    expect(errorOf(result)).toMatchObject({ code: 'io' });
    expect(errorOf(result)).not.toHaveProperty('isRemoved');
    expect(writes(st)).toEqual([]);
  });

  it('another sheet of X itself comes after the reading 2: it is that one that gets the name', async () => {
    const { result, now } = await rename(kind, 2, (w) =>
      w.put(X.file, text(schemaOf(X.id, X.name, 'theirs'))),
    );

    expect(result.ok).toBe(true);
    const sheet = JSON.parse(now[X.file]!) as { name: string; nodes: { id: string }[] };

    expect(sheet.name).toBe('New');
    expect(sheet.nodes.map((n) => n.id)).toContain('n_mark');
  });
});

describe.each(KINDS)('S-4 not X alone is lost (%s)', (kind) => {
  it('X, Z and D are, Y comes while z.json is looked for: untouched, all three are named', async () => {
    const w = await shop(kind, [X, Z, D]);
    const { st, project } = await w.open();

    await drop(w, X, Z, D);

    for (const file of [Z.file, D.file]) {
      await w.remove(file);
    }

    let lay: Record<string, string> = {};

    st.before('readBytes', Z.file, 1, async () => {
      await w.put(X.file, yOf());
      await w.edit((all) => [...all, { id: 'sch_y', file: X.file, name: 'y' }]);
      lay = await w.snap();
    });
    const result = await renameSchema(
      { adapter: st, project },
      { schemaId: X.id, name: 'New' },
      at,
    );

    expect(lay[X.file]).toBeDefined();
    expect(await w.snap()).toEqual(lay);
    const error = errorOf(result) as { gone: string[] };

    expect(error).toMatchObject({ code: 'schema_not_found', isRemoved: true });
    expect([...error.gone].sort()).toEqual([D.id, X.id, Z.id]);
    expect(writes(st)).toEqual([]);
  });
  it('Z is, X stays: Y comes after the reading 2 of z.json: untouched, Z alone is named', async () => {
    const { result, lay, now, st } = await rename(
      kind,
      2,
      (w) => w.put(Z.file, yOf()),
      { file: Z.file, who: Z },
      (w) => drop(w, Z),
    );

    expect(now).toEqual(lay);
    expect(errorOf(result)).toMatchObject({ code: 'schema_not_found', gone: [Z.id] });
    expect(writes(st)).toEqual([]);
  });
});

describe('S-9 the calls of a rename (NFR-1)', () => {
  const calls = async (lost: boolean) => {
    const w = await shop('memory', [X, Z, D]);
    const { st, project } = await w.open();

    if (lost) {
      await drop(w, X);
    }

    expect(
      (await renameSchema({ adapter: st, project }, { schemaId: X.id, name: 'New' }, at)).ok,
    ).toBe(true);

    return st.log.map((c) => `${c.op} ${c.path.slice(w.dir.length + 1)}`);
  };

  const [read, write] = ['readBytes schemas/x.json', 'writeText schemas/x.json'];
  const [look, put] = ['readText project.json', 'writeText project.json'];

  it('the entry is there: as before the ticket', async () => {
    expect(await calls(false)).toEqual([read, look, write, look, put]);
  });
  it('the entry is gone: one reading of x.json more, and nothing else', async () => {
    // before the ticket: read, look, read (whether X is lost), write, look, put
    expect(await calls(true)).toEqual([read, look, read, read, write, look, put]);
  });
});

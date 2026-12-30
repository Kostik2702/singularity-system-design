// @vitest-environment node
// SSD-835, FR-9, FR-13, FR-15, FR-22 (tester): what every answer of the storage says of the schemas that were taken out
// of the project, in memory and in a real folder. S-14, S-17, S-20, S-21 and S-23 at the level of the storage; the
// screens of the same scenarios are in tests/editor/stale-project/gone-*.test.tsx.
import { afterEach, describe, expect, it } from 'vitest';
import { ACTS, scene, cleanup as cleanupScene } from '@tests/storage/foreign-project/support';
import {
  KINDS,
  MANIFEST,
  Q,
  V,
  X,
  Y,
  Z,
  cleanup,
  contractsAt,
  dropEntry,
  idsOnDisk,
  occupy,
  take,
  world,
} from './gone';
import { contractsOf, ok, schemaOf, text } from './support';
import type { Seed, Window, World } from './support';

afterEach(async () => {
  await cleanup();
  await cleanupScene();
});

interface Said {
  ok: boolean;
  gone?: readonly string[];
  restored?: readonly string[];
  error?: { code: string; gone?: readonly string[]; isRemoved?: true; isSchemaLost?: true };
}
const said = (answer: unknown): Said => answer as Said;
const goneIn = (answer: unknown): string[] | undefined => {
  const it = said(answer);
  const list = it.ok ? it.gone : it.error!.gone;

  return list && [...list].sort();
};

const idsOf = (...seeds: Seed[]) => seeds.map((s) => s.id).sort();
const inWindow = (one: Window) => one.project.manifest.schemas.map((e) => e.id);
const manifestReads = (one: Window) =>
  one.st.log.filter((c) => c.op === 'readText' && c.path.endsWith(MANIFEST)).length;

const WRITES: Record<string, (one: Window) => Promise<unknown>> = {
  'saves X': (one) => one.save(X.id, 'edit'),
  'renames Z': (one) => one.rename(Z.id, 'Новая'),
  'deletes Z': (one) => one.drop(Z.id),
  'creates W': (one) => one.create('w'),
  'writes the contracts of X': (one) => one.contracts(X.id, '/edit'),
  'starts the contracts of X over': (one) => one.startOver(X.id),
};

describe.each(KINDS)('S-14 every write names the lost schemas: %s', (kind) => {
  it.each(Object.keys(WRITES))('%s', async (label) => {
    const act = WRITES[label]!;
    const w = await world(kind);
    const one = await w.open();

    expect('gone' in said(await act(one)), 'nothing is lost: no sign').toBe(false);

    if (label === 'deletes Z') {
      return void (await deleting(w));
    }

    await take(w, Y, V);
    expect(goneIn(await act(one))).toEqual(idsOf(Y, V));
    // the window keeps them, project.json does not have them
    expect(inWindow(one)).toEqual(expect.arrayContaining([Y.id, V.id]));
    const left = await idsOnDisk(w);

    expect(left).not.toContain(Y.id);
    expect(left).not.toContain(V.id);
    // the next one says it again: the answer is complete, not a change
    expect(goneIn(await act(one))).toEqual(idsOf(Y, V));
  });

  async function deleting(w: World) {
    const one = await w.open();

    await take(w, Y);
    expect(goneIn(await one.drop(V.id))).toEqual([Y.id]);
    expect(goneIn(await one.drop(X.id))).toEqual([Y.id]);
    expect(await idsOnDisk(w)).toEqual([]);
  }

  it('another schema has the file of Y', async () => {
    const w = await world(kind);
    const one = await w.open();

    await occupy(w, Y);
    const theirs = await w.get(Y.file);

    expect(goneIn(await one.save(X.id, 'edit'))).toEqual([Y.id]);
    expect(await idsOnDisk(w)).toEqual([X.id, Z.id, V.id, Q.id]);
    expect(await w.get(Y.file)).toBe(theirs);
  });

  it('project.json could not be written: the refusal names them too', async () => {
    const w = await world(kind);
    const one = await w.open();

    await take(w, Y);
    one.st.break('writeText', MANIFEST);
    const answer = said(await one.rename(Z.id, 'Новая'));

    expect(answer.ok).toBe(false);
    expect(goneIn(answer)).toEqual([Y.id]);
    expect(answer.error!.isRemoved).toBeUndefined();
  });
});

/** What another program did to Y, whose own schema is on the disk or cannot be judged (S-17). */
const KEPT: Record<string, { does: (w: World, one: Window) => Promise<unknown>; back?: boolean }> =
  {
    'only the file was erased': { does: (w) => w.remove(Y.file) },
    'only the entry was removed': { does: (w) => dropEntry(w, Y), back: true },
    'the entry was removed, the file is damaged': {
      does: async (w) => (await dropEntry(w, Y), await w.put(Y.file, '<<<<<<< HEAD\n{"id"')),
      back: true,
    },
    'the entry was removed, the file is empty (not synchronised yet)': {
      does: async (w) => (await dropEntry(w, Y), await w.put(Y.file, '')),
      back: true,
    },
    'the entry was removed, the file is of a newer version': {
      does: async (w) => {
        await dropEntry(w, Y);
        await w.put(Y.file, text({ ...schemaOf(Y.id, Y.name), formatVersion: 99 }));
      },
      back: true,
    },
    'the entry was removed, the file has a BOM and CRLF': {
      does: async (w) => {
        await dropEntry(w, Y);
        await w.put(Y.file, `\uFEFF${text(schemaOf(Y.id, Y.name)).replaceAll('\n', '\r\n')}`);
      },
      back: true,
    },
    'the entry was removed, the file cannot be read': {
      does: async (w, one) => {
        await dropEntry(w, Y);
        one.st.break('readBytes', Y.file);
        one.st.break('readText', Y.file);
      },
      back: true,
    },
    'nothing at all': { does: async () => undefined },
  };

describe.each(KINDS)('S-17 what is on the disk or cannot be judged is not lost: %s', (kind) => {
  it.each(Object.keys(KEPT))('%s', async (label) => {
    const { does, back } = KEPT[label]!;
    const w = await world(kind);
    const one = await w.open();

    await does(w, one);
    const file = (await w.has(Y.file)) ? await w.get(Y.file) : null;
    // the refusal to open, where there is one, does not say it either
    const opened = said(await one.load(Y.id));

    expect(opened.error?.isRemoved).toBeUndefined();
    expect(goneIn(opened)).toBeUndefined();
    const answer = said(await one.rename(Z.id, 'Новая'));

    expect(answer.ok).toBe(true);
    expect(goneIn(answer)).toBeUndefined();
    expect(answer.restored).toEqual(back ? [Y.id] : undefined);
    expect(await w.fileOf(Y.id)).toBe(Y.file);
    expect((await w.has(Y.file)) ? await w.get(Y.file) : null).toBe(file);
  });

  it.each(['is damaged', 'is cut in the middle of a write', 'cannot be read'])(
    'project.json %s: refused, nobody is named',
    async (how) => {
      const w = await world(kind);
      const one = await w.open();

      await take(w, Y);
      const whole = await w.get(MANIFEST);

      if (how === 'is damaged') {
        await w.put(MANIFEST, '<<<<<<< HEAD');
      } else if (how === 'cannot be read') {
        one.st.break('readText', MANIFEST);
      } else {
        await w.put(MANIFEST, whole.slice(0, whole.length / 2));
      }

      const before = await w.snap();

      for (const act of [
        () => one.load(Y.id),
        () => one.rename(Y.id, 'Новая'),
        ...Object.values(WRITES).map((write) => () => write(one)),
      ]) {
        const answer = said(await act());

        expect(answer.ok).toBe(false);
        expect(goneIn(answer)).toBeUndefined();
        expect(answer.error!.isRemoved).toBeUndefined();
      }

      const after = await w.snap();

      expect(after[MANIFEST]).toBe(before[MANIFEST]);
    },
  );

  it('project.json was erased: every entry comes back', async () => {
    const w = await world(kind);
    const one = await w.open();

    await w.remove(MANIFEST);
    const opened = said(await one.load(Y.id));

    expect(opened.ok).toBe(true);
    const answer = said(await one.rename(Z.id, 'Новая'));

    expect(answer).toMatchObject({ ok: true, restored: [X.id, Y.id, Z.id, V.id] });
    expect(goneIn(answer)).toBeUndefined();
    expect(await idsOnDisk(w)).toEqual([X.id, Y.id, Z.id, V.id]);
  });
});

describe.each(KINDS)('S-20 the refusal says that the schema was removed: %s', (kind) => {
  const LOST: Record<string, (w: World) => Promise<void>> = {
    'was taken out': (w) => take(w, Y),
    'was taken out, another schema is at its path': (w) => occupy(w, Y),
    'has no entry, a schema of nobody is at its path': async (w) => {
      await dropEntry(w, Y);
      await occupy(w, Y, Q, false);
    },
  };

  it.each(Object.keys(LOST))('Y %s: opened, renamed, its contracts started over', async (label) => {
    const w = await world(kind);
    const one = await w.open();

    await LOST[label]!(w);
    await take(w, V);
    const before = await w.snap();

    one.st.log = [];
    const opened = said(await one.load(Y.id));

    expect(opened).toMatchObject({ ok: false, error: { isRemoved: true } });
    expect(goneIn(opened)).toEqual(idsOf(Y, V));
    // FR-9: one reading, the one SSD-799 brought
    expect(manifestReads(one)).toBe(1);
    const renamed = said(await one.rename(Y.id, 'Новая'));

    expect(renamed).toMatchObject({ ok: false, error: { isRemoved: true } });
    expect(goneIn(renamed)).toEqual(idsOf(Y, V));
    const restarted = said(await one.startOver(Y.id));

    expect(restarted).toMatchObject({ ok: false, error: { isSchemaLost: true } });
    expect(goneIn(restarted)).toEqual(idsOf(Y, V));
    expect(await w.snap()).toEqual(before);
  });
});

describe.each(KINDS)('S-21 another refusal is not told as a removal: %s', (kind) => {
  it.each([
    ['is damaged', (w: World) => w.put(Y.file, 'not json'), 'corrupt'],
    ['is erased', (w: World) => w.remove(Y.file), 'not_found'],
  ] as const)('the file of Y %s, V is lost at the same time', async (_label, does, code) => {
    const w = await world(kind);
    const one = await w.open();

    await does(w);
    await take(w, V);

    for (const answer of [await one.load(Y.id), await one.rename(Y.id, 'Новая')].map(said)) {
      expect(answer.error).toMatchObject({ code, path: w.path(Y.file) });
      expect(answer.error!.isRemoved).toBeUndefined();
      expect(answer.error!.gone ?? []).not.toContain(Y.id);
    }

    // the entry is whole: also the write that follows keeps Y
    expect(goneIn(await one.rename(Z.id, 'Новая'))).toEqual([V.id]);
    expect(await w.fileOf(Y.id)).toBe(Y.file);
  });

  it('S-20 row 6: the file alone is erased, "Start over" says schemaLost and does not call it lost', async () => {
    const w = await world(kind);
    const one = await w.open();

    await w.put(contractsAt(X), 'not json');
    await w.remove(X.file);
    const before = await w.snap();
    const answer = said(await one.startOver(X.id));

    expect(answer).toMatchObject({ ok: false, error: { isSchemaLost: true } });
    expect(goneIn(answer) ?? []).not.toContain(X.id);
    expect(await w.snap()).toEqual(before);
  });
});

describe.each(KINDS)('S-23 the folder holds another project: nobody is lost: %s', (kind) => {
  it.each([...Object.keys(ACTS), 'opens Z'])('%s', async (label) => {
    const s = await scene(kind);

    await s.swap();
    // Z of the window has no entry there and no file: only the id of the project tells it is not lost
    const answer = said(await (label === 'opens Z' ? s.one.load('sch_z') : ACTS[label]!(s.one)));

    expect(answer.ok).toBe(false);
    expect(answer.error!.code).toBe('project_mismatch');
    expect(goneIn(answer)).toBeUndefined();
    expect(answer.error!.isRemoved).toBeUndefined();
    expect(answer.error!.isSchemaLost).toBeUndefined();
    await s.intact();
  });
});

describe.each(KINDS)(
  'SSD-796 and a loss at once: the entry of Y names the file of X: %s',
  (kind) => {
    const pointed = async (sheetOfY: boolean) => {
      const w = await world(kind, [X, Y, Z]);
      const one = await w.open();

      await w.edit((all) => all.map((e) => (e.id === Y.id ? { ...e, file: X.file } : e)));

      if (!sheetOfY) {
        await w.remove(Y.file);
      }

      return { w, one, x: await w.get(X.file) };
    };

    it('y.json is in its place: Y opens, is not lost, and its entry names y.json again', async () => {
      const { w, one, x } = await pointed(true);

      expect(ok(await one.load(Y.id)).id).toBe(Y.id);
      const answer = said(await one.rename(Z.id, 'Новая'));

      expect(goneIn(answer)).toBeUndefined();
      expect(Object.fromEntries(await w.places())).toEqual({
        [X.id]: X.file,
        [Y.id]: Y.file,
        [Z.id]: Z.file,
      });
      expect(await w.get(X.file)).toBe(x);
      await w.healthy();
    });
    it('y.json is not there: Y is lost, X is not, and the file of X is whole', async () => {
      const { w, one, x } = await pointed(false);

      expect(said(await one.load(Y.id))).toMatchObject({
        error: { isRemoved: true, gone: [Y.id] },
      });
      expect(goneIn(await one.rename(Z.id, 'Новая'))).toEqual([Y.id]);
      expect(await idsOnDisk(w)).toEqual([X.id, Z.id]);
      expect(await w.get(X.file)).toBe(x);
      await w.healthy();
    });
    it.each([true, false])(
      'Y open here is saved (y.json there: %s): both live on',
      async (there) => {
        const { w, one, x } = await pointed(there);
        const saved = said(await one.save(Y.id, 'edit of Y'));

        expect(saved.ok).toBe(true);
        expect(goneIn(saved)).toBeUndefined();
        expect(await w.get(X.file)).toBe(x);
        expect(await w.markIn(Y.id)).toBe('edit of Y');
        expect((await idsOnDisk(w)).sort()).toEqual(idsOf(X, Y, Z));
        await w.healthy();
      },
    );
    it('x.json holds Y: X is lost, Y is read from there', async () => {
      const w = await world(kind, [X, Y, Z]);
      const one = await w.open();

      await w.edit((all) => all.map((e) => (e.id === Y.id ? { ...e, file: X.file } : e)));
      await w.move(Y.file, X.file);
      expect(goneIn(await one.rename(Z.id, 'Новая'))).toEqual([X.id]);
      expect(Object.fromEntries(await w.places())).toEqual({ [Y.id]: X.file, [Z.id]: Z.file });
      expect(ok(await one.load(Y.id)).id).toBe(Y.id);
    });
  },
);

// `constructor` and `__proto__` are refused by the format of project.json itself (SSD-201)
describe('ids that are names of Object or have a quote in them', () => {
  it.each(['toString', 'hasOwnProperty', 'a"]b', "it's"])('%s', async (id) => {
    const odd: Seed = { id, name: 'Odd', file: 'schemas/odd.json' };
    const w = await world('memory', [X, odd, Z]);
    const one = await w.open();

    expect(goneIn(await one.rename(Z.id, 'Раз'))).toBeUndefined();
    await take(w, odd);
    expect(goneIn(await one.rename(Z.id, 'Два'))).toEqual([id]);
    expect(said(await one.load(id))).toMatchObject({ error: { isRemoved: true, gone: [id] } });
    expect(({} as Record<string, unknown>)['gone']).toBeUndefined();
  });
});

it('Y was lost and is back under another file: the next write says nothing of it', async () => {
  const w = await world('memory');
  const one = await w.open();
  const sheet = await w.get(Y.file);

  await take(w, Y);
  expect(goneIn(await one.rename(Z.id, 'Раз'))).toEqual([Y.id]);
  await w.put('schemas/y-2.json', sheet);
  await w.edit((all) => [{ id: Y.id, name: 'Оплата 2', file: 'schemas/y-2.json' }, ...all]);
  const answer = said(await one.rename(Z.id, 'Два'));

  expect(goneIn(answer)).toBeUndefined();
  expect(answer.restored).toBeUndefined();
  expect(one.project.manifest.schemas.filter((e) => e.id === Y.id)).toEqual([
    { id: Y.id, name: 'Оплата 2', file: 'schemas/y-2.json' },
  ]);
  expect(inWindow(one)[0]).toBe(Y.id);
  expect(ok(await one.loadContracts(X.id))).toMatchObject({ kind: 'ours', doc: contractsOf(X.id) });
});

// @vitest-environment node
// What every storage answer says of schemas taken out of the project, in memory and in a real folder. The screens of
// the same cases are in tests/editor/stale-project/gone-*.test.tsx.
import { afterEach, describe, expect, it } from 'vitest';
import { ACTS, createScene, cleanup as cleanupScene } from '@tests/storage/foreign-project/support';
import {
  KINDS,
  MANIFEST,
  SCHEMA_Q,
  SCHEMA_V,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  cleanup,
  contractsAt,
  dropEntry,
  idsOnDisk,
  occupy,
  take,
  createWorld,
} from './gone';
import { contractsOf, ok, schemaOf, toJsonText } from './support';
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

function said(answer: unknown): Said {
  return answer as Said;
}

function goneIn(answer: unknown): string[] | undefined {
  const it = said(answer);
  const list = it.ok ? it.gone : it.error!.gone;

  return list && [...list].sort();
}

function idsOf(...seeds: Seed[]) {
  return seeds.map((seed) => seed.id).sort();
}

function inWindow(one: Window) {
  return one.project.manifest.schemas.map((entry) => entry.id);
}

function manifestReads(one: Window) {
  return one.storage.log.filter((call) => call.op === 'readText' && call.path.endsWith(MANIFEST))
    .length;
}

const WRITES: Record<string, (one: Window) => Promise<unknown>> = {
  'saves X': (one) => one.save(SCHEMA_X.id, 'edit'),
  'renames Z': (one) => one.rename(SCHEMA_Z.id, 'Новая'),
  'deletes Z': (one) => one.drop(SCHEMA_Z.id),
  'creates W': (one) => one.create('w'),
  'writes the contracts of X': (one) => one.contracts(SCHEMA_X.id, '/edit'),
  'starts the contracts of X over': (one) => one.startOver(SCHEMA_X.id),
};

describe.each(KINDS)('S-14 every write names the lost schemas: %s', (kind) => {
  it.each(Object.keys(WRITES))('%s', async (label) => {
    const act = WRITES[label]!;
    const world = await createWorld(kind);
    const one = await world.open();

    expect('gone' in said(await act(one)), 'nothing is lost: no sign').toBe(false);

    if (label === 'deletes Z') {
      await deleting(world);

      return;
    }

    await take(world, SCHEMA_Y, SCHEMA_V);
    expect(goneIn(await act(one))).toEqual(idsOf(SCHEMA_Y, SCHEMA_V));
    // the window keeps them, project.json does not have them
    expect(inWindow(one)).toEqual(expect.arrayContaining([SCHEMA_Y.id, SCHEMA_V.id]));
    const left = await idsOnDisk(world);

    expect(left).not.toContain(SCHEMA_Y.id);
    expect(left).not.toContain(SCHEMA_V.id);
    // the next one says it again: the answer is complete, not a change
    expect(goneIn(await act(one))).toEqual(idsOf(SCHEMA_Y, SCHEMA_V));
  });

  async function deleting(world: World) {
    const one = await world.open();

    await take(world, SCHEMA_Y);
    expect(goneIn(await one.drop(SCHEMA_V.id))).toEqual([SCHEMA_Y.id]);
    expect(goneIn(await one.drop(SCHEMA_X.id))).toEqual([SCHEMA_Y.id]);
    expect(await idsOnDisk(world)).toEqual([]);
  }

  it('another schema has the file of Y', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await occupy(world, SCHEMA_Y);
    const theirs = await world.get(SCHEMA_Y.file);

    expect(goneIn(await one.save(SCHEMA_X.id, 'edit'))).toEqual([SCHEMA_Y.id]);
    expect(await idsOnDisk(world)).toEqual([SCHEMA_X.id, SCHEMA_Z.id, SCHEMA_V.id, SCHEMA_Q.id]);
    expect(await world.get(SCHEMA_Y.file)).toBe(theirs);
  });

  it('project.json could not be written: the refusal names them too', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await take(world, SCHEMA_Y);
    one.storage.break('writeText', MANIFEST);
    const answer = said(await one.rename(SCHEMA_Z.id, 'Новая'));

    expect(answer.ok).toBe(false);
    expect(goneIn(answer)).toEqual([SCHEMA_Y.id]);
    expect(answer.error!.isRemoved).toBeUndefined();
  });
});

/** What another program did to Y, whose own schema is on the disk or cannot be judged. */
const KEPT: Record<
  string,
  { does: (world: World, one: Window) => Promise<unknown>; isBroughtBack?: boolean }
> = {
  'only the file was erased': { does: (world) => world.remove(SCHEMA_Y.file) },
  'only the entry was removed': {
    does: (world) => dropEntry(world, SCHEMA_Y),
    isBroughtBack: true,
  },
  'the entry was removed, the file is damaged': {
    does: async (world) => {
      await dropEntry(world, SCHEMA_Y);
      await world.put(SCHEMA_Y.file, '<<<<<<< HEAD\n{"id"');
    },
    isBroughtBack: true,
  },
  'the entry was removed, the file is empty (not synchronised yet)': {
    does: async (world) => {
      await dropEntry(world, SCHEMA_Y);
      await world.put(SCHEMA_Y.file, '');
    },
    isBroughtBack: true,
  },
  'the entry was removed, the file is of a newer version': {
    does: async (world) => {
      await dropEntry(world, SCHEMA_Y);
      await world.put(
        SCHEMA_Y.file,
        toJsonText({ ...schemaOf(SCHEMA_Y.id, SCHEMA_Y.name), formatVersion: 99 }),
      );
    },
    isBroughtBack: true,
  },
  'the entry was removed, the file has a BOM and CRLF': {
    does: async (world) => {
      await dropEntry(world, SCHEMA_Y);
      await world.put(
        SCHEMA_Y.file,
        `\uFEFF${toJsonText(schemaOf(SCHEMA_Y.id, SCHEMA_Y.name)).replaceAll('\n', '\r\n')}`,
      );
    },
    isBroughtBack: true,
  },
  'the entry was removed, the file cannot be read': {
    does: async (world, one) => {
      await dropEntry(world, SCHEMA_Y);
      one.storage.break('readBytes', SCHEMA_Y.file);
      one.storage.break('readText', SCHEMA_Y.file);
    },
    isBroughtBack: true,
  },
  'nothing at all': { does: async () => undefined },
};

async function sheetOf(world: World): Promise<string | null> {
  const isThere = await world.has(SCHEMA_Y.file);

  return isThere ? world.get(SCHEMA_Y.file) : null;
}

describe.each(KINDS)('S-17 what is on the disk or cannot be judged is not lost: %s', (kind) => {
  it.each(Object.keys(KEPT))('%s', async (label) => {
    const { does, isBroughtBack } = KEPT[label]!;
    const world = await createWorld(kind);
    const one = await world.open();

    await does(world, one);
    const file = await sheetOf(world);
    // the refusal to open, where there is one, does not say it either
    const opened = said(await one.load(SCHEMA_Y.id));

    expect(opened.error?.isRemoved).toBeUndefined();
    expect(goneIn(opened)).toBeUndefined();
    const answer = said(await one.rename(SCHEMA_Z.id, 'Новая'));

    expect(answer.ok).toBe(true);
    expect(goneIn(answer)).toBeUndefined();
    expect(answer.restored).toEqual(isBroughtBack ? [SCHEMA_Y.id] : undefined);
    expect(await world.fileOf(SCHEMA_Y.id)).toBe(SCHEMA_Y.file);
    const sheet = await sheetOf(world);

    expect(sheet).toBe(file);
  });

  it.each(['is damaged', 'is cut in the middle of a write', 'cannot be read'])(
    'project.json %s: refused, nobody is named',
    async (how) => {
      const world = await createWorld(kind);
      const one = await world.open();

      await take(world, SCHEMA_Y);
      const whole = await world.get(MANIFEST);

      if (how === 'is damaged') {
        await world.put(MANIFEST, '<<<<<<< HEAD');
      } else if (how === 'cannot be read') {
        one.storage.break('readText', MANIFEST);
      } else {
        await world.put(MANIFEST, whole.slice(0, whole.length / 2));
      }

      const before = await world.snap();

      for (const act of [
        () => one.load(SCHEMA_Y.id),
        () => one.rename(SCHEMA_Y.id, 'Новая'),
        ...Object.values(WRITES).map((write) => () => write(one)),
      ]) {
        const answer = said(await act());

        expect(answer.ok).toBe(false);
        expect(goneIn(answer)).toBeUndefined();
        expect(answer.error!.isRemoved).toBeUndefined();
      }

      const after = await world.snap();

      expect(after[MANIFEST]).toBe(before[MANIFEST]);
    },
  );

  it('project.json was erased: every entry comes back', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await world.remove(MANIFEST);
    const opened = said(await one.load(SCHEMA_Y.id));

    expect(opened.ok).toBe(true);
    const answer = said(await one.rename(SCHEMA_Z.id, 'Новая'));

    expect(answer).toMatchObject({
      ok: true,
      restored: [SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id, SCHEMA_V.id],
    });
    expect(goneIn(answer)).toBeUndefined();
    expect(await idsOnDisk(world)).toEqual([SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id, SCHEMA_V.id]);
  });
});

describe.each(KINDS)('S-20 the refusal says that the schema was removed: %s', (kind) => {
  const LOST: Record<string, (world: World) => Promise<void>> = {
    'was taken out': (world) => take(world, SCHEMA_Y),
    'was taken out, another schema is at its path': (world) => occupy(world, SCHEMA_Y),
    'has no entry, a schema of nobody is at its path': async (world) => {
      await dropEntry(world, SCHEMA_Y);
      await occupy(world, SCHEMA_Y, { by: SCHEMA_Q, isListed: false });
    },
  };

  it.each(Object.keys(LOST))('Y %s: opened, renamed, its contracts started over', async (label) => {
    const world = await createWorld(kind);
    const one = await world.open();

    await LOST[label]!(world);
    await take(world, SCHEMA_V);
    const before = await world.snap();

    one.storage.log = [];
    const opened = said(await one.load(SCHEMA_Y.id));

    expect(opened).toMatchObject({ ok: false, error: { isRemoved: true } });
    expect(goneIn(opened)).toEqual(idsOf(SCHEMA_Y, SCHEMA_V));
    // one reading of project.json serves the whole action
    expect(manifestReads(one)).toBe(1);
    const renamed = said(await one.rename(SCHEMA_Y.id, 'Новая'));

    expect(renamed).toMatchObject({ ok: false, error: { isRemoved: true } });
    expect(goneIn(renamed)).toEqual(idsOf(SCHEMA_Y, SCHEMA_V));
    const restarted = said(await one.startOver(SCHEMA_Y.id));

    expect(restarted).toMatchObject({ ok: false, error: { isSchemaLost: true } });
    expect(goneIn(restarted)).toEqual(idsOf(SCHEMA_Y, SCHEMA_V));
    expect(await world.snap()).toEqual(before);
  });
});

describe.each(KINDS)('S-21 another refusal is not told as a removal: %s', (kind) => {
  it.each([
    ['is damaged', (world: World) => world.put(SCHEMA_Y.file, 'not json'), 'corrupt'],
    ['is erased', (world: World) => world.remove(SCHEMA_Y.file), 'not_found'],
  ] as const)('the file of Y %s, V is lost at the same time', async (_label, does, code) => {
    const world = await createWorld(kind);
    const one = await world.open();

    await does(world);
    await take(world, SCHEMA_V);

    for (const answer of [await one.load(SCHEMA_Y.id), await one.rename(SCHEMA_Y.id, 'Новая')].map(
      said,
    )) {
      expect(answer.error).toMatchObject({ code, path: world.path(SCHEMA_Y.file) });
      expect(answer.error!.isRemoved).toBeUndefined();
      expect(answer.error!.gone ?? []).not.toContain(SCHEMA_Y.id);
    }

    // the entry is whole: also the write that follows keeps Y
    expect(goneIn(await one.rename(SCHEMA_Z.id, 'Новая'))).toEqual([SCHEMA_V.id]);
    expect(await world.fileOf(SCHEMA_Y.id)).toBe(SCHEMA_Y.file);
  });

  it('S-20 row 6: the file alone is erased, "Start over" says schemaLost and does not call it lost', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await world.put(contractsAt(SCHEMA_X), 'not json');
    await world.remove(SCHEMA_X.file);
    const before = await world.snap();
    const answer = said(await one.startOver(SCHEMA_X.id));

    expect(answer).toMatchObject({ ok: false, error: { isSchemaLost: true } });
    expect(goneIn(answer) ?? []).not.toContain(SCHEMA_X.id);
    expect(await world.snap()).toEqual(before);
  });
});

describe.each(KINDS)('S-23 the folder holds another project: nobody is lost: %s', (kind) => {
  it.each([...Object.keys(ACTS), 'opens Z'])('%s', async (label) => {
    const scene = await createScene(kind);

    await scene.swap();
    // Z of the window has no entry there and no file: only the id of the project tells it is not lost
    const answer = said(
      await (label === 'opens Z' ? scene.one.load('sch_z') : ACTS[label]!(scene.one)),
    );

    expect(answer.ok).toBe(false);
    expect(answer.error!.code).toBe('project_mismatch');
    expect(goneIn(answer)).toBeUndefined();
    expect(answer.error!.isRemoved).toBeUndefined();
    expect(answer.error!.isSchemaLost).toBeUndefined();
    await scene.intact();
  });
});

describe.each(KINDS)(
  'SSD-796 and a loss at once: the entry of Y names the file of X: %s',
  (kind) => {
    const pointed = async (isSheetOfY: boolean) => {
      const world = await createWorld(kind, [SCHEMA_X, SCHEMA_Y, SCHEMA_Z]);
      const one = await world.open();

      await world.edit((all) =>
        all.map((entry) => (entry.id === SCHEMA_Y.id ? { ...entry, file: SCHEMA_X.file } : entry)),
      );

      if (!isSheetOfY) {
        await world.remove(SCHEMA_Y.file);
      }

      return { world, one, textX: await world.get(SCHEMA_X.file) };
    };

    it('y.json is in its place: Y opens, is not lost, and its entry names y.json again', async () => {
      const { world, one, textX } = await pointed(true);

      expect(ok(await one.load(SCHEMA_Y.id)).id).toBe(SCHEMA_Y.id);
      const answer = said(await one.rename(SCHEMA_Z.id, 'Новая'));

      expect(goneIn(answer)).toBeUndefined();
      expect(Object.fromEntries(await world.places())).toEqual({
        [SCHEMA_X.id]: SCHEMA_X.file,
        [SCHEMA_Y.id]: SCHEMA_Y.file,
        [SCHEMA_Z.id]: SCHEMA_Z.file,
      });
      expect(await world.get(SCHEMA_X.file)).toBe(textX);
      await world.healthy();
    });
    it('y.json is not there: Y is lost, X is not, and the file of X is whole', async () => {
      const { world, one, textX } = await pointed(false);

      expect(said(await one.load(SCHEMA_Y.id))).toMatchObject({
        error: { isRemoved: true, gone: [SCHEMA_Y.id] },
      });
      expect(goneIn(await one.rename(SCHEMA_Z.id, 'Новая'))).toEqual([SCHEMA_Y.id]);
      expect(await idsOnDisk(world)).toEqual([SCHEMA_X.id, SCHEMA_Z.id]);
      expect(await world.get(SCHEMA_X.file)).toBe(textX);
      await world.healthy();
    });
    it.each([true, false])(
      'Y open here is saved (y.json there: %s): both live on',
      async (isThere) => {
        const { world, one, textX } = await pointed(isThere);
        const saved = said(await one.save(SCHEMA_Y.id, 'edit of Y'));

        expect(saved.ok).toBe(true);
        expect(goneIn(saved)).toBeUndefined();
        expect(await world.get(SCHEMA_X.file)).toBe(textX);
        expect(await world.markIn(SCHEMA_Y.id)).toBe('edit of Y');
        expect((await idsOnDisk(world)).sort()).toEqual(idsOf(SCHEMA_X, SCHEMA_Y, SCHEMA_Z));
        await world.healthy();
      },
    );
    it('x.json holds Y: X is lost, Y is read from there', async () => {
      const world = await createWorld(kind, [SCHEMA_X, SCHEMA_Y, SCHEMA_Z]);
      const one = await world.open();

      await world.edit((all) =>
        all.map((entry) => (entry.id === SCHEMA_Y.id ? { ...entry, file: SCHEMA_X.file } : entry)),
      );
      await world.move(SCHEMA_Y.file, SCHEMA_X.file);
      expect(goneIn(await one.rename(SCHEMA_Z.id, 'Новая'))).toEqual([SCHEMA_X.id]);
      expect(Object.fromEntries(await world.places())).toEqual({
        [SCHEMA_Y.id]: SCHEMA_X.file,
        [SCHEMA_Z.id]: SCHEMA_Z.file,
      });
      expect(ok(await one.load(SCHEMA_Y.id)).id).toBe(SCHEMA_Y.id);
    });
  },
);

// `constructor` and `__proto__` are refused by the format of project.json itself
describe('ids that are names of Object or have a quote in them', () => {
  it.each(['toString', 'hasOwnProperty', 'a"]b', "it's"])('%s', async (id) => {
    const odd: Seed = { id, name: 'Odd', file: 'schemas/odd.json' };
    const world = await createWorld('memory', [SCHEMA_X, odd, SCHEMA_Z]);
    const one = await world.open();

    expect(goneIn(await one.rename(SCHEMA_Z.id, 'Раз'))).toBeUndefined();
    await take(world, odd);
    expect(goneIn(await one.rename(SCHEMA_Z.id, 'Два'))).toEqual([id]);
    expect(said(await one.load(id))).toMatchObject({ error: { isRemoved: true, gone: [id] } });
    expect(({} as Record<string, unknown>)['gone']).toBeUndefined();
  });
});

it('Y was lost and is back under another file: the next write says nothing of it', async () => {
  const world = await createWorld('memory');
  const one = await world.open();
  const sheet = await world.get(SCHEMA_Y.file);

  await take(world, SCHEMA_Y);
  expect(goneIn(await one.rename(SCHEMA_Z.id, 'Раз'))).toEqual([SCHEMA_Y.id]);
  await world.put('schemas/y-2.json', sheet);
  await world.edit((all) => [
    { id: SCHEMA_Y.id, name: 'Оплата 2', file: 'schemas/y-2.json' },
    ...all,
  ]);
  const answer = said(await one.rename(SCHEMA_Z.id, 'Два'));

  expect(goneIn(answer)).toBeUndefined();
  expect(answer.restored).toBeUndefined();
  expect(one.project.manifest.schemas.filter((entry) => entry.id === SCHEMA_Y.id)).toEqual([
    { id: SCHEMA_Y.id, name: 'Оплата 2', file: 'schemas/y-2.json' },
  ]);
  expect(inWindow(one)[0]).toBe(SCHEMA_Y.id);
  expect(ok(await one.loadContracts(SCHEMA_X.id))).toMatchObject({
    kind: 'ours',
    doc: contractsOf(SCHEMA_X.id),
  });
});

// SSD-804 (tester): the screen of a project whose folder holds the contracts of a schema of another git branch, under the
// name of the open schema. Scenarios S-8, S-9, S-11, S-16, S-18, S-19 of the ticket. "Alpha" is the open schema.
import { describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { openProject } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import {
  addContract,
  docOf,
  http,
  moveNode,
  createWorld,
} from '@tests/editor/session-contracts/support';
import type { World } from '@tests/editor/session-contracts/support';

/** The contracts of the other branch: a BOM, CRLF, a key the application does not know. */
function branch(tag: string) {
  return `\uFEFF${JSON.stringify({ 'x-team': tag, ...docOf(`sch_${tag}`) }, null, 2).replaceAll('\n', '\r\n')}`;
}

const FILE_F = branch('feature');

function until(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 5000, interval: 5 });
}

function status(world: World) {
  return world.open().persistence.status;
}

function notice(world: World) {
  return world.session.getSnapshot().notice;
}

function pathOf(world: World, name: string) {
  return world.storage.join(world.project.dir, 'schemas', name);
}

async function copyNames(world: World) {
  return (await world.names()).filter((name) => name.endsWith('.bak.json')).sort();
}

async function copies(world: World) {
  return Promise.all((await copyNames(world)).map((name) => disk(world, pathOf(world, name))));
}

/** Past `readText`, which drops a BOM. */
async function disk(world: World, path = world.contractsPath) {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(
    await world.storage.inner.readBytes(path),
  );
}

function add(world: World, id = 'new_1') {
  return addContract(world, 'e1', http(id, { path: `/${id}` }));
}

function save(world: World) {
  return world.open().persistence.save();
}

/** The ids of the contracts of Alpha on the disk. */
async function idsOnDisk(world: World): Promise<string[]> {
  const doc = JSON.parse(await disk(world)) as {
    schemaId: string;
    edges: Record<string, Contract[]>;
  };

  expect(doc.schemaId).toBe(world.alphaId);

  return Object.values(doc.edges).flatMap((list) => list.map((contract) => contract.id));
}

/** Alpha with the file of F in the place of its contracts, the view entered and empty. */
async function overFileF(options: Parameters<typeof createWorld>[0] = {}): Promise<World> {
  const world = await createWorld({ index: {}, contracts: FILE_F, ...options });

  await world.open().contracts.enter();
  const phase = world.phase();

  expect(phase.kind === 'ready' && phase.doc.edges).toEqual({});
  expect(notice(world)).toBeNull();

  return world;
}

describe('S-8, S-9: a failure of the copy or of the file after it', () => {
  it('S-8 the copy is not written: F is whole, a common error, the edit stays; then one copy', async () => {
    const world = await overFileF();

    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    add(world);
    await save(world);
    expect(status(world)).toBe('error');
    expect(await disk(world)).toBe(FILE_F);
    expect(await copyNames(world)).toEqual([]);
    expect(notice(world)).toBeNull();
    expect(world.open().persistence.hasUnsavedChanges()).toBe(true);
    await save(world);
    expect(status(world)).toBe('saved');
    expect(await copies(world)).toEqual([FILE_F]);
    expect(await idsOnDisk(world)).toEqual(['new_1']);
    expect(notice(world)).toEqual({
      kind: 'contractsAside',
      path: pathOf(world, (await copyNames(world))[0]!),
      other: 'unknown',
    });
  });

  it.each<[string, string | null, number]>([
    ['nothing was changed', null, 1],
    ['the contracts of a third schema lie there', branch('third'), 2],
  ])(
    'S-9 the copy is there, the file is not written; before the repeat %s',
    async (_, now, count) => {
      const world = await overFileF();

      world.storage.failOn('writeText', { match: world.contractsPath });
      add(world);
      await save(world);
      expect(status(world)).toBe('error');
      expect(await copies(world)).toEqual([FILE_F]);
      expect(await disk(world)).toBe(FILE_F);
      expect(notice(world)).toBeNull();
      const [first] = await copyNames(world);

      if (now !== null) {
        await world.putOutside(now);
      }

      await save(world);
      expect(status(world)).toBe('saved');
      expect(await copyNames(world)).toHaveLength(count);
      expect((await copies(world)).sort()).toEqual([FILE_F, ...(now === null ? [] : [now])].sort());
      expect(await idsOnDisk(world)).toEqual(['new_1']);
      const told = notice(world);

      if (told?.kind !== 'contractsAside') {
        throw new Error(`the message is ${told?.kind}`);
      }

      expect(told.path === pathOf(world, first!)).toBe(now === null);
      expect(await disk(world, told.path)).toBe(now ?? FILE_F);
    },
  );
});

it('S-11 the contracts and the copy are written, project.json is not: the repeat makes no copy', async () => {
  const world = await overFileF();
  const manifest = world.storage.join(world.project.dir, 'project.json');
  let written = false;

  world.storage.failOn('writeText', {
    match: (path) => {
      if (path === world.contractsPath) {
        written = true;
      }

      return written && path === manifest;
    },
  });
  add(world);
  await save(world);
  expect(written).toBe(true);
  expect(status(world)).toBe('error');
  expect(await copies(world)).toEqual([FILE_F]);
  expect(await idsOnDisk(world)).toEqual(['new_1']);
  const path = pathOf(world, (await copyNames(world))[0]!);

  expect(notice(world)).toEqual({ kind: 'contractsAside', path, other: 'unknown' });
  await save(world);
  expect(status(world)).toBe('saved');
  expect(await copies(world)).toEqual([FILE_F]);
});

it('the message comes once: the next writes make neither a copy nor a message', async () => {
  const world = await overFileF();

  add(world);
  await save(world);
  expect(notice(world)?.kind).toBe('contractsAside');
  world.session.report(null);

  for (const id of ['new_2', 'new_3']) {
    add(world, id);
    await save(world);
    expect(status(world)).toBe('saved');
    expect(notice(world)).toBeNull();
  }

  expect(await copies(world)).toEqual([FILE_F]);
  expect(await idsOnDisk(world)).toEqual(['new_1', 'new_2', 'new_3']);
});

it('S-16 the user has left for the projects before the copy is written', async () => {
  const world = await overFileF();
  const held = world.storage.hold('writeBytes', (path: string) => path.endsWith('.bak.json'));

  add(world);
  const saving = save(world);

  await held.reached;
  expect(await copyNames(world)).toEqual([]);
  world.session.leave();
  held.release();
  await saving;
  await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
  world.session.dispose();
  expect(await copies(world)).toEqual([FILE_F]);
  expect(await idsOnDisk(world)).toEqual(['new_1']);
  const names = (await world.names()).sort();
  const opened = await openProject(world.storage, world.project.dir);

  expect(opened.ok).toBe(true);
  expect((await world.names()).sort()).toEqual(names);
});

describe('S-18 what writes no contracts does not touch the file of F', () => {
  const move = async (world: World) => {
    moveNode(world);
    await save(world);
  };

  it.each<[string, (world: World) => Promise<unknown>]>([
    [
      'the view is opened and left',
      async (world) => {
        await world.open().contracts.enter();
        world.open().contracts.leave();
      },
    ],
    ['a node is moved', move],
    ['the schema is renamed', (world) => world.session.rename(world.alphaId, 'Gamma')],
    [
      'an edge without contracts is reversed',
      async (world) => {
        // the button loads the contracts before it turns the edge round
        await world.open().contracts.enter();
        expect(
          world.open().store.getState().dispatch({ type: 'reverseEdge', id: 'e1' }),
        ).toMatchObject({ ok: true });
        await save(world);
      },
    ],
    [
      'a node is moved after the view was opened',
      async (world) => (await world.open().contracts.enter(), move(world)),
    ],
    ['the contracts are read for an export', (world) => world.open().contracts.readForExport()],
  ])('%s', async (label, act) => {
    const world = await createWorld({ index: {}, contracts: FILE_F });
    const before = (await world.names()).sort();

    await act(world);
    await until(() => expect(status(world)).toBe('saved'));
    world.session.leave();
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await disk(world)).toBe(FILE_F);
    expect((await world.names()).sort()).toEqual(before);
    const changes = world
      .calls()
      .filter(
        (call) => /^(write|remove|rename)/.test(call.op) && call.path.includes('.contracts.'),
      );

    expect(changes).toEqual([]);
    // the control: what was to be written has been
    const wrote = world.calls().some((call) => call.op === 'writeText');

    expect(wrote).toBe(!/left|export/.test(label));
  });
});

it('S-19 «Start over» over the file of F: one copy, and none by the write after it', async () => {
  const world = await createWorld({ index: { e1: 1 }, contracts: FILE_F });

  await world.open().contracts.enter();
  expect(world.phase()).toMatchObject({
    kind: 'blocked',
    block: { code: 'missing', path: world.contractsPath },
  });
  await world.open().contracts.startOver();
  expect(await copies(world)).toEqual([FILE_F]);
  const path = pathOf(world, (await copyNames(world))[0]!);

  expect(notice(world)).toMatchObject({ path });
  add(world);
  await save(world);
  expect(status(world)).toBe('saved');
  expect(await copies(world)).toEqual([FILE_F]);
  expect(await idsOnDisk(world)).toEqual(['new_1']);
});

it('control: the file of F is one the application reads', () => {
  expect(FILE_F).not.toBe(serializeContracts(docOf('sch_feature')));
  expect(JSON.parse(FILE_F.slice(1))).toMatchObject(docOf('sch_feature'));
});

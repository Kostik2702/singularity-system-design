// The session over the remnant of a schema that came back to project.json before the first write of the contracts
// (FR-136, С-21): the message with the path of the copy, the ways out of the project, the failures and the repeats.
// Scenarios S-8, S-9, S-10, S-12, S-13, S-14, S-17, S-19. "Alpha" is the open schema, `sch_a` is the former one.
// Expectations come from the scenarios and are typed by hand, never from the code under test.
import { describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { blankSchema } from '@/model/fixtures';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { createCloseGuard } from '@/app/close-guard';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { openProject } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { addContract, docOf, editTitle, http, moveNode, createWorld, type World } from './support';

const OWNER = 'sch_a';
/** The owner as project.json names it once it is back (SSD-968). */
const FORMER = { owner: 'Former', file: 'a2.contracts.json' };
/** The contracts of the former schema: two edges, three contracts. */
const OWNER_EDGES: Record<string, Contract[]> = {
  e1: [http('old_1', { path: '/old/1' })],
  e2: [http('old_2', { path: '/old/2' }), http('old_3', { path: '/old/3' })],
};
const REMNANT = serializeContracts(docOf(OWNER, OWNER_EDGES));

function until(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 5000, interval: 5 });
}

/** Alpha with the remnant in the place of its contracts, entered (empty view), then the owner comes back. */
async function returned(options: { autosave?: boolean; beta?: boolean } = {}) {
  const world = await createWorld({ ...options, index: {}, contracts: REMNANT });

  await world.open().contracts.enter();
  const phase = world.phase();

  expect(phase.kind === 'ready' && phase.doc.edges).toEqual({});
  const manifestPath = world.storage.join(world.project.dir, 'project.json');
  const manifest = JSON.parse(await world.onDisk(manifestPath)) as { schemas: unknown[] };

  manifest.schemas.push({ id: OWNER, file: 'schemas/a2.json', name: 'Former' });
  const owner = blankSchema({
    id: OWNER,
    name: 'Former',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 },
      { id: 'e2', type: 'http', from: { node: 'b' }, to: { node: 'a' }, contractCount: 2 },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] } },
    },
  });

  await world.putOutside(serializeSchema(owner), schemaFile(world, 'a2.json'));
  await world.putOutside(JSON.stringify(manifest), manifestPath);

  return { ...world, manifestPath };
}

type Returned = Awaited<ReturnType<typeof returned>>;

function schemaFile(world: World, name: string) {
  return world.storage.join(world.project.dir, 'schemas', name);
}

async function copies(world: World) {
  return (await world.names()).filter((name) => name.endsWith('.bak.json')).sort();
}

function notice(world: World) {
  return world.session.getSnapshot().notice;
}

function add(world: World) {
  return addContract(world, 'e1', http('new_1', { path: '/new' }));
}

function status(world: World) {
  return world.open().persistence.status;
}

/** The contracts of Alpha on disk: the ids per edge. */
async function idsOnDisk(world: World) {
  const doc = JSON.parse(await world.onDisk()) as {
    schemaId: string;
    edges: Record<string, { id: string }[]>;
  };

  expect(doc.schemaId).toBe(world.alphaId);

  return Object.fromEntries(
    Object.entries(doc.edges).map(([edgeId, value]) => [
      edgeId,
      value.map((contracts) => contracts.id),
    ]),
  );
}

/** One copy with the bytes of `content`; returns its path. */
async function onlyCopy(world: World, content = REMNANT): Promise<string> {
  const names = await copies(world);

  expect(names).toHaveLength(1);
  expect(await world.onDisk(schemaFile(world, names[0]!))).toBe(content);

  return schemaFile(world, names[0]!);
}

/** The write of the copy fails once. */
function failCopy(world: World) {
  world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
}

describe('S-8: the message with the path of the copy is shown once', () => {
  it.each(['autosave', 'Save'])('%s', async (by) => {
    const world = await returned({ autosave: by === 'autosave' });
    const save = async () => {
      if (by === 'Save') {
        await world.open().persistence.save();
      }

      await until(() => expect(status(world)).toBe('saved'));
    };

    add(world);
    expect(status(world)).not.toBe('saved');
    await save();
    const path = await onlyCopy(world);

    expect(notice(world)).toEqual({ kind: 'contractsAside', path, other: FORMER });
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });

    world.session.report(null);
    editTitle(world, 'Second', { edgeId: 'e1', contractId: 'new_1' });
    expect(status(world)).not.toBe('saved');
    await save();
    expect(await world.onDisk()).toContain('Second');
    expect(notice(world)).toBeNull();
    expect(await onlyCopy(world)).toBe(path);
  });

  it('the owner is not back: the copy and the message all the same (SSD-804)', async () => {
    const world = await createWorld({ index: {}, contracts: REMNANT });

    await world.open().contracts.enter();
    expect(notice(world)).toBeNull();
    add(world);
    await world.open().persistence.save();
    expect(status(world)).toBe('saved');
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
    expect(notice(world)).toEqual({
      kind: 'contractsAside',
      path: await onlyCopy(world),
      other: 'unknown',
    });
  });

  it('the control: nothing lies there, neither a copy nor a message', async () => {
    const world = await createWorld({ index: {}, contracts: null });

    await world.open().contracts.enter();
    add(world);
    await world.open().persistence.save();
    expect(status(world)).toBe('saved');
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
    expect(await copies(world)).toEqual([]);
    expect(notice(world)).toBeNull();
  });
});

describe('S-9: the switch to another schema does not lose the message', () => {
  it('the first edit is not saved yet, the user goes to a third schema', async () => {
    const world = await returned({ autosave: true, beta: true });

    add(world);
    expect(await copies(world)).toEqual([]);
    world.session.select(world.betaId);
    await until(() => expect(world.open().schemaId).toBe(world.betaId));
    await until(() => expect(world.session.getSnapshot().isBusy).toBe(false));
    expect(notice(world)).toEqual({
      kind: 'contractsAside',
      path: await onlyCopy(world),
      other: FORMER,
    });
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
  });
});

describe('S-10: the first write on the way out of the project makes the copy too', () => {
  it('to the list of the projects', async () => {
    const world = await returned({ autosave: true });

    add(world);
    expect(await copies(world)).toEqual([]);
    world.session.leave();
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    await onlyCopy(world);
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
  });

  it('the window closes', async () => {
    const world = await returned({ autosave: true });

    add(world);
    expect(await copies(world)).toEqual([]);
    const guard = createCloseGuard({
      getWork: () => world.session.unsavedWork,
      isAutosaveOn: () => true,
    });
    const request = { preventDefault: vi.fn() };

    await guard.onCloseRequest(request);
    expect(request.preventDefault).not.toHaveBeenCalled();
    await onlyCopy(world);
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
  });
});

/** Autosave is off, the copy could not be written: the contract is in memory only. */
async function copyFailed(): Promise<Returned> {
  const world = await returned();

  failCopy(world);
  add(world);
  await world.open().persistence.save();
  expect(status(world)).toBe('error');
  expect(await world.onDisk()).toBe(REMNANT);
  expect(await copies(world)).toEqual([]);
  expect(notice(world)).toBeNull();
  const phase = world.phase();

  expect(phase.kind === 'ready' && phase.doc.edges['e1']).toMatchObject([{ id: 'new_1' }]);

  return world;
}

describe('S-12, S-13: the copy could not be written', () => {
  it('S-12: the remnant is whole, "Save error", the edit stays; the next save makes one copy and the message', async () => {
    const world = await copyFailed();

    expect(world.open().persistence.hasUnsavedChanges()).toBe(true);
    await world.open().persistence.save();
    expect(status(world)).toBe('saved');
    expect(notice(world)).toEqual({
      kind: 'contractsAside',
      path: await onlyCopy(world),
      other: FORMER,
    });
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
  });

  it('S-13: "Don\'t save" leaves the remnant; the project opened again says whose file it is', async () => {
    const world = await copyFailed();

    world.session.leave();
    await until(() => expect(world.session.getSnapshot().leaveQuestion).not.toBeNull());
    world.session.answerLeave('discard');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    world.session.dispose();
    expect(await world.onDisk()).toBe(REMNANT);
    expect(await copies(world)).toEqual([]);

    const again = createProjectSession({
      storage: world.storage,
      initial: unwrap(await openProject(world.storage, world.project.dir)),
      isAutosaveOn: () => false,
      onLeave: vi.fn(),
    });

    again.start();
    await until(() => expect(again.getSnapshot().session?.schemaId).toBe(world.alphaId));
    const session = again.getSnapshot().session!;

    await session.contracts.enter();
    expect(session.store.getState().contracts).toMatchObject({
      kind: 'blocked',
      block: { code: 'foreign', path: world.contractsPath, ownerId: OWNER },
    });
    expect(await world.onDisk()).toBe(REMNANT);
  });
});

describe('S-14: the repeat after the contracts file was not written', () => {
  const OTHER = serializeContracts(docOf(OWNER, { e1: [http('old_9', { path: '/old/9' })] }));

  it.each([
    ['the file did not change: one copy', null],
    ['another file of the owner lies there: two copies', OTHER],
  ])('%s', async (_name, now) => {
    const world = await returned();

    world.storage.failOn('writeText', { match: world.contractsPath });
    add(world);
    await world.open().persistence.save();
    expect(status(world)).toBe('error');
    expect(notice(world)).toBeNull();
    expect(await world.onDisk()).toBe(REMNANT);
    const first = await onlyCopy(world);

    if (now !== null) {
      await world.putOutside(now);
    }

    await world.open().persistence.save();
    expect(status(world)).toBe('saved');
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
    expect(await copies(world)).toHaveLength(now === null ? 1 : 2);
    expect(await world.onDisk(first)).toBe(REMNANT);
    const told = notice(world);

    if (told?.kind !== 'contractsAside') {
      throw new Error(`the message is ${told?.kind}`);
    }

    expect(told.path === first).toBe(now === null);
    expect(await world.onDisk(told.path)).toBe(now ?? REMNANT);
  });
});

describe('S-17: the copy and the contracts are written, project.json is not', () => {
  it('the message is there at once, the repeat makes no second copy', async () => {
    const world = await returned();
    let contractsWritten = false;

    // the stamp after the write of the contracts, not the one of the schema before it
    world.storage.failOn('writeText', {
      match: (path) => {
        if (path === world.contractsPath) {
          contractsWritten = true;
        }

        return contractsWritten && path === world.manifestPath;
      },
    });
    add(world);
    await world.open().persistence.save();
    expect(contractsWritten).toBe(true);
    expect(status(world)).toBe('error');
    const path = await onlyCopy(world);

    expect(notice(world)).toEqual({ kind: 'contractsAside', path, other: FORMER });
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });

    await world.open().persistence.save();
    expect(status(world)).toBe('saved');
    expect(await onlyCopy(world)).toBe(path);
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
  });
});

describe('S-19: the contracts of the former schema come back from the copy', () => {
  it('"not found" with the path; the copy renamed to it and "Retry" show every contract', async () => {
    const world = await returned();

    add(world);
    await world.open().persistence.save();
    const copy = await onlyCopy(world);

    world.session.select(OWNER);
    await until(() => expect(world.open().schemaId).toBe(OWNER));
    await world.open().contracts.enter();
    const path = schemaFile(world, 'a2.contracts.json');

    expect(world.phase()).toMatchObject({
      kind: 'blocked',
      block: { code: 'missing', path, expected: 3 },
    });

    await world.storage.inner.writeBytes(path, await world.storage.inner.readBytes(copy));
    await world.storage.inner.remove(copy);
    await world.open().contracts.retry();
    const phase = world.phase();

    expect(phase.kind === 'ready' && phase.doc.edges).toEqual({
      e1: [{ id: 'old_1', form: 'http', method: 'GET', path: '/old/1' }],
      e2: [
        { id: 'old_2', form: 'http', method: 'GET', path: '/old/2' },
        { id: 'old_3', form: 'http', method: 'GET', path: '/old/3' },
      ],
    });
  });
});

describe('beside the first write: "Start over" and the export', () => {
  it('the schema alone is saved: the remnant is not touched, there is no copy', async () => {
    const world = await returned();

    moveNode(world);
    await world.open().persistence.save();
    expect(status(world)).toBe('saved');
    expect(await world.onDisk()).toBe(REMNANT);
    expect(await copies(world)).toEqual([]);
    expect(notice(world)).toBeNull();
  });

  it('the project knows the owner by then: the read is blocked, "Start over" makes the copy', async () => {
    const world = await returned();

    moveNode(world);
    await world.open().persistence.save();
    world.open().contracts.leave();
    await world.open().contracts.enter();
    expect(world.phase()).toMatchObject({
      kind: 'blocked',
      block: { code: 'foreign', ownerId: OWNER },
    });
    expect(await world.open().contracts.readForExport()).toMatchObject({
      ok: false,
      error: { code: 'schema_mismatch', schemaId: OWNER },
    });
    const done = await world.open().contracts.startOver();
    const path = await onlyCopy(world);

    expect(done).toEqual({ copy: path });
    expect(notice(world)).toEqual({ kind: 'contractsStartedOver', path, other: FORMER });
    expect(await idsOnDisk(world)).toEqual({});
    // the file is ours now: the first contract makes no second copy
    add(world);
    await world.open().persistence.save();
    expect(await onlyCopy(world)).toBe(path);
    expect(await idsOnDisk(world)).toEqual({ e1: ['new_1'] });
  });

  it('the export after the first write gives the contracts of the application', async () => {
    const world = await returned();

    add(world);
    await world.open().persistence.save();
    const result = await world.open().contracts.readForExport();

    expect(result.ok && result.value?.schemaId).toBe(world.alphaId);
    expect(result.ok && result.value?.edges).toMatchObject({ e1: [{ id: 'new_1' }] });
  });
});

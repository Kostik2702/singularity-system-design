// The session over the remnant of a schema that came back to project.json before the first write of the contracts
// (FR-136, С-21): the message with the path of the copy, the ways out of the project, the failures and the repeats.
// Scenarios S-8, S-9, S-10, S-12, S-13, S-14, S-17, S-19. "Alpha" is the open schema, `sch_a` is the former one.
// Expectations come from the scenarios and are typed by hand, never from the code under test.
import { describe, expect, it, vi } from 'vitest';
import type { Contract } from '../../../src/common/types/model/contracts/contract';
import { blankSchema } from '../../../src/model/fixtures';
import { serializeContracts, serializeSchema } from '../../../src/storage/serialization';
import { createCloseGuard } from '../../../src/app/close-guard';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { openProject } from '../../../src/storage/projects';
import { unwrap } from '../../../src/storage/testing/results';
import { addContract, docOf, editTitle, http, moveNode, world, type World } from './support';

const OWNER = 'sch_a';
/** The owner as project.json names it once it is back (SSD-968). */
const FORMER = { owner: 'Former', file: 'a2.contracts.json' };
/** The contracts of the former schema: two edges, three contracts. */
const OWNER_EDGES: Record<string, Contract[]> = {
  e1: [http('old_1', { path: '/old/1' })],
  e2: [http('old_2', { path: '/old/2' }), http('old_3', { path: '/old/3' })],
};
const REMNANT = serializeContracts(docOf(OWNER, OWNER_EDGES));

const until = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 5000, interval: 5 });

/** Alpha with the remnant in the place of its contracts, entered (empty view), then the owner comes back. */
async function returned(options: { autosave?: boolean; beta?: boolean } = {}) {
  const w = await world({ ...options, index: {}, c: REMNANT });

  await w.open().contracts.enter();
  const phase = w.phase();

  expect(phase.kind === 'ready' && phase.doc.edges).toEqual({});
  const manifestPath = w.storage.join(w.project.dir, 'project.json');
  const manifest = JSON.parse(await w.onDisk(manifestPath)) as { schemas: unknown[] };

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

  await w.putOutside(serializeSchema(owner), schemaFile(w, 'a2.json'));
  await w.putOutside(JSON.stringify(manifest), manifestPath);

  return { ...w, manifestPath };
}

type Returned = Awaited<ReturnType<typeof returned>>;

const schemaFile = (w: World, name: string) => w.storage.join(w.project.dir, 'schemas', name);
const copies = async (w: World) =>
  (await w.names()).filter((name) => name.endsWith('.bak.json')).sort();
const notice = (w: World) => w.session.getSnapshot().notice;
const add = (w: World) => addContract(w, 'e1', http('new_1', { path: '/new' }));
const status = (w: World) => w.open().persistence.status;

/** The contracts of Alpha on disk: the ids per edge. */
async function idsOnDisk(w: World) {
  const doc = JSON.parse(await w.onDisk()) as {
    schemaId: string;
    edges: Record<string, { id: string }[]>;
  };

  expect(doc.schemaId).toBe(w.alphaId);

  return Object.fromEntries(Object.entries(doc.edges).map(([k, v]) => [k, v.map((c) => c.id)]));
}

/** One copy with the bytes of `content`; returns its path. */
async function onlyCopy(w: World, content = REMNANT): Promise<string> {
  const names = await copies(w);

  expect(names).toHaveLength(1);
  expect(await w.onDisk(schemaFile(w, names[0]!))).toBe(content);

  return schemaFile(w, names[0]!);
}

/** The write of the copy fails once. */
const failCopy = (w: World) => w.storage.failOn('writeBytes', (path) => path.endsWith('.bak.json'));

describe('S-8: the message with the path of the copy is shown once', () => {
  it.each(['autosave', 'Save'])('%s', async (by) => {
    const w = await returned({ autosave: by === 'autosave' });
    const save = async () => {
      if (by === 'Save') {
        await w.open().persistence.save();
      }

      await until(() => expect(status(w)).toBe('saved'));
    };

    add(w);
    expect(status(w)).not.toBe('saved');
    await save();
    const path = await onlyCopy(w);

    expect(notice(w)).toEqual({ kind: 'contractsAside', path, other: FORMER });
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });

    w.session.report(null);
    editTitle(w, 'Second', 'e1', 'new_1');
    expect(status(w)).not.toBe('saved');
    await save();
    expect(await w.onDisk()).toContain('Second');
    expect(notice(w)).toBeNull();
    expect(await onlyCopy(w)).toBe(path);
  });

  it('the owner is not back: the copy and the message all the same (SSD-804)', async () => {
    const w = await world({ index: {}, c: REMNANT });

    await w.open().contracts.enter();
    expect(notice(w)).toBeNull();
    add(w);
    await w.open().persistence.save();
    expect(status(w)).toBe('saved');
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
    expect(notice(w)).toEqual({
      kind: 'contractsAside',
      path: await onlyCopy(w),
      other: 'unknown',
    });
  });

  it('the control: nothing lies there, neither a copy nor a message', async () => {
    const w = await world({ index: {}, c: null });

    await w.open().contracts.enter();
    add(w);
    await w.open().persistence.save();
    expect(status(w)).toBe('saved');
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
    expect(await copies(w)).toEqual([]);
    expect(notice(w)).toBeNull();
  });
});

describe('S-9: the switch to another schema does not lose the message', () => {
  it('the first edit is not saved yet, the user goes to a third schema', async () => {
    const w = await returned({ autosave: true, beta: true });

    add(w);
    expect(await copies(w)).toEqual([]);
    w.session.select(w.betaId);
    await until(() => expect(w.open().schemaId).toBe(w.betaId));
    await until(() => expect(w.session.getSnapshot().busy).toBe(false));
    expect(notice(w)).toEqual({ kind: 'contractsAside', path: await onlyCopy(w), other: FORMER });
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
  });
});

describe('S-10: the first write on the way out of the project makes the copy too', () => {
  it('to the list of the projects', async () => {
    const w = await returned({ autosave: true });

    add(w);
    expect(await copies(w)).toEqual([]);
    w.session.leave();
    await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    await onlyCopy(w);
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
  });

  it('the window closes', async () => {
    const w = await returned({ autosave: true });

    add(w);
    expect(await copies(w)).toEqual([]);
    const guard = createCloseGuard({
      getWork: () => w.session.unsavedWork,
      getAutosave: () => true,
    });
    const request = { preventDefault: vi.fn() };

    await guard.onCloseRequest(request);
    expect(request.preventDefault).not.toHaveBeenCalled();
    await onlyCopy(w);
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
  });
});

/** Autosave is off, the copy could not be written: the contract is in memory only. */
async function copyFailed(): Promise<Returned> {
  const w = await returned();

  failCopy(w);
  add(w);
  await w.open().persistence.save();
  expect(status(w)).toBe('error');
  expect(await w.onDisk()).toBe(REMNANT);
  expect(await copies(w)).toEqual([]);
  expect(notice(w)).toBeNull();
  const phase = w.phase();

  expect(phase.kind === 'ready' && phase.doc.edges['e1']).toMatchObject([{ id: 'new_1' }]);

  return w;
}

describe('S-12, S-13: the copy could not be written', () => {
  it('S-12: the remnant is whole, "Save error", the edit stays; the next save makes one copy and the message', async () => {
    const w = await copyFailed();

    expect(w.open().persistence.hasUnsavedChanges()).toBe(true);
    await w.open().persistence.save();
    expect(status(w)).toBe('saved');
    expect(notice(w)).toEqual({ kind: 'contractsAside', path: await onlyCopy(w), other: FORMER });
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
  });

  it('S-13: "Don\'t save" leaves the remnant; the project opened again says whose file it is', async () => {
    const w = await copyFailed();

    w.session.leave();
    await until(() => expect(w.session.getSnapshot().leaveQuestion).not.toBeNull());
    w.session.answerLeave('discard');
    await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    w.session.dispose();
    expect(await w.onDisk()).toBe(REMNANT);
    expect(await copies(w)).toEqual([]);

    const again = createProjectSession({
      storage: w.storage,
      initial: unwrap(await openProject(w.storage, w.project.dir)),
      getAutosave: () => false,
      onLeave: vi.fn(),
    });

    again.start();
    await until(() => expect(again.getSnapshot().session?.schemaId).toBe(w.alphaId));
    const session = again.getSnapshot().session!;

    await session.contracts.enter();
    expect(session.store.getState().contracts).toMatchObject({
      kind: 'blocked',
      block: { code: 'foreign', path: w.cPath, ownerId: OWNER },
    });
    expect(await w.onDisk()).toBe(REMNANT);
  });
});

describe('S-14: the repeat after the contracts file was not written', () => {
  const OTHER = serializeContracts(docOf(OWNER, { e1: [http('old_9', { path: '/old/9' })] }));

  it.each([
    ['the file did not change: one copy', null],
    ['another file of the owner lies there: two copies', OTHER],
  ])('%s', async (_name, now) => {
    const w = await returned();

    w.storage.failOn('writeText', w.cPath);
    add(w);
    await w.open().persistence.save();
    expect(status(w)).toBe('error');
    expect(notice(w)).toBeNull();
    expect(await w.onDisk()).toBe(REMNANT);
    const first = await onlyCopy(w);

    if (now !== null) {
      await w.putOutside(now);
    }

    await w.open().persistence.save();
    expect(status(w)).toBe('saved');
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
    expect(await copies(w)).toHaveLength(now === null ? 1 : 2);
    expect(await w.onDisk(first)).toBe(REMNANT);
    const told = notice(w);

    if (told?.kind !== 'contractsAside') {
      throw new Error(`the message is ${told?.kind}`);
    }

    expect(told.path === first).toBe(now === null);
    expect(await w.onDisk(told.path)).toBe(now ?? REMNANT);
  });
});

describe('S-17: the copy and the contracts are written, project.json is not', () => {
  it('the message is there at once, the repeat makes no second copy', async () => {
    const w = await returned();
    let contractsWritten = false;

    // the stamp after the write of the contracts, not the one of the schema before it
    w.storage.failOn('writeText', (path) => {
      if (path === w.cPath) {
        contractsWritten = true;
      }

      return contractsWritten && path === w.manifestPath;
    });
    add(w);
    await w.open().persistence.save();
    expect(contractsWritten).toBe(true);
    expect(status(w)).toBe('error');
    const path = await onlyCopy(w);

    expect(notice(w)).toEqual({ kind: 'contractsAside', path, other: FORMER });
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });

    await w.open().persistence.save();
    expect(status(w)).toBe('saved');
    expect(await onlyCopy(w)).toBe(path);
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
  });
});

describe('S-19: the contracts of the former schema come back from the copy', () => {
  it('"not found" with the path; the copy renamed to it and "Retry" show every contract', async () => {
    const w = await returned();

    add(w);
    await w.open().persistence.save();
    const copy = await onlyCopy(w);

    w.session.select(OWNER);
    await until(() => expect(w.open().schemaId).toBe(OWNER));
    await w.open().contracts.enter();
    const path = schemaFile(w, 'a2.contracts.json');

    expect(w.phase()).toMatchObject({
      kind: 'blocked',
      block: { code: 'missing', path, expected: 3 },
    });

    await w.storage.inner.writeBytes(path, await w.storage.inner.readBytes(copy));
    await w.storage.inner.remove(copy);
    await w.open().contracts.retry();
    const phase = w.phase();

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
    const w = await returned();

    moveNode(w);
    await w.open().persistence.save();
    expect(status(w)).toBe('saved');
    expect(await w.onDisk()).toBe(REMNANT);
    expect(await copies(w)).toEqual([]);
    expect(notice(w)).toBeNull();
  });

  it('the project knows the owner by then: the read is blocked, "Start over" makes the copy', async () => {
    const w = await returned();

    moveNode(w);
    await w.open().persistence.save();
    w.open().contracts.leave();
    await w.open().contracts.enter();
    expect(w.phase()).toMatchObject({
      kind: 'blocked',
      block: { code: 'foreign', ownerId: OWNER },
    });
    expect(await w.open().contracts.readForExport()).toMatchObject({
      ok: false,
      error: { code: 'schema_mismatch', schemaId: OWNER },
    });
    const done = await w.open().contracts.startOver();
    const path = await onlyCopy(w);

    expect(done).toEqual({ copy: path });
    expect(notice(w)).toEqual({ kind: 'contractsStartedOver', path, other: FORMER });
    expect(await idsOnDisk(w)).toEqual({});
    // the file is ours now: the first contract makes no second copy
    add(w);
    await w.open().persistence.save();
    expect(await onlyCopy(w)).toBe(path);
    expect(await idsOnDisk(w)).toEqual({ e1: ['new_1'] });
  });

  it('the export after the first write gives the contracts of the application', async () => {
    const w = await returned();

    add(w);
    await w.open().persistence.save();
    const result = await w.open().contracts.readForExport();

    expect(result.ok && result.value?.schemaId).toBe(w.alphaId);
    expect(result.ok && result.value?.edges).toMatchObject({ e1: [{ id: 'new_1' }] });
  });
});

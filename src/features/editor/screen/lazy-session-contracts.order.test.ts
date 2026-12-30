import { describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { makeOldDate } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { createProjectSession } from './project-session';

// The order in which operations that start in ONE task reach the queue of the project is part of its contract:
// the lazy part of the session must not put a step of its own before the queueing. Real session, real queue,
// real storage; the journal of the storage is what is compared.

function http(id: string) {
  return { id, form: 'http', method: 'GET', path: '/x' };
}

async function createWorld(options: { contracts?: ContractsFile | string } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const first = unwrap(
    await createSchema({ adapter: storage, project }, 'Alpha', { now: makeOldDate }),
  );

  project = first.project;
  const second = unwrap(
    await createSchema({ adapter: storage, project }, 'Beta', { now: makeOldDate }),
  );

  project = second.project;
  const alphaId = first.schema.id;
  const schema: SchemaFile = blankSchema({
    id: alphaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 }],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      edges: { e1: { waypoints: [] } },
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: makeOldDate }));
  const entry = project.manifest.schemas[0]!;
  const contractsPath = storage.join(project.dir, contractsFileOf(entry.file));
  const schemaPath = storage.join(project.dir, entry.file);
  const given: ContractsFile | string = options.contracts ?? {
    formatVersion: 1,
    schemaId: alphaId,
    edges: { e1: [http('c1')] },
  };

  await storage.writeText(
    contractsPath,
    typeof given === 'string' ? given : serializeContracts(given),
  );

  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  await nextTask();
  const open = () => session.getSnapshot().session!;
  const mark = storage.log.length;

  return {
    session,
    open,
    alphaId,
    betaId: second.schema.id,
    contractsPath,
    schemaPath,
    /** What the storage did since the session opened, as `op path`. */
    journal: () => storage.log.slice(mark).map((call) => `${call.op} ${call.path}`),
  };
}

function editTitle(world: Awaited<ReturnType<typeof createWorld>>) {
  return world
    .open()
    .store.getState()
    .dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c1',
      path: ['title'],
      value: 'Race',
    });
}

describe('the lazy part of the session keeps the order of the project queue', () => {
  it('save of dirty contracts, then rename in the same task: they are written before the renamed schema', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    editTitle(world);
    const before = world.journal().length;

    await Promise.all([
      world.open().persistence.save(),
      world.session.rename(world.alphaId, 'Renamed'),
    ]);
    const log = world.journal().slice(before);
    const written = log.findIndex((line) => line === `writeText ${world.contractsPath}`);
    const schemaWritten = log.findIndex((line) => line === `writeText ${world.schemaPath}`);

    expect(written).toBeGreaterThanOrEqual(0);
    expect(schemaWritten).toBeGreaterThanOrEqual(0);
    expect(written).toBeLessThan(schemaWritten);
  });

  it('save of dirty contracts, then delete of another schema in the same task: they are written first', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    editTitle(world);
    const before = world.journal().length;

    await Promise.all([world.open().persistence.save(), world.session.remove(world.betaId)]);
    const log = world.journal().slice(before);
    const written = log.findIndex((line) => line === `writeText ${world.contractsPath}`);
    const removed = log.findIndex((line) => line.startsWith('remove '));

    expect(written).toBeGreaterThanOrEqual(0);
    expect(removed).toBeGreaterThanOrEqual(0);
    expect(written).toBeLessThan(removed);
  });

  it('start over of blocked contracts, then rename in the same task: the copy and the empty file go first', async () => {
    const world = await createWorld({ contracts: 'not json' });

    await world.open().contracts.enter();
    expect(world.open().store.getState().contracts.kind).toBe('blocked');
    const before = world.journal().length;

    await Promise.all([
      world.open().contracts.startOver(),
      world.session.rename(world.alphaId, 'Renamed'),
    ]);
    const log = world.journal().slice(before);
    const written = log.findIndex((line) => line === `writeText ${world.contractsPath}`);
    const schemaWritten = log.findIndex((line) => line === `writeText ${world.schemaPath}`);

    expect(written).toBeGreaterThanOrEqual(0);
    expect(schemaWritten).toBeGreaterThanOrEqual(0);
    expect(written).toBeLessThan(schemaWritten);
  });
});

// @vitest-environment node
// A big project (500 nodes, 700 edges with 5 contracts each): the contracts file is not touched until the user asks.
import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { createProject, createSchema, contractsFileOf, saveSchema } from '@/storage/projects';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { buildFixture } from '@tests/fixtures/performance/generate-contracts';
import { makeOldDate } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { isContractsPath } from '@/storage/testing/paths';

const PERF500_PAIR = buildFixture('PERF500-C');
const PERF500 = { schema: PERF500_PAIR.schema, contracts: PERF500_PAIR.contracts! };

async function perf500World() {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const alpha = unwrap(
    await createSchema({ adapter: storage, project }, 'Alpha', { now: makeOldDate }),
  );

  project = alpha.project;
  const beta = unwrap(
    await createSchema({ adapter: storage, project }, 'Beta', { now: makeOldDate }),
  );

  project = beta.project;
  const alphaId = alpha.schema.id;
  const sheet = { ...(JSON.parse(PERF500.schema) as SchemaFile), id: alphaId, name: 'Alpha' };

  project = unwrap(await saveSchema({ adapter: storage, project }, sheet, { now: makeOldDate }));
  const entry = project.manifest.schemas.find((listedEntry) => listedEntry.id === alphaId)!;
  const schemaPath = storage.join(project.dir, entry.file);
  const contractsPath = storage.join(project.dir, contractsFileOf(entry.file));
  const contracts = PERF500.contracts.replace(
    '"schemaId": "sch_big500"',
    `"schemaId": ${JSON.stringify(alphaId)}`,
  );

  expect(contracts).not.toBe(PERF500.contracts);
  await storage.writeText(contractsPath, contracts);

  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => true,
    onLeave: vi.fn(),
  });

  session.start();
  await nextTask();
  const mark = storage.log.length;
  const open = () => session.getSnapshot().session!;
  const calls = (op?: string, match?: (path: string) => boolean) =>
    storage.log.slice(mark).filter((call) => {
      const isOp = op === undefined || call.op === op;

      return isOp && (match === undefined || match(call.path));
    });

  return { session, open, calls, alphaId, betaId: beta.schema.id, schemaPath, contractsPath };
}

type World = Awaited<ReturnType<typeof perf500World>>;

function store(world: World) {
  return world.open().store.getState();
}

function move(world: World, x: number) {
  return store(world).dispatch({ type: 'moveNodes', moves: [{ id: 'n_000', x, y: 5 }] });
}

function indexSum(world: World) {
  let sum = 0;

  for (const edge of store(world).schema.edges) {
    sum += edge.contractCount ?? 0;
  }

  return sum;
}

/** Every call of any kind on a contracts file. */
function contractsCalls(world: World) {
  return world.calls().filter((call) => isContractsPath(call.path));
}

describe('contract writes on PERF500', () => {
  it('PERF500, no entry or export: moves, delete + undo, saves, switches: 0 calls on *.contracts.json', async () => {
    const world = await perf500World();

    // Precondition: the open sheet is PERF500 with its index (700 edges × 5)
    expect(store(world).schema.edges).toHaveLength(700);
    expect(indexSum(world)).toBe(3500);
    move(world, 7);
    await world.open().persistence.save();
    store(world).dispatch({ type: 'removeEdges', ids: ['e_000', 'e_001'] });
    expect(store(world).schema.edges).toHaveLength(698);
    store(world).undo();
    expect(indexSum(world)).toBe(3500);
    move(world, 8);
    await world.open().persistence.save();
    world.session.select(world.betaId);
    await nextTask();
    await nextTask();
    world.session.select(world.alphaId);
    await nextTask();
    await nextTask();
    expect(store(world).schema.edges).toHaveLength(700);
    move(world, 9);
    await world.open().persistence.save();
    const schemaWrites = world.calls('writeText', (path) => path === world.schemaPath);

    expect(schemaWrites.length).toBeGreaterThanOrEqual(3);
    expect(contractsCalls(world)).toEqual([]);
    // Control: the same filter on the same log sees the contracts file once the user enters
    await world.open().contracts.enter();
    expect(world.calls('readText', (path) => path === world.contractsPath)).toHaveLength(1);
    expect(contractsCalls(world).length).toBeGreaterThan(0);
  });

  it('PERF500: a sheet edit with 3500 loaded and clean contracts writes the contracts 0 times', async () => {
    const world = await perf500World();

    await world.open().contracts.enter();
    const phase = store(world).contracts;

    expect(phase.kind).toBe('ready');

    // Precondition: all contracts of PERF500 are loaded (700 edges, 3500 contracts), the index still sums to 3500
    if (phase.kind !== 'ready') {
      throw new Error('not ready');
    }

    expect(Object.values(phase.doc.edges).flat().length).toBe(3500);
    expect(PERF500.contracts.length).toBeGreaterThan(10_000_000);
    expect(indexSum(world)).toBe(3500);
    const before = world.calls('writeText', isContractsPath).length;

    move(world, 11);
    await world.open().persistence.save();
    expect(world.calls('writeText', (path) => path === world.schemaPath)).toHaveLength(1);
    expect(world.calls('writeText', isContractsPath)).toHaveLength(before);
    expect(before).toBe(0);
    // Control: a contracts edit on the same sheet is one write of the contracts, seen by the same filter
    store(world).dispatch({
      type: 'setContractValue',
      edgeId: 'e_000',
      contractId: 'c_000_0',
      path: ['title'],
      value: 'T',
    });
    await world.open().persistence.save();
    expect(world.calls('writeText', (path) => path === world.contractsPath)).toHaveLength(1);
  });
});

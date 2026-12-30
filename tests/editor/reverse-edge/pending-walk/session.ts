// The project of a walk, its session and what the walk remembers.
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import '@/editor/core/contract-commands';
import { blankSchema } from '@/model/fixtures';
import { seededRandom } from '@/model/fixtures-random';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { makeOldDate } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage, type HeldCall } from '@/storage/testing/scripted-storage';

// A task of its own, without the least delay of a timer
export function tick() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

/** How often the walks met the situations the claim is about. */
export interface Situations {
  waits: number;
  waitsWithHistory: number;
  leavesWithSteps: number;
  released: number;
  blocked: number;
  startOvers: number;
  savedWithSteps: number;
  redoSteps: number;
  ready: number;
  nulls: number;
  writeFails: number;
  drains: number;
}

async function createChat(storage: ScriptedStorage) {
  const created = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const first = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Alpha', { now: makeOldDate }),
  );
  const schema = blankSchema({
    id: first.schema.id,
    name: 'Alpha',
    nodes: ['a', 'b', 'c'].map((id) => ({ id, type: 'service', name: id })),
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 3 },
      { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'c' } },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e1: { waypoints: [] }, e4: { waypoints: [] } },
    },
  });
  const project = unwrap(
    await saveSchema({ adapter: storage, project: first.project }, schema, { now: makeOldDate }),
  );
  const good = serializeContracts({
    formatVersion: 1,
    schemaId: first.schema.id,
    edges: {
      e1: [1, 2, 3].map((i) => ({ id: `c${i}`, form: 'http', method: 'GET', path: `/${i}` })),
    },
  } as unknown as ContractsFile);
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );

  await storage.writeText(contractsPath, good);

  return { project, good, contractsPath };
}

export async function startWalk(seed: number, seen: Situations) {
  const random = seededRandom(seed);
  const storage = new ScriptedStorage(new MemoryStorage());
  const { project, good, contractsPath } = await createChat(storage);
  const isAutosaveOn = random() < 0.5;
  const ctl = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => isAutosaveOn,
    onLeave: () => undefined,
  });

  ctl.start();

  for (let i = 0; i < 50 && ctl.getSnapshot().session === null; i += 1) {
    await tick();
  }

  const { store, contracts, persistence } = ctl.getSnapshot().session!;

  return {
    seed,
    seen,
    random,
    storage,
    good,
    contractsPath,
    ctl,
    store,
    contracts,
    persistence,
    isPending: false,
    /** Resolves when the latest wait of a reversal is over. */
    waitOver: Promise.resolve() as Promise<void>,
    isInView: false,
    held: null as HeldCall | null,
    names: 0,
    trace: [] as string[],
  };
}

export type Walk = Awaited<ReturnType<typeof startWalk>>;

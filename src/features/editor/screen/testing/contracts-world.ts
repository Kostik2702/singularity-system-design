import { vi } from 'vitest';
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
import { createHttpEntry } from '@/model/fixtures-contracts';
import { createProjectSession } from '@/features/editor/screen/project-session';

/** `e1` carries one contract and `e2` two (the index); `e3` none. */
export function docOf(schemaId: string, edges?: Record<string, unknown[]>): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: edges ?? {
      e1: [createHttpEntry('c1')],
      e2: [createHttpEntry('c2'), createHttpEntry('c3')],
    },
  } as ContractsFile;
}

export interface Options {
  autosave?: boolean;
  /** `contractCount` per edge in the file of the schema. Default: e1 = 1, e2 = 2. */
  index?: Record<string, number>;
  /** What lies at the contracts path before the session starts: a document, a raw text, or nothing. */
  contracts?:
    ContractsFile | string | null | ((ids: { alpha: string; beta: string }) => ContractsFile);
  /** The owner of the contracts file (an id the project does not know) — a leftover. */
  hasSecond?: boolean;
  /** `project.json` lists Beta with the file of the contracts of Alpha, so the path is already taken. */
  hasConflict?: boolean;
}

/** The index of an edge: a count of 0 is no key. */
function counted(count: number | undefined) {
  return count === undefined || count === 0 ? {} : { contractCount: count };
}

interface BetaListing {
  storage: ScriptedStorage;
  project: Project;
  betaId: string;
}

async function listBetaOnFileOfAlpha({ storage, project, betaId }: BetaListing): Promise<Project> {
  const entries = project.manifest.schemas.map((entry) =>
    entry.id === betaId
      ? { ...entry, file: contractsFileOf(project.manifest.schemas[0]!.file) }
      : entry,
  );
  const listed = { ...project, manifest: { ...project.manifest, schemas: entries } };

  await storage.writeText(
    storage.join(listed.dir, 'project.json'),
    JSON.stringify(listed.manifest),
  );

  return listed;
}

interface GivenContracts {
  storage: ScriptedStorage;
  contractsPath: string;
  given: Options['contracts'];
  alphaId: string;
  betaId: string;
}

/** Without a given file the contracts of Alpha are written; `null` writes none. */
async function writeGivenContracts(planted: GivenContracts) {
  const { storage, contractsPath, alphaId, betaId } = planted;
  const given = planted.given === undefined ? docOf(alphaId) : planted.given;
  const contractsFile =
    typeof given === 'function' ? given({ alpha: alphaId, beta: betaId }) : given;

  if (contractsFile !== null) {
    await storage.writeText(
      contractsPath,
      typeof contractsFile === 'string' ? contractsFile : serializeContracts(contractsFile),
    );
  }
}

export async function createWorld(options: Options = {}) {
  const {
    autosave = false,
    index = { e1: 1, e2: 2 },
    hasSecond = false,
    hasConflict = false,
  } = options;
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const first = unwrap(
    await createSchema({ adapter: storage, project }, 'Alpha', { now: makeOldDate }),
  );

  project = first.project;
  const alphaId = first.schema.id;
  let betaId = '';

  if (hasSecond || hasConflict) {
    const next = unwrap(
      await createSchema({ adapter: storage, project }, 'Beta', { now: makeOldDate }),
    );

    project = next.project;
    betaId = next.schema.id;
  }

  const schema: SchemaFile = blankSchema({
    id: alphaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'c', type: 'db', name: 'C' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, ...counted(index.e1) },
      { id: 'e2', type: 'http', from: { node: 'b' }, to: { node: 'c' }, ...counted(index.e2) },
      { id: 'e3', type: 'http', from: { node: 'a' }, to: { node: 'c' } },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] }, e3: { waypoints: [] } },
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: makeOldDate }));

  if (hasConflict) {
    project = await listBetaOnFileOfAlpha({ storage, project, betaId });
  }

  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );

  await writeGivenContracts({ storage, contractsPath, given: options.contracts, alphaId, betaId });

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  session.start();
  await nextTask();
  const open = () => session.getSnapshot().session!;
  // What the test arranged is not what the session did
  const mark = storage.log.length;
  const calls = (op: string, suffix: string) =>
    storage.log.slice(mark).filter((call) => call.op === op && call.path.endsWith(suffix));
  const fileNames = async () =>
    (await storage.list(storage.join(project.dir, 'schemas'))).map((entry) => entry.name);

  return {
    storage,
    session,
    project,
    onLeave,
    alphaId,
    betaId,
    contractsPath,
    open,
    phase: () => open().store.getState().contracts,
    calls,
    fileNames,
    /** The text at the contracts path now. */
    onDisk: () => storage.readText(contractsPath),
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;

export function editTitle(world: World, value: string) {
  return world
    .open()
    .store.getState()
    .dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c1',
      path: ['title'],
      value,
    });
}

export function moveNode(world: World) {
  return world
    .open()
    .store.getState()
    .dispatch({
      type: 'moveNodes',
      moves: [{ id: 'a', x: 5, y: 5 }],
    });
}

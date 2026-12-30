// A project session on a scripted storage in memory, through the public session API only. Expectations in the suites
// are typed by hand, never read from the code under test.
import { vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/project';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from '@/features/editor/screen/project-session';

function now() {
  return new Date(2020, 0, 2, 12);
}

/** Lets every promise that can settle without outside help settle (a macrotask after the microtasks). */
export function settleAll() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export function http(id: string, extra: Record<string, unknown> = {}): Contract {
  return { id, form: 'http', method: 'GET', path: '/x', ...extra } as Contract;
}

/** The contracts of Alpha: e1 one contract, e2 two (the index e1 = 1, e2 = 2 promises 3). */
export function docOf(schemaId: string, edges?: Record<string, Contract[]>): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: edges ?? { e1: [http('c1')], e2: [http('c2'), http('c3')] },
  } as ContractsFile;
}

export interface WorldOptions {
  autosave?: boolean;
  /** `contractCount` per edge in S. Default e1 = 1, e2 = 2. */
  index?: Record<string, number>;
  /** What lies at the C path of Alpha before the session starts: a document, a text, or nothing (null). */
  contracts?:
    | ContractsFile
    | string
    | null
    | ((ids: { alpha: string; beta: string }) => ContractsFile | string);
  /** A second schema Beta. */
  hasBeta?: boolean;
  /** project.json lists Beta with the contracts file of Alpha as its schema file. */
  hasConflict?: boolean;
}

function counted(count: number | undefined) {
  return count === undefined || count === 0 ? {} : { contractCount: count };
}

/** What lies at the C path of Alpha before the session starts. */
function contractsBefore(options: WorldOptions, ids: { alpha: string; beta: string }) {
  const { contracts: given, hasConflict = false } = options;

  if (typeof given === 'function') {
    return given(ids);
  }

  if (given !== undefined) {
    return given;
  }

  return hasConflict ? null : docOf(ids.alpha);
}

function contractCountSum({ edges }: SchemaFile): number {
  let sum = 0;

  for (const edge of edges) {
    sum += edge.contractCount ?? 0;
  }

  return sum;
}

export async function createWorld(options: WorldOptions = {}) {
  const { index = { e1: 1, e2: 2 }, hasConflict = false } = options;
  let autosave = options.autosave ?? false;
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now }),
  );
  const first = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now }));

  project = first.project;
  const alphaId = first.schema.id;
  let betaId = '';

  if (options.hasBeta || hasConflict) {
    const next = unwrap(await createSchema({ adapter: storage, project }, 'Beta', { now }));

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
      { id: 'e3', type: 'http', from: { node: 'a' }, to: { node: 'c' }, ...counted(index.e3) },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] }, e3: { waypoints: [] } },
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now }));
  const schemaRelativePath = project.manifest.schemas[0]!.file;
  const contractsRelativePath = contractsFileOf(schemaRelativePath);
  const schemaPath = storage.join(project.dir, schemaRelativePath);
  const contractsPath = storage.join(project.dir, contractsRelativePath);

  if (hasConflict) {
    // Beta's schema file is moved onto the contracts path of Alpha, as a hand or an agent could do it
    const betaEntry = project.manifest.schemas.find((entry) => entry.id === betaId)!;
    const betaText = await storage.readText(storage.join(project.dir, betaEntry.file));

    await storage.writeText(contractsPath, betaText);
    const schemas = project.manifest.schemas.map((entry) =>
      entry.id === betaId ? { ...entry, file: contractsRelativePath } : entry,
    );

    project = { ...project, manifest: { ...project.manifest, schemas } };
    await storage.writeText(
      storage.join(project.dir, 'project.json'),
      JSON.stringify(project.manifest),
    );
  }

  const contracts = contractsBefore(options, { alpha: alphaId, beta: betaId });

  if (contracts !== null) {
    await storage.writeText(
      contractsPath,
      typeof contracts === 'string' ? contracts : serializeContracts(contracts),
    );
  }

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  session.start();
  await settleAll();
  const mark = storage.log.length;
  const open = () => session.getSnapshot().session!;
  /** Calls the session made (not the arrangement above). */
  const calls = (op?: string, match?: (path: string) => boolean) =>
    storage.log.slice(mark).filter((call) => {
      const isOp = op === undefined || call.op === op;

      return isOp && (match === undefined || match(call.path));
    });
  const isContractsPath = (path: string) => path === contractsPath;

  return {
    storage,
    session,
    project,
    alphaId,
    betaId,
    schemaPath,
    contractsPath,
    contractsRelativePath,
    open,
    onLeave,
    setAutosave: (isOn: boolean) => {
      autosave = isOn;
    },
    phase: () => open().store.getState().contracts,
    calls,
    contractsWriteCalls: () => calls('writeText', isContractsPath),
    contractsReads: () => calls('readText', isContractsPath),
    schemaWriteCalls: () => calls('writeText', (path) => path === schemaPath),
    /** Names in schemas/ (straight from the inner storage, not logged). */
    names: async () =>
      (await storage.inner.list(storage.join(project.dir, 'schemas'))).map((entry) => entry.name),
    onDisk: (path = contractsPath) => storage.inner.readText(path),
    /** A file changed outside the app: not through the session and not in the log. */
    putOutside: (text: string, path = contractsPath) => storage.inner.writeText(path, text),
    /** The sum of `contractCount` over the edges of the open schema (the index). */
    indexSum: () => contractCountSum(open().store.getState().schema),
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;

export function editTitle(
  world: World,
  value: string,
  { edgeId = 'e1', contractId = 'c1' }: { edgeId?: string; contractId?: string } = {},
) {
  return world
    .open()
    .store.getState()
    .dispatch({ type: 'setContractValue', edgeId, contractId, path: ['title'], value });
}

export function addContract(world: World, edgeId: string, contract: Contract) {
  return world.open().store.getState().dispatch({ type: 'addContract', edgeId, contract });
}

export function moveNode(world: World, x = 5) {
  return world
    .open()
    .store.getState()
    .dispatch({ type: 'moveNodes', moves: [{ id: 'a', x, y: 5 }] });
}

export function parse(text: string) {
  return JSON.parse(text) as Record<string, unknown>;
}

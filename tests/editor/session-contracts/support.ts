// SSD-476 CT-T4: a project session on ScriptedStorage(MemoryStorage), through the public Session API only.
// Expectations in the suites are typed from architecture 3.2.6 / ux.md §2.5 by hand, never read from the code under test.
import { vi } from 'vitest';
import type { Contract } from '../../../src/common/types/model/contracts/contract';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import type { Project } from '../../../src/common/types/storage/project';
import { blankSchema } from '../../../src/model/fixtures';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { serializeContracts } from '../../../src/storage/serialization';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
} from '../../../src/storage/projects';
import { unwrap } from '../../../src/storage/testing/results';
import { ScriptedStorage } from '../../../src/storage/testing/scripted-storage';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';

const NOW = () => new Date(2020, 0, 2, 12);

/** Lets every promise that can settle without outside help settle (a macrotask after the microtasks). */
export const settleAll = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export const http = (id: string, extra: Record<string, unknown> = {}): Contract =>
  ({ id, form: 'http', method: 'GET', path: '/x', ...extra }) as Contract;

/** The contracts of Alpha: e1 one contract, e2 two (the index e1 = 1, e2 = 2 promises 3). */
export const docOf = (schemaId: string, edges?: Record<string, Contract[]>): ContractsFile =>
  ({
    formatVersion: 1,
    schemaId,
    edges: edges ?? { e1: [http('c1')], e2: [http('c2'), http('c3')] },
  }) as ContractsFile;

export interface WorldOptions {
  autosave?: boolean;
  /** `contractCount` per edge in S. Default e1 = 1, e2 = 2. */
  index?: Record<string, number>;
  /** What lies at the C path of Alpha before the session starts: a document, a text, or nothing (null). */
  c?:
    | ContractsFile
    | string
    | null
    | ((ids: { alpha: string; beta: string }) => ContractsFile | string);
  /** A second schema Beta. */
  beta?: boolean;
  /** project.json lists Beta with the C file of Alpha as its schema file (С-20). */
  conflict?: boolean;
}

const counted = (count: number | undefined) =>
  count === undefined || count === 0 ? {} : { contractCount: count };

export async function world(options: WorldOptions = {}) {
  const { index = { e1: 1, e2: 2 }, conflict = false } = options;
  let autosave = options.autosave ?? false;
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(await createProject(storage, '/p', 'Chat', { now: NOW }));
  const first = unwrap(await createSchema(storage, project, 'Alpha', { now: NOW }));

  project = first.project;
  const alphaId = first.schema.id;
  let betaId = '';

  if (options.beta || conflict) {
    const next = unwrap(await createSchema(storage, project, 'Beta', { now: NOW }));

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

  project = unwrap(await saveSchema(storage, project, schema, { now: NOW }));
  const sRel = project.manifest.schemas[0]!.file;
  const cRel = contractsFileOf(sRel);
  const sPath = storage.join(project.dir, sRel);
  const cPath = storage.join(project.dir, cRel);

  if (conflict) {
    // Beta's schema file is moved onto the C path of Alpha (by hand or by an agent, К-01)
    const betaEntry = project.manifest.schemas.find((e) => e.id === betaId)!;
    const betaText = await storage.readText(storage.join(project.dir, betaEntry.file));

    await storage.writeText(cPath, betaText);
    const schemas = project.manifest.schemas.map((e) =>
      e.id === betaId ? { ...e, file: cRel } : e,
    );

    project = { ...project, manifest: { ...project.manifest, schemas } };
    await storage.writeText(
      storage.join(project.dir, 'project.json'),
      JSON.stringify(project.manifest),
    );
  }

  const givenC = () => {
    if (options.c !== undefined) {
      return options.c;
    }

    if (conflict) {
      return null;
    }

    return docOf(alphaId);
  };

  const given = givenC();

  const c = typeof given === 'function' ? given({ alpha: alphaId, beta: betaId }) : given;

  if (c !== null) {
    await storage.writeText(cPath, typeof c === 'string' ? c : serializeContracts(c));
  }

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    getAutosave: () => autosave,
    onLeave,
  });

  session.start();
  await settleAll();
  const mark = storage.log.length;
  const open = () => session.getSnapshot().session!;
  /** Calls the session made (not the arrangement above). */
  const calls = (op?: string, match?: (path: string) => boolean) =>
    storage.log
      .slice(mark)
      .filter(
        (call) => (op === undefined || call.op === op) && (match === undefined || match(call.path)),
      );
  const isC = (p: string) => p === cPath;

  return {
    storage,
    session,
    project,
    alphaId,
    betaId,
    sPath,
    cPath,
    cRel,
    open,
    onLeave,
    setAutosave: (on: boolean) => {
      autosave = on;
    },
    phase: () => open().store.getState().contracts,
    calls,
    writesOfC: () => calls('writeText', isC),
    readsOfC: () => calls('readText', isC),
    writesOfS: () => calls('writeText', (p) => p === sPath),
    /** Names in schemas/ (straight from the inner storage, not logged). */
    names: async () =>
      (await storage.inner.list(storage.join(project.dir, 'schemas'))).map((e) => e.name),
    onDisk: (path = cPath) => storage.inner.readText(path),
    /** A file changed outside the app: not through the session and not in the log. */
    putOutside: (text: string, path = cPath) => storage.inner.writeText(path, text),
    /** The sum of `contractCount` over the edges of the open schema (the index). */
    indexSum: () =>
      open()
        .store.getState()
        .schema.edges.reduce((sum, e) => sum + (e.contractCount ?? 0), 0),
  };
}

export type World = Awaited<ReturnType<typeof world>>;

export const editTitle = (w: World, value: string, edgeId = 'e1', contractId = 'c1') =>
  w
    .open()
    .store.getState()
    .dispatch({ type: 'setContractValue', edgeId, contractId, path: ['title'], value });

export const addContract = (w: World, edgeId: string, contract: Contract) =>
  w.open().store.getState().dispatch({ type: 'addContract', edgeId, contract });

export const moveNode = (w: World, x = 5) =>
  w
    .open()
    .store.getState()
    .dispatch({ type: 'moveNodes', moves: [{ id: 'a', x, y: 5 }] });

export const parse = (text: string) => JSON.parse(text) as Record<string, unknown>;

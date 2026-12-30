// @vitest-environment node
// A contracts file keeps every number the app cannot hold. Texts are compared, as `JSON.parse` loses such numbers;
// they are built by an indenter of the test and exact decimal arithmetic, never by the code under test.
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  openProject,
  saveSchema,
} from '@/storage/projects';
import { parseContractsFile, serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { createProjectSession } from '@/features/editor/screen/project-session';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { toExactDecimal } from '@tests/storage/support';

/** A number as it is spelled in the file: stands in a document of the test until `pretty` takes its quotes off. */
export function normalize(text: string): string {
  return `§${text}§`;
}

export const DANGEROUS = [
  '12345678901234567890',
  '9007199254740993',
  '0.1234567890123456789',
  '1e400',
  '-1e400',
  '1e-400',
  '-0',
];

/** `n0`…`n6`, a number under each key. */
export function numbers(): RawRecord {
  return Object.fromEntries(DANGEROUS.map((literal, i) => [`n${i}`, normalize(literal)]));
}

/** The canonical text: 2 spaces, LF; the keys must be given in the order of the file. */
export function pretty(doc: unknown): string {
  return `${JSON.stringify(doc, null, 2).replace(/"§([^"§]*)§"/g, '$1')}\n`;
}

export const NEIGHBOUR = {
  id: 'cn',
  form: 'http',
  title: 'Сосед',
  description: 'old',
  method: 'GET',
  path: '/n',
};

export async function openWorld(textOf: ((schemaId: string) => string) | null) {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const made = unwrap(await createSchema({ adapter: storage, project }, 'Alpha'));

  project = made.project;
  const beta = unwrap(await createSchema({ adapter: storage, project }, 'Beta'));

  project = beta.project;
  const id = made.schema.id;
  const edge = (key: string, type: string, { from, to }: { from: string; to: string }) => ({
    id: key,
    type,
    from: { node: from },
    to: { node: to },
  });
  const edges = [
    edge('e1', 'http', { from: 'a', to: 'b' }),
    edge('e2', 'http', { from: 'b', to: 'c' }),
    edge('q1', 'async', { from: 'a', to: 'q' }),
    edge('q2', 'async', { from: 'q', to: 'b' }),
    edge('q3', 'async', { from: 'q', to: 'c' }),
  ];
  const nodes = ['a', 'b', 'c'].map((key) => ({ id: key, type: 'service', name: key }));
  const schema = blankSchema({
    id,
    name: 'Alpha',
    nodes: [...nodes, { id: 'q', type: 'queue', name: 'Queue' }],
    edges,
    layout: {
      nodes: Object.fromEntries(['a', 'b', 'c', 'q'].map((key, i) => [key, { x: i * 200, y: 0 }])),
      edges: {},
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema));
  const entry = project.manifest.schemas.find((listedEntry) => listedEntry.id === id)!;
  const contractsPath = storage.join(project.dir, contractsFileOf(entry.file));
  const text = textOf === null ? null : textOf(id);

  if (text !== null) {
    await storage.writeText(contractsPath, text);
  }

  const start = async () => {
    const session = createProjectSession({
      storage,
      initial: unwrap(await openProject(storage, project.dir)),
      isAutosaveOn: () => false,
      onLeave: () => {},
    });

    session.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    return session;
  };

  let session = await start();
  const open = () => session.getSnapshot().session!;
  const store = () => open().store.getState();

  type Command = Parameters<ReturnType<typeof store>['dispatch']>[0];
  const world = {
    id,
    betaId: beta.schema.id,
    text,
    contractsPath,
    storage,
    open,
    store,
    select: (key: string) => session.select(key),
    enter: () => open().contracts.enter(),
    phase: () => store().contracts,
    doc: (): ContractsFile => {
      const phase = store().contracts;

      if (phase.kind !== 'ready') {
        throw new Error(JSON.stringify(phase));
      }

      return phase.doc;
    },
    do: (command: Command) => store().dispatch(command),
    set: (
      { edgeId, contractId }: { edgeId: string; contractId: string },
      key: string,
      value: string,
    ) => store().dispatch({ type: 'setContractValue', edgeId, contractId, path: [key], value }),
    save: () => open().persistence.save(),
    disk: (path = contractsPath) => storage.readText(path),
    copies: async () =>
      (await storage.list(storage.join(project.dir, 'schemas')))
        .map((listedEntry) => listedEntry.name)
        .filter((name) => name.endsWith('.bak.json'))
        .map((name) => storage.join(project.dir, `schemas/${name}`)),
    moveNode: (x: number) => store().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x, y: 9 }] }),
    /** The project closed and opened again. */
    reopen: async () => {
      session = await start();
    },
  };

  return world;
}

export function fileOf(id: string, edges: Record<string, unknown[]>, top: RawRecord = {}): string {
  return pretty({ formatVersion: 1, schemaId: id, edges, ...top });
}

export function http(id: string, extra: RawRecord = {}): RawRecord {
  return {
    id,
    form: 'http',
    method: 'GET',
    path: '/a',
    ...extra,
  };
}

/** The neighbour on `e1`, the contracts of the case on `e2`. */
export function withNeighbour(contracts: unknown[], top: RawRecord = {}) {
  return (id: string) => fileOf(id, { e1: [NEIGHBOUR], e2: contracts }, top);
}

export function editNeighbour(text: string): string {
  return text.replace('"description": "old"', '"description": "new"');
}

/** The first contract of `e` after a read, and the text of the file after a write. */
export function round(contract: unknown): { contract: unknown; written: string; file: string } {
  const file = fileOf('s', { e: [contract] });
  const read = parseContractsFile(file);

  if (!read.ok) {
    throw new Error(JSON.stringify(read.errors));
  }

  return { contract: read.data.edges['e']![0], written: serializeContracts(read.data), file };
}

/** The characters of the file, unless the app writes the same decimal value. */
export function kept(text: string): string {
  const written = JSON.stringify(Number(text));

  return written !== 'null' && toExactDecimal(written) === toExactDecimal(text) ? written : text;
}

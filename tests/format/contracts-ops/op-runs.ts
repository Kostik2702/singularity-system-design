// The graph, the runner of operations and the check of refusals for the suites of contract operations.
import { applyPatches, produceWithPatches } from 'immer';
import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { serializeContracts } from '@/storage/serialization';
import { ModelError } from '@/model/ops/errors';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { byCodeUnits } from '@tests/fixtures/compare';

export function graphOf(nodes: unknown[], edges: unknown[]) {
  return { nodes, edges } as unknown as SchemaGraph;
}

/** The canonical file text: edges by id in code-unit order, other keys keep their order */
function canon(doc: ContractsFile): string {
  const parts: string[] = [];

  for (const key of Object.keys(doc)) {
    if (key !== 'edges') {
      parts.push(`${JSON.stringify(key)}:${JSON.stringify(doc[key])}`);
      continue;
    }

    const ids = Object.keys(doc.edges).sort(byCodeUnits);

    parts.push(
      `"edges":{${ids.map((id) => `${JSON.stringify(id)}:${JSON.stringify(doc.edges[id])}`).join(',')}}`,
    );
  }

  return `{${parts.join(',')}}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ContractsOperation = (doc: ContractsFile, graph: SchemaGraph, argument: any) => void;

interface Stored {
  doc: ContractsFile;
  graph: SchemaGraph;
}

/** Runs an operation with patches and checks undo (bytes of the canonical file + deep equality) and redo. */
export function run(op: ContractsOperation, { doc, graph }: Stored, args: unknown) {
  const [next, patches, inverse] = produceWithPatches(doc, (draft) => {
    op(draft as ContractsFile, graph, args);
  });
  const undone = applyPatches(next, inverse);

  expect(canon(undone)).toBe(canon(doc));
  // Undo must give back the bytes of the serializer of the product as well
  expect(serializeContracts(undone)).toBe(serializeContracts(doc));
  expect(undone).toEqual(doc);
  const redone = applyPatches(doc, patches);

  expect(redone).toEqual(next);
  expect(canon(redone)).toBe(canon(next));

  for (const patch of [...patches, ...inverse]) {
    expect(patch.path[0]).toBe('edges');
    expect(typeof patch.path[1]).toBe('string');
  }

  return { next, patches, inverse };
}

interface Call {
  doc: ContractsFile;
  graph: SchemaGraph;
  args: unknown;
}

/** A rejected operation: ModelError with the code, and the plain document is not touched at all. */
export function rejects(op: ContractsOperation, { doc, graph, args }: Call, code: string) {
  const plain = structuredClone(doc);
  const before = canon(plain);
  let thrown: unknown;

  try {
    op(plain, graph, args);
  } catch (error) {
    thrown = error;
  }

  expect(thrown).toBeInstanceOf(ModelError);
  expect((thrown as ModelError).code).toBe(code);
  expect(canon(plain)).toBe(before);
  expect(plain).toEqual(doc);
}

export function file(edges: Record<string, unknown[]>, extra: RawRecord = {}): ContractsFile {
  return { formatVersion: 1, schemaId: 's1', edges, ...extra } as ContractsFile;
}

export function getList(doc: ContractsFile, edgeId: string) {
  return doc.edges[edgeId] as RawRecord[];
}

export function byId(doc: ContractsFile, edgeId: string, id: string) {
  return getList(doc, edgeId).find((contract) => contract['id'] === id)!;
}

interface MessageHead {
  id: string;
  name: string;
  direction: string;
}

export function messageContract(
  { id, name, direction }: MessageHead,
  extra: RawRecord = {},
): RawRecord {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction,
    ...extra,
  };
}

export function http(id: string, extra: RawRecord = {}): RawRecord {
  return {
    id,
    form: 'http',
    method: 'GET',
    path: '/x',
    ...extra,
  };
}

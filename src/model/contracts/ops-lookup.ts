import { current, isDraft, type Draft } from 'immer';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  ContractsDraft,
  FoundPart,
  ParentLink,
} from '../../common/types/model/contracts/operations';
import type { ContractWriteTarget } from '../../common/types/model/contracts/write-target';
import type { QueueCopy } from '../../common/types/model/contracts/queue';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type { SchemaEdge } from '../../common/types/model/schema/schema';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { isReservedId } from '../ids';
import { isRawRecord } from '../raw-record';
import { ModelError } from '../ops/errors';
import { isPlaceIn } from './ops-path';
import { isOwnKey, queueGroupOf } from './queue';

// What the operations of ops.ts find in the draft before they write, and the checks that they share.

export function plain<Value>(value: Value): Value {
  return isDraft(value) ? (current(value as Draft<Value>) as Value) : value;
}

export function clone<Value>(value: Value): Value {
  return typeof value === 'object' && value !== null ? structuredClone(plain(value)) : value;
}

export function write(link: ParentLink, value: unknown): void {
  (link.container as Record<string | number, unknown>)[link.key] = value;
}

export function assertEdge(graph: SchemaGraph, edgeId: string): SchemaEdge {
  const edge = graph.edges.find((candidate) => candidate.id === edgeId);

  if (edge === undefined) {
    throw new ModelError(MODEL_OP_ERROR.notFound, `Edge "${edgeId}" not found`);
  }

  if (isReservedId(edgeId)) {
    throw new ModelError(MODEL_OP_ERROR.invalidId, `Id "${edgeId}" is not allowed`);
  }

  return edge;
}

export function listOf(doc: ContractsDraft, edgeId: string): unknown[] | undefined {
  return Object.hasOwn(doc.edges, edgeId) ? (doc.edges[edgeId] as unknown[]) : undefined;
}

export function findContract(doc: ContractsDraft, edgeId: string, contractId: string): FoundPart {
  const list = listOf(doc, edgeId);
  const index = list?.findIndex((item) => isRawRecord(item) && item['id'] === contractId) ?? -1;

  if (list === undefined || index < 0) {
    throw new ModelError(
      MODEL_OP_ERROR.contractNotFound,
      `Contract "${contractId}" not found on edge "${edgeId}"`,
    );
  }

  return { list, index, raw: list[index] as RawRecord, link: { container: list, key: index } };
}

export function assertNewId(taken: readonly unknown[], id: unknown, what: string): void {
  if (typeof id !== 'string' || id === '' || isReservedId(id)) {
    throw new ModelError(MODEL_OP_ERROR.invalidId, `Id of the ${what} is not allowed`);
  }

  if (taken.some((item) => isRawRecord(item) && item['id'] === id)) {
    throw new ModelError(MODEL_OP_ERROR.duplicateId, `Id "${id}" is already taken`);
  }
}

export function assertIndex(to: unknown, length: number): asserts to is number {
  if (typeof to !== 'number' || !isPlaceIn(to, length)) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPosition,
      `Position ${String(to)} is outside 0…${length - 1}`,
    );
  }
}

/** The record of a copy of a group: a repeat of an id is found by its place, any other record by the id. */
export function findCopy(doc: ContractsDraft, copy: QueueCopy): FoundPart {
  if (copy.index === undefined) {
    return findContract(doc, copy.edgeId, copy.contractId);
  }

  const list = requireList(doc, copy.edgeId);
  const index = copy.index;

  return { list, index, raw: list[index] as RawRecord, link: { container: list, key: index } };
}

function requireList(doc: ContractsDraft, edgeId: string): unknown[] {
  const list = listOf(doc, edgeId);

  if (list === undefined) {
    throw new Error(`Edge "${edgeId}" of a queue copy has no contracts`);
  }

  return list;
}

/** Roots to write to: the contract itself, or every copy of its group when the key is shared content (Р-03). */
export function affectedRoots(
  doc: ContractsDraft,
  graph: SchemaGraph,
  { edgeId, contractId, topKey }: ContractWriteTarget,
): FoundPart[] {
  const own = findContract(doc, edgeId, contractId);
  const isShared = !isOwnKey(topKey) || topKey === 'name' || topKey === 'channel';

  if (!isShared) {
    return [own];
  }

  const group = queueGroupOf(graph, plain(doc) as ContractsFile, edgeId, contractId);

  if (group === null || group.copies.length < 2) {
    return [own];
  }

  return group.copies.map((copy) => findCopy(doc, copy));
}

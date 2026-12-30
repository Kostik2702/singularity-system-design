import { applyPatches, produceWithPatches, type Draft } from 'immer';
import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { ModelOpErrorCode } from '@/common/types/model/operation-error';
import { ModelError } from '@/model/ops/errors';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import { toOrderedFileText } from '@/model/fixtures-contracts';
import { emptyContractsFile } from '@/model/contracts/file';

export function deepFreeze<Value>(value: Value): Value {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);

    for (const item of Object.values(value)) {
      deepFreeze(item);
    }
  }

  return value;
}

/** Frozen: an operation that wrote to the schema would throw. */
export const graph: SchemaGraph = deepFreeze({
  nodes: [
    createNode('order', 'service'),
    createNode('billing', 'service'),
    createNode('pay', 'service'),
    createNode('orders', 'queue'),
    createNode('audit', 'queue'),
  ],
  edges: [
    createEdgeBetween('out', 'async', { from: 'order', to: 'orders' }),
    createEdgeBetween('in', 'async', { from: 'orders', to: 'billing' }),
    createEdgeBetween('pay', 'http', { from: 'pay', to: 'orders' }),
    createEdgeBetween('elsewhere', 'async', { from: 'order', to: 'audit' }),
    createEdgeBetween('plain', 'async', { from: 'order', to: 'billing' }),
    createEdgeBetween('web', 'http', { from: 'order', to: 'billing' }),
  ],
});

export type Doc = Draft<ContractsFile>;
type Op = (draft: Doc) => void;

export function docOf(edges: Record<string, unknown[]>): ContractsFile {
  return deepFreeze({ ...emptyContractsFile('sch_1'), edges });
}

/**
 * The patches must restore the source and give the result byte for byte; Immer puts the key of a removed edge back
 * at the end of `edges`, whose order the writer does not keep, so there the text is compared in file order.
 */
export function run(doc: ContractsFile, op: Op) {
  const [next, patches, inverse] = produceWithPatches(doc, op);
  const back = applyPatches(next, inverse);

  expect(toOrderedFileText(back)).toBe(toOrderedFileText(doc));

  if (Object.keys(next.edges).length >= Object.keys(doc.edges).length) {
    expect(JSON.stringify(back)).toBe(JSON.stringify(doc));
  }

  expect(JSON.stringify(applyPatches(doc, patches))).toBe(JSON.stringify(next));

  return next;
}

/** The error is a ModelError with the code, raised before the first write: in a recipe and on a plain object. */
export function expectRejected(doc: ContractsFile, code: ModelOpErrorCode, op: Op) {
  const before = JSON.stringify(doc);
  let caught: unknown;

  try {
    produceWithPatches(doc, op);
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(ModelError);
  expect((caught as ModelError).code).toBe(code);
  const plain = structuredClone(doc) as Doc;

  expect(() => op(plain)).toThrow(ModelError);
  expect(JSON.stringify(plain)).toBe(before);
  expect(JSON.stringify(doc)).toBe(before);
}

export function list(doc: ContractsFile, edgeId: string) {
  return doc.edges[edgeId] as Record<string, unknown>[];
}

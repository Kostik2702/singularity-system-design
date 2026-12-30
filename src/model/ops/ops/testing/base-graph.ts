import { produce } from 'immer';
import { expect } from 'vitest';
import type { ModelOpErrorCode } from '@/common/types/model/operation-error';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { abcSchema } from '@/model/fixtures';
import { ModelError } from '@/model/ops/index';

export function base(): SchemaFile {
  const schema = abcSchema();

  schema.extra = 'schema-extra';
  schema.nodes[0]!.futureNode = 1;
  schema.edges[0]!.futureEdge = true;

  return schema;
}

export type Op = (draft: SchemaFile) => void;

/** Runs the op on a plain object: it must throw ModelError with `code` and leave the object deep-equal to its copy. */
export function expectRejected(code: ModelOpErrorCode, op: Op, source: SchemaFile = base()) {
  const before = structuredClone(source);
  let caught: unknown;

  try {
    op(source);
  } catch (failure) {
    caught = failure;
  }

  expect(caught).toBeInstanceOf(ModelError);
  expect((caught as ModelError).code).toBe(code);
  expect(source).toEqual(before);
  // The same through Immer: the base is not touched either
  const snapshot = structuredClone(source);

  expect(() => produce(source, op)).toThrow(ModelError);
  expect(source).toEqual(snapshot);
}

export function run(op: Op): SchemaFile {
  return produce(base(), op);
}

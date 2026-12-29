import type { NodePatch } from '../../../common/types/model/operation-args';
import type { SchemaEdge, SchemaFile, SchemaNode } from '../../../common/types/model/schema/schema';
import { MODEL_OP_ERROR } from '../../../common/constants/model/model-op-error';
import { isReservedId } from '../../ids';
import { ModelError } from '../errors';

export function assertIdValid(id: string): void {
  if (id === '' || isReservedId(id)) {
    throw new ModelError(MODEL_OP_ERROR.invalidId, `Id "${id}" is not allowed`);
  }
}

export function assertFinitePosition(x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPosition,
      `Position (${x}, ${y}) must be finite numbers`,
    );
  }
}

export function assertIdFree(draft: SchemaFile, id: string): void {
  if (draft.nodes.some((node) => node.id === id) || draft.edges.some((edge) => edge.id === id)) {
    throw new ModelError(MODEL_OP_ERROR.duplicateId, `Id "${id}" is already taken`);
  }
}

export function trimmedName(name: string, what: string): string {
  const trimmed = name.trim();

  if (trimmed === '') {
    throw new ModelError(MODEL_OP_ERROR.emptyName, `The ${what} name must not be empty`);
  }

  return trimmed;
}

export function findNode(draft: SchemaFile, id: string): SchemaNode {
  const node = draft.nodes.find((candidate) => candidate.id === id);

  if (node === undefined) {
    throw new ModelError(MODEL_OP_ERROR.notFound, `Node "${id}" not found`);
  }

  return node;
}

export function findEdge(draft: SchemaFile, id: string): SchemaEdge {
  const edge = draft.edges.find((candidate) => candidate.id === id);

  if (edge === undefined) {
    throw new ModelError(MODEL_OP_ERROR.notFound, `Edge "${id}" not found`);
  }

  return edge;
}

/** Sets an optional text field; empty after trim means "no value", so the key is removed. */
export function setOptionalText(
  target: Pick<NodePatch, 'description' | 'name'>,
  key: 'description' | 'name',
  value: string,
) {
  const trimmed = value.trim();

  if (trimmed === '') {
    delete target[key];
  } else {
    target[key] = trimmed;
  }
}

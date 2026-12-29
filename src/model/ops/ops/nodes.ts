import type { AddNodeArgs, NodePatch, NodeMove } from '../../../common/types/model/operation-args';
import type { SchemaFile } from '../../../common/types/model/schema/schema';
import { MODEL_OP_ERROR } from '../../../common/constants/model/model-op-error';
import { nodePosition } from '../../layout';
import { getNodeType } from '../../registry';
import { ModelError } from '../errors';
import {
  assertFinitePosition,
  assertIdFree,
  assertIdValid,
  findNode,
  setOptionalText,
  trimmedName,
} from './checks';
import { removeEdges } from './edges';

/** Checks in order: invalid_id, invalid_position, duplicate_id, empty_name. */
export function addNode(draft: SchemaFile, args: AddNodeArgs): void {
  assertIdValid(args.id);
  assertFinitePosition(args.position.x, args.position.y);
  assertIdFree(draft, args.id);
  const name = trimmedName(args.name, 'node');

  draft.nodes.push({ id: args.id, type: args.type, name });
  draft.layout.nodes[args.id] = { x: args.position.x, y: args.position.y };
}

/**
 * Checks: not_found, then empty_name. Unknown keys of the node are kept. A new type that takes no edges
 * (a note) removes every edge of the node, with their layout entries, in this same operation.
 */
export function updateNode(draft: SchemaFile, id: string, patch: NodePatch): void {
  const node = findNode(draft, id);
  const name = patch.name === undefined ? undefined : trimmedName(patch.name, 'node');

  if (name !== undefined) {
    node.name = name;
  }

  if (patch.type !== undefined) {
    node.type = patch.type;

    if (!getNodeType(patch.type).takesEdges) {
      const attached = draft.edges.filter((edge) => edge.from.node === id || edge.to.node === id);

      // no edges: nothing is assigned, so Immer records no patch for the edge lists
      if (attached.length > 0) {
        removeEdges(
          draft,
          attached.map((edge) => edge.id),
        );
      }
    }
  }

  if (patch.description !== undefined) {
    setOptionalText(node, 'description', patch.description);
  }

  if (patch.props !== undefined) {
    node.props = patch.props;
  }
}

/**
 * All-or-nothing. Checks per move, in list order: not_found, then invalid_position; the first failing move
 * decides the error. A repeated id is allowed, the last position wins.
 */
export function moveNodes(draft: SchemaFile, moves: readonly NodeMove[]): void {
  // one pass over the nodes instead of a search per move
  const known = new Set(draft.nodes.map((node) => node.id));

  for (const move of moves) {
    if (!known.has(move.id)) {
      throw new ModelError(MODEL_OP_ERROR.notFound, `Node "${move.id}" not found`);
    }

    assertFinitePosition(move.x, move.y);
  }

  for (const move of moves) {
    const position = nodePosition(draft, move.id);

    if (position === undefined) {
      draft.layout.nodes[move.id] = { x: move.x, y: move.y };
    } else {
      position.x = move.x;
      position.y = move.y;
    }
  }
}

/**
 * All-or-nothing. Checks: not_found for any id. A repeated id is allowed and counts once.
 * Also removes the edges attached to the nodes and the layout entries of nodes and those edges.
 */
export function removeNodes(draft: SchemaFile, ids: readonly string[]): void {
  for (const id of ids) {
    findNode(draft, id);
  }

  const doomed = new Set(ids);
  const doomedEdges = new Set(
    draft.edges
      .filter((edge) => doomed.has(edge.from.node) || doomed.has(edge.to.node))
      .map((edge) => edge.id),
  );

  draft.nodes = draft.nodes.filter((node) => !doomed.has(node.id));
  draft.edges = draft.edges.filter((edge) => !doomedEdges.has(edge.id));

  for (const id of doomed) {
    if (Object.hasOwn(draft.layout.nodes, id)) {
      delete draft.layout.nodes[id];
    }
  }

  for (const id of doomedEdges) {
    if (Object.hasOwn(draft.layout.edges, id)) {
      delete draft.layout.edges[id];
    }
  }
}

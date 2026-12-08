import type { SchemaEdge, SchemaFile, SchemaNode } from '../schema/format';
import { ModelError } from './errors';

// Every operation is an Immer recipe body: `produce(schema, (d) => addNode(d, args))`.
// Contract: all checks run before the first write, so a thrown ModelError leaves the draft untouched.

export interface AddNodeArgs {
  id: string;
  type: string;
  name: string;
  position: { x: number; y: number };
}

/** Absent key = leave as is. `description: ''` (after trim) removes the description. `props` replaces the whole object. */
export interface NodePatch {
  name?: string;
  description?: string;
  type?: string;
  props?: Record<string, unknown>;
}

export interface NodeMove {
  id: string;
  x: number;
  y: number;
}

export interface AddEdgeArgs {
  id: string;
  type: string;
  from: string;
  to: string;
}

/** `name` / `description` empty after trim remove the key. `props` replaces the whole object. */
export interface EdgePatch {
  type?: string;
  name?: string;
  description?: string;
  props?: Record<string, unknown>;
}

// Same ids the file parser reserves ("__proto__": a layout key under it is silently dropped on load;
// "constructor"/"prototype": Immer's applyPatches refuses patch paths through them, so undo would fail).
const RESERVED_IDS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** Layout maps are plain objects: an id like "constructor" must not resolve to an inherited member. */
function ownEntry<T>(map: Record<string, T>, id: string): T | undefined {
  return Object.hasOwn(map, id) ? map[id] : undefined;
}

function assertIdValid(id: string): void {
  if (id === '' || RESERVED_IDS.has(id)) {
    throw new ModelError('invalid_id', `Id "${id}" is not allowed`);
  }
}

function assertFinitePosition(x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new ModelError('invalid_position', `Position (${x}, ${y}) must be finite numbers`);
  }
}

function assertIdFree(draft: SchemaFile, id: string): void {
  if (draft.nodes.some((n) => n.id === id) || draft.edges.some((e) => e.id === id)) {
    throw new ModelError('duplicate_id', `Id "${id}" is already taken`);
  }
}

function trimmedName(name: string, what: string): string {
  const trimmed = name.trim();
  if (trimmed === '') throw new ModelError('empty_name', `The ${what} name must not be empty`);
  return trimmed;
}

function findNode(draft: SchemaFile, id: string): SchemaNode {
  const node = draft.nodes.find((n) => n.id === id);
  if (node === undefined) throw new ModelError('not_found', `Node "${id}" not found`);
  return node;
}

function findEdge(draft: SchemaFile, id: string): SchemaEdge {
  const edge = draft.edges.find((e) => e.id === id);
  if (edge === undefined) throw new ModelError('not_found', `Edge "${id}" not found`);
  return edge;
}

/** Sets an optional text field; empty after trim means "no value", so the key is removed. */
function setOptionalText(
  target: { description?: string; name?: string },
  key: 'description' | 'name',
  value: string,
) {
  const trimmed = value.trim();
  if (trimmed === '') delete target[key];
  else target[key] = trimmed;
}

/** Checks in order: invalid_id, invalid_position, duplicate_id, empty_name. */
export function addNode(draft: SchemaFile, args: AddNodeArgs): void {
  assertIdValid(args.id);
  assertFinitePosition(args.position.x, args.position.y);
  assertIdFree(draft, args.id);
  const name = trimmedName(args.name, 'node');
  draft.nodes.push({ id: args.id, type: args.type, name });
  draft.layout.nodes[args.id] = { x: args.position.x, y: args.position.y };
}

/** Checks: not_found, then empty_name. Unknown keys of the node are kept. */
export function updateNode(draft: SchemaFile, id: string, patch: NodePatch): void {
  const node = findNode(draft, id);
  const name = patch.name === undefined ? undefined : trimmedName(patch.name, 'node');

  if (name !== undefined) node.name = name;
  if (patch.type !== undefined) node.type = patch.type;
  if (patch.description !== undefined) setOptionalText(node, 'description', patch.description);
  if (patch.props !== undefined) node.props = patch.props;
}

/**
 * All-or-nothing. Checks per move, in list order: not_found, then invalid_position; the first failing move
 * decides the error. A repeated id is allowed, the last position wins.
 */
export function moveNodes(draft: SchemaFile, moves: readonly NodeMove[]): void {
  // one pass over the nodes instead of a search per move
  const known = new Set(draft.nodes.map((n) => n.id));
  for (const m of moves) {
    if (!known.has(m.id)) throw new ModelError('not_found', `Node "${m.id}" not found`);
    assertFinitePosition(m.x, m.y);
  }
  for (const m of moves) {
    const position = ownEntry(draft.layout.nodes, m.id);
    if (position === undefined) draft.layout.nodes[m.id] = { x: m.x, y: m.y };
    else {
      position.x = m.x;
      position.y = m.y;
    }
  }
}

/**
 * All-or-nothing. Checks in order: not_found (edge), then invalid_position for the first bad point in list order
 * (x or y missing, not a number, NaN or infinite). Points are absolute canvas coordinates and are copied.
 * A non-empty list replaces `waypoints` and keeps unknown keys of the layout entry. An empty list means
 * automatic routing: an existing entry is kept (addEdge writes `{ waypoints: [] }`) with its unknown keys
 * and gets `waypoints: []`; with no entry and an empty list nothing is created.
 */
export function setEdgeWaypoints(
  draft: SchemaFile,
  edgeId: string,
  waypoints: readonly { x: number; y: number }[],
): void {
  findEdge(draft, edgeId);
  for (const p of waypoints) {
    if (typeof p?.x !== 'number' || typeof p.y !== 'number') {
      throw new ModelError(
        'invalid_position',
        `Waypoint (${p?.x}, ${p?.y}) must be finite numbers`,
      );
    }
    assertFinitePosition(p.x, p.y);
  }

  const entry = ownEntry(draft.layout.edges, edgeId);
  if (waypoints.length === 0) {
    if (entry === undefined) return;
    entry.waypoints = [];
    return;
  }
  const copy = waypoints.map((p) => ({ x: p.x, y: p.y }));
  if (entry === undefined) draft.layout.edges[edgeId] = { waypoints: copy };
  else entry.waypoints = copy;
}

/**
 * All-or-nothing. Checks: not_found for any id. A repeated id is allowed and counts once.
 * Also removes the edges attached to the nodes and the layout entries of nodes and those edges.
 */
export function removeNodes(draft: SchemaFile, ids: readonly string[]): void {
  for (const id of ids) findNode(draft, id);
  const doomed = new Set(ids);
  const doomedEdges = new Set(
    draft.edges.filter((e) => doomed.has(e.from.node) || doomed.has(e.to.node)).map((e) => e.id),
  );

  draft.nodes = draft.nodes.filter((n) => !doomed.has(n.id));
  draft.edges = draft.edges.filter((e) => !doomedEdges.has(e.id));
  for (const id of doomed) if (Object.hasOwn(draft.layout.nodes, id)) delete draft.layout.nodes[id];
  for (const id of doomedEdges) {
    if (Object.hasOwn(draft.layout.edges, id)) delete draft.layout.edges[id];
  }
}

/**
 * Checks in order: invalid_id, duplicate_id, unknown_node (from, then to). Parallel edges are allowed,
 * and so is an edge from a node to itself (decision of 2026-12-06).
 */
export function addEdge(draft: SchemaFile, args: AddEdgeArgs): void {
  assertIdValid(args.id);
  assertIdFree(draft, args.id);
  for (const end of [args.from, args.to]) {
    if (!draft.nodes.some((n) => n.id === end)) {
      throw new ModelError('unknown_node', `Edge "${args.id}" points to unknown node "${end}"`);
    }
  }
  draft.edges.push({
    id: args.id,
    type: args.type,
    from: { node: args.from },
    to: { node: args.to },
  });
  draft.layout.edges[args.id] = { waypoints: [] };
}

/** Checks: not_found. Unknown keys of the edge are kept; the ends cannot be changed. */
export function updateEdge(draft: SchemaFile, id: string, patch: EdgePatch): void {
  const edge = findEdge(draft, id);

  if (patch.type !== undefined) edge.type = patch.type;
  if (patch.name !== undefined) setOptionalText(edge, 'name', patch.name);
  if (patch.description !== undefined) setOptionalText(edge, 'description', patch.description);
  if (patch.props !== undefined) edge.props = patch.props;
}

/** All-or-nothing. Checks: not_found for any id. A repeated id is allowed and counts once. */
export function removeEdges(draft: SchemaFile, ids: readonly string[]): void {
  for (const id of ids) findEdge(draft, id);
  const doomed = new Set(ids);

  draft.edges = draft.edges.filter((e) => !doomed.has(e.id));
  for (const id of doomed) if (Object.hasOwn(draft.layout.edges, id)) delete draft.layout.edges[id];
}

/** Checks: empty_name. */
export function renameSchema(draft: SchemaFile, name: string): void {
  draft.name = trimmedName(name, 'schema');
}

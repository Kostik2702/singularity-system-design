import type { NodeChange } from '@xyflow/react';
import type { DispatchResult, EditorCommand, EditorSelection } from '../editor';
import type { SchemaFile } from '../model';
import type { ModelError } from '../model/ops';
import { getNodeType, isNodeTypeKey } from '../model/registry';
import { layoutPosition, type Point } from './flow-nodes';
import { snapToGrid } from './metrics';

/** Drag-and-drop data type of the palette; the value is a node type key. */
export const NODE_TYPE_MIME = 'application/x-ssd-node-type';

/**
 * Everything below takes its collaborators as arguments, so the logic runs without a layout
 * engine (jsdom has none) and without React Flow.
 */
export interface CommandDeps {
  dispatch: (command: EditorCommand) => DispatchResult;
  /** The canvas shows the editor state, so a rejected command needs no rollback: it only has to be reported. */
  onRejected: (error: ModelError) => void;
}

function run(deps: CommandDeps, command: EditorCommand): void {
  const result = deps.dispatch(command);
  if (!result.ok) deps.onRejected(result.error);
}

/** Applies select / deselect changes to the selected node ids; returns `current` itself when nothing changed. */
export function applySelectionChanges(
  current: readonly string[],
  changes: readonly NodeChange[],
): readonly string[] {
  const next = new Set(current);
  for (const change of changes) {
    if (change.type !== 'select') continue;
    if (change.selected) next.add(change.id);
    else next.delete(change.id);
  }
  const same = next.size === current.length && current.every((id) => next.has(id));
  return same ? current : [...next];
}

export interface NodeChangeDeps extends CommandDeps {
  getSchema: () => SchemaFile;
  getSelection: () => EditorSelection;
  select: (selection: EditorSelection) => void;
  /** Positions of the nodes being dragged; they live in the canvas until the drag ends. */
  setDragged: (
    update: (previous: ReadonlyMap<string, Point>) => ReadonlyMap<string, Point>,
  ) => void;
}

/**
 * React Flow reports a drag as a stream of position changes with `dragging: true`, then one batch
 * with `dragging: false` that holds the final position of every dragged node. The stream stays in
 * the canvas; the final batch becomes exactly one `moveNodes` (none when nothing moved).
 */
export function handleNodeChanges(changes: readonly NodeChange[], deps: NodeChangeDeps): void {
  const selection = deps.getSelection();
  const nodes = applySelectionChanges(selection.nodes, changes);
  if (nodes !== selection.nodes) deps.select({ nodes: [...nodes], edges: [...selection.edges] });

  const streaming = new Map<string, Point>();
  const settled = new Map<string, Point>();
  for (const change of changes) {
    if (change.type !== 'position' || change.position === undefined) continue;
    (change.dragging === true ? streaming : settled).set(change.id, change.position);
  }

  if (streaming.size > 0) {
    deps.setDragged((previous) => new Map([...previous, ...streaming]));
  }
  if (settled.size === 0) return;

  const schema = deps.getSchema();
  const moves = [...settled]
    .filter(([id]) => schema.nodes.some((node) => node.id === id))
    .filter(([id, { x, y }]) => {
      const from = layoutPosition(schema, id);
      return from.x !== x || from.y !== y;
    })
    .map(([id, { x, y }]) => ({ id, x, y }));
  if (moves.length > 0) run(deps, { type: 'moveNodes', moves });
  deps.setDragged((previous) => {
    const next = new Map(previous);
    for (const id of settled.keys()) next.delete(id);
    return next;
  });
}

/** The part of a drag event the drop logic reads; React's DragEvent fits it. */
export interface DragEventLike {
  dataTransfer: Pick<DataTransfer, 'getData' | 'types'> | null;
  clientX: number;
  clientY: number;
  preventDefault: () => void;
}

/** True while a palette drag is over the canvas; other drags are not accepted. */
export function acceptsNodeDrag(event: Pick<DragEventLike, 'dataTransfer'>): boolean {
  return event.dataTransfer?.types.includes(NODE_TYPE_MIME) ?? false;
}

export interface DropDeps extends CommandDeps {
  /** Screen (client) coordinates -> canvas coordinates, accounting for pan and zoom. */
  toFlowPosition: (screen: Point) => Point;
  newId: () => string;
}

/** A palette drop creates one node at the drop point (canvas coordinates, snapped to the grid). */
export function handleDrop(event: DragEventLike, deps: DropDeps): void {
  event.preventDefault();
  const key = event.dataTransfer?.getData(NODE_TYPE_MIME) ?? '';
  if (!isNodeTypeKey(key)) return;
  const point = deps.toFlowPosition({ x: event.clientX, y: event.clientY });
  run(deps, {
    type: 'addNode',
    args: {
      id: deps.newId(),
      type: key,
      name: getNodeType(key).label,
      position: { x: snapToGrid(point.x), y: snapToGrid(point.y) },
    },
  });
}

export interface DeleteTarget {
  nodes: readonly string[];
  edges: readonly string[];
}

/**
 * Delete / Backspace: the selected nodes go in one `removeNodes` (it also removes their edges in the model).
 * Selected edges are not handled yet: `target.edges` is where the edge ticket adds its command.
 */
export function handleDelete(target: DeleteTarget, deps: CommandDeps): void {
  if (target.nodes.length > 0) run(deps, { type: 'removeNodes', ids: [...target.nodes] });
}

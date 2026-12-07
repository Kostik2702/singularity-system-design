import type { EdgeChange, NodeChange } from '@xyflow/react';
import type { EditorCommand, EditorSelection, EditorState } from '../editor';
import type { SchemaFile } from '../model';
import type { ModelError } from '../model/ops';
import { getNodeType, isNodeTypeKey } from '../model/registry';
import { layoutPosition, nodeHeight, takesEdges, type Point } from './flow-nodes';
import { NODE_WIDTH, snapToGrid } from './metrics';

/** Drag-and-drop data type of the palette; the value is a node type key. */
export const NODE_TYPE_MIME = 'application/x-ssd-node-type';

/**
 * Everything below takes its collaborators as arguments, so the logic runs without a layout
 * engine (jsdom has none) and without React Flow.
 */
export interface CommandDeps {
  dispatch: EditorState['dispatch'];
  /** The canvas shows the editor state, so a rejected command needs no rollback: it only has to be reported. */
  onRejected: (error: ModelError) => void;
}

/** Sends the command; false when the editor rejected it (and `onRejected` has been told). */
function run(deps: CommandDeps, command: EditorCommand, options?: { keyboard?: boolean }): boolean {
  const result = options === undefined ? deps.dispatch(command) : deps.dispatch(command, options);
  if (!result.ok) deps.onRejected(result.error);
  return result.ok;
}

/** Applies select / deselect changes to the selected ids (of nodes or of edges); returns `current` itself when nothing changed. */
export function applySelectionChanges(
  current: readonly string[],
  changes: readonly (NodeChange | EdgeChange)[],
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

export interface SelectionDeps {
  /** Must return the selection as it is now: a click reports its node and edge changes one after the other. */
  getSelection: () => EditorSelection;
  select: (selection: EditorSelection) => void;
}

export interface NodeChangeDeps extends CommandDeps, SelectionDeps {
  getSchema: () => SchemaFile;
  /** Positions of the nodes being dragged; they live in the canvas until the drag ends. */
  getDragged: () => ReadonlyMap<string, Point>;
  setDragged: (
    update: (previous: ReadonlyMap<string, Point>) => ReadonlyMap<string, Point>,
  ) => void;
}

/**
 * React Flow reports a drag as a stream of position changes with `dragging: true`, then one batch
 * with `dragging: false` that holds the final position of every dragged node. The stream stays in
 * the canvas; the final batch becomes exactly one `moveNodes` (none when nothing moved).
 *
 * An arrow key sends no stream: React Flow reports the new position at once as a batch with
 * `dragging: false` (`updateNodePositions(nodeUpdates)` in `useMoveSelectedNodes`). The end of a
 * mouse drag is the same kind of batch, so the two differ only in whether the stream came before:
 * a settled batch whose nodes were not being dragged is a key press, and its `moveNodes` is marked
 * `keyboard` so that a held key makes one history entry.
 */
export function handleNodeChanges(changes: readonly NodeChange[], deps: NodeChangeDeps): void {
  const selection = deps.getSelection();
  const nodes = applySelectionChanges(selection.nodes, changes);
  if (nodes !== selection.nodes) deps.select({ nodes: [...nodes], edges: [...selection.edges] });

  const wasDragged = deps.getDragged();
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
  if (moves.length > 0) {
    const keyboard = [...settled.keys()].every((id) => !wasDragged.has(id));
    run(deps, { type: 'moveNodes', moves }, keyboard ? { keyboard } : undefined);
  }
  deps.setDragged((previous) => {
    const next = new Map(previous);
    for (const id of settled.keys()) next.delete(id);
    return next;
  });
}

/**
 * Select / deselect of edges goes into the editor selection, the nodes stay as they are. A plain
 * click on an edge deselects the nodes in the same event, and a plain click on a node deselects the
 * edges: React Flow reports each half separately, `handleNodeChanges` and this one write their own.
 */
export function handleEdgeChanges(changes: readonly EdgeChange[], deps: SelectionDeps): void {
  const selection = deps.getSelection();
  const edges = applySelectionChanges(selection.edges, changes);
  if (edges !== selection.edges) deps.select({ nodes: [...selection.nodes], edges: [...edges] });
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

/** A palette drop creates one node centred on the drop point (canvas coordinates); its corner is snapped to the grid. */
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
      position: {
        x: snapToGrid(point.x - NODE_WIDTH / 2),
        y: snapToGrid(point.y - nodeHeight(key) / 2),
      },
    },
  });
}

/** Type of an edge the sheet creates; the type is changed later, in the properties panel. */
export const NEW_EDGE_TYPE = 'generic';

/** What React Flow gives of a finished connection; the sides it was dragged between are not stored. */
export interface ConnectionLike {
  source: string;
  target: string;
}

/** An edge needs two nodes of the schema (the same one twice is fine), and neither of them may be a note. */
export function canConnect(schema: SchemaFile, connection: ConnectionLike): boolean {
  return [connection.source, connection.target].every((id) => {
    const node = schema.nodes.find((n) => n.id === id);
    return node !== undefined && takesEdges(node.type);
  });
}

export interface ConnectDeps extends CommandDeps {
  getSchema: () => SchemaFile;
  newId: () => string;
}

/** A connection dragged between two points of the nodes (of one node too) is one `addEdge` of the generic type; one that cannot be an edge sends nothing. */
export function handleConnect(connection: ConnectionLike, deps: ConnectDeps): void {
  if (!canConnect(deps.getSchema(), connection)) return;
  run(deps, {
    type: 'addEdge',
    args: {
      id: deps.newId(),
      type: NEW_EDGE_TYPE,
      from: connection.source,
      to: connection.target,
    },
  });
}

/** Where a connection drag ended, as far as the sheet needs it. */
export interface ConnectionEnd {
  /** The node the drag started at; null when React Flow reports no connection. */
  from: string | null;
  /** The drag ended on a connection point or inside its pull radius: `onConnect` has handled it (or refused it). */
  onHandle: boolean;
  /** The node under the pointer, null over the empty sheet. */
  over: string | null;
}

/**
 * A drag released over the body of a node, away from every connection point, joins the two nodes
 * like a drop on a point does. A drop on a point is left to `onConnect`, so one drag is never two
 * edges; the node itself does not take its own body, and what `canConnect` refuses stays refused.
 */
export function handleConnectionEnd(end: ConnectionEnd, deps: ConnectDeps): void {
  if (end.onHandle || end.from === null || end.over === null || end.over === end.from) return;
  handleConnect({ source: end.from, target: end.over }, deps);
}

export interface DeleteTarget {
  nodes: readonly string[];
  edges: readonly string[];
}

export interface DeleteDeps extends CommandDeps {
  getSchema: () => SchemaFile;
}

/**
 * Delete / Backspace. React Flow also lists the edges of the nodes it is about to remove; those
 * go with the nodes in the model, so only the other selected edges get their own `removeEdges`
 * (ids the schema does not have are skipped), and it runs first. The editor has no command that
 * removes nodes and edges together, so a mix of both takes two undo steps: the first brings back
 * the nodes (with their edges), the second the edges that were selected on their own.
 * The first rejected command stops the rest.
 */
export function handleDelete(target: DeleteTarget, deps: DeleteDeps): void {
  const doomed = new Set(target.nodes);
  const schema = deps.getSchema();
  const own = new Set(
    schema.edges
      .filter((edge) => !doomed.has(edge.from.node) && !doomed.has(edge.to.node))
      .map((edge) => edge.id),
  );
  const edges = target.edges.filter((id) => own.has(id));
  if (edges.length > 0 && !run(deps, { type: 'removeEdges', ids: edges })) return;
  if (target.nodes.length > 0) run(deps, { type: 'removeNodes', ids: [...target.nodes] });
}

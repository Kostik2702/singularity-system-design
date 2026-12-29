import type { NodeChange } from '@xyflow/react';
import { SCHEMA_COMMAND } from '../common/constants/editor/schema-command';
import { createCommandRunner } from '../editor';
import type { SchemaFile } from '../model';
import type { CommandDeps } from './command-deps';
import { layoutPosition, type Point } from './geometry';
import { applySelectionChanges, type SelectionDeps } from './selection-changes';
import { limitedMoves } from './sheet-limit';

export interface NodeChangeDeps extends CommandDeps, SelectionDeps {
  getSchema: () => SchemaFile;
  /** Positions of the nodes being dragged; they live in the canvas until the drag ends. */
  getDragged: () => ReadonlyMap<string, Point>;
  setDragged: (
    update: (previous: ReadonlyMap<string, Point>) => ReadonlyMap<string, Point>,
  ) => void;
  /**
   * Hands these nodes to React Flow anew. For a key press it keeps the place it reported, and a node
   * the sheet puts elsewhere would be moved on from there at the next press.
   */
  resync?: (ids: readonly string[]) => void;
}

/**
 * The reported places brought inside the sheet's limit, each counted from the place in the layout, which
 * is where the move began. A node reported where it began has not been moved, unless `wasMoved` says so.
 */
function limited(
  schema: SchemaFile,
  reported: ReadonlyMap<string, Point>,
  wasMoved: (id: string) => boolean,
): Map<string, Point> {
  const places = new Map(reported);
  const moved = [...reported]
    .map(([id, to]) => ({ id, to, from: layoutPosition(schema, id) }))
    .filter(({ id, from, to }) => from.x !== to.x || from.y !== to.y || wasMoved(id));

  limitedMoves(moved).forEach((place, i) => places.set(moved[i]!.id, place));

  return places;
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

  if (nodes !== selection.nodes) {
    deps.select({ nodes: [...nodes], edges: [...selection.edges] });
  }

  const wasDragged = deps.getDragged();
  const streaming = new Map<string, Point>();
  const reported = new Map<string, Point>();

  for (const change of changes) {
    if (change.type !== 'position' || change.position === undefined) {
      continue;
    }

    (change.dragging === true ? streaming : reported).set(change.id, change.position);
  }

  if (streaming.size > 0) {
    const shown = limited(deps.getSchema(), streaming, () => true);

    deps.setDragged((previous) => new Map([...previous, ...shown]));
  }

  if (reported.size === 0) {
    return;
  }

  const schema = deps.getSchema();
  const known = new Set(schema.nodes.map((node) => node.id));
  const settled = limited(schema, reported, (id) => wasDragged.has(id));
  const moves = [...settled]
    .filter(([id]) => known.has(id))
    .filter(([id, { x, y }]) => {
      const from = layoutPosition(schema, id);

      return from.x !== x || from.y !== y;
    })
    .map(([id, { x, y }]) => ({ id, x, y }));

  if (moves.length > 0) {
    const keyboard = [...settled.keys()].every((id) => !wasDragged.has(id));

    createCommandRunner(deps.dispatch, deps.onRejected)(
      { type: SCHEMA_COMMAND.moveNodes, moves },
      keyboard ? { keyboard } : undefined,
    );
  }

  deps.setDragged((previous) => {
    const next = new Map(previous);

    for (const id of settled.keys()) {
      next.delete(id);
    }

    return next;
  });
  const held = [...reported]
    .filter(([id, { x, y }]) => settled.get(id)!.x !== x || settled.get(id)!.y !== y)
    .map(([id]) => id);

  if (held.length > 0) {
    deps.resync?.(held);
  }
}

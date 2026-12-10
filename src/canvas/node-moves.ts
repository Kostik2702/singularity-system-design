import type { NodeChange } from '@xyflow/react';
import { createCommandRunner } from '../editor';
import type { SchemaFile } from '../model';
import type { CommandDeps } from './command-deps';
import { layoutPosition, type Point } from './geometry';
import { applySelectionChanges, type SelectionDeps } from './selection-changes';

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
  const known = new Set(schema.nodes.map((node) => node.id));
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
      { type: 'moveNodes', moves },
      keyboard ? { keyboard } : undefined,
    );
  }
  deps.setDragged((previous) => {
    const next = new Map(previous);
    for (const id of settled.keys()) next.delete(id);
    return next;
  });
}

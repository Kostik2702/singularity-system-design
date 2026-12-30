import type { NodeChange } from '@xyflow/react';
import { SCHEMA_COMMAND } from '@/common/constants/editor/schema-command';
import type { CommandDeps } from '@/common/types/canvas/command-deps';
import type { NodeChangeDeps, PositionReports } from '@/common/types/canvas/node/node-moves';
import type { Point } from '@/common/types/canvas/point';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { NodeMove } from '@/common/types/model/operation-args';
import { createCommandRunner } from '@/editor';
import { layoutPosition } from '@/canvas/geometry';
import { applySelectionChanges } from '@/canvas/selection-changes';
import { limitedMoves } from '@/canvas/sheet-limit';

/** Each place is counted from the layout, where the move began: a node reported there has not moved. */
function limited(
  schema: SchemaFile,
  reported: ReadonlyMap<string, Point>,
  hasMoved: (id: string) => boolean,
): Map<string, Point> {
  const places = new Map(reported);
  const moved = [...reported]
    .map(([id, to]) => ({ id, to, from: layoutPosition(schema, id) }))
    .filter(({ id, from, to }) => isElsewhere(from, to) || hasMoved(id));
  const clamped = limitedMoves(moved);

  moved.forEach(({ id }, i) => {
    const place = clamped[i];

    if (place !== undefined) {
      places.set(id, place);
    }
  });

  return places;
}

/** A missing place is elsewhere too. */
function isElsewhere(place: Point | undefined, from: Point): boolean {
  return place?.x !== from.x || place.y !== from.y;
}

/**
 * A drag is a stream of `dragging: true` changes, then one final batch: one `moveNodes`. An arrow key sends
 * that batch with no stream before it; it is marked `isFromKeyboard`, so a held key makes one history entry.
 */
export function handleNodeChanges(changes: readonly NodeChange[], deps: NodeChangeDeps): void {
  applyToSelection(changes, deps);

  // Read before the stream of this batch is written: it tells what was dragged until now
  const wasDragged = deps.getDragged();
  const { streaming, reported } = positionsOf(changes);

  if (streaming.size > 0) {
    showDragged(streaming, deps);
  }

  if (reported.size > 0) {
    settleMoves(reported, wasDragged, deps);
  }
}

function applyToSelection(changes: readonly NodeChange[], deps: NodeChangeDeps): void {
  const selection = deps.getSelection();
  const nodes = applySelectionChanges(selection.nodes, changes);

  if (nodes !== selection.nodes) {
    deps.select({ nodes: [...nodes], edges: [...selection.edges] });
  }
}

function positionsOf(changes: readonly NodeChange[]): PositionReports {
  const streaming = new Map<string, Point>();
  const reported = new Map<string, Point>();

  for (const change of changes) {
    if (change.type !== 'position' || change.position === undefined) {
      continue;
    }

    (change.dragging === true ? streaming : reported).set(change.id, change.position);
  }

  return { streaming, reported };
}

function showDragged(streaming: ReadonlyMap<string, Point>, deps: NodeChangeDeps): void {
  const shown = limited(deps.getSchema(), streaming, () => true);

  deps.setDragged((previous) => new Map([...previous, ...shown]));
}

function settleMoves(
  reported: ReadonlyMap<string, Point>,
  wasDragged: ReadonlyMap<string, Point>,
  deps: NodeChangeDeps,
): void {
  const schema = deps.getSchema();
  const settled = limited(schema, reported, (id) => wasDragged.has(id));
  const moves = movesOf(schema, settled);

  if (moves.length > 0) {
    const isKeyPress = [...settled.keys()].every((id) => !wasDragged.has(id));

    sendMoves(moves, isKeyPress, deps);
  }

  deps.setDragged((previous) => {
    const next = new Map(previous);

    for (const id of settled.keys()) {
      next.delete(id);
    }

    return next;
  });

  const held = [...reported]
    .filter(([id, asked]) => isElsewhere(settled.get(id), asked))
    .map(([id]) => id);

  if (held.length > 0) {
    deps.resync?.(held);
  }
}

function movesOf(schema: SchemaFile, settled: ReadonlyMap<string, Point>): NodeMove[] {
  const known = new Set(schema.nodes.map((node) => node.id));

  return [...settled]
    .filter(([id]) => known.has(id))
    .filter(([id, place]) => isElsewhere(layoutPosition(schema, id), place))
    .map(([id, { x, y }]) => ({ id, x, y }));
}

function sendMoves(moves: NodeMove[], isKeyPress: boolean, deps: CommandDeps): void {
  const runCommand = createCommandRunner(deps.dispatch, deps.onRejected);

  runCommand(
    { type: SCHEMA_COMMAND.moveNodes, moves },
    isKeyPress ? { isFromKeyboard: true } : undefined,
  );
}

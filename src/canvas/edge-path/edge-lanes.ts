import type {
  EdgeLaneInput,
  EdgeLane,
  SubscribeToChanges,
  EdgesSource,
} from '@/common/types/canvas/edge-path/edge-lanes';

export { LANE_LABEL_PITCH, lanePath, laneShift, offsetPolyline } from './edge-lanes-path';

/** An edge with bends keeps its own line; a loop has no other node to run beside. */
function isAutomatic(edge: EdgeLaneInput): boolean {
  return (
    edge.source !== edge.target &&
    !(Array.isArray(edge.data?.waypoints) && edge.data.waypoints.length > 0)
  );
}

function before(left: string, right: string) {
  if (left < right) {
    return -1;
  }

  return left > right ? 1 : 0;
}

let seenEdges: readonly EdgeLaneInput[] | null = null;
let seenLanes: ReadonlyMap<string, EdgeLane> = new Map();
let seenMembers: ReadonlyMap<string, readonly string[]> = new Map();

/** The kept sheet is gone, and the next one builds its own lanes. */
export function releaseLaneCache(): void {
  seenEdges = null;
  seenLanes = new Map();
  seenMembers = new Map();
}

/** 0 once the cache is released. */
export function laneCacheSize(): number {
  return (seenEdges?.length ?? 0) + seenLanes.size + seenMembers.size;
}

/**
 * The answer is kept and an unchanged lane stays the same object, so that edges outside a changed pair are
 * not drawn again. The lanes follow the ids, not the order of the list.
 */
export function laneAssignments(edges: readonly EdgeLaneInput[]): ReadonlyMap<string, EdgeLane> {
  if (edges === seenEdges) {
    return seenLanes;
  }

  const previous = seenEdges;

  seenEdges = edges;

  if (
    previous !== null &&
    previous.length === edges.length &&
    edges.every((edge, i) => isSameForLanes(edge, previous[i]!))
  ) {
    return seenLanes;
  }

  const lanes = new Map<string, EdgeLane>();
  const members = new Map<string, readonly string[]>();

  for (const group of groupByPair(edges).values()) {
    if (group.length >= 2) {
      assignGroup(group, lanes, members);
    }
  }

  seenLanes = lanes;
  seenMembers = members;

  return lanes;
}

/** The edges of the sheet are never changed in place. */
function isSameForLanes(one: EdgeLaneInput, other: EdgeLaneInput): boolean {
  if (one === other) {
    return true;
  }

  const isSameEdge =
    one.id === other.id && one.source === other.source && one.target === other.target;

  return isSameEdge && isAutomatic(one) === isAutomatic(other);
}

function groupByPair(edges: readonly EdgeLaneInput[]): Map<string, EdgeLaneInput[]> {
  const pairs = new Map<string, EdgeLaneInput[]>();

  for (const edge of edges) {
    if (!isAutomatic(edge)) {
      continue;
    }

    const [low, high] =
      edge.source < edge.target ? [edge.source, edge.target] : [edge.target, edge.source];
    const pair = `${low}\u0000${high}`;
    const group = pairs.get(pair);

    if (group === undefined) {
      pairs.set(pair, [edge]);
    } else {
      group.push(edge);
    }
  }

  return pairs;
}

function assignGroup(
  group: EdgeLaneInput[],
  lanes: Map<string, EdgeLane>,
  members: Map<string, readonly string[]>,
): void {
  group.sort((left, right) => before(left.id, right.id));
  const ids = group.map((edge) => edge.id);
  const keptIds = seenMembers.get(ids[0]!);
  const hasSameIds =
    keptIds !== undefined &&
    keptIds.length === ids.length &&
    keptIds.every((id, index) => id === ids[index]);

  group.forEach((edge, index) => {
    members.set(edge.id, hasSameIds ? keptIds : ids);
    const lane: EdgeLane = { index, count: group.length, isReversed: edge.source > edge.target };

    lanes.set(edge.id, keptOrNew(edge.id, lane));
  });
}

/** The same object keeps the edge from being drawn again. */
function keptOrNew(id: string, lane: EdgeLane): EdgeLane {
  const kept = seenLanes.get(id);
  const isUnchanged =
    kept?.index === lane.index && kept.count === lane.count && kept.isReversed === lane.isReversed;

  return isUnchanged ? kept : lane;
}

/** Call it after `laneAssignments` for the same edges; an unchanged group keeps the same list. */
export function laneMembers(id: string): readonly string[] | undefined {
  return seenMembers.get(id);
}

// One watch per sheet: the sheet of the picture is drawn beside the one being edited, with the same ids
const watches = new WeakMap<object, SubscribeToChanges>();

/**
 * A drag changes the edges at every move. An edge subscribed to their store would be asked each time, 700
 * times over; here one watch asks once and tells the readers only when the lanes change.
 */
export function laneWatch(source: EdgesSource): SubscribeToChanges {
  let kept = watches.get(source);

  if (kept !== undefined) {
    return kept;
  }

  const listeners = new Set<() => void>();
  let stop: (() => void) | null = null;
  let seen: ReadonlyMap<string, EdgeLane> | null = null;

  kept = (listener) => {
    if (listeners.size === 0) {
      seen = laneAssignments(source.getState().edges);

      stop = source.subscribe((state) => {
        const next = laneAssignments(state.edges);

        if (next === seen) {
          return;
        }

        seen = next;

        for (const each of [...listeners]) {
          each();
        }
      });
    }

    listeners.add(listener);

    return () => {
      listeners.delete(listener);

      if (listeners.size === 0) {
        stop?.();
        stop = null;
      }
    };
  };

  watches.set(source, kept);

  return kept;
}

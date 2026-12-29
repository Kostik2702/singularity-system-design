import type {
  EdgeLaneInput,
  EdgeLane,
  SubscribeToChanges,
  EdgesSource,
} from '@/common/types/canvas/edge-lanes';

export { LANE_LABEL_PITCH, lanePath, laneShift, offsetPolyline } from './edge-lanes-path';

/** An edge the user has put bends in keeps its own line; a loop has no other node to run beside. */
function isAutomatic(edge: EdgeLaneInput): boolean {
  return (
    edge.source !== edge.target &&
    !(Array.isArray(edge.data?.waypoints) && edge.data.waypoints.length > 0)
  );
}

function before(a: string, b: string) {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
}

let seenEdges: readonly EdgeLaneInput[] | null = null;
let seenLanes: ReadonlyMap<string, EdgeLane> = new Map();
let seenMembers: ReadonlyMap<string, readonly string[]> = new Map();

/** Lets go of what the lanes kept: the sheet that built it is gone, and the next one builds its own. */
export function releaseLaneCache(): void {
  seenEdges = null;
  seenLanes = new Map();
  seenMembers = new Map();
}

/** How many edges the kept lanes and groups hold; 0 once the cache is released. */
export function laneCacheSize(): number {
  return (seenEdges?.length ?? 0) + seenLanes.size + seenMembers.size;
}

/**
 * The lane of every edge that has company: the automatic edges between one pair of nodes (the pair is
 * not ordered), two or more of them. A single automatic edge has no lane and is drawn as it always was.
 * The lanes follow the ids, so they do not depend on the order of the list. The answer is kept: the same
 * list, or one that holds the same ids, ends and bends, gives the same map without a second look, and a
 * lane that did not change stays the same object, so that an edge outside a changed pair is not drawn
 * again.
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

/** Whether two edges are the same for the lanes: the edges of the sheet are never changed in place. */
function isSameForLanes(one: EdgeLaneInput, other: EdgeLaneInput): boolean {
  if (one === other) {
    return true;
  }

  const isSameEdge =
    one.id === other.id && one.source === other.source && one.target === other.target;

  return isSameEdge && isAutomatic(one) === isAutomatic(other);
}

/** The automatic edges by their pair of nodes. */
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

/** Puts the edges of one pair into `lanes` and `members`, in the order of their ids. */
function assignGroup(
  group: EdgeLaneInput[],
  lanes: Map<string, EdgeLane>,
  members: Map<string, readonly string[]>,
): void {
  group.sort((a, b) => before(a.id, b.id));
  const ids = group.map((edge) => edge.id);
  const keptIds = seenMembers.get(ids[0]!);
  const sameIds =
    keptIds !== undefined &&
    keptIds.length === ids.length &&
    keptIds.every((id, index) => id === ids[index]);

  group.forEach((edge, index) => {
    members.set(edge.id, sameIds ? keptIds : ids);
    const lane: EdgeLane = { index, count: group.length, reversed: edge.source > edge.target };

    lanes.set(edge.id, keptOrNew(edge.id, lane));
  });
}

/** The lane the edge already has when it says the same as `lane`, so that the edge is not drawn again. */
function keptOrNew(id: string, lane: EdgeLane): EdgeLane {
  const kept = seenLanes.get(id);
  const isUnchanged =
    kept?.index === lane.index && kept.count === lane.count && kept.reversed === lane.reversed;

  return isUnchanged ? kept : lane;
}

/**
 * The ids of the edges of the group the edge is in, in the order of their lanes (the edge's own `index`
 * is its place in the list), for an edge that has a lane. Call it after `laneAssignments` for the same
 * list of edges; the list of a group is the same object while the group does not change.
 */
export function laneMembers(id: string): readonly string[] | undefined {
  return seenMembers.get(id);
}

// one watch per sheet: the sheet of the picture is drawn beside the one being edited, with the same ids
const watches = new WeakMap<object, SubscribeToChanges>();

/**
 * A `subscribe` for `useSyncExternalStore` that tells a reader only when the lanes of the sheet change.
 * An edge that subscribed to the store of the edges itself would be asked at every change of any edge,
 * and a drag changes them at every move, 700 times over; here one watch of the store asks once, and the
 * readers hear of it when the lanes (`laneAssignments`) are not the ones they had.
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

import type { WithLayout } from '@/common/types/model/layout';
import type { EdgeLayout, Position } from '@/common/types/model/schema/schema';

// Layout maps are plain objects keyed by element id: an id like "constructor" or "toString" must not
// resolve to a member inherited from Object.prototype, so every read goes through Object.hasOwn.

const NO_WAYPOINTS: readonly Position[] = [];

export function nodePosition(schema: WithLayout, id: string): Position | undefined {
  const { nodes } = schema.layout;

  return Object.hasOwn(nodes, id) ? nodes[id] : undefined;
}

export function edgeLayout(schema: WithLayout, id: string): EdgeLayout | undefined {
  const { edges } = schema.layout;

  return Object.hasOwn(edges, id) ? edges[id] : undefined;
}

/** Not a copy. */
export function edgeWaypoints(schema: WithLayout, id: string): readonly Position[] {
  return edgeLayout(schema, id)?.waypoints ?? NO_WAYPOINTS;
}

export function hasSamePoints(left: readonly Position[], right: readonly Position[]): boolean {
  return (
    left.length === right.length &&
    left.every((point, i) => point.x === right[i]?.x && point.y === right[i]?.y)
  );
}

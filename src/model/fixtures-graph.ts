import type { SchemaNode, SchemaEdge } from '@/common/types/model/schema/schema';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';

export interface EdgeEnds {
  from: string;
  to: string;
}

export function createNode(id: string, type: string, name = id): SchemaNode {
  return { id, type, name };
}

export function createEdgeBetween(id: string, type: string, { from, to }: EdgeEnds): SchemaEdge {
  return {
    id,
    type,
    from: { node: from },
    to: { node: to },
  };
}

export function createCountedEdge(count: unknown) {
  const edge = { id: 'e_1', type: EDGE_TYPE.http, from: { node: 'n_a' }, to: { node: 'n_b' } };

  if (count === undefined) {
    return edge;
  }

  return { ...edge, contractCount: count };
}

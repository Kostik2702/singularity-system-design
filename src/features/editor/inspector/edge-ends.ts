import type { SchemaEdge } from '../../../common/types/model/schema/schema';

export function linksOf(edges: readonly SchemaEdge[], nodeId: string): SchemaEdge[] {
  return edges.filter((edge) => edge.from.node === nodeId || edge.to.node === nodeId);
}

/** The node at the other end of an edge of `nodeId`; a self-loop gives the node itself. */
export function otherEndOf(edge: SchemaEdge, nodeId: string): string {
  return edge.from.node === nodeId ? edge.to.node : edge.from.node;
}

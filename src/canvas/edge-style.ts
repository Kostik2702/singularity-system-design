import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import { getEdgeType } from '@/model/registry';

export function edgeColor(selected: boolean): string {
  return selected ? 'var(--color-accent)' : 'var(--color-edge)';
}

/**
 * What React Flow adds to the z-index of a selected edge and of an edge of a selected node
 * (`elevateEdgesOnSelect`). The library does not export the number.
 */
export const EDGE_RAISE = 1000;

/**
 * Above the highest raised line, so that no line crosses a name: `EDGE_RAISE` once for the selected edge and
 * once for each selected node of it. See docs/code/canvas-lines.md.
 */
export function labelLayer(
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  selectedNodeIds: ReadonlySet<string>,
): number {
  let layer = 0;

  for (const edge of schema.edges) {
    const raised =
      (selectedIds.has(edge.id) ? EDGE_RAISE : 0) +
      (selectedNodeIds.has(edge.from.node) || selectedNodeIds.has(edge.to.node) ? EDGE_RAISE : 0);

    if (raised > layer) {
      layer = raised;
    }
  }

  return layer;
}

/** A blank name is no name. */
export function ownName(edge: SchemaEdge): string | undefined {
  const name = edge.name?.trim();

  return name === undefined || name === '' ? undefined : name;
}

/** Without a name the label of the type; for an unknown type its key. */
export function edgeLabel(edge: SchemaEdge): string {
  return ownName(edge) ?? getEdgeType(edge.type).label;
}

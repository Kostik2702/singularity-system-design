import type { SchemaEdge, SchemaFile } from '../common/types/model/schema/schema';
import { getEdgeType } from '../model/registry';

/** The colour of an edge's line, and of the frame of its name: accent while it is selected. */
export function edgeColor(selected: boolean): string {
  return selected ? 'var(--color-accent)' : 'var(--color-edge)';
}

/**
 * How much React Flow adds to the z-index of a selected edge, and of an edge that runs to a selected
 * node (`elevateEdgesOnSelect`). The library does not export the number.
 */
export const EDGE_RAISE = 1000;

/**
 * The z-index of the layer of names: above the line that React Flow raised highest, so that no line
 * crosses a name. The names are drawn by `EdgeLabel`, outside of the edges, and read this from the
 * sheet (`LabelLayerContext`), not from the edge: it moves with every selection, and an edge that
 * held it would be made anew for each of them. React Flow raises an edge by `EDGE_RAISE` for being
 * selected and again for each of its nodes that is selected, so the highest line is the sum over one edge.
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

/** The edge's own name, trimmed; a missing, empty or blank one is no name at all. */
export function ownName(edge: SchemaEdge): string | undefined {
  const name = edge.name?.trim();

  return name === undefined || name === '' ? undefined : name;
}

/** The name of the edge; without one (or with a blank one) the label of the type, for an unknown type its key. */
export function edgeLabel(edge: SchemaEdge): string {
  return ownName(edge) ?? getEdgeType(edge.type).label;
}

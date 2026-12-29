import type { SchemaFile } from '../../common/types/model/schema/schema';
import { getNodeType } from '../registry';

/**
 * Removes the edges that start or end at a node whose type takes no edges (a note), with their layout
 * entries; everything else, also the order of the remaining edges, stays. For an old file edited by hand:
 * the parser accepts such an edge, but the sheet cannot draw it. The type is read from the registry, so a
 * type the registry does not know is kept (it takes edges). With nothing to remove it returns the same object.
 */
export function dropNoteEdges(schema: SchemaFile): { schema: SchemaFile; removed: number } {
  // a Set, not an object: an id like "__proto__" is an ordinary key there
  const closed = new Set(
    schema.nodes.filter((n) => !getNodeType(n.type).takesEdges).map((n) => n.id),
  );
  const doomed = new Set(
    schema.edges.filter((e) => closed.has(e.from.node) || closed.has(e.to.node)).map((e) => e.id),
  );

  if (doomed.size === 0) {
    return { schema, removed: 0 };
  }

  const edges = schema.edges.filter((e) => !doomed.has(e.id));

  return {
    schema: {
      ...schema,
      edges,
      layout: {
        ...schema.layout,
        // fromEntries defines own keys, so an own "__proto__" entry of the layout survives the copy
        edges: Object.fromEntries(
          Object.entries(schema.layout.edges).filter(([id]) => !doomed.has(id)),
        ),
      },
    },
    removed: schema.edges.length - edges.length,
  };
}

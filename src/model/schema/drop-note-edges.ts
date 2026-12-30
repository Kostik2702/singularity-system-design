import type { SchemaFile, DroppedNoteEdges } from '@/common/types/model/schema/schema';
import { getNodeType } from '@/model/registry';

/**
 * For a file edited by hand: the parser accepts an edge of a note, but the sheet cannot draw it. An unknown
 * type is kept. With nothing to remove it returns the same object.
 */
export function dropNoteEdges(schema: SchemaFile): DroppedNoteEdges {
  // A Set, not an object: an id like "__proto__" is an ordinary key there
  const closed = new Set(
    schema.nodes.filter((node) => !getNodeType(node.type).canTakeEdges).map((node) => node.id),
  );
  const doomed = new Set(
    schema.edges
      .filter((edge) => closed.has(edge.from.node) || closed.has(edge.to.node))
      .map((edge) => edge.id),
  );

  if (doomed.size === 0) {
    return { schema, removed: 0 };
  }

  const edges = schema.edges.filter((edge) => !doomed.has(edge.id));

  return {
    schema: {
      ...schema,
      edges,
      layout: {
        ...schema.layout,
        // `fromEntries` defines own keys, so an own "__proto__" entry of the layout survives the copy
        edges: Object.fromEntries(
          Object.entries(schema.layout.edges).filter(([id]) => !doomed.has(id)),
        ),
      },
    },
    removed: schema.edges.length - edges.length,
  };
}

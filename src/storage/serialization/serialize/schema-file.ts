import type { UncheckedContract } from '../../../common/types/model/contracts/contract-read';
import type { ProjectFile } from '../../../common/types/model/schema/project-file';
import type { SchemaFile } from '../../../common/types/model/schema/schema';
import {
  EDGE_END_KEYS,
  EDGE_KEYS,
  EDGE_LAYOUT_KEYS,
  LAYOUT_KEYS,
  NODE_KEYS,
  POSITION_KEYS,
  PROJECT_FILE_KEYS,
  SCHEMA_FILE_KEYS,
  unmarkExactNumbers,
} from '../../../model';
import { arrayOf, keyedBy, record } from './emit';

const position = record(POSITION_KEYS);
const edgeEnd = record(EDGE_END_KEYS);
const node = record(NODE_KEYS);
const edge = record(EDGE_KEYS, {
  from: edgeEnd,
  to: edgeEnd,
});
const edgeLayout = record(EDGE_LAYOUT_KEYS, { waypoints: arrayOf(position) });

function idsOf(items: unknown): string[] {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.flatMap((item: Pick<UncheckedContract, 'id'>) =>
    typeof item?.id === 'string' ? [item.id] : [],
  );
}

/** Canonical text of a schema file: 2-space indent, LF, trailing newline, stable key order. */
export function serializeSchema(schema: SchemaFile): string {
  const layout = record(LAYOUT_KEYS, {
    nodes: keyedBy(idsOf(schema.nodes), position),
    edges: keyedBy(idsOf(schema.edges), edgeLayout),
  });
  const file = record(SCHEMA_FILE_KEYS, {
    nodes: arrayOf(node),
    edges: arrayOf(edge),
    layout,
  });

  return `${unmarkExactNumbers(file(schema, 0))}\n`;
}

/** Canonical text of project.json, same conventions as `serializeSchema`. */
export function serializeProject(project: ProjectFile): string {
  const file = record(PROJECT_FILE_KEYS, {
    // own list, not PROJECT_SCHEMA_ENTRY_KEYS: `updatedAt` is written among the unknown keys (bytes of old files)
    schemas: arrayOf(record(['id', 'file', 'name'])),
  });

  return `${unmarkExactNumbers(file(project, 0))}\n`;
}

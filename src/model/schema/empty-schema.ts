import type { SchemaFile } from '../../common/types/model/schema/schema';
import { SCHEMA_FORMAT_VERSION } from './format';

/** A schema file with no nodes, edges or layout, at the current format version. Every call returns fresh objects. */
export function emptySchema({
  id,
  name,
  kind,
}: Pick<SchemaFile, 'id' | 'name' | 'kind'>): SchemaFile {
  return {
    formatVersion: SCHEMA_FORMAT_VERSION,
    id,
    kind,
    name,
    nodes: [],
    edges: [],
    layout: { nodes: {}, edges: {} },
  };
}

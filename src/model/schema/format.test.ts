import { describe, expect, it } from 'vitest';
import {
  EDGE_END_KEYS,
  EDGE_KEYS,
  EDGE_LAYOUT_KEYS,
  EdgeEndSchema,
  EdgeLayoutSchema,
  EdgeSchema,
  LAYOUT_KEYS,
  LayoutSchema,
  NODE_KEYS,
  NodeSchema,
  POSITION_KEYS,
  PositionSchema,
  PROJECT_FILE_KEYS,
  PROJECT_SCHEMA_ENTRY_KEYS,
  ProjectFileSchema,
  ProjectSchemaEntrySchema,
  SCHEMA_FILE_KEYS,
  SchemaFileSchema,
} from './format';

describe('known keys of the format', () => {
  // The tuple is the write order of the serializer, so it must equal the declared order of the schema.
  it.each([
    ['Position', POSITION_KEYS, PositionSchema],
    ['EdgeLayout', EDGE_LAYOUT_KEYS, EdgeLayoutSchema],
    ['Layout', LAYOUT_KEYS, LayoutSchema],
    ['Node', NODE_KEYS, NodeSchema],
    ['EdgeEnd', EDGE_END_KEYS, EdgeEndSchema],
    ['Edge', EDGE_KEYS, EdgeSchema],
    ['SchemaFile', SCHEMA_FILE_KEYS, SchemaFileSchema],
    ['ProjectSchemaEntry', PROJECT_SCHEMA_ENTRY_KEYS, ProjectSchemaEntrySchema],
    ['ProjectFile', PROJECT_FILE_KEYS, ProjectFileSchema],
  ] as const)('%s tuple equals Object.keys(shape)', (_name, keys, schema) => {
    expect([...keys]).toEqual(Object.keys(schema.shape));
  });

  // 0.1.0 keeps `contractCount` as an unknown key and writes it right after `props`: the index goes last,
  // so a schema written by the new version and saved by 0.1.0 keeps its bytes.
  it('contractCount is the last key of an edge', () => {
    expect(EDGE_KEYS.at(-1)).toBe('contractCount');
    expect(Object.keys(EdgeSchema.shape).at(-1)).toBe('contractCount');
    expect(EDGE_KEYS.slice(0, -1)).toEqual([
      'id',
      'type',
      'from',
      'to',
      'name',
      'description',
      'props',
    ]);
  });
});

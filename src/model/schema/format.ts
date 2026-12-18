import { z } from 'zod';

// The window's CSP forbids eval; zod's JIT object parser probes `new Function` on first use, and a strict CSP
// reports that caught probe as a violation. Must run before the first schema below is built.
z.config({ jitless: true });

/** Format version of schema files. Moves independently of the project file version. */
export const SCHEMA_FORMAT_VERSION = 1;
/** Format version of project.json. */
export const PROJECT_FORMAT_VERSION = 1;

// Every object is "loose": unknown keys survive parsing at every level (forward compatibility).

const Id = z.string().min(1);

export const PositionSchema = z.looseObject({ x: z.number(), y: z.number() });

export const EdgeLayoutSchema = z.looseObject({ waypoints: z.array(PositionSchema) });

export const LayoutSchema = z.looseObject({
  nodes: z.record(z.string(), PositionSchema),
  edges: z.record(z.string(), EdgeLayoutSchema),
});

const Props = z.record(z.string(), z.unknown());

export const NodeSchema = z.looseObject({
  id: Id,
  type: z.string(),
  name: z.string(),
  description: z.string().optional(),
  props: Props.optional(),
});

export const EdgeEndSchema = z.looseObject({
  node: Id,
  port: z.string().optional(),
});

export const EdgeSchema = z.looseObject({
  id: Id,
  type: z.string(),
  from: EdgeEndSchema,
  to: EdgeEndSchema,
  name: z.string().optional(),
  description: z.string().optional(),
  props: Props.optional(),
  // Index of the edge's contracts (the contracts file keeps the truth). An invalid value reads as absent.
  contractCount: z.int().min(1).optional().catch(undefined).meta({
    description:
      'Number of contracts of the edge, an integer >= 1; written only when there are any. An index of the contracts file. Any other value is read as absent.',
  }),
});

export const SchemaFileSchema = z.looseObject({
  formatVersion: z.literal(SCHEMA_FORMAT_VERSION),
  id: Id,
  kind: z.string(),
  name: z.string(),
  nodes: z.array(NodeSchema),
  edges: z.array(EdgeSchema),
  layout: LayoutSchema,
});

export const ProjectSchemaEntrySchema = z.looseObject({
  id: Id,
  file: z.string().min(1),
  name: z.string(),
  /** ISO timestamp of the last save or rename of this schema; absent in projects written before it existed. */
  updatedAt: z.string().optional(),
});

export const ProjectFileSchema = z.looseObject({
  formatVersion: z.literal(PROJECT_FORMAT_VERSION),
  id: Id,
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  schemas: z.array(ProjectSchemaEntrySchema),
});

// Known keys of every format object, in the order the serializer writes them (format.test.ts keeps each tuple
// equal to `Object.keys(X.shape)`). Anything outside a tuple is an unknown key that survives parsing.
// The write order of a `schemas` entry in project.json is NOT derived from PROJECT_SCHEMA_ENTRY_KEYS:
// the serializer keeps its own list there, and `updatedAt` is written among the unknown keys.
export const POSITION_KEYS = ['x', 'y'] as const;
export const EDGE_LAYOUT_KEYS = ['waypoints'] as const;
export const LAYOUT_KEYS = ['nodes', 'edges'] as const;
export const NODE_KEYS = ['id', 'type', 'name', 'description', 'props'] as const;
export const EDGE_END_KEYS = ['node', 'port'] as const;
export const EDGE_KEYS = [
  'id',
  'type',
  'from',
  'to',
  'name',
  'description',
  'props',
  'contractCount',
] as const;
export const SCHEMA_FILE_KEYS = [
  'formatVersion',
  'id',
  'kind',
  'name',
  'nodes',
  'edges',
  'layout',
] as const;
export const PROJECT_SCHEMA_ENTRY_KEYS = ['id', 'file', 'name', 'updatedAt'] as const;
export const PROJECT_FILE_KEYS = [
  'formatVersion',
  'id',
  'name',
  'createdAt',
  'updatedAt',
  'schemas',
] as const;

export type Position = z.output<typeof PositionSchema>;
export type EdgeLayout = z.output<typeof EdgeLayoutSchema>;
export type Layout = z.output<typeof LayoutSchema>;
export type SchemaNode = z.output<typeof NodeSchema>;
export type EdgeEnd = z.output<typeof EdgeEndSchema>;
export type SchemaEdge = z.output<typeof EdgeSchema>;
export type SchemaFile = z.output<typeof SchemaFileSchema>;
export type ProjectSchemaEntry = z.output<typeof ProjectSchemaEntrySchema>;
export type ProjectFile = z.output<typeof ProjectFileSchema>;

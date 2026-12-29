import * as z from 'zod/mini';
import en from 'zod/v4/locales/en.js';

// The window's CSP forbids eval; zod's JIT object parser probes `new Function` on first use, and a strict CSP
// reports that caught probe as a violation. Objects of `zod/mini` do not use that parser; `jitless` stays as a
// guard and must run before the first schema below is built.
// The mini build has no texts of its own ("Invalid input" for everything), so the English ones are set here too.
z.config({ jitless: true, ...en() });

/** Format version of schema files. Moves independently of the project file version. */
export const SCHEMA_FORMAT_VERSION = 1;
/** Format version of project.json. */
export const PROJECT_FORMAT_VERSION = 1;

// Every object is "loose": unknown keys survive parsing at every level (forward compatibility).

const Id = z.string().check(z.minLength(1));
const OptionalText = z.optional(z.string());

export const PositionSchema = z.looseObject({ x: z.number(), y: z.number() });

export const EdgeLayoutSchema = z.looseObject({ waypoints: z.array(PositionSchema) });

export const LayoutSchema = z.looseObject({
  nodes: z.record(z.string(), PositionSchema),
  edges: z.record(z.string(), EdgeLayoutSchema),
});

const OptionalProps = z.optional(z.record(z.string(), z.unknown()));

export const NodeSchema = z.looseObject({
  id: Id,
  type: z.string(),
  name: z.string(),
  description: OptionalText,
  props: OptionalProps,
});

export const EdgeEndSchema = z.looseObject({
  node: Id,
  port: OptionalText,
});

export const EdgeSchema = z.looseObject({
  id: Id,
  type: z.string(),
  from: EdgeEndSchema,
  to: EdgeEndSchema,
  name: OptionalText,
  description: OptionalText,
  props: OptionalProps,
  // Index of the edge's contracts (the contracts file keeps the truth). An invalid value reads as absent.
  contractCount: z.catch(z.optional(z.int().check(z.minimum(1))), undefined).check(
    z.meta({
      description:
        'Number of contracts of the edge, an integer >= 1; written only when there are any. An index of the contracts file. Any other value is read as absent.',
    }),
  ),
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
  file: z.string().check(z.minLength(1)),
  name: z.string(),
  /** ISO timestamp of the last save or rename of this schema; absent in projects written before it existed. */
  updatedAt: OptionalText,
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

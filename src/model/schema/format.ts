import * as z from 'zod/mini';
import en from 'zod/v4/locales/en.js';

// The window's CSP forbids eval, and zod's JIT probes `new Function`: `jitless` guards it and must run before
// the first schema below. The mini build has no error texts of its own, so the English ones are set too.
z.config({ jitless: true, ...en() });

/** Moves independently of the project file version. */
export const SCHEMA_FORMAT_VERSION = 1;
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

// Keys of every object in write order (format.test.ts keeps them equal to the shapes). A `schemas` entry of
// project.json is not written by `PROJECT_SCHEMA_ENTRY_KEYS`: there `updatedAt` goes among the unknown keys.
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

import * as zod from 'zod/mini';
import en from 'zod/v4/locales/en.js';

// The window's CSP forbids eval, and zod's JIT probes `new Function`: `jitless` guards it and must run before
// the first schema below. The mini build has no error texts of its own, so the English ones are set too.
zod.config({ jitless: true, ...en() });

/** Moves independently of the project file version. */
export const SCHEMA_FORMAT_VERSION = 1;
export const PROJECT_FORMAT_VERSION = 1;

// Every object is "loose": unknown keys survive parsing at every level (forward compatibility).

const Id = zod.string().check(zod.minLength(1));
const OptionalText = zod.optional(zod.string());

export const PositionSchema = zod.looseObject({ x: zod.number(), y: zod.number() });

export const EdgeLayoutSchema = zod.looseObject({ waypoints: zod.array(PositionSchema) });

export const LayoutSchema = zod.looseObject({
  nodes: zod.record(zod.string(), PositionSchema),
  edges: zod.record(zod.string(), EdgeLayoutSchema),
});

const OptionalProps = zod.optional(zod.record(zod.string(), zod.unknown()));

export const NodeSchema = zod.looseObject({
  id: Id,
  type: zod.string(),
  name: zod.string(),
  description: OptionalText,
  props: OptionalProps,
});

export const EdgeEndSchema = zod.looseObject({
  node: Id,
  port: OptionalText,
});

export const EdgeSchema = zod.looseObject({
  id: Id,
  type: zod.string(),
  from: EdgeEndSchema,
  to: EdgeEndSchema,
  name: OptionalText,
  description: OptionalText,
  props: OptionalProps,
  // Index of the edge's contracts (the contracts file keeps the truth). An invalid value reads as absent.
  contractCount: zod.catch(zod.optional(zod.int().check(zod.minimum(1))), undefined).check(
    zod.meta({
      description:
        'Number of contracts of the edge, an integer >= 1; written only when there are any. An index of the contracts file. Any other value is read as absent.',
    }),
  ),
});

export const SchemaFileSchema = zod.looseObject({
  formatVersion: zod.literal(SCHEMA_FORMAT_VERSION),
  id: Id,
  kind: zod.string(),
  name: zod.string(),
  nodes: zod.array(NodeSchema),
  edges: zod.array(EdgeSchema),
  layout: LayoutSchema,
});

export const ProjectSchemaEntrySchema = zod.looseObject({
  id: Id,
  file: zod.string().check(zod.minLength(1)),
  name: zod.string(),
  /** ISO timestamp of the last save or rename of this schema; absent in projects written before it existed. */
  updatedAt: OptionalText,
});

export const ProjectFileSchema = zod.looseObject({
  formatVersion: zod.literal(PROJECT_FORMAT_VERSION),
  id: Id,
  name: zod.string(),
  createdAt: zod.string(),
  updatedAt: zod.string(),
  schemas: zod.array(ProjectSchemaEntrySchema),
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

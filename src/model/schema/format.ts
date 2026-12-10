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

export type Position = z.output<typeof PositionSchema>;
export type EdgeLayout = z.output<typeof EdgeLayoutSchema>;
export type Layout = z.output<typeof LayoutSchema>;
export type SchemaNode = z.output<typeof NodeSchema>;
export type EdgeEnd = z.output<typeof EdgeEndSchema>;
export type SchemaEdge = z.output<typeof EdgeSchema>;
export type SchemaFile = z.output<typeof SchemaFileSchema>;
export type ProjectSchemaEntry = z.output<typeof ProjectSchemaEntrySchema>;
export type ProjectFile = z.output<typeof ProjectFileSchema>;

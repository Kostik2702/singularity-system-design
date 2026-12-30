import type * as zod from 'zod/mini';
import type {
  PositionSchema,
  EdgeLayoutSchema,
  LayoutSchema,
  NodeSchema,
  EdgeEndSchema,
  EdgeSchema,
  SchemaFileSchema,
} from '@/model/schema/format';

export type Position = zod.output<typeof PositionSchema>;

export type EdgeLayout = zod.output<typeof EdgeLayoutSchema>;

export type Layout = zod.output<typeof LayoutSchema>;

export type SchemaNode = zod.output<typeof NodeSchema>;

export type EdgeEnd = zod.output<typeof EdgeEndSchema>;

export type SchemaEdge = zod.output<typeof EdgeSchema>;

export type SchemaFile = zod.output<typeof SchemaFileSchema>;

export interface DroppedNoteEdges {
  schema: SchemaFile;
  removed: number;
}

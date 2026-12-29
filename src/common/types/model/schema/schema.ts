import type * as z from 'zod/mini';
import type {
  PositionSchema,
  EdgeLayoutSchema,
  LayoutSchema,
  NodeSchema,
  EdgeEndSchema,
  EdgeSchema,
  SchemaFileSchema,
} from '../../../../model/schema/format';

export type Position = z.output<typeof PositionSchema>;

export type EdgeLayout = z.output<typeof EdgeLayoutSchema>;

export type Layout = z.output<typeof LayoutSchema>;

export type SchemaNode = z.output<typeof NodeSchema>;

export type EdgeEnd = z.output<typeof EdgeEndSchema>;

export type SchemaEdge = z.output<typeof EdgeSchema>;

export type SchemaFile = z.output<typeof SchemaFileSchema>;

export interface DroppedNoteEdges {
  schema: SchemaFile;
  removed: number;
}

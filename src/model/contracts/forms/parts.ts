import { z } from 'zod';
// Side effect first: format.ts sets `z.config({ jitless: true })`, which must run before the first schema is built
// (the window's CSP forbids eval), also when the heavy entry point is the first thing that loads.
import '../../schema/format';
import { CONTRACT_COMMON_KEYS } from '../keys';

// Every object is "loose", as in the whole format: keys of a newer version survive reading and writing.
// Enumerations of the forms (HTTP method, gRPC call and status, data operation) and field types are plain
// strings: a value from a newer version must not turn the whole contract into an "unknown form" (3.1).

const Id = z.string().min(1);

export const FieldSchema = z.looseObject({
  id: Id,
  name: z.string(),
  type: z.string(),
  required: z.boolean().optional(),
  description: z.string().optional(),
});

export const CodeItemSchema = z.looseObject({
  id: Id,
  code: z.string().optional(),
  description: z.string().optional(),
});

export const DirectionSchema = z.enum(['forward', 'backward']);

export const ResponsibilitySchema = z.looseObject({
  from: z.string().optional(),
  to: z.string().optional(),
});

export const HttpResponseSchema = z.looseObject({
  id: Id,
  status: z.number().optional(),
  description: z.string().optional(),
  headers: z.array(FieldSchema).optional(),
  body: z.array(FieldSchema).optional(),
  example: z.string().optional(),
});

export const GrpcPartSchema = z.looseObject({
  message: z.string().optional(),
  fields: z.array(FieldSchema).optional(),
  example: z.string().optional(),
});

export const GrpcErrorSchema = z.looseObject({
  id: Id,
  status: z.string(),
  description: z.string().optional(),
});

export const WsMessageSchema = z.looseObject({
  name: z.string(),
  direction: DirectionSchema,
  fields: z.array(FieldSchema).optional(),
  example: z.string().optional(),
});

export const WsReplySchema = z.looseObject({
  id: Id,
  name: z.string(),
  direction: DirectionSchema,
  when: z.string().optional(),
  fields: z.array(FieldSchema).optional(),
  example: z.string().optional(),
});

/** Common keys of a contract, in write order (CONTRACT_COMMON_KEYS); the form's own keys follow them. */
export function commonShape<F extends string>(form: F) {
  return {
    id: Id,
    form: z.literal(form),
    title: z.string().optional(),
    description: z.string().optional(),
    responsibility: ResponsibilitySchema.optional(),
  } satisfies Record<(typeof CONTRACT_COMMON_KEYS)[number], z.ZodType>;
}

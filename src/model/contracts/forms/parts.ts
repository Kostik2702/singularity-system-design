import * as z from 'zod/mini';
import { MESSAGE_DIRECTION } from '@/common/constants/model/message-direction';
// Side effect first: format.ts sets `z.config({ jitless: true })`, which must run before the first schema is built
// (the window's CSP forbids eval), also when the heavy entry point is the first thing that loads.
import '@/model/schema/format';
import { CONTRACT_COMMON_KEYS } from '@/model/contracts/keys';

// Every object is "loose", as in the whole format: keys of a newer version survive reading and writing.
// Enumerations of the forms (HTTP method, gRPC call and status, data operation) and field types are plain
// strings: a value from a newer version must not turn the whole contract into an "unknown form" (3.1).

const Id = z.string().check(z.minLength(1));

export const OptionalText = z.optional(z.string());

export const FieldSchema = z.looseObject({
  id: Id,
  name: z.string(),
  type: z.string(),
  required: z.optional(z.boolean()),
  description: OptionalText,
});

export const OptionalFields = z.optional(z.array(FieldSchema));

export const CodeItemSchema = z.looseObject({
  id: Id,
  code: OptionalText,
  description: OptionalText,
});

export const DirectionSchema = z.enum([MESSAGE_DIRECTION.forward, MESSAGE_DIRECTION.backward]);

export const ResponsibilitySchema = z.looseObject({
  from: OptionalText,
  to: OptionalText,
});

export const HttpResponseSchema = z.looseObject({
  id: Id,
  status: z.optional(z.number()),
  description: OptionalText,
  headers: OptionalFields,
  body: OptionalFields,
  example: OptionalText,
});

export const GrpcPartSchema = z.looseObject({
  message: OptionalText,
  fields: OptionalFields,
  example: OptionalText,
});

export const GrpcErrorSchema = z.looseObject({
  id: Id,
  status: z.string(),
  description: OptionalText,
});

export const WsMessageSchema = z.looseObject({
  name: z.string(),
  direction: DirectionSchema,
  fields: OptionalFields,
  example: OptionalText,
});

export const WsReplySchema = z.looseObject({
  id: Id,
  name: z.string(),
  direction: DirectionSchema,
  when: OptionalText,
  fields: OptionalFields,
  example: OptionalText,
});

/** Common keys of a contract, in write order (CONTRACT_COMMON_KEYS); the form's own keys follow them. */
export function commonShape<F extends string>(form: F) {
  return {
    id: Id,
    form: z.literal(form),
    title: OptionalText,
    description: OptionalText,
    responsibility: z.optional(ResponsibilitySchema),
  } satisfies Record<(typeof CONTRACT_COMMON_KEYS)[number], z.ZodMiniType>;
}

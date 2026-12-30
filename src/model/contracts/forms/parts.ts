import * as zod from 'zod/mini';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
// Side effect first: format.ts sets `zod.config({ jitless: true })`, which must run before the first schema is
// built (the window's CSP forbids eval), also when the heavy entry point is the first thing that loads.
import '@/model/schema/format';
import { CONTRACT_COMMON_KEYS } from '@/model/contracts/keys';

// Every object is "loose", as in the whole format. Enumerations and field types are plain strings: a value
// from a newer version must not turn the whole contract into an "unknown form".

const Id = zod.string().check(zod.minLength(1));

export const OptionalText = zod.optional(zod.string());

export const FieldSchema = zod.looseObject({
  id: Id,
  name: zod.string(),
  type: zod.string(),
  required: zod.optional(zod.boolean()),
  description: OptionalText,
});

export const OptionalFields = zod.optional(zod.array(FieldSchema));

export const CodeItemSchema = zod.looseObject({
  id: Id,
  code: OptionalText,
  description: OptionalText,
});

export const DirectionSchema = zod.enum([MESSAGE_DIRECTION.forward, MESSAGE_DIRECTION.backward]);

export const ResponsibilitySchema = zod.looseObject({
  from: OptionalText,
  to: OptionalText,
});

export const HttpResponseSchema = zod.looseObject({
  id: Id,
  status: zod.optional(zod.number()),
  description: OptionalText,
  headers: OptionalFields,
  body: OptionalFields,
  example: OptionalText,
});

export const GrpcPartSchema = zod.looseObject({
  message: OptionalText,
  fields: OptionalFields,
  example: OptionalText,
});

export const GrpcErrorSchema = zod.looseObject({
  id: Id,
  status: zod.string(),
  description: OptionalText,
});

export const WebSocketMessageSchema = zod.looseObject({
  name: zod.string(),
  direction: DirectionSchema,
  fields: OptionalFields,
  example: OptionalText,
});

export const WebSocketReplySchema = zod.looseObject({
  id: Id,
  name: zod.string(),
  direction: DirectionSchema,
  when: OptionalText,
  fields: OptionalFields,
  example: OptionalText,
});

/** Keys are in write order (`CONTRACT_COMMON_KEYS`); the form's own keys follow them. */
export function commonShape<Form extends string>(form: Form) {
  return {
    id: Id,
    form: zod.literal(form),
    title: OptionalText,
    description: OptionalText,
    responsibility: zod.optional(ResponsibilitySchema),
  } satisfies Record<(typeof CONTRACT_COMMON_KEYS)[number], zod.ZodMiniType>;
}

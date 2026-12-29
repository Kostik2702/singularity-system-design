import * as z from 'zod/mini';
import type { AsyncContract } from '../../../common/types/model/contracts/contract';
import type { ContractFormDef } from '../../../common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '../../../common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '../../../common/constants/model/message-direction';
import {
  CodeItemSchema,
  commonShape,
  DirectionSchema,
  OptionalText,
  OptionalFields,
} from './parts';
import { blocksWarnings, missingOf, nonBlank } from './shared';

export const AsyncContractSchema = z.looseObject({
  ...commonShape(EDGE_TYPE.async),
  name: z.string(),
  channel: OptionalText,
  direction: DirectionSchema,
  headers: OptionalFields,
  payload: OptionalFields,
  example: OptionalText,
  errors: z.optional(z.array(CodeItemSchema)),
});

/** `Name @ channel`, or the name alone when there is no channel. */
const signature = (c: AsyncContract): string => {
  const name = c.name.trim();
  const channel = c.channel?.trim() ?? '';

  return channel === '' ? name : `${name} @ ${channel}`.trim();
};

export const asyncForm: ContractFormDef<AsyncContract> = {
  key: EDGE_TYPE.async,
  schema: AsyncContractSchema,
  create: (ctx) => ({
    id: ctx.newId(),
    form: EDGE_TYPE.async,
    name: '',
    direction: MESSAGE_DIRECTION.forward,
  }),
  signature,
  // A message has no outcomes in a row: processing errors live in the sections of the detail.
  outcomes: () => ({ ok: [], errors: [] }),
  flow: (c) => ({
    request: { label: signature(c), dir: c.direction, dashed: true, stream: false },
    arrows: [],
  }),
  missing: (c) => missingOf([['name', c.name]]),
  warnings: (c) =>
    blocksWarnings([
      [['headers'], c.headers],
      [['payload'], c.payload],
    ]),
  examples: (c) => nonBlank([c.example]),
};

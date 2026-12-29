import { z } from 'zod';
import type { AsyncContract } from '../../../common/types/model/contracts/contract';
import type { ContractFormDef } from '../../../common/types/model/contracts/contract-form';
import { CodeItemSchema, commonShape, DirectionSchema, FieldSchema } from './parts';
import { blocksWarnings, missingOf, nonBlank } from './shared';

export const AsyncContractSchema = z.looseObject({
  ...commonShape('async'),
  name: z.string(),
  channel: z.string().optional(),
  direction: DirectionSchema,
  headers: z.array(FieldSchema).optional(),
  payload: z.array(FieldSchema).optional(),
  example: z.string().optional(),
  errors: z.array(CodeItemSchema).optional(),
});

/** `Name @ channel`, or the name alone when there is no channel. */
const signature = (c: AsyncContract): string => {
  const name = c.name.trim();
  const channel = c.channel?.trim() ?? '';

  return channel === '' ? name : `${name} @ ${channel}`.trim();
};

export const asyncForm: ContractFormDef<AsyncContract> = {
  key: 'async',
  schema: AsyncContractSchema,
  create: (ctx) => ({ id: ctx.newId(), form: 'async', name: '', direction: 'forward' }),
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

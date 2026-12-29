import { z } from 'zod';
import type { DataContract } from '../../../common/types/model/contracts/contract';
import type { ContractFormDef } from '../../../common/types/model/contracts/contract-form';
import { CodeItemSchema, commonShape, FieldSchema } from './parts';
import {
  blocksWarnings,
  errorCodes,
  fieldNames,
  firstFieldName,
  mergeArrows,
  missingOf,
  nonBlank,
  tag,
} from './shared';

export const DataContractSchema = z.looseObject({
  ...commonShape('data'),
  operation: z.string(),
  object: z.string(),
  condition: z.array(FieldSchema).optional(),
  conditionText: z.string().optional(),
  data: z.array(FieldSchema).optional(),
  result: z.array(FieldSchema).optional(),
  example: z.string().optional(),
  errors: z.array(CodeItemSchema).optional(),
  consistency: z.string().optional(),
});

/** `write orders`: the kind of operation and the object. */
const signature = (c: DataContract): string =>
  nonBlank([c.operation.trim(), c.object.trim()]).join(' ');

export const dataForm: ContractFormDef<DataContract> = {
  key: 'data',
  schema: DataContractSchema,
  create: (ctx) => ({ id: ctx.newId(), form: 'data', operation: 'read', object: '' }),
  signature,
  outcomes: (c) => ({ ok: fieldNames(c.result), errors: errorCodes(c.errors) }),
  flow: (c) => ({
    request: { label: signature(c), dir: 'forward', dashed: false, stream: false },
    arrows: mergeArrows([
      {
        dir: 'backward',
        stream: false,
        tags: [
          ...firstFieldName(c.result).map((name) => tag(name, 'success')),
          ...errorCodes(c.errors).map((code) => tag(code, 'danger')),
        ],
      },
    ]),
  }),
  missing: (c) =>
    missingOf([
      ['operation', c.operation],
      ['object', c.object],
    ]),
  warnings: (c) =>
    blocksWarnings([
      [['condition'], c.condition],
      [['data'], c.data],
      [['result'], c.result],
    ]),
  examples: (c) => nonBlank([c.example]),
};

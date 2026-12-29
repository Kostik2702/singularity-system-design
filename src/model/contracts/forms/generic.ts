import { z } from 'zod';
import type { GenericContract } from '../../../common/types/model/contracts/contract';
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

export const GenericContractSchema = z.looseObject({
  ...commonShape('generic'),
  operation: z.string(),
  input: z.array(FieldSchema).optional(),
  inputExample: z.string().optional(),
  output: z.array(FieldSchema).optional(),
  outputExample: z.string().optional(),
  errors: z.array(CodeItemSchema).optional(),
});

export const genericForm: ContractFormDef<GenericContract> = {
  key: 'generic',
  schema: GenericContractSchema,
  create: (ctx) => ({ id: ctx.newId(), form: 'generic', operation: '' }),
  signature: (c) => c.operation.trim(),
  outcomes: (c) => ({ ok: fieldNames(c.output), errors: errorCodes(c.errors) }),
  flow: (c) => ({
    request: { label: c.operation.trim(), dir: 'forward', dashed: false, stream: false },
    arrows: mergeArrows([
      {
        dir: 'backward',
        stream: false,
        tags: [
          ...firstFieldName(c.output).map((name) => tag(name, 'success')),
          ...errorCodes(c.errors).map((code) => tag(code, 'danger')),
        ],
      },
    ]),
  }),
  missing: (c) => missingOf([['operation', c.operation]]),
  warnings: (c) =>
    blocksWarnings([
      [['input'], c.input],
      [['output'], c.output],
    ]),
  examples: (c) => nonBlank([c.inputExample, c.outputExample]),
};

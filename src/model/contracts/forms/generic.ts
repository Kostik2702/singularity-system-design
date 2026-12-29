import * as z from 'zod/mini';
import type { GenericContract } from '../../../common/types/model/contracts/contract';
import type { ContractFormDef } from '../../../common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '../../../common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '../../../common/constants/model/message-direction';
import { CONTRACT_FLOW_TONE } from '../../../common/constants/model/contract-flow-tone';
import { CodeItemSchema, commonShape, OptionalText, OptionalFields } from './parts';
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
  ...commonShape(EDGE_TYPE.generic),
  operation: z.string(),
  input: OptionalFields,
  inputExample: OptionalText,
  output: OptionalFields,
  outputExample: OptionalText,
  errors: z.optional(z.array(CodeItemSchema)),
});

export const genericForm: ContractFormDef<GenericContract> = {
  key: EDGE_TYPE.generic,
  schema: GenericContractSchema,
  create: (ctx) => ({ id: ctx.newId(), form: EDGE_TYPE.generic, operation: '' }),
  signature: (c) => c.operation.trim(),
  outcomes: (c) => ({ ok: fieldNames(c.output), errors: errorCodes(c.errors) }),
  flow: (c) => ({
    request: {
      label: c.operation.trim(),
      dir: MESSAGE_DIRECTION.forward,
      dashed: false,
      stream: false,
    },
    arrows: mergeArrows([
      {
        dir: MESSAGE_DIRECTION.backward,
        stream: false,
        tags: [
          ...firstFieldName(c.output).map((name) => tag(name, CONTRACT_FLOW_TONE.success)),
          ...errorCodes(c.errors).map((code) => tag(code, CONTRACT_FLOW_TONE.danger)),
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

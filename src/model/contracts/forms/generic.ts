import * as zod from 'zod/mini';
import type { GenericContract } from '@/common/types/model/contracts/contract';
import type { ContractFormDefinition } from '@/common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { CONTRACT_FLOW_TONE } from '@/common/constants/model/contracts/contract-flow-tone';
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

export const GenericContractSchema = zod.looseObject({
  ...commonShape(EDGE_TYPE.generic),
  operation: zod.string(),
  input: OptionalFields,
  inputExample: OptionalText,
  output: OptionalFields,
  outputExample: OptionalText,
  errors: zod.optional(zod.array(CodeItemSchema)),
});

export const genericForm: ContractFormDefinition<GenericContract> = {
  key: EDGE_TYPE.generic,
  schema: GenericContractSchema,
  create: (context) => ({ id: context.newId(), form: EDGE_TYPE.generic, operation: '' }),
  signature: (contract) => contract.operation.trim(),
  outcomes: (contract) => ({
    ok: fieldNames(contract.output),
    errors: errorCodes(contract.errors),
  }),
  flow: (contract) => ({
    request: {
      label: contract.operation.trim(),
      direction: MESSAGE_DIRECTION.forward,
      isDashed: false,
      isStream: false,
    },
    arrows: mergeArrows([
      {
        direction: MESSAGE_DIRECTION.backward,
        isStream: false,
        tags: [
          ...firstFieldName(contract.output).map((name) => tag(name, CONTRACT_FLOW_TONE.success)),
          ...errorCodes(contract.errors).map((code) => tag(code, CONTRACT_FLOW_TONE.danger)),
        ],
      },
    ]),
  }),
  missing: (contract) => missingOf([['operation', contract.operation]]),
  warnings: (contract) =>
    blocksWarnings([
      [['input'], contract.input],
      [['output'], contract.output],
    ]),
  examples: (contract) => nonBlank([contract.inputExample, contract.outputExample]),
};

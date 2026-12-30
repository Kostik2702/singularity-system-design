import * as zod from 'zod/mini';
import type { DataContract } from '@/common/types/model/contracts/contract';
import type { ContractFormDefinition } from '@/common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { DATA_OPERATION } from '@/common/constants/model/contracts/data-operation';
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

export const DataContractSchema = zod.looseObject({
  ...commonShape(EDGE_TYPE.data),
  operation: zod.string(),
  object: zod.string(),
  condition: OptionalFields,
  conditionText: OptionalText,
  data: OptionalFields,
  result: OptionalFields,
  example: OptionalText,
  errors: zod.optional(zod.array(CodeItemSchema)),
  consistency: OptionalText,
});

function signature(contract: DataContract): string {
  return nonBlank([contract.operation.trim(), contract.object.trim()]).join(' ');
}

export const dataForm: ContractFormDefinition<DataContract> = {
  key: EDGE_TYPE.data,
  schema: DataContractSchema,
  create: (context) => ({
    id: context.newId(),
    form: EDGE_TYPE.data,
    operation: DATA_OPERATION.read,
    object: '',
  }),
  signature,
  outcomes: (contract) => ({
    ok: fieldNames(contract.result),
    errors: errorCodes(contract.errors),
  }),
  flow: (contract) => ({
    request: {
      label: signature(contract),
      direction: MESSAGE_DIRECTION.forward,
      isDashed: false,
      isStream: false,
    },
    arrows: mergeArrows([
      {
        direction: MESSAGE_DIRECTION.backward,
        isStream: false,
        tags: [
          ...firstFieldName(contract.result).map((name) => tag(name, CONTRACT_FLOW_TONE.success)),
          ...errorCodes(contract.errors).map((code) => tag(code, CONTRACT_FLOW_TONE.danger)),
        ],
      },
    ]),
  }),
  missing: (contract) =>
    missingOf([
      ['operation', contract.operation],
      ['object', contract.object],
    ]),
  warnings: (contract) =>
    blocksWarnings([
      [['condition'], contract.condition],
      [['data'], contract.data],
      [['result'], contract.result],
    ]),
  examples: (contract) => nonBlank([contract.example]),
};

import * as zod from 'zod/mini';
import type { AsyncContract } from '@/common/types/model/contracts/contract';
import type { ContractFormDefinition } from '@/common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import {
  CodeItemSchema,
  commonShape,
  DirectionSchema,
  OptionalText,
  OptionalFields,
} from './parts';
import { blocksWarnings, missingOf, nonBlank } from './shared';

export const AsyncContractSchema = zod.looseObject({
  ...commonShape(EDGE_TYPE.async),
  name: zod.string(),
  channel: OptionalText,
  direction: DirectionSchema,
  headers: OptionalFields,
  payload: OptionalFields,
  example: OptionalText,
  errors: zod.optional(zod.array(CodeItemSchema)),
});

function signature(contract: AsyncContract): string {
  const name = contract.name.trim();
  const channel = contract.channel?.trim() ?? '';

  return channel === '' ? name : `${name} @ ${channel}`.trim();
}

export const asyncForm: ContractFormDefinition<AsyncContract> = {
  key: EDGE_TYPE.async,
  schema: AsyncContractSchema,
  create: (context) => ({
    id: context.newId(),
    form: EDGE_TYPE.async,
    name: '',
    direction: MESSAGE_DIRECTION.forward,
  }),
  signature,
  // A message has no outcomes in a row: processing errors live in the sections of the detail.
  outcomes: () => ({ ok: [], errors: [] }),
  flow: (contract) => ({
    request: {
      label: signature(contract),
      direction: contract.direction,
      isDashed: true,
      isStream: false,
    },
    arrows: [],
  }),
  missing: (contract) => missingOf([['name', contract.name]]),
  warnings: (contract) =>
    blocksWarnings([
      [['headers'], contract.headers],
      [['payload'], contract.payload],
    ]),
  examples: (contract) => nonBlank([contract.example]),
};

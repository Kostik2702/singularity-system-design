import * as zod from 'zod/mini';
import type { GrpcContract } from '@/common/types/model/contracts/contract';
import type {
  ContractFormDefinition,
  ContractWarning,
} from '@/common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { GRPC_CALL } from '@/common/constants/model/contracts/grpc-call';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { CONTRACT_FLOW_TONE } from '@/common/constants/model/contracts/contract-flow-tone';
import { CONTRACT_WARNING } from '@/common/constants/model/contracts/contract-warning';
import { GRPC_STATUSES } from '@/model/contracts/keys';
import { partsWithSteps } from '@/model/contracts/part-step';
import { commonShape, GrpcErrorSchema, GrpcPartSchema, OptionalFields } from './parts';
import { blocksWarnings, mergeArrows, missingOf, nonBlank, repeatedValues, tag } from './shared';

export const GrpcContractSchema = zod.looseObject({
  ...commonShape(EDGE_TYPE.grpc),
  service: zod.string(),
  method: zod.string(),
  call: zod.string(),
  metadata: OptionalFields,
  request: zod.optional(GrpcPartSchema),
  response: zod.optional(GrpcPartSchema),
  errors: zod.optional(zod.array(GrpcErrorSchema)),
});

/** A call kind other than unary follows the name, unless there is nothing to name yet. */
function signature(contract: GrpcContract): string {
  const name = nonBlank([contract.service.trim(), contract.method.trim()]).join('.');
  const call = contract.call.trim();

  return name === '' || call === '' || call === GRPC_CALL.unary ? name : `${name} · ${call}`;
}

function isClientStreaming(contract: GrpcContract) {
  return contract.call === GRPC_CALL.clientStreaming || contract.call === GRPC_CALL.bidiStreaming;
}

function isServerStreaming(contract: GrpcContract) {
  return contract.call === GRPC_CALL.serverStreaming || contract.call === GRPC_CALL.bidiStreaming;
}

/** A status outside the known list goes after them. */
function statuses(contract: GrpcContract): string[] {
  const rank = (code: string) => {
    const i = GRPC_STATUSES.indexOf(code);

    return i === -1 ? GRPC_STATUSES.length : i;
  };

  return nonBlank((contract.errors ?? []).map((error) => error.status.trim())).sort(
    (left, right) => rank(left) - rank(right),
  );
}

function responseName(contract: GrpcContract): string[] {
  return nonBlank([contract.response?.message?.trim()]);
}

export const grpcForm: ContractFormDefinition<GrpcContract> = {
  key: EDGE_TYPE.grpc,
  schema: GrpcContractSchema,
  create: (context) => ({
    id: context.newId(),
    form: EDGE_TYPE.grpc,
    service: '',
    method: '',
    call: GRPC_CALL.unary,
  }),
  signature,
  outcomes: (contract) => ({ ok: responseName(contract), errors: statuses(contract) }),
  flow(contract) {
    const method = contract.method.trim();
    const label = method === '' ? '' : `${method}(${contract.request?.message?.trim() ?? ''})`;

    return {
      request: {
        label,
        direction: MESSAGE_DIRECTION.forward,
        isDashed: false,
        isStream: isClientStreaming(contract),
      },
      arrows: mergeArrows([
        {
          direction: MESSAGE_DIRECTION.backward,
          isStream: isServerStreaming(contract),
          tags: [
            ...responseName(contract).map((name) => tag(name, CONTRACT_FLOW_TONE.success)),
            ...statuses(contract).map((status) => tag(status, CONTRACT_FLOW_TONE.danger)),
          ],
        },
      ]),
    };
  },
  missing: (contract) =>
    missingOf([
      ['service', contract.service],
      ['method', contract.method],
    ]),
  warnings(contract) {
    const errors = contract.errors ?? [];
    const repeated = repeatedValues(nonBlank(errors.map((error) => error.status.trim())));
    const out: ContractWarning[] = [];

    for (const { part: error, step } of partsWithSteps(errors)) {
      const status = error.status.trim();

      if (repeated.has(status)) {
        out.push({
          code: CONTRACT_WARNING.duplicateStatus,
          path: ['errors', step, 'status'],
          params: { status },
        });
      }
    }

    return [
      ...out,
      ...blocksWarnings([
        [['metadata'], contract.metadata],
        [['request', 'fields'], contract.request?.fields],
        [['response', 'fields'], contract.response?.fields],
      ]),
    ];
  },
  examples: (contract) => nonBlank([contract.request?.example, contract.response?.example]),
};

import * as z from 'zod/mini';
import type { GrpcContract } from '../../../common/types/model/contracts/contract';
import type {
  ContractFormDef,
  ContractWarning,
} from '../../../common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '../../../common/constants/model/edge-type';
import { GRPC_CALL } from '../../../common/constants/model/grpc-call';
import { MESSAGE_DIRECTION } from '../../../common/constants/model/message-direction';
import { CONTRACT_FLOW_TONE } from '../../../common/constants/model/contract-flow-tone';
import { CONTRACT_WARNING } from '../../../common/constants/model/contract-warning';
import { GRPC_STATUSES } from '../keys';
import { partAddresses, partStep } from '../part-step';
import { commonShape, GrpcErrorSchema, GrpcPartSchema, OptionalFields } from './parts';
import { blocksWarnings, mergeArrows, missingOf, nonBlank, tag } from './shared';

export const GrpcContractSchema = z.looseObject({
  ...commonShape(EDGE_TYPE.grpc),
  service: z.string(),
  method: z.string(),
  call: z.string(),
  metadata: OptionalFields,
  request: z.optional(GrpcPartSchema),
  response: z.optional(GrpcPartSchema),
  errors: z.optional(z.array(GrpcErrorSchema)),
});

/** `Service.Method`; a call kind other than unary follows it (FR-12), unless there is nothing to name yet. */
const signature = (c: GrpcContract): string => {
  const name = nonBlank([c.service.trim(), c.method.trim()]).join('.');
  const call = c.call.trim();

  return name === '' || call === '' || call === GRPC_CALL.unary ? name : `${name} · ${call}`;
};

// The client sends a stream in `client-streaming` and `bidi-streaming`, the provider in `server-streaming`
// and `bidi-streaming` (FR-52).
const clientStreams = (c: GrpcContract) =>
  c.call === GRPC_CALL.clientStreaming || c.call === GRPC_CALL.bidiStreaming;
const serverStreams = (c: GrpcContract) =>
  c.call === GRPC_CALL.serverStreaming || c.call === GRPC_CALL.bidiStreaming;

/** Statuses in the order of their numeric codes; a status outside the known list goes after them. */
const statuses = (c: GrpcContract): string[] => {
  const rank = (s: string) => {
    const i = GRPC_STATUSES.indexOf(s);

    return i === -1 ? GRPC_STATUSES.length : i;
  };

  return nonBlank((c.errors ?? []).map((e) => e.status.trim())).sort((a, b) => rank(a) - rank(b));
};

const responseName = (c: GrpcContract): string[] => nonBlank([c.response?.message?.trim()]);

export const grpcForm: ContractFormDef<GrpcContract> = {
  key: EDGE_TYPE.grpc,
  schema: GrpcContractSchema,
  create: (ctx) => ({
    id: ctx.newId(),
    form: EDGE_TYPE.grpc,
    service: '',
    method: '',
    call: GRPC_CALL.unary,
  }),
  signature,
  outcomes: (c) => ({ ok: responseName(c), errors: statuses(c) }),
  flow(c) {
    const method = c.method.trim();
    const label = method === '' ? '' : `${method}(${c.request?.message?.trim() ?? ''})`;

    return {
      request: { label, dir: MESSAGE_DIRECTION.forward, dashed: false, stream: clientStreams(c) },
      arrows: mergeArrows([
        {
          dir: MESSAGE_DIRECTION.backward,
          stream: serverStreams(c),
          tags: [
            ...responseName(c).map((name) => tag(name, CONTRACT_FLOW_TONE.success)),
            ...statuses(c).map((status) => tag(status, CONTRACT_FLOW_TONE.danger)),
          ],
        },
      ]),
    };
  },
  missing: (c) =>
    missingOf([
      ['service', c.service],
      ['method', c.method],
    ]),
  warnings(c) {
    const errors = c.errors ?? [];
    const counts = new Map<string, number>();

    for (const e of errors) {
      const status = e.status.trim();

      if (status !== '') {
        counts.set(status, (counts.get(status) ?? 0) + 1);
      }
    }

    const out: ContractWarning[] = [];
    const addresses = partAddresses(errors.map((e) => e.id));

    for (const [i, e] of errors.entries()) {
      const status = e.status.trim();

      if (counts.get(status)! > 1) {
        out.push({
          code: CONTRACT_WARNING.duplicateStatus,
          path: ['errors', partStep(addresses[i]!), 'status'],
          params: { status },
        });
      }
    }

    return [
      ...out,
      ...blocksWarnings([
        [['metadata'], c.metadata],
        [['request', 'fields'], c.request?.fields],
        [['response', 'fields'], c.response?.fields],
      ]),
    ];
  },
  examples: (c) => nonBlank([c.request?.example, c.response?.example]),
};

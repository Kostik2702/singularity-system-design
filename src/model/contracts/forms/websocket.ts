import * as zod from 'zod/mini';
import type {
  MessageDirection,
  WebSocketContract,
  WsReply,
} from '@/common/types/model/contracts/contract';
import type {
  ContractFlowArrow,
  ContractFormDef,
} from '@/common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '@/common/constants/model/message-direction';
import { CONTRACT_FLOW_TONE } from '@/common/constants/model/contract-flow-tone';
import { partsWithSteps } from '@/model/contracts/part-step';
import { CodeItemSchema, commonShape, WsMessageSchema, WsReplySchema, OptionalText } from './parts';
import { blocksWarnings, errorCodes, mergeArrows, missingOf, nonBlank, tag } from './shared';

export const WebSocketContractSchema = zod.looseObject({
  ...commonShape(EDGE_TYPE.websocket),
  path: OptionalText,
  message: WsMessageSchema,
  replies: zod.optional(zod.array(WsReplySchema)),
  errors: zod.optional(zod.array(CodeItemSchema)),
});

function opposite(dir: MessageDirection): MessageDirection {
  return dir === MESSAGE_DIRECTION.forward ? MESSAGE_DIRECTION.backward : MESSAGE_DIRECTION.forward;
}

function replyNames(contract: WebSocketContract): string[] {
  return nonBlank((contract.replies ?? []).map((reply) => reply.name.trim()));
}

/** A reply without a name draws no arrow. */
function replyArrows(reply: WsReply): ContractFlowArrow[] {
  const name = reply.name.trim();

  if (name === '') {
    return [];
  }

  return [{ dir: reply.direction, isStream: false, tags: [tag(name, CONTRACT_FLOW_TONE.success)] }];
}

export const webSocketForm: ContractFormDef<WebSocketContract> = {
  key: EDGE_TYPE.websocket,
  schema: WebSocketContractSchema,
  create: (ctx) => ({
    id: ctx.newId(),
    form: EDGE_TYPE.websocket,
    message: { name: '', direction: MESSAGE_DIRECTION.forward },
  }),
  signature: (contract) => contract.message.name.trim(),
  outcomes: (contract) => ({ ok: replyNames(contract), errors: errorCodes(contract.errors) }),
  flow(contract) {
    // Each reply goes its own way; errors go against the initial message.
    const replies = (contract.replies ?? []).flatMap(replyArrows);
    const errors = errorCodes(contract.errors).map((code) => tag(code, CONTRACT_FLOW_TONE.danger));

    return {
      request: {
        label: contract.message.name.trim(),
        dir: contract.message.direction,
        isDashed: false,
        isStream: false,
      },
      arrows: mergeArrows(
        [...replies, { dir: opposite(contract.message.direction), isStream: false, tags: errors }],
        contract.message.direction,
      ),
    };
  },
  missing: (contract) => missingOf([['message', contract.message.name]]),
  warnings(contract) {
    const replies = partsWithSteps(contract.replies ?? []);

    return blocksWarnings([
      [['message', 'fields'], contract.message.fields],
      ...replies.map(({ part, step }) => [['replies', step, 'fields'], part.fields] as const),
    ]);
  },
  examples: (contract) =>
    nonBlank([contract.message.example, ...(contract.replies ?? []).map((reply) => reply.example)]),
};

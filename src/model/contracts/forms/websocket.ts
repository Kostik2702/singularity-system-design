import * as z from 'zod/mini';
import type {
  MessageDirection,
  WebSocketContract,
  WsReply,
} from '../../../common/types/model/contracts/contract';
import type {
  ContractFlowArrow,
  ContractFormDef,
} from '../../../common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '../../../common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '../../../common/constants/model/message-direction';
import { CONTRACT_FLOW_TONE } from '../../../common/constants/model/contract-flow-tone';
import { partsWithSteps } from '../part-step';
import { CodeItemSchema, commonShape, WsMessageSchema, WsReplySchema, OptionalText } from './parts';
import { blocksWarnings, errorCodes, mergeArrows, missingOf, nonBlank, tag } from './shared';

export const WebSocketContractSchema = z.looseObject({
  ...commonShape(EDGE_TYPE.websocket),
  path: OptionalText,
  message: WsMessageSchema,
  replies: z.optional(z.array(WsReplySchema)),
  errors: z.optional(z.array(CodeItemSchema)),
});

const opposite = (dir: MessageDirection): MessageDirection =>
  dir === MESSAGE_DIRECTION.forward ? MESSAGE_DIRECTION.backward : MESSAGE_DIRECTION.forward;

const replyNames = (c: WebSocketContract): string[] =>
  nonBlank((c.replies ?? []).map((r) => r.name.trim()));

/** A reply without a name draws no arrow. */
function replyArrows(reply: WsReply): ContractFlowArrow[] {
  const name = reply.name.trim();

  if (name === '') {
    return [];
  }

  return [{ dir: reply.direction, stream: false, tags: [tag(name, CONTRACT_FLOW_TONE.success)] }];
}

export const webSocketForm: ContractFormDef<WebSocketContract> = {
  key: EDGE_TYPE.websocket,
  schema: WebSocketContractSchema,
  create: (ctx) => ({
    id: ctx.newId(),
    form: EDGE_TYPE.websocket,
    message: { name: '', direction: MESSAGE_DIRECTION.forward },
  }),
  signature: (c) => c.message.name.trim(),
  outcomes: (c) => ({ ok: replyNames(c), errors: errorCodes(c.errors) }),
  flow(c) {
    // Each reply goes its own way; errors go against the initial message (4.2).
    const replies = (c.replies ?? []).flatMap(replyArrows);
    const errors = errorCodes(c.errors).map((code) => tag(code, CONTRACT_FLOW_TONE.danger));

    return {
      request: {
        label: c.message.name.trim(),
        dir: c.message.direction,
        dashed: false,
        stream: false,
      },
      arrows: mergeArrows(
        [...replies, { dir: opposite(c.message.direction), stream: false, tags: errors }],
        c.message.direction,
      ),
    };
  },
  missing: (c) => missingOf([['message', c.message.name]]),
  warnings(c) {
    const replies = partsWithSteps(c.replies ?? []);

    return blocksWarnings([
      [['message', 'fields'], c.message.fields],
      ...replies.map(({ part, step }) => [['replies', step, 'fields'], part.fields] as const),
    ]);
  },
  examples: (c) => nonBlank([c.message.example, ...(c.replies ?? []).map((r) => r.example)]),
};

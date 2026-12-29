import * as z from 'zod/mini';
import type {
  MessageDirection,
  WebSocketContract,
} from '../../../common/types/model/contracts/contract';
import type { ContractFormDef } from '../../../common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '../../../common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '../../../common/constants/model/message-direction';
import { CONTRACT_FLOW_TONE } from '../../../common/constants/model/contract-flow-tone';
import { partAddresses, partStep } from '../part-step';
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
    const replies = (c.replies ?? []).flatMap((r) =>
      r.name.trim() === ''
        ? []
        : [
            {
              dir: r.direction,
              stream: false,
              tags: [tag(r.name.trim(), CONTRACT_FLOW_TONE.success)],
            },
          ],
    );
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
    const replies = c.replies ?? [];
    const addresses = partAddresses(replies.map((r) => r.id));

    return blocksWarnings([
      [['message', 'fields'], c.message.fields],
      ...replies.map((r, i) => [['replies', partStep(addresses[i]!), 'fields'], r.fields] as const),
    ]);
  },
  examples: (c) => nonBlank([c.message.example, ...(c.replies ?? []).map((r) => r.example)]),
};

import { describe, expect, it } from 'vitest';
import type { WebSocketContract } from '../../../common/types/model/contracts/contract';
import { CONTRACT_FORMS } from './registry';

const form = CONTRACT_FORMS.websocket;
const BARE: WebSocketContract = {
  id: 'c_w',
  form: 'websocket',
  message: { name: 'chat.send', direction: 'forward' },
};

describe('websocket replies without a name', () => {
  it.each([
    ['an empty name', ''],
    ['a name of spaces', '   '],
  ])('draws no arrow for a reply with %s', (_case, name) => {
    const contract: WebSocketContract = {
      ...BARE,
      replies: [{ id: 'r1', name, direction: 'forward' }],
    };

    const { arrows } = form.flow(contract);

    expect(arrows).toEqual(form.flow(BARE).arrows);
  });
});

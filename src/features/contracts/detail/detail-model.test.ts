import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { detailSections } from './detail-model';

function webSocket(extra: Record<string, unknown>) {
  return {
    id: 'c1',
    form: 'websocket',
    message: { name: 'ping', direction: 'forward' },
    ...extra,
  } as Contract;
}

function grpc(extra: Record<string, unknown>) {
  return { id: 'c1', form: 'grpc', service: '', method: 'Login', ...extra } as Contract;
}

function first(contract: Contract, section: string) {
  return detailSections(contract).find((otherSection) => otherSection.key === section)?.items[0];
}

describe('the WebSocket path and the gRPC service in reading', () => {
  it('the path is the first line of the "Messages" section', () => {
    expect(first(webSocket({ path: '/ws/chat' }), 'messages')).toEqual({
      kind: 'text',
      label: 'form.wsPath',
      text: '/ws/chat',
      isMonospace: true,
      shouldWrap: true,
    });
  });

  it.each([undefined, '', '   '])('the path %j is not shown: the message goes first', (path) => {
    expect(first(webSocket({ path }), 'messages')?.kind).toBe('outcome');
  });

  it('the service is the first line of "Request", the section exists even with this line alone', () => {
    expect(detailSections(grpc({ service: 'auth.AuthService' }))).toEqual([
      {
        key: 'request',
        title: 'section.request',
        items: [
          {
            kind: 'text',
            label: 'form.service',
            text: 'auth.AuthService',
            isMonospace: true,
            shouldWrap: true,
          },
        ],
      },
    ]);
  });

  it.each(['', '   '])('service %j: neither the line nor an empty section', (service) => {
    expect(detailSections(grpc({ service }))).toEqual([]);
  });
});

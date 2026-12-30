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

describe('путь WebSocket и сервис gRPC в чтении (SSD-816)', () => {
  it('путь - первая строка раздела «Сообщения»', () => {
    expect(first(webSocket({ path: '/ws/chat' }), 'messages')).toEqual({
      kind: 'text',
      label: 'form.wsPath',
      text: '/ws/chat',
      isMonospace: true,
      shouldWrap: true,
    });
  });

  it.each([undefined, '', '   '])('путь %j не показывается: первым идёт сообщение', (path) => {
    expect(first(webSocket({ path }), 'messages')?.kind).toBe('outcome');
  });

  it('сервис - первая строка «Запроса», раздел есть и с одной этой строкой', () => {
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

  it.each(['', '   '])('сервис %j: строки и пустого раздела нет', (service) => {
    expect(detailSections(grpc({ service }))).toEqual([]);
  });
});

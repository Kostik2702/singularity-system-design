// SSD-873 (тестер): подсказка подписи стрелки в строке списка контрактов. Сценарии S-6 и S-7 тикета, каждая строка
// Examples; тексты выписаны из FR-3, FR-121 и решений G-4, G-5, G-10, G-13, не из кода.
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import {
  createEdge,
  mount,
  newStore,
  createNode,
  rowButton,
} from '@/features/contracts/test-support';

afterEach(cleanup);

type Raw = Record<string, unknown>;

/** Строка списка связи `type` с одним контрактом. */
async function rowOf(type: string, contract: Raw) {
  const store = newStore(
    [createNode('a', 'service', 'Orders'), createNode('b', 'service', 'Billing')],
    [createEdge({ id: 'e1', type, from: 'a', to: 'b' })],
    { e1: [{ id: 'c1', form: type, ...contract } as unknown as Contract] },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });

  return rowButton(await screen.findByTestId('contract-row'));
}

const MESSAGE = 'OrderCreatedAndConfirmedByTheWarehouseOfTheRegion';
const CHANNEL = 'orders.created.and.confirmed.v2';

async function chainRow() {
  const contract = (id: string) =>
    ({ id, form: 'async', title: 'Created', name: MESSAGE, channel: CHANNEL }) as const;
  const sent = (id: string) => ({ ...contract(id), direction: 'forward' }) as unknown as Contract;
  const store = newStore(
    [
      createNode('s1', 'service', 'S1'),
      createNode('q', 'queue', 'Q'),
      createNode('s2', 'service', 'S2'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: [sent('m1')], e2: [sent('m2')] },
  );

  mount(store, { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] });

  return rowButton(await screen.findByTestId('contract-row'));
}

function arrows(root: Element) {
  return [...root.querySelectorAll('li[data-step]')];
}

/** Подсказки внутри стрелки: своя у подписи и, если есть, у метки «+N». */
function titles(arrow: Element) {
  return [...arrow.querySelectorAll('[title]')].map((element) => element.getAttribute('title'));
}

function text(element: Element) {
  return element.textContent.replace(/\s+/g, ' ').trim();
}

const PATH = '/v1/customers/current/orders/latest/shipments/undelivered/labels/print';
const CODES = [200, 201, 204, 400, 401, 403, 404, 500];

function reply(id: string, name: string) {
  return { id, name, direction: 'backward' };
}

describe('S-6 подсказка подписи стрелки равна полному тексту', () => {
  it.each<[string, () => Promise<HTMLElement>, string, string[][]]>([
    [
      'HTTP',
      () => rowOf('http', { title: 'T', method: 'POST', path: PATH }),
      `T, POST ${PATH}`,
      [[`POST ${PATH}`]],
    ],
    [
      'gRPC',
      () =>
        rowOf('grpc', {
          title: 'T',
          service: 'accounts.v1.AuthenticationService',
          method: 'LoginWithOneTimePassword',
          call: 'unary',
          request: { message: 'LoginWithOneTimePasswordRequest' },
        }),
      'T, LoginWithOneTimePassword(LoginWithOneTimePasswordRequest)',
      [['LoginWithOneTimePassword(LoginWithOneTimePasswordRequest)']],
    ],
    [
      'WebSocket',
      () =>
        rowOf('websocket', {
          title: 'T',
          path: '/ws',
          message: { name: 'chat.conversation.message.send', direction: 'forward' },
        }),
      'T, Orders → Billing, chat.conversation.message.send',
      [['chat.conversation.message.send']],
    ],
    [
      'Async',
      () => rowOf('async', { title: 'T', name: MESSAGE, channel: CHANNEL, direction: 'forward' }),
      `T, Orders → Billing, ${MESSAGE} @ ${CHANNEL}`,
      [[`${MESSAGE} @ ${CHANNEL}`]],
    ],
    [
      'Data',
      () => rowOf('data', { title: 'T', operation: 'read', object: 'warehouse.public.orders' }),
      'T, read warehouse.public.orders',
      [['read warehouse.public.orders']],
    ],
    [
      'Generic',
      () =>
        rowOf('generic', {
          title: 'T',
          operation: 'UploadMonthlyStatementOfTheCustomer',
          direction: 'forward',
        }),
      'T, UploadMonthlyStatementOfTheCustomer',
      [['UploadMonthlyStatementOfTheCustomer']],
    ],
    [
      'Async, цепочка',
      chainRow,
      `Created, ${MESSAGE} @ ${CHANNEL} · publishes, reads`,
      [[`${MESSAGE} @ ${CHANNEL} · publishes`], ['reads']],
    ],
    [
      'HTTP, восемь ответов',
      () =>
        rowOf('http', {
          title: 'T',
          method: 'GET',
          path: '/x',
          responses: CODES.map((status) => ({ id: `r${status}`, status })),
        }),
      'T, GET /x, 200, 201, 204, 400, 401, 403, +2, responses 200, 201, 204, errors 400, 401, 403, 404, 500',
      [['GET /x'], ['200, 201, 204, 400, 401, 403, 404, 500', '2 more']],
    ],
    [
      'WebSocket, два ответа и ошибка',
      () =>
        rowOf('websocket', {
          title: 'T',
          path: '/ws',
          message: { name: 'chat.send', direction: 'forward' },
          replies: [
            reply('a', 'chat.message.accepted.by.server'),
            reply('b', 'chat.message.delivered.to.everyone'),
          ],
          errors: [{ id: 'c', code: '4001' }],
        }),
      'T, Orders → Billing, chat.send, chat.message.accepted.by.server, chat.message.delivered.to.everyone, 4001, ' +
        'responses chat.message.accepted.by.server, chat.message.delivered.to.everyone, errors 4001',
      [
        ['chat.send'],
        ['chat.message.accepted.by.server, chat.message.delivered.to.everyone, 4001'],
      ],
    ],
  ])('%s', async (_name, open, name, expected) => {
    const row = await open();

    expect(row.getAttribute('aria-label')).toBe(name);
    expect(arrows(row).map(titles)).toEqual(expected);

    // схема скрыта от диктора: подсказка второй раз не звучит (G-5)
    for (const arrow of arrows(row)) {
      expect(arrow.closest('[aria-hidden="true"]')).not.toBeNull();
    }
  });
});

describe('S-7 подсказки нет там, где нет текста, и в полной схеме детали', () => {
  it('Async без имени и канала: стрелка без подсказки, служебных слов в строке нет', async () => {
    const row = await rowOf('async', { title: 'T', name: '', direction: 'forward' });

    expect(arrows(row).map(titles)).toEqual([[]]);
    expect(row.outerHTML).not.toMatch(/undefined|null/);
  });

  it('WebSocket без ответов и ошибок: одна стрелка', async () => {
    const row = await rowOf('websocket', {
      title: 'T',
      path: '/ws',
      message: { name: 'chat.send', direction: 'forward' },
    });

    expect(arrows(row).map(text)).toEqual(['chat.send']);
  });

  it('деталь HTTP: у подписей стрелок подсказок нет, путь виден текстом', async () => {
    const row = await rowOf('http', {
      title: 'T',
      method: 'POST',
      path: PATH,
      responses: [{ id: 'r1', status: 200 }],
    });

    // контроль: у той же подписи в строке списка подсказка есть
    expect(arrows(row).map(titles)).toEqual([[`POST ${PATH}`], ['200']]);
    await userEvent.setup().click(row);
    const shown = arrows(await screen.findByTestId('contract-detail'));

    expect(shown).toHaveLength(2);
    expect(text(shown[0]!)).toContain(PATH);
    expect(shown.map(titles)).toEqual([[], []]);
  });
});

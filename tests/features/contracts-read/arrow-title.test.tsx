// The tooltip of an arrow label in a row of the contract list; the texts are written out by hand.
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createEdge, mount, newStore, rowButton } from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode } from '@/model/fixtures-graph';

afterEach(cleanup);

async function rowOf(type: string, contract: RawRecord) {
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

describe('the tooltip of an arrow label equals the full text', () => {
  it.each<[string, () => Promise<HTMLElement>, { name: string; expected: string[][] }]>([
    [
      'HTTP',
      () => rowOf('http', { title: 'T', method: 'POST', path: PATH }),
      { name: `T, POST ${PATH}`, expected: [[`POST ${PATH}`]] },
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
      {
        name: 'T, LoginWithOneTimePassword(LoginWithOneTimePasswordRequest)',
        expected: [['LoginWithOneTimePassword(LoginWithOneTimePasswordRequest)']],
      },
    ],
    [
      'WebSocket',
      () =>
        rowOf('websocket', {
          title: 'T',
          path: '/ws',
          message: { name: 'chat.conversation.message.send', direction: 'forward' },
        }),
      {
        name: 'T, Orders → Billing, chat.conversation.message.send',
        expected: [['chat.conversation.message.send']],
      },
    ],
    [
      'Async',
      () => rowOf('async', { title: 'T', name: MESSAGE, channel: CHANNEL, direction: 'forward' }),
      {
        name: `T, Orders → Billing, ${MESSAGE} @ ${CHANNEL}`,
        expected: [[`${MESSAGE} @ ${CHANNEL}`]],
      },
    ],
    [
      'Data',
      () => rowOf('data', { title: 'T', operation: 'read', object: 'warehouse.public.orders' }),
      { name: 'T, read warehouse.public.orders', expected: [['read warehouse.public.orders']] },
    ],
    [
      'Generic',
      () =>
        rowOf('generic', {
          title: 'T',
          operation: 'UploadMonthlyStatementOfTheCustomer',
          direction: 'forward',
        }),
      {
        name: 'T, UploadMonthlyStatementOfTheCustomer',
        expected: [['UploadMonthlyStatementOfTheCustomer']],
      },
    ],
    [
      'Async, a chain',
      chainRow,
      {
        name: `Created, ${MESSAGE} @ ${CHANNEL} · publishes, reads`,
        expected: [[`${MESSAGE} @ ${CHANNEL} · publishes`], ['reads']],
      },
    ],
    [
      'HTTP, eight responses',
      () =>
        rowOf('http', {
          title: 'T',
          method: 'GET',
          path: '/x',
          responses: CODES.map((status) => ({ id: `r${status}`, status })),
        }),
      {
        name: 'T, GET /x, 200, 201, 204, 400, 401, 403, +2, responses 200, 201, 204, errors 400, 401, 403, 404, 500',
        expected: [['GET /x'], ['200, 201, 204, 400, 401, 403, 404, 500', '2 more']],
      },
    ],
    [
      'WebSocket, two responses and an error',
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
      {
        name:
          'T, Orders → Billing, chat.send, chat.message.accepted.by.server, chat.message.delivered.to.everyone, 4001, ' +
          'responses chat.message.accepted.by.server, chat.message.delivered.to.everyone, errors 4001',
        expected: [
          ['chat.send'],
          ['chat.message.accepted.by.server, chat.message.delivered.to.everyone, 4001'],
        ],
      },
    ],
  ])('%s', async (_name, open, { name, expected }) => {
    const row = await open();

    expect(row.getAttribute('aria-label')).toBe(name);
    expect(arrows(row).map(titles)).toEqual(expected);

    // The diagram is hidden from screen readers, so the tooltip is not read a second time
    for (const arrow of arrows(row)) {
      expect(arrow.closest('[aria-hidden="true"]')).not.toBeNull();
    }
  });
});

describe('no tooltip where there is no text, and in the full diagram of the detail', () => {
  it('Async with no name or channel: arrow without a tooltip, no service words in the line', async () => {
    const row = await rowOf('async', { title: 'T', name: '', direction: 'forward' });

    expect(arrows(row).map(titles)).toEqual([[]]);
    expect(row.outerHTML).not.toMatch(/undefined|null/);
  });

  it('WebSocket without responses and errors: one arrow', async () => {
    const row = await rowOf('websocket', {
      title: 'T',
      path: '/ws',
      message: { name: 'chat.send', direction: 'forward' },
    });

    expect(arrows(row).map(text)).toEqual(['chat.send']);
  });

  it('HTTP detail: arrow labels have no tooltips, the path is visible as text', async () => {
    const row = await rowOf('http', {
      title: 'T',
      method: 'POST',
      path: PATH,
      responses: [{ id: 'r1', status: 200 }],
    });

    // Control: the same label in a list row does have the tooltip
    expect(arrows(row).map(titles)).toEqual([[`POST ${PATH}`], ['200']]);
    await userEvent.setup().click(row);
    const shown = arrows(await screen.findByTestId('contract-detail'));

    expect(shown).toHaveLength(2);
    expect(text(shown[0]!)).toContain(PATH);
    expect(shown.map(titles)).toEqual([[], []]);
  });
});

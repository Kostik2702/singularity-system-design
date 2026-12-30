import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsBlock } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { emptyContractsFile } from '@/model';
import { withinStatus } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';
import { stepCaptions } from './detail/detail-model';
import { ContractsScreen } from './contracts-screen';
import { createEdge, frame, http, mount, newStore, rowButton, webApi } from './test-support';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const chainSelection: ContractSelection = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] };

function message(id: string, direction: 'forward' | 'backward', extra = {}): Contract {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction,
    title: 'Order created',
    ...extra,
  } as Contract;
}

/** A chain Order Service → Orders Queue → Billing: e1 publishes, e2 (queue → Billing) consumes. */
function chainStore(
  left: Contract[] = [message('m1', 'forward')],
  right = [message('m2', 'forward')],
) {
  return newStore(
    [
      createNode('s1', 'service', 'Order Service'),
      createNode('q', 'queue', 'Orders Queue'),
      createNode('s2', 'service', 'Billing'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: left, e2: right },
  );
}

describe('chain: the list and "Open on a connection"', () => {
  it('a chain row, a header of three cards with roles, the "read only" mark, only the common ones', async () => {
    mount(chainStore(), chainSelection);
    expect(await screen.findByText('1 message')).toBeTruthy();
    expect(screen.getByText('Shared only: one publishes, the other reads')).toBeTruthy();
    expect(screen.getByText('read only')).toBeTruthy();
    expect(
      screen.getByText('The chain view is read only. Edit the message on one of the connections.'),
    ).toBeTruthy();
    const cards = [...screen.getByTestId('contracts-sides').querySelectorAll('[data-end]')];

    expect(cards.map((card) => [(card as HTMLElement).dataset['end'], card.textContent])).toEqual([
      ['s1', expect.stringContaining('participant')],
      ['q', expect.stringContaining('queue')],
      ['s2', expect.stringContaining('participant')],
    ]);
    const row = screen.getByTestId('contract-row');

    expect(rowButton(row).getAttribute('aria-label')).toContain('Order created');
    expect(row.textContent).toContain('OrderCreated @ orders · publishes');
    expect(row.textContent).toContain('reads');
    expect(screen.queryByTestId('contracts-chain-conflicts')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'trail' }).textContent).toBe(
      'Orders / Order Service ⇄ Billing via Orders Queue',
    );
  });

  it('the hint about editing on the edge is in the chain view and not in the edge view', async () => {
    mount(chainStore(), { kind: 'edge', edgeId: 'e1' });
    expect(await screen.findByText('1 message')).toBeTruthy();
    expect(screen.queryByText(/The chain view is read only/)).toBeNull();
    expect(screen.queryByText('read only')).toBeNull();
  });

  it('a chain message detail: three lanes, two buttons; "Open on a connection" changes the selection, opens the same message', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    const store = chainStore();
    const view = mount(store, chainSelection, { onSelectionChange });

    await user.click(await screen.findByRole('button', { name: /^Order created/ }));
    const detail = screen.getByTestId('contract-detail');
    const heads = within(detail).getAllByText(/^(Order Service|Orders Queue|Billing)$/);

    expect(heads.map((head) => head.textContent)).toEqual([
      'Order Service',
      'Orders Queue',
      'Billing',
    ]);
    const openers = within(detail).getAllByRole('button', { name: /^Open on connection/ });

    expect(openers.map((opener) => opener.textContent)).toEqual([
      'Open on connection Order Service — Orders Queue',
      'Open on connection Orders Queue — Billing',
    ]);
    await user.click(openers[1]!);
    expect(onSelectionChange).toHaveBeenCalledWith({ kind: 'edge', edgeId: 'e2' });
    // The parent applied the selection of one connection, so the detail opens right on the message of the reader
    view.rerender(
      <ContractsScreen
        store={store}
        selection={{ kind: 'edge', edgeId: 'e2' }}
        renderFrame={frame}
        onExit={view.onExit}
        onRetry={view.onRetry}
        onStartOver={view.onStartOver}
        onSelectionChange={onSelectionChange}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('contracts-view').dataset['level']).toBe('detail'),
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Order created' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Open on connection/ })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'trail' }).textContent).toBe(
      'Orders / Orders Queue → Billing · Async / Order created',
    );
  });

  it('an empty chain: an explanation and two buttons that go to the edges', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();

    mount(chainStore([], []), chainSelection, { onSelectionChange });
    expect(
      await screen.findByText('These participants share no messages through the queue'),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Contracts Orders Queue — Billing' }));
    expect(onSelectionChange).toHaveBeenCalledWith({ kind: 'edge', edgeId: 'e2' });
  });

  it('"N messages match by name but are described differently" with a way to the edges', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    const payload = (name: string) => ({ payload: [{ id: 'f', name, type: 'string' }] });

    mount(
      chainStore(
        [message('m1', 'forward', payload('a'))],
        [message('m2', 'forward', payload('b'))],
      ),
      chainSelection,
      { onSelectionChange },
    );
    const note = await screen.findByTestId('contracts-chain-conflicts');

    expect(note.textContent).toContain('1 message matches by name but is described differently');
    await user.click(
      within(note).getByRole('button', { name: 'Open on connection Order Service — Orders Queue' }),
    );
    expect(onSelectionChange).toHaveBeenCalledWith({ kind: 'edge', edgeId: 'e1' });
  });
});

describe('chain: a repeated id on the reading connection', () => {
  it('"Open on connection" opens the second record there, not the first with its id', async () => {
    const user = userEvent.setup();
    const named = (id: string, name: string, direction: 'forward' | 'backward') =>
      message(id, direction, { name, title: name });
    const store = chainStore(
      [named('p1', 'F1', 'forward'), named('p2', 'F2', 'forward')],
      [named('x', 'F1', 'forward'), named('x', 'F2', 'forward')],
    );
    const view = mount(store, chainSelection);

    await user.click(await screen.findByRole('button', { name: /^F2/ }));
    await user.click(screen.getByRole('button', { name: /^Open on connection Orders Queue/ }));
    view.rerender(
      <ContractsScreen
        store={store}
        selection={{ kind: 'edge', edgeId: 'e2' }}
        renderFrame={frame}
        onExit={view.onExit}
        onRetry={view.onRetry}
        onStartOver={view.onStartOver}
        onSelectionChange={view.onSelectionChange}
      />,
    );
    await waitFor(() => expect(screen.getByText('2 of 2')).toBeTruthy());
    expect(screen.getByTestId('contract-detail').textContent).toContain('"name": "F2"');
  });
});

describe('the sides header: roles by edge type', () => {
  const cases: [string, string, string][] = [
    ['http', 'initiator', 'provider'],
    ['grpc', 'initiator', 'provider'],
    ['websocket', 'opens the connection', 'accepts the connection'],
    ['data', 'initiator', 'storage'],
    ['generic', 'initiator', 'provider'],
  ];

  it.each(cases)('%s: %s / %s', async (type, left, right) => {
    mount(
      newStore(
        [createNode('a', 'service', 'A'), createNode('b', 'service', 'B')],
        [createEdge({ id: 'e1', type, from: 'a', to: 'b' })],
        { e1: [] },
      ),
      { kind: 'edge', edgeId: 'e1' },
    );
    const header = await screen.findByTestId('contracts-sides');
    const cards = [...header.querySelectorAll('[data-end]')].map(
      (element) => element.textContent ?? '',
    );

    expect(cards[0]).toContain(left);
    expect(cards[1]).toContain(right);
  });

  it('an edge with a queue: the participant and the queue', async () => {
    mount(
      newStore(
        [createNode('s', 'service', 'S'), createNode('q', 'queue', 'Q')],
        [createEdge({ id: 'e1', type: 'async', from: 's', to: 'q' })],
        { e1: [] },
      ),
      { kind: 'edge', edgeId: 'e1' },
    );
    const header = await screen.findByTestId('contracts-sides');
    const cards = [...header.querySelectorAll('[data-end]')].map(
      (element) => element.textContent ?? '',
    );

    expect(cards[0]).toContain('participant');
    expect(cards[1]).toContain('queue');
  });
});

describe('row: "+N" with 11 codes', () => {
  it('the DOM holds the first 6 badges and a "+5" pill with a tooltip; the full list is in the accessible name', async () => {
    const responses = Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, status: 200 + i }));
    const [nodes, edges] = webApi();

    mount(newStore([...nodes], [...edges], { e1: [http('c', { title: 'Many', responses })] }), {
      kind: 'edge',
      edgeId: 'e1',
    });
    const row = await screen.findByTestId('contract-row');

    expect(within(row).getByText('+5')).toBeTruthy();
    expect(within(row).getByText('205')).toBeTruthy();
    expect(within(row).queryByText('206')).toBeNull();
    expect(rowButton(row).getAttribute('aria-label')).toContain('210');
  });
});

describe('detail: captions under the arrows', () => {
  const open = async (contract: Contract, type = 'http') => {
    const user = userEvent.setup();

    mount(
      newStore(
        [createNode('a', 'service', 'A'), createNode('b', 'service', 'B')],
        [createEdge({ id: 'e1', type, from: 'a', to: 'b' })],
        {
          e1: [contract],
        },
      ),
      { kind: 'edge', edgeId: 'e1' },
    );
    await user.click(rowButton(await screen.findByTestId('contract-row')));

    return screen.getByTestId('contract-detail');
  };

  const field = (name: string) => ({ id: `f-${name}`, name, type: 'string' });

  it('HTTP: the body field names under the request', async () => {
    const detail = await open(
      http('c', { title: 'T', body: [field('username'), field('password')] }),
    );

    expect(
      within(detail).getByText('username, password', { selector: 'span.text-faint' }),
    ).toBeTruthy();
  });

  it('HTTP: no caption without body fields', async () => {
    const detail = await open(http('c', { title: 'T' }));

    expect(detail.querySelector('span.text-center.text-faint')).toBeNull();
  });

  it('WebSocket: "when it arrives" under the arrow of its direction', async () => {
    const detail = await open(
      {
        id: 'c',
        form: 'websocket',
        message: { name: 'subscribe', direction: 'forward' },
        replies: [
          { id: 'r1', name: 'tick', direction: 'backward', when: 'on every price change' },
          { id: 'r2', name: 'ack', direction: 'backward', when: 'right away' },
        ],
      } as Contract,
      'websocket',
    );

    expect(within(detail).getByText('on every price change; right away')).toBeTruthy();
  });

  it('Data: "where the id is"; Generic: the input fields', async () => {
    const data = await open(
      {
        id: 'c',
        form: 'data',
        operation: 'read',
        object: 'orders',
        condition: [field('id')],
      } as Contract,
      'data',
    );

    expect(within(data).getByText('where id', { selector: 'span.text-faint' })).toBeTruthy();
    cleanup();
    const generic = await open(
      {
        id: 'c',
        form: 'generic',
        operation: 'Upload',
        input: [field('file'), field('size')],
      } as Contract,
      'generic',
    );

    expect(within(generic).getByText('file, size', { selector: 'span.text-faint' })).toBeTruthy();
  });

  it('more than 6 names: the first 6 and "+N"', () => {
    const body = Array.from({ length: 8 }, (_, i) => field(`p${i}`));

    expect(stepCaptions(http('c', { body })).request).toEqual({
      key: null,
      text: 'p0, p1, p2, p3, p4, p5 +2',
    });
  });
});

describe('detail: an unknown form is read only, JSON without a choice by form', () => {
  it('a mark, a CodeBlock with the source JSON, not a single section of the form', async () => {
    const user = userEvent.setup();
    const [nodes, edges] = webApi();
    const raw = { id: 'x1', form: 'soap', action: 'Ping', extra: { a: 1 } } as unknown as Contract;

    mount(newStore([...nodes], [...edges], { e1: [raw] }), { kind: 'edge', edgeId: 'e1' });
    await user.click(rowButton(await screen.findByTestId('contract-row')));
    const detail = screen.getByTestId('contract-detail');

    expect(within(detail).getAllByText('unknown form').length).toBeGreaterThan(0);
    expect(detail.textContent).toContain('"action": "Ping"');
    expect(detail.querySelector('[data-section]')).toBeNull();
  });
});

describe('loading and blocking: "Try again" and "Start over"', () => {
  const io: ContractsBlock = { code: 'io', path: 'schemas/a.contracts.json' };
  const [nodes, edges] = webApi();
  const selection = { kind: 'edge', edgeId: 'e1' } as const;

  it('"Try again": blocked → loading → blocked for the same reason; "still could not be read", focus on "Try again"', async () => {
    const user = userEvent.setup();
    const store = newStore([...nodes], [...edges], io);
    let settle = () => {};
    const onRetry = vi.fn(() => {
      const token = store.getState().beginContractsLoad();

      settle = () =>
        act(() => {
          store.getState().settleContractsLoad(token, { kind: 'blocked', block: { ...io } });
        });
    });

    mount(store, selection, { onRetry });
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('button', { name: 'Reading…' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(screen.getByTestId('contracts-view').dataset['phase']).toBe('loading');
    settle();
    await waitFor(() =>
      expect(screen.getByTestId('contracts-view').dataset['phase']).toBe('blocked'),
    );
    await waitFor(() =>
      expect(withinStatus().getByText('The contracts file still could not be read')).toBeTruthy(),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Try again' })),
    );
    expect(screen.getAllByTestId('contracts-announcement')).toHaveLength(1);
  });

  it('"Try again": blocked → loading → ready; the list and focus on the first row', async () => {
    const user = userEvent.setup();
    const store = newStore([...nodes], [...edges], io);
    let settle = () => {};
    const onRetry = vi.fn(() => {
      const token = store.getState().beginContractsLoad();

      settle = () =>
        act(() => {
          store.getState().settleContractsLoad(token, {
            kind: 'doc',
            doc: {
              ...emptyContractsFile('sch_1'),
              edges: { e1: [http('c1', { title: 'Token' })] },
            },
          });
        });
    });

    mount(store, selection, { onRetry });
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(screen.getByTestId('contracts-view').dataset['phase']).toBe('loading');
    settle();
    await screen.findByText('1 contract');
    await waitFor(() =>
      expect((document.activeElement as HTMLElement).dataset['rowKey']).toBe('e1/c1'),
    );
    expect(screen.queryByTestId('contracts-block-text')).toBeNull();
  });

  it('"Start over": the announcement never names the copy (the bar does), neither for a missing file nor a damaged one', async () => {
    const user = userEvent.setup();
    const onStartOver = vi
      .fn()
      .mockResolvedValueOnce({ copy: 'schemas/a.contracts.20261218T101500Z.bak.json' })
      .mockResolvedValueOnce({ copy: 'schemas/a.contracts.20261218T101500Z.bak.json' });
    const missing: ContractsBlock = {
      code: 'missing',
      path: 'schemas/a.contracts.json',
      expected: 2,
    };
    const store = newStore([...nodes], [...edges], missing);

    mount(store, selection, { onStartOver });
    await user.click(await screen.findByRole('button', { name: 'Start over' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start over' }),
    );
    await waitFor(() => expect(withinStatus().getByText('Contracts started over')).toBeTruthy());
    expect(screen.queryByText(/Copy:/)).toBeNull();
    expect(screen.getAllByTestId('contracts-announcement')).toHaveLength(1);
    cleanup();
    const corrupt: ContractsBlock = {
      code: 'corrupt',
      path: 'schemas/a.contracts.json',
      reason: { kind: 'json', line: 3 },
    };

    mount(newStore([...nodes], [...edges], corrupt), selection, { onStartOver });
    await user.click(await screen.findByRole('button', { name: 'Start over' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start over' }),
    );
    await waitFor(() => expect(withinStatus().getByText('Contracts started over')).toBeTruthy());
  });

  it.each([
    ['foreign', 'Платежи', 'Платежи'],
    ['conflict', undefined, 'sch_2'],
  ] as const)(
    '%s: the owner schema name from schemaNameOf, the id without a name',
    async (code, name, shown) => {
      const block: ContractsBlock = { code, path: 'schemas/a.contracts.json', ownerId: 'sch_2' };

      mount(newStore([...nodes], [...edges], block), selection, {
        schemaNameOf: (id) => (id === 'sch_2' ? name : undefined),
      });
      const text = await screen.findByTestId('contracts-block-text');

      expect(text.textContent).toContain(`“${shown}”`);
    },
  );
});

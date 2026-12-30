// The warning about messages of one name described differently; the texts are typed by hand.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createEdge, mount, newStore } from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode } from '@/model/fixtures-graph';

afterEach(cleanup);

let sequenceNumber = 0;

interface MessageBody {
  description: string;
  extra?: RawRecord;
}

function message(
  name: string,
  direction: 'forward' | 'backward',
  { description, extra = {} }: MessageBody,
) {
  return {
    id: `m${sequenceNumber++}`,
    form: 'async',
    name,
    direction,
    description,
    ...extra,
  } as unknown as Contract;
}

function nodes() {
  return [
    createNode('s1', 'service', 'Orders'),
    createNode('q', 'queue', 'order-events'),
    createNode('s2', 'service', 'Billing'),
    createNode('s3', 'service', 'Audit'),
  ];
}

function createFirstEdge() {
  return createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' });
}

function createSecondEdge() {
  return createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' });
}

function createThirdEdge() {
  return createEdge({ id: 'e3', type: 'async', from: 'q', to: 's3' });
}

const chain = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] } as const;

// `e1`: `forward` publishes; `e2`: `backward` publishes.
function firstPublisher(description: string, name = 'OrderCreated', extra: RawRecord = {}) {
  return message(name, 'forward', { description, extra });
}

function secondPublisher(description: string, name = 'OrderCreated', extra: RawRecord = {}) {
  return message(name, 'backward', { description, extra });
}

function openers() {
  return screen.queryAllByRole('button', {
    name: /^(Contracts |Open on connection |Контракты |Контракти |Открыть на связи |Відкрити на зв)/,
  });
}

function names(list: HTMLElement[]) {
  return list.map((element) => element.textContent);
}

const WARN = '1 message matches by name but is described differently';

async function expectTabOrder(user: ReturnType<typeof userEvent.setup>, buttons: HTMLElement[]) {
  for (const button of buttons) {
    await user.tab();
    expect(document.activeElement).toBe(button);
  }
}

describe('S-1 empty chain says about the difference', () => {
  it('title focused, text, warning after the text, only two buttons, each to its edge', async () => {
    const onSelectionChange = vi.fn();
    const store = newStore(nodes(), [createFirstEdge(), createSecondEdge()], {
      e1: [firstPublisher('a')],
      e2: [secondPublisher('b')],
    });

    mount(store, chain, { onSelectionChange });
    const note = await screen.findByTestId('contracts-chain-conflicts');
    const empty = screen.getByTestId('contracts-empty');
    const title = within(empty).getByRole('heading');

    await vi.waitFor(() => expect(document.activeElement).toBe(title));
    expect(empty.textContent!.length).toBeGreaterThan(title.textContent!.length);
    expect(empty.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.textContent).toContain(WARN);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(openers()).toHaveLength(2);
    expect(within(note).getAllByRole('button')).toEqual(openers());
    expect(within(empty).queryAllByRole('button')).toHaveLength(0);
    expect(names(openers())).toEqual([
      'Contracts Orders — order-events',
      'Contracts order-events — Billing',
    ]);
    const user = userEvent.setup();

    await expectTabOrder(user, openers());
    await user.click(openers()[1]!);
    await user.click(openers()[0]!);
    expect(onSelectionChange.mock.calls).toEqual([
      [{ kind: 'edge', edgeId: 'e2' }],
      [{ kind: 'edge', edgeId: 'e1' }],
    ]);
  });
});

describe('S-6 edge drawn earlier in the schema', () => {
  it('no rows, no status count, number 1, each button opens the edge it names', async () => {
    const onSelectionChange = vi.fn();
    const store = newStore(nodes(), [createSecondEdge(), createFirstEdge()], {
      e1: [firstPublisher('a')],
      e2: [secondPublisher('b')],
    });

    mount(store, chain, { onSelectionChange });
    const note = await screen.findByTestId('contracts-chain-conflicts');

    expect(note.textContent).toContain(WARN);
    expect(document.querySelectorAll('[data-row-key]')).toHaveLength(0);
    // The announcement, if there is one, has had time to appear; another case proves that it does
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The announcement on entry counts no shared messages: a difference in description does not make one
    expect(screen.getByRole('status').textContent).toBe('List opened: 0 messages');
    const user = userEvent.setup();

    for (const opener of openers()) {
      const want = opener.textContent!.includes('Billing') ? 'e2' : 'e1';

      await user.click(opener);
      expect(onSelectionChange).toHaveBeenLastCalledWith({ kind: 'edge', edgeId: want });
    }

    expect(onSelectionChange).toHaveBeenCalledTimes(2);
  });
});

describe('S-3 list with a shared message and a different one', () => {
  it('one row, count of one, warning under the list with Open on connection buttons', async () => {
    const store = newStore(nodes(), [createFirstEdge(), createSecondEdge()], {
      e1: [firstPublisher('p', 'Paid'), firstPublisher('a')],
      e2: [message('Paid', 'forward', { description: 'p' }), secondPublisher('b')],
    });

    mount(store, chain);
    const note = await screen.findByTestId('contracts-chain-conflicts');
    const rows = document.querySelectorAll('[data-row-key]');

    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('Paid');
    await vi.waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/\b1 message\b/));
    expect(screen.queryByTestId('contracts-empty')).toBeNull();
    expect(rows[0]!.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.textContent).toContain(WARN);
    expect(openers()).toHaveLength(2);
    expect(within(note).getAllByRole('button')).toEqual(openers());
    expect(names(openers()).every((name) => name!.startsWith('Open on connection '))).toBe(true);
  });
});

describe('S-4 no false difference', () => {
  const field = (id: string) => ({ payload: [{ id, name: 'orderId', type: 'string' }] });
  const rows: [string, Record<'e1' | 'e2' | 'e3', Contract[]>][] = [
    [
      'field ids differ',
      {
        e1: [firstPublisher('a', 'M', field('p1'))],
        e2: [secondPublisher('a', 'M', field('p2'))],
        e3: [],
      },
    ],
    [
      'responsibility differs',
      {
        e1: [firstPublisher('a', 'M', { responsibility: { from: 'x' } })],
        e2: [secondPublisher('a', 'M', { responsibility: { to: 'y' } })],
        e3: [],
      },
    ],
    [
      'different channels',
      {
        e1: [firstPublisher('a', 'M', { channel: 'c1' })],
        e2: [secondPublisher('b', 'M', { channel: 'c2' })],
        e3: [],
      },
    ],
    [
      'only on the first edge, both roles',
      {
        e1: [firstPublisher('a', 'M'), message('M', 'backward', { description: 'b' })],
        e2: [],
        e3: [],
      },
    ],
    [
      'unnamed and blank',
      {
        e1: [firstPublisher('a', ''), firstPublisher('a', '  ')],
        e2: [secondPublisher('b', ''), secondPublisher('b', '  ')],
        e3: [],
      },
    ],
    [
      'third edge differs',
      {
        e1: [firstPublisher('a', 'M')],
        e2: [secondPublisher('a', 'M')],
        e3: [message('M', 'backward', { description: 'z' })],
      },
    ],
    ['second edge has no contracts', { e1: [firstPublisher('a', 'M')], e2: [], e3: [] }],
  ];

  it.each(rows)('%s', async (_, { e1, e2, e3 }) => {
    mount(
      newStore(nodes(), [createFirstEdge(), createSecondEdge(), createThirdEdge()], { e1, e2, e3 }),
      chain,
    );
    const empty = await screen.findByTestId('contracts-empty');

    expect(screen.queryByTestId('contracts-chain-conflicts')).toBeNull();
    expect(openers()).toHaveLength(2);
    expect(within(empty).getAllByRole('button')).toEqual(openers());
    expect(names(openers()).every((name) => name!.startsWith('Contracts '))).toBe(true);
  });
});

describe('S-5 plural forms', () => {
  const texts = {
    ru: [
      '1 сообщение совпадает по имени, но описано по-разному',
      '2 сообщения совпадают по имени, но описаны по-разному',
      '5 сообщений совпадают по имени, но описаны по-разному',
    ],
    uk: [
      '1 повідомлення збігається за іменем, але описане по-різному',
      '2 повідомлення збігаються за іменем, але описані по-різному',
      '5 повідомлень збігаються за іменем, але описані по-різному',
    ],
    en: [
      '1 message matches by name but is described differently',
      '2 messages match by name but are described differently',
      '5 messages match by name but are described differently',
    ],
  } as const;

  for (const language of ['ru', 'uk', 'en'] as const) {
    [1, 2, 5].forEach((count, i) => {
      it(`${language} ${count}`, async () => {
        const list = Array.from({ length: count }, (_, index) => `M${index}`);
        const store = newStore(nodes(), [createFirstEdge(), createSecondEdge()], {
          e1: list.map((name) => firstPublisher('a', name)),
          e2: list.map((name) => secondPublisher('b', name)),
        });

        mount(store, chain, { language });
        const note = await screen.findByTestId('contracts-chain-conflicts');

        expect(note.querySelector('span')!.textContent).toBe(texts[language][i]);
        expect(openers()).toHaveLength(2);
      });
    });
  }
});

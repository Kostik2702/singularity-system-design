// SSD-892 (tester): S-1, S-3, S-4, S-5, S-6 on the screen. Texts are typed from the ticket scenarios by hand.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { edge, mount, newStore, node } from '@/features/contracts/test-support';

afterEach(cleanup);

type Extra = Record<string, unknown>;
let seq = 0;
const msg = (
  name: string,
  direction: 'forward' | 'backward',
  description: string,
  extra: Extra = {},
) =>
  ({
    id: `m${seq++}`,
    form: 'async',
    name,
    direction,
    description,
    ...extra,
  }) as unknown as Contract;
const nodes = () => [
  node('s1', 'service', 'Orders'),
  node('q', 'queue', 'order-events'),
  node('s2', 'service', 'Billing'),
  node('s3', 'service', 'Audit'),
];
const E1 = () => edge({ id: 'e1', type: 'async', from: 's1', to: 'q' });
const E2 = () => edge({ id: 'e2', type: 'async', from: 'q', to: 's2' });
const E3 = () => edge({ id: 'e3', type: 'async', from: 'q', to: 's3' });
const chain = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] } as const;
// e1: forward publishes; e2: backward publishes.
const pub1 = (d: string, name = 'OrderCreated', extra: Extra = {}) =>
  msg(name, 'forward', d, extra);
const pub2 = (d: string, name = 'OrderCreated', extra: Extra = {}) =>
  msg(name, 'backward', d, extra);
const openers = () =>
  screen.queryAllByRole('button', {
    name: /^(Contracts |Open on connection |Контракты |Контракти |Открыть на связи |Відкрити на зв)/,
  });
const names = (list: HTMLElement[]) => list.map((b) => b.textContent);
const WARN = '1 message matches by name but is described differently';

describe('S-1 empty chain says about the difference', () => {
  it('title focused, text, warning after the text, only two buttons, each to its edge', async () => {
    const onSelectionChange = vi.fn();
    const store = newStore(nodes(), [E1(), E2()], { e1: [pub1('a')], e2: [pub2('b')] });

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

    await user.tab();
    expect(document.activeElement).toBe(openers()[0]);
    await user.tab();
    expect(document.activeElement).toBe(openers()[1]);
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
    const store = newStore(nodes(), [E2(), E1()], { e1: [pub1('a')], e2: [pub2('b')] });

    mount(store, chain, { onSelectionChange });
    const note = await screen.findByTestId('contracts-chain-conflicts');

    expect(note.textContent).toContain(WARN);
    expect(document.querySelectorAll('[data-row-key]')).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 100)); // the announcement, if any, is on screen (S-3 is the control)
    // The entry announcement (unchanged by the diff) says zero: the difference is not a shared message.
    expect(screen.getByRole('status').textContent).toBe('List opened: 0 messages');
    const user = userEvent.setup();

    for (const b of openers()) {
      const want = b.textContent!.includes('Billing') ? 'e2' : 'e1';

      await user.click(b);
      expect(onSelectionChange).toHaveBeenLastCalledWith({ kind: 'edge', edgeId: want });
    }

    expect(onSelectionChange).toHaveBeenCalledTimes(2);
  });
});

describe('S-3 list with a shared message and a different one', () => {
  it('one row, count of one, warning under the list with Open on connection buttons', async () => {
    const store = newStore(nodes(), [E1(), E2()], {
      e1: [pub1('p', 'Paid'), pub1('a')],
      e2: [msg('Paid', 'forward', 'p'), pub2('b')],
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
    expect(names(openers()).every((n) => n!.startsWith('Open on connection '))).toBe(true);
  });
});

describe('S-4 no false difference', () => {
  const field = (id: string) => ({ payload: [{ id, name: 'orderId', type: 'string' }] });
  const rows: [string, Contract[], Contract[], Contract[]][] = [
    ['field ids differ', [pub1('a', 'M', field('p1'))], [pub2('a', 'M', field('p2'))], []],
    [
      'responsibility differs',
      [pub1('a', 'M', { responsibility: { from: 'x' } })],
      [pub2('a', 'M', { responsibility: { to: 'y' } })],
      [],
    ],
    [
      'different channels',
      [pub1('a', 'M', { channel: 'c1' })],
      [pub2('b', 'M', { channel: 'c2' })],
      [],
    ],
    ['only on the first edge, both roles', [pub1('a', 'M'), msg('M', 'backward', 'b')], [], []],
    ['unnamed and blank', [pub1('a', ''), pub1('a', '  ')], [pub2('b', ''), pub2('b', '  ')], []],
    ['third edge differs', [pub1('a', 'M')], [pub2('a', 'M')], [msg('M', 'backward', 'z')]],
    ['second edge has no contracts', [pub1('a', 'M')], [], []],
  ];

  it.each(rows)('%s', async (_, e1, e2, e3) => {
    mount(newStore(nodes(), [E1(), E2(), E3()], { e1, e2, e3 }), chain);
    const empty = await screen.findByTestId('contracts-empty');

    expect(screen.queryByTestId('contracts-chain-conflicts')).toBeNull();
    expect(openers()).toHaveLength(2);
    expect(within(empty).getAllByRole('button')).toEqual(openers());
    expect(names(openers()).every((n) => n!.startsWith('Contracts '))).toBe(true);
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

  for (const lang of ['ru', 'uk', 'en'] as const) {
    [1, 2, 5].forEach((n, i) => {
      it(`${lang} ${n}`, async () => {
        const list = Array.from({ length: n }, (_, k) => `M${k}`);
        const store = newStore(nodes(), [E1(), E2()], {
          e1: list.map((m) => pub1('a', m)),
          e2: list.map((m) => pub2('b', m)),
        });

        mount(store, chain, { lang });
        const note = await screen.findByTestId('contracts-chain-conflicts');

        expect(note.querySelector('span')!.textContent).toBe(texts[lang][i]);
        expect(openers()).toHaveLength(2);
      });
    });
  }
});

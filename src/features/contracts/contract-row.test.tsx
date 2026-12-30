import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, mount, newStore, rowButton } from './test-support';

afterEach(cleanup);

/** Words as axe label-content-name-mismatch (WCAG 2.5.3) compares them: without punctuation and letter case. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean);
}

/** The visible text of the button as axe takes it: the text nodes in a row, without the screen-reader-only ones. */
function visibleText(button: HTMLElement): string {
  const clone = button.cloneNode(true) as HTMLElement;

  clone.querySelectorAll('.sr-only').forEach((element) => element.remove());

  return clone.textContent ?? '';
}

const HTTP_TITLED = {
  id: 'c1',
  form: 'http',
  title: 'Выдача токена',
  method: 'POST',
  path: '/oauth/token',
} as Contract;
const HTTP_UNTITLED = { id: 'c2', form: 'http', method: 'GET', path: '/me' } as Contract;

async function buttonOf(contract: Contract): Promise<HTMLElement> {
  const store = newStore(
    [createNode('a', 'service'), createNode('b', 'service')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    { e1: [contract] },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });

  return rowButton(await screen.findByTestId('contract-row'));
}

describe('the name of a list row button contains the visible text', () => {
  it('with a title: the words of the visible text run in the name in a row, from the start', async () => {
    const button = await buttonOf(HTTP_TITLED);
    const visible = words(visibleText(button));
    const name = words(button.getAttribute('aria-label') ?? '');

    expect(visible.length).toBeGreaterThan(1);
    expect(name.slice(0, visible.length)).toEqual(visible);
  });

  it('without a title: the name repeats the visible text, the title and the caption', async () => {
    const button = await buttonOf(HTTP_UNTITLED);

    expect(button.getAttribute('aria-label')).toBe('GET /me, GET /me');
  });

  it('the visible text of the blocks does not run together ("Выдача токенаPOST"): a space between the title and the chain', async () => {
    const button = await buttonOf(HTTP_TITLED);

    expect(visibleText(button)).toBe('Выдача токена POST /oauth/token');
  });

  it('the former facts of the name are in place: the title, the caption', async () => {
    const button = await buttonOf(HTTP_TITLED);

    expect(button.getAttribute('aria-label')).toBe('Выдача токена, POST /oauth/token');
  });
});

/** The name without the "left to right" form: the words on the screen, then the explanations. */
async function nameOf(
  contract: Contract,
  type = 'http',
  extra: Record<string, Contract[]> = {},
): Promise<{ name: string; visible: string }> {
  const store = newStore(
    [createNode('a', 'service'), createNode('b', 'service')],
    [createEdge({ id: 'e1', type, from: 'a', to: 'b' })],
    { e1: [contract], ...extra },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });
  const button = rowButton(await screen.findByTestId('contract-row'));

  return { name: button.getAttribute('aria-label') ?? '', visible: visibleText(button) };
}

describe('name format: the visible text in a row, then the explanations', () => {
  it('outcome labels: "responses" and "errors" do not stand between the digits, they follow the visible text', async () => {
    const { name, visible } = await nameOf({
      ...HTTP_TITLED,
      title: 'Login',
      path: '/login',
      responses: [
        { id: 'r1', status: 200 },
        { id: 'r2', status: 401 },
      ],
    } as Contract);

    expect(name).toBe('Login, POST /login, 200, 401, responses 200, errors 401');
    expect(visible.replace(/\s+/g, ' ').trim()).toBe('Login POST /login 200 401');
  });

  it('the "not filled in" mark: its visible text stays, the long caption goes to the explanations', async () => {
    const { name, visible } = await nameOf({
      id: 'c3',
      form: 'http',
      method: 'POST',
      path: '',
      title: 'Выдача токена',
    } as Contract);

    expect(name).toBe('Выдача токена, not filled in, POST, Contract not filled in');
    expect(visible.replace(/\s+/g, ' ').trim()).toBe('Выдача токена not filled in POST');
  });

  it('chain step roles: the caption with the role goes into the name after the title', async () => {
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
      {
        e1: [
          {
            id: 'm1',
            form: 'async',
            name: 'StockReserved',
            channel: 'stock',
            direction: 'forward',
          } as Contract,
        ],
        e2: [
          {
            id: 'm2',
            form: 'async',
            name: 'StockReserved',
            channel: 'stock',
            direction: 'forward',
          } as Contract,
        ],
      },
    );

    mount(store, { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] });
    const button = rowButton(await screen.findByTestId('contract-row'));

    expect(button.getAttribute('aria-label')).toBe(
      'StockReserved @ stock, StockReserved @ stock · publishes, reads',
    );
  });
});

const ASYNC_BACKWARD = {
  id: 'm1',
  form: 'async',
  name: 'RefundRequested',
  channel: 'refunds',
  direction: 'backward',
} as Contract;

describe('the sides as text under the title', () => {
  it('Async without a queue, against the arrow: "B → A" on screen and in the name, between the title and the caption', async () => {
    const { name, visible } = await nameOf(ASYNC_BACKWARD, 'async');

    expect(visible.replace(/\s+/g, ' ').trim()).toBe(
      'RefundRequested @ refunds b → a RefundRequested @ refunds',
    );
    expect(name).toBe('RefundRequested @ refunds, b → a, RefundRequested @ refunds');
  });

  it('Async along the arrow: "A → B"', async () => {
    const { name } = await nameOf({ ...ASYNC_BACKWARD, direction: 'forward' } as Contract, 'async');

    expect(name).toContain('a → b');
  });

  it('WebSocket: the same sides', async () => {
    const { name } = await nameOf(
      {
        id: 'w1',
        form: 'websocket',
        title: 'Rates',
        path: '/ws/rates',
        message: { name: 'Subscribe', direction: 'forward' },
      } as Contract,
      'websocket',
    );

    expect(name).toContain('a → b');
  });

  it('HTTP: the row has no sides', async () => {
    const { visible } = await nameOf(HTTP_TITLED);

    expect(visible).not.toContain('→');
  });
});

describe('the warning counter in a row', () => {
  const DUP = {
    ...HTTP_TITLED,
    responses: [
      { id: 'r1', status: 200 },
      { id: 'r2', status: 200 },
    ],
  } as Contract;

  it('two warnings: the counter among the marks, the texts at the end of the name', async () => {
    const { name, visible } = await nameOf(DUP);

    expect(visible.replace(/\s+/g, ' ').trim()).toBe(
      'Выдача токена 2 warnings POST /oauth/token 200 200',
    );
    expect(name).toBe(
      'Выдача токена, 2 warnings, POST /oauth/token, 200, 200, responses 200, 200, Code repeats, Code repeats',
    );
  });

  it('one warning is singular', async () => {
    const { name } = await nameOf({ ...HTTP_TITLED, path: 'login' } as Contract);

    expect(name).toContain('1 warning,');
  });

  it('without warnings there is no counter', async () => {
    const { visible } = await nameOf(HTTP_TITLED);

    expect(visible).not.toContain('warning');
  });
});

describe('detail: warnings as a list, read only', () => {
  it('two warnings give two Notice above the sections; without warnings there is no section', async () => {
    const dup = {
      ...HTTP_TITLED,
      responses: [
        { id: 'r1', status: 200 },
        { id: 'r2', status: 200 },
      ],
    } as Contract;

    fireEvent.click(await buttonOf(dup));
    const section = (await screen.findByTestId('contract-detail')).querySelector(
      '[data-section="warnings"]',
    );

    expect(section).not.toBeNull();
    expect(within(section as HTMLElement).getAllByText('Code repeats')).toHaveLength(2);
    cleanup();
    fireEvent.click(await buttonOf(HTTP_TITLED));
    const detail = await screen.findByTestId('contract-detail');

    expect(detail.querySelector('[data-section="warnings"]')).toBeNull();
  });
});

describe('a repeated Async message: the counter and the detail', () => {
  const MESSAGE = {
    id: 'm1',
    form: 'async',
    name: 'PaymentSucceeded',
    channel: 'payments.events',
    direction: 'forward',
  } as Contract;

  it('both repeats: the "1 warning" counter in the row and "Message repeats" in the detail', async () => {
    const store = newStore(
      [createNode('a', 'service'), createNode('b', 'service')],
      [createEdge({ id: 'e1', type: 'async', from: 'a', to: 'b' })],
      { e1: [MESSAGE, { ...MESSAGE, id: 'm2' } as Contract] },
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    const buttons = (await screen.findAllByTestId('contract-row')).map(rowButton);

    for (const button of buttons) {
      expect(visibleText(button)).toContain('1 warning');
      expect(button.getAttribute('aria-label')).toContain('Message repeats');
    }

    fireEvent.click(buttons[0]!);
    const detail = await screen.findByTestId('contract-detail');

    expect(within(detail).getByText('Message repeats')).toBeTruthy();
  });

  it('different names are not a repeat', async () => {
    const store = newStore(
      [createNode('a', 'service'), createNode('b', 'service')],
      [createEdge({ id: 'e1', type: 'async', from: 'a', to: 'b' })],
      { e1: [MESSAGE, { ...MESSAGE, id: 'm2', name: 'Other' } as Contract] },
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });

    for (const row of await screen.findAllByTestId('contract-row')) {
      expect(visibleText(rowButton(row))).not.toContain('warning');
    }
  });
});

describe('the tooltip of an arrow caption', () => {
  const titlesOf = (button: HTMLElement) =>
    [...button.querySelectorAll('li[data-step] > span:not([aria-hidden])')].map((element) =>
      element.getAttribute('title'),
    );

  it('the caption gives its full text, the outcome arrow gives all the labels, not only the first six', async () => {
    const codes = [200, 201, 204, 400, 401, 403, 404, 500];
    const responses = codes.map((status) => ({ id: `r${status}`, status }));
    const button = await buttonOf({ ...HTTP_TITLED, responses } as Contract);

    expect(titlesOf(button)).toEqual([
      'POST /oauth/token',
      '200, 201, 204, 400, 401, 403, 404, 500',
    ]);
  });

  it('an empty caption gives no tooltip', async () => {
    const empty = { id: 'c3', form: 'async', name: '', direction: 'forward', title: 'T' };
    const button = await buttonOf(empty as Contract);

    expect(titlesOf(button)).toEqual([null]);
  });
});

describe('the focus ring of a row', () => {
  it('is drawn inside the row: content-visibility clips beyond its border; a plain offset class loses to focusRing', async () => {
    const button = await buttonOf(HTTP_TITLED);

    expect(button.classList).toContain('focus-visible:-outline-offset-2');
    expect(button.classList).not.toContain('-outline-offset-2');
    expect(button.closest('li')?.style.contentVisibility).toBe('auto');
  });
});

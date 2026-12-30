import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, http, mount, newStore } from '@/features/contracts/test-support';

afterEach(cleanup);

const nodes = [createNode('a', 'client', 'Web App'), createNode('b', 'service', 'API')];

/** Opens the only contract of connection e1 and returns the accessible names of all "Copy…" buttons. */
async function copyNames(type: string, contract: Contract, language: 'en' | 'ru' = 'en') {
  const user = userEvent.setup();

  mount(
    newStore(nodes, [createEdge({ id: 'e1', type, from: 'a', to: 'b' })], { e1: [contract] }),
    {
      kind: 'edge',
      edgeId: 'e1',
    },
    { language },
  );
  await user.click(
    await screen.findByTestId('contract-row').then((element) => element.querySelector('button')!),
  );
  await waitFor(() => expect(screen.getByTestId('contract-detail')).toBeTruthy());
  const prefix = language === 'en' ? 'Copy' : 'Копировать';

  return screen
    .getAllByRole('button')
    .map((element) => element.getAttribute('aria-label') ?? element.textContent ?? '')
    .filter((name) => name.startsWith(prefix));
}

function unique(names: string[]) {
  expect(new Set(names).size).toBe(names.length);
}

describe('the names of the copy buttons on a card are distinct', () => {
  it('HTTP: the request and the 200 and 409 responses with examples', async () => {
    const names = await copyNames(
      'http',
      http('c1', {
        title: 'Token',
        example: '{"q":1}',
        responses: [
          { id: 'r1', status: 200, example: '{"ok":true}' },
          { id: 'r2', status: 409, example: '{"err":"dup"}' },
        ],
      }),
    );

    expect(names).toEqual([
      'Copy: Request body example',
      'Copy: Response body example, 200',
      'Copy: Response body example, 409',
    ]);
    unique(names);
    expect(screen.getAllByRole('button', { name: /^Copy:/ })[0]!.textContent).toBe('Copy');
  });

  it('ru: the visible text "Копировать", the name with the caption and the code', async () => {
    const names = await copyNames(
      'http',
      http('c1', {
        title: 'Token',
        responses: [{ id: 'r1', status: 409, example: '{"err":"dup"}' }],
      }),
      'ru',
    );

    expect(names).toEqual(['Копировать: Пример тела ответа, 409']);
  });

  it('gRPC: the request and the response', async () => {
    const names = await copyNames('grpc', {
      id: 'g1',
      form: 'grpc',
      service: 'Svc',
      method: 'Get',
      call: 'unary',
      request: { example: '{"a":1}' },
      response: { example: '{"b":2}' },
    } as Contract);

    expect(names).toEqual(['Copy: Request body example', 'Copy: Response body example']);
    unique(names);
  });

  it('WebSocket: a message and responses with a code name', async () => {
    const names = await copyNames('websocket', {
      id: 'w1',
      form: 'websocket',
      message: { name: 'Hello', direction: 'forward', example: '{"h":1}' },
      replies: [
        { id: 'p1', name: 'Ack', direction: 'backward', example: '{"a":1}' },
        { id: 'p2', name: 'Nack', direction: 'backward', example: '{"n":1}' },
      ],
    } as Contract);

    expect(names).toEqual([
      'Copy: Message example, Hello',
      'Copy: Message example, Ack',
      'Copy: Message example, Nack',
    ]);
    unique(names);
  });

  it('the generic form (unknown edge type): the input and output examples', async () => {
    const generic = await copyNames('custom', {
      id: 'x1',
      form: 'generic',
      operation: 'run',
      inputExample: '{"i":1}',
      outputExample: '{"o":1}',
    } as Contract);

    expect(generic).toEqual(['Copy: Input example', 'Copy: Output example']);
    unique(generic);
  });

  it('equal names get an ordinal number: two WebSocket responses with one name', async () => {
    const names = await copyNames('websocket', {
      id: 'w1',
      form: 'websocket',
      message: { name: 'Hello', direction: 'forward', example: '{"h":1}' },
      replies: [
        { id: 'p1', name: 'Ack', direction: 'backward', example: '{"a":1}' },
        { id: 'p2', name: 'Ack', direction: 'backward', example: '{"a":2}' },
      ],
    } as Contract);

    expect(names).toEqual([
      'Copy: Message example, Hello',
      'Copy: Message example, Ack (1)',
      'Copy: Message example, Ack (2)',
    ]);
  });

  it('two HTTP responses without a status get numbers 1 and 2; a name that does not repeat has no number', async () => {
    const names = await copyNames(
      'http',
      http('c1', {
        example: '{"q":1}',
        responses: [
          { id: 'r1', example: '{"a":1}' },
          { id: 'r2', example: '{"a":2}' },
        ],
      }),
    );

    expect(names).toEqual([
      'Copy: Request body example',
      'Copy: Response body example (1)',
      'Copy: Response body example (2)',
    ]);
  });

  it('raw JSON of an undescribed form: the name is the block caption', async () => {
    const user = userEvent.setup();

    mount(
      newStore(nodes, [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })], {
        e1: [{ id: 'z1', form: 'http' } as Contract],
      }),
      { kind: 'edge', edgeId: 'e1' },
    );
    await user.click(
      await screen.findByTestId('contract-row').then((element) => element.querySelector('button')!),
    );
    const detail = await screen.findByTestId('contract-detail');
    const raw = [...detail.querySelectorAll('button')].filter(
      (button) => button.textContent === 'Copy',
    );

    expect(raw.map((button) => button.getAttribute('aria-label'))).toEqual(['Copy: http']);
  });

  it('a literal caption already holds number 1 of "Ack": the numbering skips it, all names are unique', async () => {
    const names = await copyNames('websocket', {
      id: 'w1',
      form: 'websocket',
      message: { name: 'Hello', direction: 'forward', example: '{"h":1}' },
      replies: [
        { id: 'p1', name: 'Ack (1)', direction: 'backward', example: '{"a":1}' },
        { id: 'p2', name: 'Ack', direction: 'backward', example: '{"a":2}' },
        { id: 'p3', name: 'Ack', direction: 'backward', example: '{"a":3}' },
      ],
    } as Contract);

    expect(names).toEqual([
      'Copy: Message example, Hello',
      'Copy: Message example, Ack (1)',
      'Copy: Message example, Ack (2)',
      'Copy: Message example, Ack (3)',
    ]);
    unique(names);
  });

  it('captions that differ only in spaces are told apart by the accessible name (accname)', async () => {
    const names = await copyNames('websocket', {
      id: 'w1',
      form: 'websocket',
      message: { name: 'Hello', direction: 'forward', example: '{"h":1}' },
      replies: [
        { id: 'p1', name: 'Ack', direction: 'backward', example: '{"a":1}' },
        { id: 'p2', name: 'Ack ', direction: 'backward', example: '{"a":2}' },
        { id: 'p3', name: ' Ack', direction: 'backward', example: '{"a":3}' },
      ],
    } as Contract);

    expect(names).toEqual([
      'Copy: Message example, Hello',
      'Copy: Message example, Ack (1)',
      'Copy: Message example, Ack (2)',
      'Copy: Message example, Ack (3)',
    ]);
    unique(names);
  });

  it('a double-spaced literal caption holds number 1 of "Ack": the two "Ack" captions skip it', async () => {
    const names = await copyNames('websocket', {
      id: 'w1',
      form: 'websocket',
      message: { name: 'Hello', direction: 'forward', example: '{"h":1}' },
      replies: [
        { id: 'p1', name: 'Ack', direction: 'backward', example: '{"a":1}' },
        { id: 'p2', name: 'Ack  (1)', direction: 'backward', example: '{"a":2}' },
        { id: 'p3', name: 'Ack', direction: 'backward', example: '{"a":3}' },
      ],
    } as Contract);

    expect(names).toEqual([
      'Copy: Message example, Hello',
      'Copy: Message example, Ack (2)',
      'Copy: Message example, Ack (1)',
      'Copy: Message example, Ack (3)',
    ]);
    unique(names);
  });

  it('tab and line break in a caption collapse to a space: "Ack\\tx", "Ack x", "Ack\\nx" are numbered one to three', async () => {
    const names = await copyNames('websocket', {
      id: 'w1',
      form: 'websocket',
      message: { name: 'Hello', direction: 'forward', example: '{"h":1}' },
      replies: [
        { id: 'p1', name: 'Ack\tx', direction: 'backward', example: '{"a":1}' },
        { id: 'p2', name: 'Ack x', direction: 'backward', example: '{"a":2}' },
        { id: 'p3', name: 'Ack\nx', direction: 'backward', example: '{"a":3}' },
      ],
    } as Contract);

    expect(names).toEqual([
      'Copy: Message example, Hello',
      'Copy: Message example, Ack x (1)',
      'Copy: Message example, Ack x (2)',
      'Copy: Message example, Ack x (3)',
    ]);
    unique(names);
  });

  it('a literal caption with a tab holds number 1 of "Ack" once spaces collapse: the two "Ack" get 2 and 3', async () => {
    const names = await copyNames('websocket', {
      id: 'w1',
      form: 'websocket',
      message: { name: 'Hello', direction: 'forward', example: '{"h":1}' },
      replies: [
        { id: 'p1', name: 'Ack', direction: 'backward', example: '{"a":1}' },
        { id: 'p2', name: 'Ack', direction: 'backward', example: '{"a":2}' },
        { id: 'p3', name: 'Ack\t (1)', direction: 'backward', example: '{"a":3}' },
      ],
    } as Contract);

    expect(names).toEqual([
      'Copy: Message example, Hello',
      'Copy: Message example, Ack (2)',
      'Copy: Message example, Ack (3)',
      'Copy: Message example, Ack (1)',
    ]);
    unique(names);
  });
});

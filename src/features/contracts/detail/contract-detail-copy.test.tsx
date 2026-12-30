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

describe('имена кнопок копирования на карточке различимы (WCAG 2.4.6)', () => {
  it('HTTP: запрос и ответы 200 и 409 с примерами', async () => {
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

  it('ru: видимый текст «Копировать», имя с подписью и кодом', async () => {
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

  it('gRPC: запрос и ответ', async () => {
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

  it('WebSocket: сообщение и ответы с кодом-именем', async () => {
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

  it('обобщённая форма (неизвестный тип связи): входной и выходной примеры', async () => {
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

  it('одинаковые имена получают порядковый номер: два ответа WebSocket с одним name', async () => {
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

  it('два HTTP-ответа без status: номера (1), (2); неповторяющееся имя без номера', async () => {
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

  it('сырой JSON неописанной формы: имя — подпись блока', async () => {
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

  it('буквальная подпись «Ack (1)» занята: номер пропускает её, все имена уникальны', async () => {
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

  it('подписи, отличающиеся только пробелами, различимы по доступному имени (accname)', async () => {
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

  it('«Ack  (1)» с двойным пробелом занимает имя «Ack (1)»: номера двух «Ack» его пропускают', async () => {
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

  it('табуляция и перевод строки внутри подписи сводятся к пробелу: «Ack\\tx», «Ack x», «Ack\\nx» — (1)–(3)', async () => {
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

  it('«Ack\\t (1)» (после сведения пробелов — «Ack (1)») занимает номер: два «Ack» получают (2) и (3)', async () => {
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

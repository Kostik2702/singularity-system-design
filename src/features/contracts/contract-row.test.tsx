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

describe('имя кнопки строки списка содержит видимый текст (WCAG 2.5.3, SSD-555)', () => {
  it('с заголовком: слова видимого текста идут в имени подряд, с начала', async () => {
    const button = await buttonOf(HTTP_TITLED);
    const visible = words(visibleText(button));
    const name = words(button.getAttribute('aria-label') ?? '');

    expect(visible.length).toBeGreaterThan(1);
    expect(name.slice(0, visible.length)).toEqual(visible);
  });

  it('без заголовка: имя повторяет видимое - заголовок и подпись (SSD-556, вариант A)', async () => {
    const button = await buttonOf(HTTP_UNTITLED);

    expect(button.getAttribute('aria-label')).toBe('GET /me, GET /me');
  });

  it('видимый текст блоков не слипается («Выдача токенаPOST»): между заголовком и цепочкой есть пробел', async () => {
    const button = await buttonOf(HTTP_TITLED);

    expect(visibleText(button)).toBe('Выдача токена POST /oauth/token');
  });

  it('прежние сведения имени на месте: заголовок, подпись', async () => {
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

describe('формат имени: видимое подряд, затем пояснения (FR-121, SSD-556)', () => {
  it('метки исходов: «ответы» и «ошибки» не стоят между цифрами, а идут после видимого', async () => {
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

  it('отметка «не заполнен»: видимый текст отметки на месте, длинная подпись — в пояснениях', async () => {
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

  it('роли шагов цепочки: подпись с ролью идёт в имени после заголовка', async () => {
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

describe('стороны текстом под заголовком (S-09.1, S-09.2, SSD-563)', () => {
  it('Async без очереди, против стрелки: «B → A» на экране и в имени, между заголовком и подписью', async () => {
    const { name, visible } = await nameOf(ASYNC_BACKWARD, 'async');

    expect(visible.replace(/\s+/g, ' ').trim()).toBe(
      'RefundRequested @ refunds b → a RefundRequested @ refunds',
    );
    expect(name).toBe('RefundRequested @ refunds, b → a, RefundRequested @ refunds');
  });

  it('Async по стрелке: «A → B»', async () => {
    const { name } = await nameOf({ ...ASYNC_BACKWARD, direction: 'forward' } as Contract, 'async');

    expect(name).toContain('a → b');
  });

  it('WebSocket: те же стороны', async () => {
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

  it('HTTP: сторон в строке нет (негатив)', async () => {
    const { visible } = await nameOf(HTTP_TITLED);

    expect(visible).not.toContain('→');
  });
});

describe('счётчик предупреждений в строке (ux.md §2.4, SSD-563)', () => {
  const DUP = {
    ...HTTP_TITLED,
    responses: [
      { id: 'r1', status: 200 },
      { id: 'r2', status: 200 },
    ],
  } as Contract;

  it('два предупреждения: счётчик в ряду отметок, тексты — в конце имени', async () => {
    const { name, visible } = await nameOf(DUP);

    expect(visible.replace(/\s+/g, ' ').trim()).toBe(
      'Выдача токена 2 warnings POST /oauth/token 200 200',
    );
    expect(name).toBe(
      'Выдача токена, 2 warnings, POST /oauth/token, 200, 200, responses 200, 200, Code repeats, Code repeats',
    );
  });

  it('одно предупреждение — единственное число', async () => {
    const { name } = await nameOf({ ...HTTP_TITLED, path: 'login' } as Contract);

    expect(name).toContain('1 warning,');
  });

  it('без предупреждений счётчика нет (негатив)', async () => {
    const { visible } = await nameOf(HTTP_TITLED);

    expect(visible).not.toContain('warning');
  });
});

describe('деталь: предупреждения списком, только чтение (ux.md §2.4, SSD-563)', () => {
  it('два предупреждения — два Notice над разделами; без предупреждений секции нет', async () => {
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

describe('повтор сообщения Async (FR-61, S-09.3): счётчик и деталь (SSD-563)', () => {
  const MESSAGE = {
    id: 'm1',
    form: 'async',
    name: 'PaymentSucceeded',
    channel: 'payments.events',
    direction: 'forward',
  } as Contract;

  it('оба повтора: счётчик «1 warning» в строке и «Message repeats» в детали', async () => {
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

  it('разные имена — повтора нет (негатив)', async () => {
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

describe('подсказка подписи стрелки (FR-17, SSD-873)', () => {
  const titlesOf = (button: HTMLElement) =>
    [...button.querySelectorAll('li[data-step] > span:not([aria-hidden])')].map((element) =>
      element.getAttribute('title'),
    );

  it('подпись - свой полный текст, стрелка исходов - все метки, а не только первые шесть', async () => {
    const codes = [200, 201, 204, 400, 401, 403, 404, 500];
    const responses = codes.map((status) => ({ id: `r${status}`, status }));
    const button = await buttonOf({ ...HTTP_TITLED, responses } as Contract);

    expect(titlesOf(button)).toEqual([
      'POST /oauth/token',
      '200, 201, 204, 400, 401, 403, 404, 500',
    ]);
  });

  it('пустая подпись подсказки не даёт (негатив)', async () => {
    const empty = { id: 'c3', form: 'async', name: '', direction: 'forward', title: 'T' };
    const button = await buttonOf(empty as Contract);

    expect(titlesOf(button)).toEqual([null]);
  });
});

describe('рамка фокуса строки (SSD-928)', () => {
  it('рисуется внутри строки: content-visibility срезает всё за её краем; простой класс отступа проигрывает focusRing', async () => {
    const button = await buttonOf(HTTP_TITLED);

    expect(button.classList).toContain('focus-visible:-outline-offset-2');
    expect(button.classList).not.toContain('-outline-offset-2');
    expect(button.closest('li')?.style.contentVisibility).toBe('auto');
  });
});

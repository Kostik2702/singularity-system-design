import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '../../model';
import { edge, mount, newStore, node, rowButton } from './test-support';

afterEach(cleanup);

/** Слова как их сравнивает axe label-content-name-mismatch (WCAG 2.5.3): без пунктуации и регистра. */
const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean);

/** Видимый текст кнопки: как у axe - текстовые узлы подряд, без только-для-читалок. */
function visibleText(button: HTMLElement): string {
  const clone = button.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.sr-only').forEach((el) => el.remove());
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
    [node('a', 'service'), node('b', 'service')],
    [edge('e1', 'http', 'a', 'b')],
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

/** Имя без вида «слева направо»: те же слова, что на экране, затем пояснения (SSD-556, вариант A). */
async function nameOf(
  contract: Contract,
  type = 'http',
  extra: Record<string, Contract[]> = {},
): Promise<{ name: string; visible: string }> {
  const store = newStore(
    [node('a', 'service'), node('b', 'service')],
    [edge('e1', type, 'a', 'b')],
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
      [node('s1', 'service', 'S1'), node('q', 'queue', 'Q'), node('s2', 'service', 'S2')],
      [edge('e1', 'async', 's1', 'q'), edge('e2', 'async', 'q', 's2')],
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

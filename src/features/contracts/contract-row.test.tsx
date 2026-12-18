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

  it('без заголовка: имя без повтора подписи (формат имени - SSD-556)', async () => {
    const button = await buttonOf(HTTP_UNTITLED);
    expect(button.getAttribute('aria-label')).toBe('GET /me');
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

// SSD-479 CT-T6: миры и помощники «двух файлов» для undo-*/save-*/faults-*/export-*/compat-* (зона CT-T6;
// общий мир CT-T5 — tests/e2e/contracts/support/world.ts). Ожидания — из сценариев requirements.md US-14…US-17,
// а не из кода: значения контрактов заданы здесь руками.
import { expect, type Locator, type Page } from '@playwright/test';
import { tid } from '../../e2e/editor/support';
import { fileText, http, type World } from '../../e2e/contracts/support/world';

export type Rec = Record<string, unknown> & { id: string };
export type CFile = { formatVersion?: number; schemaId?: string; edges: Record<string, Rec[]> };

export const UNDO = 'ControlOrMeta+z';
export const REDO = 'ControlOrMeta+Shift+z';

/** «Выдача токена» из предыстории US-14: POST /oauth/token, тело username/password (оба обязательные), ответы 200 и 401. */
export const TOKEN = http('c_token', {
  title: 'Issue token',
  method: 'POST',
  path: '/oauth/token',
  description: 'abc',
  body: [
    { id: 'f_user', name: 'username', type: 'string', required: true },
    { id: 'f_pass', name: 'password', type: 'string', required: true },
  ],
  responses: [
    { id: 'r200', status: 200, description: 'token' },
    { id: 'r401', status: 401, description: 'bad credentials' },
  ],
});
export const PROFILE = http('c_profile', { title: 'Profile', method: 'GET', path: '/me' });

/** Предыстория US-14/US-15: Web App → Auth Service (HTTP) с контрактами; Auth Service → Billing — без контрактов. */
export function tokenWorld(contracts: Rec[] = [TOKEN]): World {
  return {
    nodes: [
      { id: 'n_web', type: 'client', name: 'Web App', x: 120, y: 120 },
      { id: 'n_auth', type: 'service', name: 'Auth Service', x: 480, y: 120 },
      { id: 'n_bill', type: 'service', name: 'Billing', x: 480, y: 360 },
    ],
    edges: [
      { id: 'e_web_auth', type: 'http', from: 'n_web', to: 'n_auth' },
      { id: 'e_auth_bill', type: 'http', from: 'n_auth', to: 'n_bill' },
    ],
    contracts: { e_web_auth: contracts },
  };
}

/** Путь файла схемы по пути файла контрактов. */
export const sPathOf = (cPath: string): string => cPath.replace(/\.contracts\.json$/, '.json');

/** Ждёт, пока файл на «диске» хранилища удовлетворит условию; возвращает его текст. */
export async function diskText(
  page: Page,
  path: string,
  until: (text: string | null) => boolean,
): Promise<string | null> {
  let last: string | null = null;
  await expect
    .poll(
      async () => {
        last = await fileText(page, path);
        return until(last);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return last;
}

export async function diskC(
  page: Page,
  cPath: string,
  until: (c: CFile) => boolean,
): Promise<CFile> {
  const text = await diskText(page, cPath, (t) => t !== null && until(JSON.parse(t) as CFile));
  return JSON.parse(text!) as CFile;
}

/** Видимая строка состояния (в виде контрактов лист со своей строкой скрыт, но остаётся в DOM). */
export const saveStatus = (page: Page): Locator =>
  page.locator('[data-testid=save-status]:visible').first();

/** Строка состояния показывает «Saved» (автосохранение дошло до конца). */
export async function saved(page: Page): Promise<void> {
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await expect(saveStatus(page)).toHaveText(/^Saved/);
}

/** Перетаскивание узла мышью (шаг истории «переместить узел»). */
export async function dragNode(page: Page, node: Locator, dx: number, dy: number): Promise<void> {
  const b = (await node.boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 20 });
  await page.mouse.up();
}

export const editor = (page: Page): Locator => tid(page, 'contract-editor');
export const rows = (page: Page): Locator => tid(page, 'contract-row');
export const box = (scope: Locator, name: string): Locator =>
  scope.getByRole('textbox', { name, exact: true });
export const blockOf = (scope: Locator, label: string): Locator =>
  scope
    .locator('[data-block]')
    .filter({ has: scope.page().getByRole('heading', { name: label, exact: true }) });

/** Снимает фокус с поля ввода: сочетания отмены идут в историю схемы, а не в поле (FR-83). */
export async function blurField(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

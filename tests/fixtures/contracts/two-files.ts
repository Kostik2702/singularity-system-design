// SSD-479 CT-T6: миры и помощники «двух файлов» для undo-*/save-*/faults-*/export-*/compat-* (зона CT-T6;
// общий мир CT-T5 — tests/e2e/contracts/support/world.ts). Ожидания — из сценариев requirements.md US-14…US-17,
// а не из кода: значения контрактов заданы здесь руками.
import { expect, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { fileText, http, type World } from '@tests/e2e/contracts/support/world';

export type UnknownRecord = Record<string, unknown> & { id: string };
export type ContractsFile = {
  formatVersion?: number;
  schemaId?: string;
  edges: Record<string, UnknownRecord[]>;
};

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
export function tokenWorld(contracts: UnknownRecord[] = [TOKEN]): World {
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
export function schemaPathOf(contractsPath: string): string {
  return contractsPath.replace(/\.contracts\.json$/, '.json');
}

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

export async function contractsOnDisk(
  page: Page,
  contractsPath: string,
  until: (contractsFile: ContractsFile) => boolean,
): Promise<ContractsFile> {
  const text = await diskText(
    page,
    contractsPath,
    (content) => content !== null && until(JSON.parse(content) as ContractsFile),
  );

  return JSON.parse(text!) as ContractsFile;
}

/** Видимая строка состояния (в виде контрактов лист со своей строкой скрыт, но остаётся в DOM). */
export function saveStatus(page: Page): Locator {
  return page.locator('[data-testid=save-status]:visible').first();
}

/** Строка состояния показывает «Saved» (автосохранение дошло до конца). */
export async function saved(page: Page): Promise<void> {
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await expect(saveStatus(page)).toHaveText(/^Saved/);
}

/** Перетаскивание узла мышью (шаг истории «переместить узел»). */
export async function dragNode(
  page: Page,
  node: Locator,
  { dx, dy }: { dx: number; dy: number },
): Promise<void> {
  const nodeBox = (await node.boundingBox())!;
  const x = nodeBox.x + nodeBox.width / 2;
  const y = nodeBox.y + nodeBox.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 20 });
  await page.mouse.up();
}

export function editor(page: Page): Locator {
  return byTestId(page, 'contract-editor');
}

export function rows(page: Page): Locator {
  return byTestId(page, 'contract-row');
}

export function box(scope: Locator, name: string): Locator {
  return scope.getByRole('textbox', { name, exact: true });
}

export function blockOf(scope: Locator, label: string): Locator {
  return scope
    .locator('[data-block]')
    .filter({ has: scope.page().getByRole('heading', { name: label, exact: true }) });
}

/** Снимает фокус с поля ввода: сочетания отмены идут в историю схемы, а не в поле (FR-83). */
export async function blurField(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/**
 * SSD-893: the copies beside the contracts file `contractsPath` (`<name>.contracts.<time>[-n].bak.json`), path and
 * text. The application writes them, so they are in the snapshot of the storage.
 */
export async function copiesOf(
  page: Page,
  contractsPath: string,
): Promise<{ path: string; text: string }[]> {
  const all = await page.evaluate(() => {
    const snap = JSON.parse(window.sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };

    return snap.nodes
      .filter((node) => node.path.endsWith('.bak.json') && node.data !== undefined)
      .map((node) => ({
        path: node.path,
        text: new TextDecoder().decode(
          Uint8Array.from(atob(node.data!), (character) => character.charCodeAt(0)),
        ),
      }));
  });
  const stem = contractsPath.slice(0, -'.json'.length);

  return all.filter(
    (file) =>
      file.path.startsWith(`${stem}.`) &&
      /^\.\d{8}T\d{6}Z(-\d+)?\.bak\.json$/.test(file.path.slice(stem.length)),
  );
}

/** SSD-893, the table of the ticket, typed by hand: the bar about a copy made for an edge the diagram lacks. */
export const LYING_BAR = {
  ru: (path: string) =>
    `В файле контрактов были контракты связей, которых нет в открытой схеме. Прежний файл сохранён рядом как ${path}; записаны контракты из приложения.`,
  en: (path: string) =>
    `The contracts file had contracts of edges that are not in the open diagram. The previous file has been kept next to it as ${path}; the contracts from the app were saved.`,
  uk: (path: string) =>
    `У файлі контрактів були контракти зв’язків, яких немає у відкритій схемі. Попередній файл збережено поруч як ${path}; записано контракти із застосунку.`,
} as const;
/** One copy with the text `was`, and the bar with its full path; no red bar. */
export async function keptBeside(
  page: Page,
  contractsPath: string,
  { was, language = 'en' }: { was: string; language?: keyof typeof LYING_BAR },
): Promise<Locator> {
  await expect
    .poll(async () => (await copiesOf(page, contractsPath)).map((otherCopy) => otherCopy.text))
    .toEqual([was]);
  const [copy] = await copiesOf(page, contractsPath);
  const bar = page.getByText(LYING_BAR[language](copy!.path), { exact: true });

  await expect(bar).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  return bar;
}

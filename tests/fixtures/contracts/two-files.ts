// Worlds and helpers of "two files" for the undo, save, faults, export and compatibility tests; the expected
// contract values are written here by hand, not taken from the code.
import { expect, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { fileText, type World } from '@tests/e2e/contracts/support/world';
import { createHttpEntry } from '@/model/fixtures-contracts';

export type UnknownRecord = Record<string, unknown> & { id: string };

export interface ContractsFile {
  formatVersion?: number;
  schemaId?: string;
  edges: Record<string, UnknownRecord[]>;
}

export const UNDO = 'ControlOrMeta+z';
export const REDO = 'ControlOrMeta+Shift+z';

/** "Token issue": POST /oauth/token, a body of username and password (both required), responses 200 and 401. */
export const TOKEN = createHttpEntry('c_token', {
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
export const PROFILE = createHttpEntry('c_profile', {
  title: 'Profile',
  method: 'GET',
  path: '/me',
});

/** Web App calls Auth Service (HTTP) with contracts; Auth Service calls Billing without any. */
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

/** The path of the schema file from the path of the contracts file. */
export function schemaPathOf(contractsPath: string): string {
  return contractsPath.replace(/\.contracts\.json$/, '.json');
}

/** Waits until the file on the storage "disk" meets the condition; returns its text. */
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

/** The visible status line (in the contracts view the sheet with its own line is hidden but stays in the DOM). */
export function saveStatus(page: Page): Locator {
  return page.locator('[data-testid=save-status]:visible').first();
}

/** The status line shows "Saved": autosave has finished. */
export async function saved(page: Page): Promise<void> {
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await expect(saveStatus(page)).toHaveText(/^Saved/);
}

/** Drags a node by mouse (the history step "move a node"). */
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

/** Takes the focus off the input field, so that undo keys go to the schema history and not to the field. */
export async function blurField(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/**
 * The copies beside the contracts file `contractsPath` (`<name>.contracts.<time>[-n].bak.json`), path and text.
 * The application writes them, so they are in the snapshot of the storage.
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

/** The bar about a copy made for an edge the diagram lacks, typed by hand. */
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

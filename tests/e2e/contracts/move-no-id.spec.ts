// SSD-672 (перенос проверки SSD-671 для SSD-659): живой путь - Up/Down строки с id через соседа без id; экран,
// файл C после сохранения, Undo (экран и файл после повторного сохранения).
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { AUTH_WORLD, enterContracts, fileText, http, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

function rows(page: Page) {
  return byTestId(page, 'contract-row');
}

function rowTarget(page: Page, i: number) {
  return rows(page).nth(i).locator('[data-row-key]');
}

const UP = { name: 'Move up', exact: true } as const;
const DOWN = { name: 'Move down', exact: true } as const;

async function names(page: Page) {
  const out: string[] = [];
  const count = await rows(page).count();

  for (let i = 0; i < count; i++) {
    out.push(
      (await rowTarget(page, i).getAttribute('aria-label')) ??
        (await rowTarget(page, i).innerText()),
    );
  }

  return out;
}

function shapeOf(text: string | null) {
  if (text === null) {
    return null;
  }

  const doc = JSON.parse(text) as { edges: Record<string, unknown[]> };

  return (doc.edges['e_web_auth'] ?? []).map((contract) =>
    contract === null || typeof contract !== 'object'
      ? contract
      : ((contract as { id?: unknown }).id ?? 'obj-no-id'),
  );
}

async function open(page: Page, records: unknown[]): Promise<string> {
  const { contractsPath } = await openWorld(page, {
    ...AUTH_WORLD,
    contracts: { e_web_auth: records as Record<string, unknown>[] },
  });

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(records.length);

  return contractsPath;
}

function save(page: Page) {
  return page.keyboard.press('ControlOrMeta+s');
}

const CASES: {
  name: string;
  records: unknown[];
  at: number;
  button: { name: string; exact: boolean };
  permutation: number[];
  file: unknown[];
}[] = [
  {
    name: 'E1 [null,c1,c2] Up c1 -> [c1,null,c2]',
    records: [null, http('c1', { title: 'One' }), http('c2', { title: 'Two' })],
    at: 1,
    button: UP,
    permutation: [1, 0, 2],
    file: ['c1', null, 'c2'],
  },
  {
    name: 'E2 [c1,0,c2] Down c1 -> [0,c1,c2]',
    records: [http('c1', { title: 'One' }), 0, http('c2', { title: 'Two' })],
    at: 0,
    button: DOWN,
    permutation: [1, 0, 2],
    file: [0, 'c1', 'c2'],
  },
  {
    name: 'E3 [c1,0,c2] Up c2 -> [c1,c2,0]',
    records: [http('c1', { title: 'One' }), 0, http('c2', { title: 'Two' })],
    at: 2,
    button: UP,
    permutation: [0, 2, 1],
    file: ['c1', 'c2', 0],
  },
];

for (const testCase of CASES) {
  test(`${testCase.name}: экран, файл после сохранения, Undo`, async ({ page }) => {
    const contractsPath = await open(page, testCase.records);
    const before = await names(page);
    const fileBefore = shapeOf(JSON.stringify({ edges: { e_web_auth: testCase.records } }));

    await rows(page).nth(testCase.at).getByRole('button', testCase.button).click();
    await expect.poll(() => names(page)).toEqual(testCase.permutation.map((i) => before[i]));
    await save(page);
    await expect
      .poll(async () => shapeOf(await fileText(page, contractsPath)))
      .toEqual(testCase.file);
    await byTestId(page, 'btn-undo').click();
    await expect.poll(() => names(page)).toEqual(before);
    await save(page);
    await expect.poll(async () => shapeOf(await fileText(page, contractsPath))).toEqual(fileBefore);
  });
}

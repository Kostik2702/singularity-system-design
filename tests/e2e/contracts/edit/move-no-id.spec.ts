// Moving a row past a neighbour without an id: screen, saved file, and undo of both.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { rows } from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import {
  AUTH_WORLD,
  enterContracts,
  fileText,
  openWorld,
  selectEdge,
} from '@tests/e2e/contracts/support/world';
import { rowTarget } from '@tests/e2e/contracts/support/rows';

test.use({ locale: 'en-US' });

const UP = { name: 'Move up', exact: true } as const;
const DOWN = { name: 'Move down', exact: true } as const;

async function names(page: Page) {
  const shown: string[] = [];
  const count = await rows(page).count();

  for (let i = 0; i < count; i++) {
    shown.push(
      (await rowTarget(page, i).getAttribute('aria-label')) ??
        (await rowTarget(page, i).innerText()),
    );
  }

  return shown;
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
    records: [
      null,
      createHttpEntry('c1', { title: 'One' }),
      createHttpEntry('c2', { title: 'Two' }),
    ],
    at: 1,
    button: UP,
    permutation: [1, 0, 2],
    file: ['c1', null, 'c2'],
  },
  {
    name: 'E2 [c1,0,c2] Down c1 -> [0,c1,c2]',
    records: [createHttpEntry('c1', { title: 'One' }), 0, createHttpEntry('c2', { title: 'Two' })],
    at: 0,
    button: DOWN,
    permutation: [1, 0, 2],
    file: [0, 'c1', 'c2'],
  },
  {
    name: 'E3 [c1,0,c2] Up c2 -> [c1,c2,0]',
    records: [createHttpEntry('c1', { title: 'One' }), 0, createHttpEntry('c2', { title: 'Two' })],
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

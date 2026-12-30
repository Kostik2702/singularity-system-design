// SSD-639 (from SSD-635 R6, R7): the field block keeps row cells between renders (SSD-634). An edit after Next lands
// in the shown contract only, and a row's type, required and description show on screen and in the contracts file.
// Results are read from the contracts file in storage (autosave) and from the DOM by roles and names.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  enterContracts,
  fileText,
  http,
  openWorld,
  selectEdge,
  type World,
} from './support/world';

test.use({ locale: 'en-US' });

type UnknownRecord = Record<string, unknown>;
type ContractsFile = { edges: Record<string, UnknownRecord[]> };

function field(id: string, name: string) {
  return { id, name, type: 'string' };
}

function worldOf(first: UnknownRecord[], second: UnknownRecord[]): World {
  return {
    ...AUTH_WORLD,
    contracts: {
      e_web_auth: [
        http('c1', { method: 'POST', path: '/one', title: 'One', body: first }),
        http('c2', { method: 'POST', path: '/two', title: 'Two', body: second }),
      ],
    },
  };
}

const SAME = worldOf([field('fa', 'a'), field('fb', 'b')], [field('fa', 'a'), field('fb', 'b')]);
const FOUR = worldOf(
  [field('fa', 'a'), field('fb', 'b'), field('fc', 'c'), field('fd', 'd')],
  [field('fa', 'w'), field('fb', 'x')],
);

function editor(page: Page) {
  return byTestId(page, 'contract-editor');
}

function rowsOf(page: Page) {
  return editor(page)
    .locator('[data-block]')
    .filter({ has: page.getByRole('heading', { name: 'Request body', exact: true }) })
    .locator('tbody > tr');
}

function nameBox(row: Locator) {
  return row.getByRole('textbox', { name: 'Field', exact: true });
}

async function openEditor(page: Page, world: World, count: number) {
  const { contractsPath } = await openWorld(page, world);

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  await expect(rowsOf(page)).toHaveCount(count);

  return contractsPath;
}

async function readContracts(page: Page, contractsPath: string): Promise<UnknownRecord[][] | null> {
  const text = await fileText(page, contractsPath);

  if (text === null) {
    return null;
  }

  return (JSON.parse(text) as ContractsFile).edges['e_web_auth']!.map(
    (edge) => (edge['body'] as UnknownRecord[]) ?? [],
  );
}

test('R6 Next to a contract with identical fields, then edit name, type and delete: only the shown contract changes', async ({
  page,
}) => {
  const contractsPath = await openEditor(page, SAME, 2);
  const disk = async () => {
    const all = await readContracts(page, contractsPath);

    return all === null
      ? null
      : all.map((body) =>
          body.map((part) => `${String(part['name'])}/${String(part['type'])}`).join(','),
        );
  };

  await page.getByRole('button', { name: 'Next contract' }).click();
  await expect(editor(page).getByRole('textbox', { name: 'Path' })).toHaveValue('/two');
  const name = nameBox(rowsOf(page).nth(0));

  await name.click();
  await name.press('End');
  await name.pressSequentially('2');
  await expect.poll(disk).toEqual(['a/string,b/string', 'a2/string,b/string']);
  await rowsOf(page).nth(1).getByRole('button', { name: 'Delete field b' }).click();
  await expect.poll(disk).toEqual(['a/string,b/string', 'a2/string']);
  await page.getByRole('button', { name: 'Previous contract' }).click();
  await expect(editor(page).getByRole('textbox', { name: 'Path' })).toHaveValue('/one');
  await expect(rowsOf(page)).toHaveCount(2);
  const first = nameBox(rowsOf(page).nth(1));

  await first.click();
  await first.press('End');
  await first.pressSequentially('1');
  await expect.poll(disk).toEqual(['a/string,b1/string', 'a2/string']);
});

test('R7 type, required and description of one row change on screen and in C, undo returns them', async ({
  page,
}) => {
  const contractsPath = await openEditor(page, FOUR, 4);
  const row = rowsOf(page).nth(2);

  await row.getByRole('combobox', { name: 'Type' }).click();
  await page.getByRole('option', { name: 'integer', exact: true }).click();
  await expect(row.getByRole('combobox', { name: 'Type' })).toContainText('integer');
  await row.getByRole('switch', { name: 'Req.' }).click();
  await expect(row.getByRole('switch', { name: 'Req.' })).toBeChecked();
  const description = row.getByRole('textbox', { name: 'Description', exact: true });

  await description.fill('about c');
  const fieldOf = async () => {
    const all = await readContracts(page, contractsPath);

    if (all === null) {
      return 'no file';
    }

    const part = all[0]![2]!;

    return `${String(part['type'])}|${String(part['required'] ?? false)}|${String(part['description'] ?? '')}`;
  };

  await expect.poll(fieldOf).toBe('integer|true|about c');

  for (const other of [0, 1, 3]) {
    await expect(rowsOf(page).nth(other).getByRole('combobox', { name: 'Type' })).toContainText(
      'string',
    );
    await expect(rowsOf(page).nth(other).getByRole('switch', { name: 'Req.' })).not.toBeChecked();
  }

  await page.locator('body').click({ position: { x: 5, y: 5 } });

  for (let i = 0; i < 3; i += 1) {
    await byTestId(page, 'btn-undo').click();
  }

  await expect.poll(fieldOf).toBe('string|false|');
  await expect(row.getByRole('combobox', { name: 'Type' })).toContainText('string');
  await expect(row.getByRole('switch', { name: 'Req.' })).not.toBeChecked();
  await expect(description).toHaveValue('');
});

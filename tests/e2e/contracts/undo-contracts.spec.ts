// Results are read from the contracts file on disk after autosave. See docs/code/testing.md, "tests/e2e/contracts:
// undo".
import { expect, test, type Page } from '@playwright/test';
import { nodeByName, takeSnapshot, byTestId, visibleUndoButton } from '@tests/e2e/editor/support';
import {
  REDO,
  TOKEN,
  UNDO,
  blockOf,
  blurField,
  box,
  contractsOnDisk,
  dragNode,
  editor,
  rows,
  tokenWorld,
  type ContractsFile,
  type UnknownRecord,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

const UNDO_ELSEWHERE = 'The next undo step is on the diagram. Go back to the diagram to undo it';

function token(contractsFile: ContractsFile): UnknownRecord | undefined {
  return contractsFile.edges.e_web_auth?.find((contract) => contract.id === 'c_token');
}

/** Key order is ignored: the file is written by the app serializer, the earlier state by the test */
function norm(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(norm);
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, norm((value as Record<string, unknown>)[key])]),
  );
}

function isSame(left: unknown, right: unknown) {
  return JSON.stringify(norm(left)) === JSON.stringify(norm(right));
}

async function openTokenDetail(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, tokenWorld());

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();

  return contractsPath;
}

/** Each action is exactly one history step; the expected result is written by hand. */
const ACTIONS: [string, (page: Page) => Promise<void>, (contract: UnknownRecord) => boolean][] = [
  [
    'adding a field to the request body',
    async (page) => {
      await editor(page).getByRole('button', { name: 'Add field: Request body' }).click();
    },
    (contract) => (contract.body as UnknownRecord[]).length === 3,
  ],
  [
    'typing in a field name: "password" → "secret"',
    async (page) => {
      await box(blockOf(editor(page), 'Request body').getByRole('row').nth(2), 'Field').fill(
        'secret',
      );
    },
    (contract) => (contract.body as UnknownRecord[])[1]!.name === 'secret',
  ],
  [
    'changing the type of the "username" field to "integer"',
    async (page) => {
      await blockOf(editor(page), 'Request body')
        .getByRole('row')
        .nth(1)
        .getByRole('combobox', { name: 'Type' })
        .click();
      await page.getByRole('option', { name: 'integer', exact: true }).click();
    },
    (contract) => (contract.body as UnknownRecord[])[0]!.type === 'integer',
  ],
  [
    'making the "password" field optional',
    async (page) => {
      await blockOf(editor(page), 'Request body')
        .getByRole('row')
        .nth(2)
        .getByRole('switch', { name: 'Req.' })
        .click();
    },
    (contract) => !(contract.body as UnknownRecord[])[1]!.required,
  ],
  [
    'changing the method to "PUT"',
    async (page) => {
      await editor(page).getByRole('combobox', { name: 'Method' }).click();
      await page.getByRole('option', { name: 'PUT', exact: true }).click();
    },
    (contract) => contract.method === 'PUT',
  ],
  [
    'adding a response',
    async (page) => {
      await editor(page).getByRole('button', { name: 'Add response' }).click();
    },
    (contract) => (contract.responses as UnknownRecord[]).length === 3,
  ],
  [
    'deleting response 401',
    async (page) => {
      await editor(page).getByRole('button', { name: 'Delete response: Response 2' }).click();
    },
    (contract) =>
      (contract.responses as UnknownRecord[]).length === 1 &&
      (contract.responses as UnknownRecord[])[0]!.status === 200,
  ],
  [
    'typing "Выдаёт токен" into the description',
    async (page) => {
      await box(editor(page), 'Behavior').fill('Выдаёт токен');
    },
    (contract) => contract.description === 'Выдаёт токен',
  ],
];

test.describe('each edit is one step', () => {
  for (const [label, act, isAfter] of ACTIONS) {
    test(`${label}: one undo returns to before, one redo to after`, async ({ page }) => {
      const contractsPath = await openTokenDetail(page);
      const before: UnknownRecord = TOKEN; // The contract in the file before the action

      await act(page);
      const after = token(
        await contractsOnDisk(page, contractsPath, (contractsFile) =>
          isAfter(token(contractsFile)!),
        ),
      )!;

      expect(isSame(after, before)).toBe(false);
      await blurField(page);
      await page.keyboard.press(UNDO);
      await contractsOnDisk(page, contractsPath, (contractsFile) =>
        isSame(token(contractsFile), before),
      );
      await page.keyboard.press(REDO);
      await contractsOnDisk(page, contractsPath, (contractsFile) =>
        isSame(token(contractsFile), after),
      );
      // Negative: the neighbouring link of the file got no contracts
      const contractsFile = await contractsOnDisk(page, contractsPath, () => true);

      expect(contractsFile.edges.e_auth_bill ?? []).toHaveLength(0);
    });
  }
});

test('undo of a step outside the selection is unavailable in the contracts view: a tooltip, Ctrl+Z moves no node', async ({
  page,
}) => {
  await openWorld(page, tokenWorld());
  await dragNode(page, nodeByName(page, 'Web App'), { dx: 0, dy: 140 });
  const moved = (await takeSnapshot(page)).nodes.find((node) => node.id === 'n_web')!;

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(visibleUndoButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(visibleUndoButton(page)).toHaveAccessibleDescription(UNDO_ELSEWHERE);
  await blurField(page);
  await page.keyboard.press(UNDO);
  await visibleUndoButton(page).click({ force: true });
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  expect((await takeSnapshot(page)).nodes.find((node) => node.id === 'n_web')).toEqual(moved);
  // Control: the step exists and is undone in the schema view, the node returns
  await expect(visibleUndoButton(page)).toBeEnabled();
  await expect(visibleUndoButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await visibleUndoButton(page).click();
  await expect
    .poll(async () => (await takeSnapshot(page)).nodes.find((node) => node.id === 'n_web')!.y)
    .toBeLessThan(moved.y - 100);
});

test('undoing a contract delete in the schema view: the Contracts count is back to one, with a screen reader message', async ({
  page,
}) => {
  await openWorld(page, tokenWorld());
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/Contracts\s*1$/);
  await visibleUndoButton(page).click();
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Contracts\s*1$/);
  // A screen reader gets the message only from inside a live region
  await expect(
    page
      .locator('[aria-live], [role=status]')
      .filter({ hasText: 'Undone: contracts edit Web App → Auth Service' }),
  ).not.toHaveCount(0);
  // Redo gives "Redone: …" and the contract is gone again
  await byTestId(page, 'btn-redo').click();
  await expect(
    page
      .locator('[aria-live], [role=status]')
      .filter({ hasText: 'Redone: contracts edit Web App → Auth Service' }),
  ).not.toHaveCount(0);
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/Contracts\s*1$/);
});

test('a step of another edge is not undone from this selection', async ({ page }) => {
  await openWorld(page, tokenWorld());
  await selectEdge(page, 'Auth Service', 'Billing');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  // Control: in its own selection the step can be undone, the button has no hint about the schema
  await expect(visibleUndoButton(page)).toBeEnabled();
  await expect(visibleUndoButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(visibleUndoButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(visibleUndoButton(page)).toHaveAccessibleDescription(UNDO_ELSEWHERE);
  await expect(rows(page)).toHaveCount(1);
});

test('navigation writes no history: entry, detail, edit on/off, list, schema', async ({ page }) => {
  await openWorld(page, tokenWorld());
  await expect(visibleUndoButton(page)).toBeDisabled();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(visibleUndoButton(page)).toBeDisabled();
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(visibleUndoButton(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  await expect(visibleUndoButton(page)).toBeDisabled();
  await expect(byTestId(page, 'btn-redo')).toBeDisabled();
});

test('typing in a field is undone by the field itself, the rest of the contract is unchanged', async ({
  page,
}) => {
  const contractsPath = await openTokenDetail(page);
  const behavior = box(editor(page), 'Behavior');

  await expect(behavior).toHaveValue('abc');
  await behavior.click();
  await behavior.press('End');
  await behavior.pressSequentially('d');
  await expect(behavior).toHaveValue('abcd');
  await behavior.press(UNDO);
  await expect(behavior).toHaveValue('abc');
  await expect(behavior).toBeFocused();
  await expect(editor(page)).toBeVisible();
  const contractsFile = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => token(contractsFile)?.description === 'abc',
  );

  expect(token(contractsFile)).toEqual(TOKEN);
});

import { expect, test, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import { alertOf } from '@tests/e2e/shared/locators';
import { expectState, filesOf, PROJECT, reopen, byTestId, isFileLive } from './support';
import { openEdited, rename, takeOut } from './gone-support';
import { queueEdge, backToSheet } from './list-actions';

// The open schema is removed from the project from outside (git, a sync tool) while the person goes on editing.

test.use({ locale: 'en-US' });

const REVERSED = 'Edge from Orders Queue to Order Service';
const FORWARD = 'Edge from Order Service to Orders Queue';

async function moveNode(page: Page): Promise<void> {
  await byTestId(page, 'canvas-node').filter({ hasText: 'Order Service' }).click();
  await page.keyboard.press('ArrowRight');
}

async function quiet(page: Page) {
  await expectState(page, 'saved', 10_000);
  await expect(alertOf(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function readAgain(page: Page, name: string, label: string): Promise<void> {
  await page.reload();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  await reopen(page);
  await expect(queueEdge(page)).toHaveAttribute('aria-label', label);
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toHaveCount(1);
  await expect(byTestId(page, 'contract-row')).toContainText(name);
}

for (const { act, from, direction, name, label } of [
  {
    act: 'edits a contract field',
    from: 'n_o',
    direction: 'forward',
    name: 'Order created v3',
    label: FORWARD,
  },
  {
    act: 'reverses an edge',
    from: 'n_q',
    direction: 'backward',
    name: 'Order created v2',
    label: REVERSED,
  },
  {
    act: 'moves a node',
    from: 'n_o',
    direction: 'forward',
    name: 'Order created v2',
    label: FORWARD,
  },
]) {
  test(`the schema is removed with its files, the user ${act}: schema and contracts on disk`, async ({
    page,
  }) => {
    const { paths, errors } = await openEdited(page);
    const { place } = await filesOf(page, paths);

    if (act !== 'edits a contract field') {
      await backToSheet(page);
    }

    await takeOut(page, paths, [paths.schemaPath, paths.contractsPath]);

    if (act === 'edits a contract field') {
      await rename(page, 'Order created v3');
    } else if (act === 'moves a node') {
      await moveNode(page);
    } else {
      await clickEdge(page, 'e_oq');
      await byTestId(page, 'inspector-reverse').click();
    }

    await expect.poll(() => isFileLive(page, paths.contractsPath), { timeout: 10_000 }).toBe(true);
    // The schema came back with its edits and the window says so; the contracts are in place, so no second sentence.
    const apart = page.getByRole('dialog', { name: 'Diagram saved separately' });

    await expect(apart).toHaveCount(1);
    await expect(apart).toContainText('Your changes were saved as a separate diagram');
    await expect(apart).not.toContainText('contracts were not restored');
    await apart.getByRole('button', { name: 'Keep' }).click();
    await quiet(page);
    const files = await filesOf(page, paths);

    expect(files).toMatchObject({ from, direction, names: [name] });

    if (act === 'moves a node') {
      expect(files.place!.x).toBeGreaterThan(place!.x);
    } else {
      expect(files.place).toEqual(place);
    }

    await readAgain(page, name, label);
    expect(errors).toEqual([]);
  });
}

test('the entry and contracts are removed, the schema file stays: moving a node restores contracts', async ({
  page,
}) => {
  const { paths, errors } = await openEdited(page);
  const { place } = await filesOf(page, paths);

  await backToSheet(page);
  await takeOut(page, paths, [paths.contractsPath]);
  expect(await isFileLive(page, paths.schemaPath)).toBe(true);
  await moveNode(page);
  await expect.poll(() => isFileLive(page, paths.contractsPath), { timeout: 10_000 }).toBe(true);
  await quiet(page);
  const files = await filesOf(page, paths);

  expect(files).toMatchObject({ from: 'n_o', names: ['Order created v2'] });
  expect(files.place!.x).toBeGreaterThan(place!.x);
  await readAgain(page, 'Order created v2', FORWARD);
  expect(errors).toEqual([]);
});

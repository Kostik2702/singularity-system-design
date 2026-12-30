import { expect, test, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import { alerts, expectState, filesOf, PROJECT, reopen, byTestId, isFileLive } from './support';
import { openEdited, rename, takeOut } from './gone-support';

// The open schema is removed from the project from outside (git, a sync tool) while the person goes on editing.

test.use({ locale: 'en-US' });

const REVERSED = 'Edge from Orders Queue to Order Service';
const FORWARD = 'Edge from Order Service to Orders Queue';

function edge(page: Page) {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_oq"]');
}

async function toSheet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(edge(page)).toBeVisible();
}

async function moveNode(page: Page): Promise<void> {
  await byTestId(page, 'canvas-node').filter({ hasText: 'Order Service' }).click();
  await page.keyboard.press('ArrowRight');
}

async function quiet(page: Page) {
  await expectState(page, 'saved', 10_000);
  await expect(alerts(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function readAgain(page: Page, name: string, label: string): Promise<void> {
  await page.reload();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  await reopen(page);
  await expect(edge(page)).toHaveAttribute('aria-label', label);
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toHaveCount(1);
  await expect(byTestId(page, 'contract-row')).toContainText(name);
}

for (const { act, from, direction, name, label } of [
  {
    act: 'правит поле контракта',
    from: 'n_o',
    direction: 'forward',
    name: 'Order created v3',
    label: FORWARD,
  },
  {
    act: 'разворачивает связь',
    from: 'n_q',
    direction: 'backward',
    name: 'Order created v2',
    label: REVERSED,
  },
  {
    act: 'двигает узел',
    from: 'n_o',
    direction: 'forward',
    name: 'Order created v2',
    label: FORWARD,
  },
]) {
  test(`S-23: схему убрали вместе с файлами, человек ${act}: схема и контракты на диске`, async ({
    page,
  }) => {
    const { paths, errors } = await openEdited(page);
    const { place } = await filesOf(page, paths);

    if (act !== 'правит поле контракта') {
      await toSheet(page);
    }

    await takeOut(page, paths, [paths.schemaPath, paths.contractsPath]);

    if (act === 'правит поле контракта') {
      await rename(page, 'Order created v3');
    } else if (act === 'двигает узел') {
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

    if (act === 'двигает узел') {
      expect(files.place!.x).toBeGreaterThan(place!.x);
    } else {
      expect(files.place).toEqual(place);
    }

    await readAgain(page, name, label);
    expect(errors).toEqual([]);
  });
}

test('S-41: убрали запись и контракты, файл схемы на месте: узел двинули, контракты вернулись', async ({
  page,
}) => {
  const { paths, errors } = await openEdited(page);
  const { place } = await filesOf(page, paths);

  await toSheet(page);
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

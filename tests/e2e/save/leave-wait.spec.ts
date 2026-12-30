import { expect, test, type Locator, type Page } from '@playwright/test';
import { enterContracts } from '@tests/e2e/contracts/support/world';
import {
  expectState,
  filesOf,
  openReversed,
  reopen,
  saveButton,
  setDelay,
  status,
  byTestId,
  back,
  leaveDialog,
  projectRow,
} from './support';
import { queueEdge } from './list-actions';

// While leaving waits for a save in progress the sheet is unavailable. Cases W1-W4: tests/e2e/save/TEST-CASES.md.

test.use({ locale: 'en-US' });

/** One write of a reversal is eight storage operations, each with this delay. */
const DELAY = 800;
/** The name is typed during the first write (about 2 s at this delay); leaving waits for the second one too. */
const TYPING_DELAY = 250;
const SAVING = { timeout: 30_000 };

function order(page: Page) {
  return byTestId(page, 'canvas-node').filter({ hasText: 'Order Service' });
}

const REVERSED = 'Edge from Orders Queue to Order Service';

async function drag(page: Page, node: Locator) {
  const box = (await node.boundingBox())!;

  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 120, { steps: 5 });
  await page.mouse.up();
}

type Box = Awaited<ReturnType<Locator['boundingBox']>>;

async function expectSheetStill(page: Page, box: Box): Promise<void> {
  await expect(order(page)).toHaveCount(1);
  expect(await order(page).boundingBox()).toEqual(box);
  await expect(queueEdge(page)).toHaveAttribute('aria-label', REVERSED);
  await expect(leaveDialog(page)).toHaveCount(0);
  await expect(projectRow(page)).toHaveCount(0);
}

test('while leaving waits, neither keys nor the mouse change the sheet', async ({ page }) => {
  const paths = await openReversed(page);
  const before = await filesOf(page, paths);

  expect(before).toMatchObject({ from: 'n_o', direction: 'forward' });
  await order(page).click();
  const box = await order(page).boundingBox();

  await setDelay(page, DELAY);
  await saveButton(page).click();
  await back(page).dblclick();

  for (const key of ['Delete', 'Backspace', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z']) {
    await page.keyboard.press(key);
  }

  for (const key of ['ArrowRight', 'ArrowDown', 'Shift+ArrowRight']) {
    await page.keyboard.press(key);
  }

  await drag(page, order(page));
  await expectState(page, 'saving');
  await expectSheetStill(page, box);
  // The write was still going while the sheet was checked
  await expectState(page, 'saving');

  await expect(projectRow(page)).toHaveCount(1, SAVING);
  await expect(leaveDialog(page)).toHaveCount(0);
  await setDelay(page, 0);
  expect(await filesOf(page, paths)).toEqual({ ...before, from: 'n_q', direction: 'backward' });
  await reopen(page);
  await expect(order(page)).toHaveCount(1);
  await expect(queueEdge(page)).toHaveAttribute('aria-label', REVERSED);
});

test('control: the same keys and mouse act on an available sheet', async ({ page }) => {
  await openReversed(page);
  await order(page).click();
  const start = await order(page).boundingBox();

  await page.keyboard.press('ArrowRight');
  await expect.poll(() => order(page).boundingBox()).not.toEqual(start);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => order(page).boundingBox()).toEqual(start);
  await drag(page, order(page));
  await expect.poll(() => order(page).boundingBox()).not.toEqual(start);
  await page.keyboard.press('Delete');
  await expect(order(page)).toHaveCount(0);
});

for (const { id, two, names } of [
  { id: 'one contract', two: false, names: ['Order created v2'] },
  { id: 'two contracts', two: true, names: ['Order created', 'Order created'] },
]) {
  test(`${id}: a name typed while leaving waits; contracts with a message: ${names.length}`, async ({
    page,
  }) => {
    const paths = await openReversed(page, two);

    await enterContracts(page);
    await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit' }).click();
    const name = page.getByRole('textbox', { name: 'Message name', exact: true }).first();

    await expect(name).toHaveValue('Order created');
    await setDelay(page, TYPING_DELAY);
    await saveButton(page).click();
    await name.click();
    await name.press('End');
    await name.pressSequentially(' v2');
    await expect(name).toHaveValue('Order created v2');
    await expectState(page, 'saving');
    await back(page).click();
    await expect(projectRow(page)).toHaveCount(1, SAVING);
    await expect(leaveDialog(page)).toHaveCount(0);
    await setDelay(page, 0);
    expect(await filesOf(page, paths)).toMatchObject({
      from: 'n_q',
      direction: 'backward',
      names,
    });
    await reopen(page);
    await expect(queueEdge(page)).toHaveAttribute('aria-label', REVERSED);
  });
}

test('"Don\'t save" while a write is in progress: the question closes, the sheet waits, then leaving', async ({
  page,
}) => {
  const paths = await openReversed(page);

  await back(page).click();
  await expect(leaveDialog(page)).toBeVisible();
  await setDelay(page, DELAY);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saving');
  await byTestId(page, 'leave-discard').click();
  await expect(leaveDialog(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute('data-state', 'saving');
  await expect(projectRow(page)).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(queueEdge(page)).toHaveCount(1);
  await expect(projectRow(page)).toHaveCount(1, SAVING);
  await setDelay(page, 0);
  expect(await filesOf(page, paths)).toMatchObject({ from: 'n_q', direction: 'backward' });
});

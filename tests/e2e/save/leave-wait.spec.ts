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

function edge(page: Page) {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_oq"]');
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
  await expect(edge(page)).toHaveAttribute('aria-label', REVERSED);
  await expect(leaveDialog(page)).toHaveCount(0);
  await expect(projectRow(page)).toHaveCount(0);
}

test('W1: S-13, пока уход ждёт, лист не меняется ни клавишами, ни мышью', async ({ page }) => {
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
  // the write was still going while the sheet was checked
  await expectState(page, 'saving');

  await expect(projectRow(page)).toHaveCount(1, SAVING);
  await expect(leaveDialog(page)).toHaveCount(0);
  await setDelay(page, 0);
  expect(await filesOf(page, paths)).toEqual({ ...before, from: 'n_q', direction: 'backward' });
  await reopen(page);
  await expect(order(page)).toHaveCount(1);
  await expect(edge(page)).toHaveAttribute('aria-label', REVERSED);
});

test('W1к: контроль, те же клавиши и мышь на доступном листе действуют', async ({ page }) => {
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
  { id: 'W2', two: false, names: ['Order created v2'] },
  { id: 'W3', two: true, names: ['Order created', 'Order created'] },
]) {
  test(`${id}: S-14, набранное имя, когда уход ждёт; контрактов с сообщением: ${names.length}`, async ({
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
    await expect(edge(page)).toHaveAttribute('aria-label', REVERSED);
  });
}

test('W4: «Не сохранять», пока под вопросом идёт запись: вопрос закрыт, лист ждёт, потом уход', async ({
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
  await expect(edge(page)).toHaveCount(1);
  await expect(projectRow(page)).toHaveCount(1, SAVING);
  await setDelay(page, 0);
  expect(await filesOf(page, paths)).toMatchObject({ from: 'n_q', direction: 'backward' });
});

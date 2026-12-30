import { expect, test, type Page } from '@playwright/test';
import { clickEdge, fileText } from '@tests/e2e/contracts/support/world';
import {
  expectState,
  filesOf,
  saveButton,
  setAutosave,
  setDelay,
  status,
  byTestId,
  isFileLive,
} from './support';
import { openEdited, takeOut, type Paths } from './gone-support';

// With autosave off, a rename restores a schema removed from outside and puts its contracts next to it. The sheet is
// not saved until asked and takes no edits; `inert` does not stop a drag already begun, so it can drop mid-write.

test.use({ locale: 'en-US' });

function edge(page: Page) {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_oq"]');
}

async function toSheet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(edge(page)).toBeVisible();
}

function field(page: Page) {
  return byTestId(page, 'schema-name-editor').getByRole('textbox');
}

async function typeName(page: Page): Promise<void> {
  const row = byTestId(page, 'schema-item').first();

  await row.hover();
  await row.getByRole('button', { name: 'Rename' }).click();
  await field(page).fill('New name');
}

async function renaming(page: Page): Promise<Paths> {
  const { paths } = await openEdited(page);

  await toSheet(page);
  await setAutosave(page, { isOn: false });
  await takeOut(page, paths, [paths.contractsPath]);

  return paths;
}

interface SheetFile {
  nodes: unknown[];
  edges: unknown[];
  layout: { nodes: Record<string, { x: number }> };
}

async function sheetOf(page: Page, paths: Paths) {
  return JSON.parse((await fileText(page, paths.schemaPath))!) as SheetFile;
}

async function placeOf(page: Page, paths: Paths) {
  return (await sheetOf(page, paths)).layout.nodes.n_o!.x;
}

function node(page: Page) {
  return byTestId(page, 'canvas-node').filter({ hasText: 'Order Service' });
}

for (const isRefused of [true, false]) {
  test(`имя записывает нажатие на узел, узел отпущен, пока контракты пишутся (первая запись отказала: ${isRefused}): лист не сохранён без спроса`, async ({
    page,
  }) => {
    const paths = await renaming(page);
    const x = await placeOf(page, paths);

    await typeName(page);
    await setDelay(page, 120);

    if (isRefused) {
      await page.evaluate(() =>
        (window.__SSD_TEST__ as unknown as { failNextWrite(path: string): void }).failNextWrite(
          '.contracts.json',
        ),
      );
    }

    const box = (await node(page).boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 4 });
    await expect
      .poll(() => isFileLive(page, paths.contractsPath), { timeout: 15_000, intervals: [15] })
      .toBe(true);
    await page.mouse.up();
    const moved = (await node(page).boundingBox())!;

    expect(moved.x - box.x, 'узел сдвинут: перетаскивание дошло до листа').toBeGreaterThan(20);
    await expect(status(page)).not.toHaveAttribute('data-state', 'saving', { timeout: 15_000 });
    await setDelay(page, 0);
    expect(await placeOf(page, paths)).toBe(x);
    await expectState(page, 'dirty');
    await saveButton(page).click();
    await expectState(page, 'saved');
    expect(await placeOf(page, paths)).toBeGreaterThan(x);
  });
}

test('пока контракты пишутся, кнопки, поля и клавиши экрана ничего не меняют', async ({ page }) => {
  const paths = await renaming(page);

  await clickEdge(page, 'e_oq');
  const sheet = await sheetOf(page, paths);

  await typeName(page);
  await setDelay(page, 150);
  await field(page).press('Enter');
  await expectState(page, 'saving');
  await byTestId(page, 'inspector-reverse')
    .click({ force: true, timeout: 500 })
    .catch(() => {});
  await byTestId(page, 'contracts-entry')
    .click({ force: true, timeout: 500 })
    .catch(() => {});
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('Delete');
  await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  await expectState(page, 'saved', 15_000);
  const after = await sheetOf(page, paths);

  expect(after.edges).toEqual(sheet.edges);
  expect(after.nodes).toEqual(sheet.nodes);
  expect(after.layout).toEqual(sheet.layout);
  expect((await filesOf(page, paths)).names).toEqual(['Order created v2']);
});

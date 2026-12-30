/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { editor } from '@tests/fixtures/contracts/two-files';
import { clickEdge, enterContracts, fileText } from '@tests/e2e/contracts/support/world';
import { anyDialog, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import { centre, openName, pause, start, DIAGRAM_ONE, DIAGRAM_TWO } from './gesture-support';
import { heldDisk, hold, onDisk, release, releaseTo, rename, waitParked } from './held-support';
import { byTestId, catchStorageMaps, expectState, isFileLive, schemaItem } from './support';

// Another program removes X while its contracts are only in the window. A refused write of them must leave X open and
// red, not lose them. The rest of the cases: tests/editor/stale-project/bring-wait.test.ts.

test.use({ locale: 'en-US' });

const OF_CONTRACTS = "Could not save the diagram's contracts.";
const RENAMED_DIAGRAM = 'Flow 2b';
const ZULU = 'Zulu';

function bar(page: Page) {
  return page.getByRole('button', { name: /^save diagram/i });
}

/** The window learns that X is gone only from a write of its own, hence the renaming of Y. */
async function lost(page: Page): Promise<{ contractsPath: string; errors: string[] }> {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await catchStorageMaps(page);
  await heldDisk(page);
  await start(page, { autosave: false, hasContract: true });
  await clickEdge(page, 'e_1');
  await enterContracts(page);
  await page.locator('[data-row-key]').first().click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await editor(page).getByRole('textbox', { name: 'Behavior', exact: true }).fill('mine');
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  // While the views change both are on the page, each with its own status line
  await expect(byTestId(page, 'save-status')).toHaveCount(1);
  await expect(schemaItem(page, DIAGRAM_TWO)).toBeVisible();

  const manifest = await page.evaluate(() =>
    [...window.__MAPS__!]
      .flatMap((map) => [...map.keys()])
      .find((key): key is string => typeof key === 'string' && key.endsWith('/project.json'))!,
  );
  const raw = JSON.parse((await fileText(page, manifest))!) as {
    schemas: { name: string; file: string }[];
  };
  const [entry, ...rest] = raw.schemas;

  expect(entry!.name).toBe(DIAGRAM_ONE);
  const sheet = manifest.replace(/project\.json$/, entry!.file);
  const contractsPath = sheet.replace(/\.json$/, '.contracts.json');

  expect(await isFileLive(page, contractsPath)).toBe(true);

  await page.evaluate(
    async ([path, text, ...gone]) => {
      await window.__SSD_TEST__!.putFile(path!, text!);

      for (const map of window.__MAPS__!) {
        for (const file of gone) {
          map.delete(file);
        }
      }
    },
    [manifest, JSON.stringify({ ...raw, schemas: rest }), sheet, contractsPath],
  );

  expect(await isFileLive(page, contractsPath)).toBe(false);
  await rename(page, { from: DIAGRAM_TWO, to: RENAMED_DIAGRAM });
  await page.keyboard.press('Enter');
  await expect(bar(page)).toBeVisible();
  await expect.poll(() => onDisk(page)).toEqual([RENAMED_DIAGRAM]);

  return { contractsPath, errors };
}

const WAYS = {
  'Y is clicked, then Ctrl+S': {
    next: RENAMED_DIAGRAM,
    list: [RENAMED_DIAGRAM, DIAGRAM_ONE],
    async begin(page: Page) {
      await hold(page, '^read\\w+ .*/more-2\\.json$');
      await schemaItem(page, RENAMED_DIAGRAM).getByText(RENAMED_DIAGRAM, { exact: true }).click();
    },
    save: (page: Page) => page.keyboard.press('ControlOrMeta+s'),
  },
  'N is created by Enter, then the bar button': {
    next: ZULU,
    list: [RENAMED_DIAGRAM, ZULU, DIAGRAM_ONE],
    async begin(page: Page) {
      await hold(page, '^writeText .*/schemas/');
      await byTestId(page, 'create-schema').click();
      await diagramNameField(page).fill(ZULU);
      await page.keyboard.press('Enter');
    },
    save: (page: Page) => bar(page).click(),
  },
};

interface Unwritten {
  contractsPath: string;
  list: string[];
}

async function expectLeftOpen(page: Page, { contractsPath, list }: Unwritten): Promise<void> {
  await expectState(page, 'error');
  await expect.poll(() => onDisk(page)).toEqual(list);
  await expect(page.locator('main [inert]')).toHaveCount(0);
  expect(await openName(page)).toBe(DIAGRAM_ONE);
  await expect(alertOf(page).filter({ hasText: OF_CONTRACTS })).toHaveCount(1);
  await expect(alertOf(page)).toHaveCount(1);
  await expect(alertOf(page)).toContainText(contractsPath);
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
  expect(await isFileLive(page, contractsPath)).toBe(false);
}

async function expectContractsWritten(page: Page, contractsPath: string): Promise<void> {
  await expectState(page, 'saved');
  await expect(alertOf(page)).toHaveCount(0);
  expect(await isFileLive(page, contractsPath)).toBe(true);
  expect(await fileText(page, contractsPath)).toContain('mine');
  expect(await openName(page)).toBe(DIAGRAM_ONE);
}

for (const [name, { next, list, begin, save }] of Object.entries(WAYS)) {
  test(`${name}, the contracts write fails: X is open, a red bar, Ctrl+S`, async ({ page }) => {
    const { contractsPath, errors } = await lost(page);

    await begin(page);
    await waitParked(page);
    await save(page);
    await page.evaluate((filePath) => window.__SSD_TEST__!.failNextWrite(filePath), contractsPath);
    await release(page, 20);

    await expectLeftOpen(page, { contractsPath, list });

    // The sheet is alive under the red bar
    await byTestId(page, 'canvas-node').filter({ hasText: 'Alpha' }).click();
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Alpha');

    await page.keyboard.press('ControlOrMeta+s');
    await expectContractsWritten(page, contractsPath);

    // The move that was held back before
    await schemaItem(page, RENAMED_DIAGRAM).getByText(RENAMED_DIAGRAM, { exact: true }).click();
    await expect.poll(() => openName(page)).toBe(RENAMED_DIAGRAM);
    await expect(alertOf(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`control: ${name}, the disk works: ${next} is open, the contracts of X are on disk`, async ({
    page,
  }) => {
    const { contractsPath, errors } = await lost(page);

    await begin(page);
    await waitParked(page);
    await save(page);
    await release(page, 20);
    await expect.poll(() => openName(page)).toBe(next);
    await expect.poll(() => onDisk(page)).toEqual(list);
    await expectState(page, 'saved');
    await expect.poll(() => isFileLive(page, contractsPath)).toBe(true);
    expect(await fileText(page, contractsPath)).toContain('mine');
    await expect(alertOf(page)).toHaveCount(0);
    await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

async function expectHeldByButton(page: Page): Promise<void> {
  expect(await openName(page), 'the schema is unchanged under the pressed button').toBe(
    DIAGRAM_ONE,
  );
  await expect(anyDialog(page)).toHaveCount(0);
}

/** «Export» begins over X, so X stays under its window; «Settings» does not hold the new diagram back */
const BUTTONS = [
  { button: 'Export', under: DIAGRAM_ONE },
  { button: 'Settings', under: ZULU },
];

for (const { button, under } of BUTTONS) {
  test(`N is created, X is saved, "${button}" is pressed while X contracts are written: it works, ${under} opens`, async ({
    page,
  }) => {
    const { contractsPath, errors } = await lost(page);
    const { begin, save, list } = WAYS['N is created by Enter, then the bar button'];

    await begin(page);
    await waitParked(page);
    await save(page);
    await releaseTo(
      page,
      `^writeText .*/${contractsPath.split('/').pop()!.replaceAll('.', '\\.')}$`,
    );
    expect(await openName(page)).toBe(DIAGRAM_ONE);

    const at = await centre(
      page,
      page.locator('[data-top-bar]').getByRole('button', { name: button, exact: true }),
    );

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await release(page, 10);
    // Shorter than the 1 s limit of the wait
    await expect.poll(() => isFileLive(page, contractsPath)).toBe(true);
    await pause(page, 250);
    await expectHeldByButton(page);

    await page.mouse.up();
    await expect(anyDialog(page).getByRole('heading', { name: button, exact: true })).toHaveCount(
      1,
    );
    await expect.poll(() => onDisk(page)).toEqual(list);
    await expect.poll(() => openName(page)).toBe(under);
    expect(await fileText(page, contractsPath)).toContain('mine');
    await page.keyboard.press('Escape');
    await expect(anyDialog(page)).toHaveCount(0);
    await pause(page, 600);
    expect(await openName(page)).toBe(under);
    await expect(alertOf(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

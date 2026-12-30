import { expect, test, type Page } from '@playwright/test';
import { fileText } from '@tests/e2e/contracts/support/world';
import type { SchemaListEntry } from '@tests/e2e/shared/types';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  createSchema,
  FIRST_SCHEMA,
  schemaItem,
  startPersistent,
  byTestId,
  catchStorageMaps,
} from './support';

// The row of a schema removed from outside leaves the list together with the keyboard focus.

test.use({ locale: 'en-US' });

const OPENED = 'Kept';
const REASON =
  /^Could not open the diagram “(.+)”\. It is no longer in the project: the diagram was removed outside this window\.$/;

function manifestOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    for (const map of window.__MAPS__!) {
      for (const key of map.keys()) {
        if (typeof key === 'string' && key.endsWith('/project.json')) {
          return key;
        }
      }
    }

    throw new Error('the page storage has no project.json');
  });
}

async function takeOthers(page: Page, kept: string): Promise<void> {
  const manifest = await manifestOf(page);
  const raw = JSON.parse((await fileText(page, manifest))!) as { schemas: SchemaListEntry[] };
  const gone = raw.schemas.filter((entry) => entry.name !== kept);

  expect(gone).toHaveLength(raw.schemas.length - 1);
  const files = gone.map((entry) => manifest.replace(/project\.json$/, entry.file));
  const left = await page.evaluate(
    async ([path, text, paths]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        for (const file of paths) {
          map.delete(file);
        }
      }

      return paths.filter((file) => [...window.__MAPS__!].some((map) => map.has(file)));
    },
    [
      manifest,
      JSON.stringify({ ...raw, schemas: raw.schemas.filter((entry) => entry.name === kept) }),
      files,
    ] as const,
  );

  expect(left).toEqual([]);
}

async function project(page: Page, names: string[]): Promise<void> {
  await catchStorageMaps(page);
  await startPersistent(page, { isAutosaveOn: true });

  for (const name of names) {
    await createSchema(page, name);
  }

  // The interface made the first schema itself; it is deleted so that the order comes from `names` alone.
  await schemaItem(page, FIRST_SCHEMA).hover();
  await schemaItem(page, FIRST_SCHEMA).getByRole('button', { name: 'Delete diagram' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(names.length);
  const row = schemaItem(page, OPENED);

  const dataActive = await row.getAttribute('data-active');

  if (dataActive !== 'true') {
    await row.getByRole('button').first().click();
  }

  await expect(row).toHaveAttribute('data-active', 'true');
}

for (const [names, pressed] of [
  [[OPENED, 'Gone'], 'Gone'],
  [['Gone', OPENED], 'Gone'],
  [[OPENED, 'Gone', 'Absent'], 'Gone'],
  [['Absent', OPENED, 'Gone'], 'Gone'],
] as const) {
  test(`${names.join(', ')}; Enter on "${pressed}": the row is gone, focus on the open one's row`, async ({
    page,
  }) => {
    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));
    await project(page, [...names]);
    await takeOthers(page, OPENED);
    const target = schemaItem(page, pressed).getByRole('button').first();

    await target.focus();
    await page.keyboard.press('Enter');
    await expect(alertOf(page)).toHaveCount(1);
    await expect(alertOf(page)).toHaveText(REASON);
    await expect(byTestId(page, 'schema-item')).toHaveCount(1);
    const row = schemaItem(page, OPENED).getByRole('button');

    await expect(row.first()).toBeFocused();
    // Tab goes on from the row, not from the top of the page: the next button of the row, and back is "+" above.
    await page.keyboard.press('Tab');
    await expect(row.nth(1)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(row.first()).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(byTestId(page, 'create-schema')).toBeFocused();
    expect(errors).toEqual([]);
  });
}

test('the delete question raised from the list: Enter held on the trash button deletes no schema', async ({
  page,
}) => {
  await startPersistent(page, { isAutosaveOn: true });
  await createSchema(page, 'Second');
  const bin = schemaItem(page, FIRST_SCHEMA).getByRole('button', { name: 'Delete diagram' });

  await bin.focus();
  await page.keyboard.down('Enter');
  const question = page.getByRole('dialog');

  await expect(question).toContainText(`“${FIRST_SCHEMA}” (1 of 2)`);
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();

  for (let i = 0; i < 15; i += 1) {
    await page.keyboard.down('Enter');
  }

  await page.keyboard.up('Enter');
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(byTestId(page, 'schema-item')).toHaveCount(2);
});

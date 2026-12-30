import { expect, type Page } from '@playwright/test';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import type { SchemaFilePaths } from '@tests/e2e/shared/types';
import { byTestId, catchStorageMaps, expectState, isFileLive } from './support';

const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

function nameField(page: Page) {
  return page.getByRole('textbox', { name: 'Message name', exact: true }).first();
}

export async function takeOut(page: Page, paths: SchemaFilePaths, files: string[]): Promise<void> {
  const manifest = paths.contractsPath.replace(/\/schemas\/.*$/, '/project.json');
  const raw = JSON.parse((await fileText(page, manifest))!) as { schemas: { file: string }[] };

  expect(raw.schemas.map((schema) => paths.schemaPath.endsWith(schema.file))).toContain(true);

  await page.evaluate(
    async ([path, text, gone]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        for (const file of gone) {
          map.delete(file);
        }
      }
    },
    [
      manifest,
      JSON.stringify({
        ...raw,
        schemas: raw.schemas.filter((schema) => !paths.schemaPath.endsWith(schema.file)),
      }),
      files,
    ] as const,
  );

  for (const file of files) {
    expect(await isFileLive(page, file)).toBe(false);
  }
}

export async function openEdited(
  page: Page,
): Promise<{ paths: SchemaFilePaths; errors: string[] }> {
  const errors: string[] = [];

  page.on('console', (message) =>
    message.type() === 'error' ? errors.push(message.text()) : undefined,
  );
  page.on('pageerror', (error) => errors.push(error.message));
  await catchStorageMaps(page);
  const { contractsPath } = await openWorld(page, {
    ...QUEUE_WORLD,
    contracts: { e_oq: [MESSAGE] },
  });

  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await rename(page, 'Order created v2');
  const paths = { contractsPath, schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json') };

  await expect
    .poll(async () => (await fileText(page, contractsPath)) ?? '')
    .toContain('Order created v2');
  await expectState(page, 'saved');

  return { paths, errors };
}

export async function rename(page: Page, value: string): Promise<void> {
  await nameField(page).fill(value);
  await nameField(page).press('Tab');
}

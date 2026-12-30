import { expect, test, type Page } from '@playwright/test';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import { alertOf } from '@tests/e2e/shared/locators';
import { pressUndo } from '@tests/e2e/editor/support';
import {
  expectState,
  filesOf,
  saveButton,
  setAutosave,
  byTestId,
  catchStorageMaps,
  isFileLive,
} from './support';

// The red bar speaks of the write that was refused, not of what was edited. The rest:
// tests/editor/stale-project/apart/refused-part.test.tsx; texts from docs/contracts/ux.md, the English column.

test.use({ locale: 'en-US' });

declare global {
  interface Window {
    __REFUSED__?: string[];
  }
}

const OF_CONTRACTS = "Could not save the diagram's contracts.";
const OF_SCHEMA = 'Could not save the diagram.';
const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

/** One diagram is enough: renaming it brings its entry back. */
async function start(page: Page) {
  await page.addInitScript(() => {
    const set = Map.prototype.set;

    Map.prototype.set = function (key: unknown, value: unknown) {
      if (typeof key === 'string' && window.__REFUSED__?.includes(key)) {
        throw new Error('refused');
      }

      return set.call(this, key, value);
    };
  });

  // Installed second, so a refused write still tells which map holds the files
  await catchStorageMaps(page);
  const { contractsPath } = await openWorld(page, {
    ...QUEUE_WORLD,
    contracts: { e_oq: [MESSAGE] },
  });

  await setAutosave(page, { isOn: false });

  return {
    contractsPath,
    schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json'),
    manifest: contractsPath.replace(/\/schemas\/.*$/, '/project.json'),
  };
}

type Paths = Awaited<ReturnType<typeof start>>;

/** Another program: the entry of the diagram and its contracts are gone, the sheet stays. */
async function lose(page: Page, { contractsPath, schemaPath, manifest }: Paths): Promise<void> {
  const raw = JSON.parse((await fileText(page, manifest))!) as { schemas: { file: string }[] };
  const rest = raw.schemas.filter((schema) => !schemaPath.endsWith(schema.file));

  expect(rest).toHaveLength(raw.schemas.length - 1);

  await page.evaluate(
    async ([path, text, gone]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        map.delete(gone);
      }
    },
    [manifest, JSON.stringify({ ...raw, schemas: rest }), contractsPath] as const,
  );

  expect(await isFileLive(page, contractsPath)).toBe(false);
}

async function bringBack(page: Page, { schemaPath, manifest }: Paths): Promise<void> {
  const item = byTestId(page, 'schema-item').first();

  await item.hover();
  await item.getByRole('button', { name: 'Rename', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Diagram name' });

  await field.fill('Renamed');
  await field.press('Enter');
  await expect(item).toContainText('Renamed');
  await expect
    .poll(async () => (await fileText(page, manifest)) ?? '')
    .toContain(schemaPath.split('/').pop()!);
}

async function editContract(page: Page): Promise<void> {
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  const name = page.getByRole('textbox', { name: 'Message name', exact: true }).first();

  await name.fill('Order changed');
  await name.press('Tab');
  await expectState(page, 'dirty');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to schema' }).click();
  // While the views change both are on the page, each with its own status line
  await expect(byTestId(page, 'save-status')).toHaveCount(1);
}

/** An edit of the sheet alone */
async function nudge(page: Page): Promise<void> {
  await byTestId(page, 'canvas-node').filter({ hasText: 'Inventory' }).click();
  await page.keyboard.press('ArrowRight');
}

function refuse(page: Page, end: string) {
  return page.evaluate((suffix) => window.__SSD_TEST__!.failNextWrite(suffix), end);
}

/** `failNextWrite` remembers one refusal only. */
function refuseAll(page: Page, ...files: string[]) {
  return page.evaluate((all) => {
    window.__REFUSED__ = all;
  }, files);
}

async function barIs(page: Page, text: string, path: string): Promise<void> {
  await expectState(page, 'error');
  await expect(alertOf(page)).toHaveCount(1);
  await expect(alertOf(page)).toContainText(text);
  await expect(alertOf(page)).toContainText(path);
  await expect(alertOf(page)).not.toContainText(text === OF_SCHEMA ? OF_CONTRACTS : OF_SCHEMA);
}

test('S-1: запись схемы вернулась без контрактов, правку отменили, контракты отказали - полоса о контрактах', async ({
  page,
}) => {
  const paths = await start(page);

  await editContract(page);
  await lose(page, paths);
  await bringBack(page, paths);
  await pressUndo(page);
  await expectState(page, 'dirty');
  await refuse(page, '.contracts.json');
  await saveButton(page).click();
  await barIs(page, OF_CONTRACTS, paths.contractsPath);
  await saveButton(page).click();
  await expectState(page, 'saved');
  await expect(alertOf(page)).toHaveCount(0);
  expect((await filesOf(page, paths)).names).toEqual(['Order created']);
});

test('S-4: отказали обе записи - о схеме; правку листа отменили, контракты отказали снова - о контрактах', async ({
  page,
}) => {
  const paths = await start(page);

  await editContract(page);
  await nudge(page);
  await refuseAll(page, paths.schemaPath, paths.contractsPath);
  await saveButton(page).click();
  // The path of the very file the bar speaks of
  await barIs(page, OF_SCHEMA, paths.schemaPath);
  await pressUndo(page);
  await barIs(page, OF_SCHEMA, paths.schemaPath);
  await saveButton(page).click();
  await barIs(page, OF_CONTRACTS, paths.contractsPath);
});

test('S-7: контракты разворота отказали, разворот отменили, запись вернулась и контракты легли одни - полосы нет', async ({
  page,
}) => {
  const paths = await start(page);

  await nudge(page);
  await clickEdge(page, 'e_oq');
  await byTestId(page, 'inspector-reverse').click();
  await expect(byTestId(page, 'inspector-from')).toContainText('Orders Queue');
  await refuse(page, paths.contractsPath);
  await saveButton(page).click();
  await barIs(page, OF_CONTRACTS, paths.contractsPath);
  await pressUndo(page);
  await expect(byTestId(page, 'inspector-from')).toContainText('Order Service');
  await lose(page, paths);
  await bringBack(page, paths);
  await expect.poll(() => isFileLive(page, paths.contractsPath)).toBe(true);
  await expectState(page, 'dirty');
  await expect(byTestId(page, 'save-status')).toContainText('Unsaved');
  await expect(alertOf(page)).toHaveCount(0);
});

import { expect, test, type Page } from '@playwright/test';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import {
  expectState,
  filesOf,
  saveButton,
  setAutosave,
  setDelay,
  status,
  byTestId,
} from './support';

// SSD-798, К-9 и G-41: автосохранение выключено, открытую схему убрали из проекта снаружи, переименование вернуло её, и
// окно кладёт рядом её контракты. Лист при этом не сохраняют, пока человек не попросил, а экран правок не берёт;
// начатое перетаскивание `inert` не прерывает, поэтому узел можно отпустить посреди записи. Стирания файла у тестовой ручки страницы нет, поэтому файл убирают из карты,
// в которой хранилище страницы держит файлы: карту ловит скрипт, поставленный до загрузки приложения.

test.use({ locale: 'en-US' });

declare global {
  interface Window {
    __MAPS__?: Set<Map<unknown, unknown>>;
  }
}

const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

function edge(page: Page) {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_oq"]');
}

function nameField(page: Page) {
  return page.getByRole('textbox', { name: 'Message name', exact: true }).first();
}

type Paths = { contractsPath: string; schemaPath: string };

/** Файл хранилища страницы, каким его видит приложение: снимок обновляет только запись самого приложения. */
function live(page: Page, path: string): Promise<boolean> {
  return page.evaluate((filePath) => [...window.__MAPS__!].some((map) => map.has(filePath)), path);
}

async function takeOut(page: Page, paths: Paths, files: string[]): Promise<void> {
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
    expect(await live(page, file)).toBe(false);
  }
}

/** Контракт связи изменён и сохранён, человек остался в поле имени. */
async function edited(page: Page): Promise<{ paths: Paths; errors: string[] }> {
  const errors: string[] = [];

  page.on('console', (message) =>
    message.type() === 'error' ? errors.push(message.text()) : undefined,
  );
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const maps = (window.__MAPS__ = new Set());
    const set = Map.prototype.set;

    Map.prototype.set = function (key: unknown, value: unknown) {
      if (typeof key === 'string' && key.startsWith('/projects')) {
        maps.add(this);
      }

      return set.call(this, key, value);
    };
  });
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

async function rename(page: Page, value: string): Promise<void> {
  await nameField(page).fill(value);
  await nameField(page).press('Tab');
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

/** Лист, автосохранение выключено, X убрана без x.json, имя X набрано и не записано. */
async function renaming(page: Page): Promise<Paths> {
  const { paths } = await edited(page);

  await toSheet(page);
  await setAutosave(page, false);
  await takeOut(page, paths, [paths.contractsPath]);

  return paths;
}

type SheetFile = {
  nodes: unknown[];
  edges: unknown[];
  layout: { nodes: Record<string, { x: number }> };
};

async function sheetOf(page: Page, paths: Paths) {
  return JSON.parse((await fileText(page, paths.schemaPath))!) as SheetFile;
}

async function placeOf(page: Page, paths: Paths) {
  return (await sheetOf(page, paths)).layout.nodes.n_o!.x;
}

function node(page: Page) {
  return byTestId(page, 'canvas-node').filter({ hasText: 'Order Service' });
}

for (const refused of [true, false]) {
  test(`имя записывает нажатие на узел, узел отпущен, пока контракты пишутся (первая запись отказала: ${refused}): лист не сохранён без спроса`, async ({
    page,
  }) => {
    const paths = await renaming(page);
    const x = await placeOf(page, paths);

    await typeName(page);
    await setDelay(page, 120);

    if (refused) {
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
      .poll(() => live(page, paths.contractsPath), { timeout: 15_000, intervals: [15] })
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

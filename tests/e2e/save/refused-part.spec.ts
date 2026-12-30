import { expect, test, type Page } from '@playwright/test';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import { alerts, expectState, filesOf, saveButton, setAutosave, byTestId } from './support';

// SSD-938, S-1 (первая строка), S-4 (вторая) и S-7 (первая) глазами человека: красная полоса говорит о той записи,
// которая отказала, а не о том, что правлено в окне. Остальные строки - tests/editor/stale-project/refused-part.test.tsx.
// Тексты - из docs/contracts/ux.md («Ошибка сохранения контрактов»), английская колонка.

test.use({ locale: 'en-US' });

declare global {
  interface Window {
    __MAPS__?: Set<Map<unknown, unknown>>;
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

/** Две схемы не нужны: запись возвращает переименование самой схемы. Автосохранение выключено. */
async function start(page: Page) {
  await page.addInitScript(() => {
    const maps = (window.__MAPS__ = new Set());
    const set = Map.prototype.set;

    Map.prototype.set = function (key: unknown, value: unknown) {
      if (typeof key === 'string' && key.startsWith('/projects')) {
        maps.add(this);
      }

      if (typeof key === 'string' && window.__REFUSED__?.includes(key)) {
        throw new Error('refused');
      }

      return set.call(this, key, value);
    };
  });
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

/** Файл хранилища страницы, каким его видит приложение: стирания у тестовой ручки нет, файл убирают из карты. */
function live(page: Page, path: string): Promise<boolean> {
  return page.evaluate((filePath) => [...window.__MAPS__!].some((map) => map.has(filePath)), path);
}

/** Другая программа: записи схемы в project.json нет, её контракты стёрты, лист лежит. */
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
  expect(await live(page, contractsPath)).toBe(false);
}

/** Схему переименовали: её запись снова в project.json. */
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

/** Название сообщения связи `e_oq` правят в «Контрактах», человек возвращается к листу. */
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
  // пока виды сменяются, на странице оба, и у каждого своя строка состояния
  await expect(byTestId(page, 'save-status')).toHaveCount(1);
}

/** Узел `Inventory` сдвинут стрелкой: правка одного листа. */
async function nudge(page: Page): Promise<void> {
  await byTestId(page, 'canvas-node').filter({ hasText: 'Inventory' }).click();
  await page.keyboard.press('ArrowRight');
}

function undo(page: Page) {
  return page.keyboard.press('ControlOrMeta+z');
}

function refuse(page: Page, end: string) {
  return page.evaluate((suffix) => window.__SSD_TEST__!.failNextWrite(suffix), end);
}

/** Запись этих файлов отказывает, пока список не сменят: `failNextWrite` помнит только один отказ. */
function refuseAll(page: Page, ...files: string[]) {
  return page.evaluate((all) => {
    window.__REFUSED__ = all;
  }, files);
}

/** Полоса одна: о какой части, какой путь, и другой части в ней нет. */
async function barIs(page: Page, text: string, path: string): Promise<void> {
  await expectState(page, 'error');
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText(text);
  await expect(alerts(page)).toContainText(path);
  await expect(alerts(page)).not.toContainText(text === OF_SCHEMA ? OF_CONTRACTS : OF_SCHEMA);
}

test('S-1: запись схемы вернулась без контрактов, правку отменили, контракты отказали - полоса о контрактах', async ({
  page,
}) => {
  const paths = await start(page);

  await editContract(page);
  await lose(page, paths);
  await bringBack(page, paths);
  await undo(page);
  await expectState(page, 'dirty');
  await refuse(page, '.contracts.json');
  await saveButton(page).click();
  await barIs(page, OF_CONTRACTS, paths.contractsPath);
  await saveButton(page).click();
  await expectState(page, 'saved');
  await expect(alerts(page)).toHaveCount(0);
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
  // путь того файла, о котором полоса говорит (SSD-943, FR-2)
  await barIs(page, OF_SCHEMA, paths.schemaPath);
  await undo(page);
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
  await undo(page);
  await expect(byTestId(page, 'inspector-from')).toContainText('Order Service');
  await lose(page, paths);
  await bringBack(page, paths);
  await expect.poll(() => live(page, paths.contractsPath)).toBe(true);
  await expectState(page, 'dirty');
  await expect(byTestId(page, 'save-status')).toContainText('Unsaved');
  await expect(alerts(page)).toHaveCount(0);
});

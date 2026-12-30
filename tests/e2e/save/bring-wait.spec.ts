/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { editor } from '@tests/fixtures/contracts/two-files';
import { clickEdge, enterContracts, fileText } from '@tests/e2e/contracts/support/world';
import {
  centre,
  dialogs,
  field,
  openName,
  pause,
  start,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from './gesture-support';
import {
  alerts,
  heldDisk,
  hold,
  onDisk,
  release,
  releaseTo,
  rename,
  waitParked,
} from './held-support';
import { expectState, schemaItem, byTestId } from './support';

// SSD-946, S-9 глазами человека: X убрала другая программа, контракты X только в окне, стоит жёлтая полоса. Человек
// выбирает другую схему или создаёт новую и, пока диск занят, сохраняет X; запись её контрактов отказывает. X остаётся
// открытой с красной полосой, и Ctrl+S кладёт контракты на диск. Контроль: без отказа открывается следующая схема.
// Все строки сценариев - tests/editor/stale-project/bring-wait.test.ts.

test.use({ locale: 'en-US' });

declare global {
  interface Window {
    __MAPS__?: Set<Map<unknown, unknown>>;
  }
}

const OF_CONTRACTS = "Could not save the diagram's contracts.";
const Y1 = 'Flow 2b';
const ZULU = 'Zulu';

function bar(page: Page) {
  return page.getByRole('button', { name: /^save diagram/i });
}

/** Файл хранилища страницы, каким его видит приложение: стирания у тестовой ручки нет, файл убирают из карты. */
function live(page: Page, path: string): Promise<boolean> {
  return page.evaluate((filePath) => [...window.__MAPS__!].some((map) => map.has(filePath)), path);
}

/** Контракт X изменён и сохранён, открыт лист; потом X пропала, и окно это узнало по своей записи: Y переименована. */
async function lost(page: Page): Promise<{ contractsPath: string; errors: string[] }> {
  const errors: string[] = [];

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
  await heldDisk(page);
  await start(page, { autosave: false, contract: true });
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
  await page.getByRole('button', { name: 'Back to schema' }).click();
  // пока виды сменяются, на странице оба, и у каждого своя строка состояния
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

  expect(await live(page, contractsPath)).toBe(true);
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
  expect(await live(page, contractsPath)).toBe(false);
  await rename(page, { from: DIAGRAM_TWO, to: Y1 });
  await page.keyboard.press('Enter');
  await expect(bar(page)).toBeVisible();
  await expect.poll(() => onDisk(page)).toEqual([Y1]);

  return { contractsPath, errors };
}

const WAYS = {
  'щёлкают Y, потом Ctrl+S': {
    next: Y1,
    list: [Y1, DIAGRAM_ONE],
    async begin(page: Page) {
      await hold(page, '^read\\w+ .*/more-2\\.json$');
      await schemaItem(page, Y1).getByText(Y1, { exact: true }).click();
    },
    save: (page: Page) => page.keyboard.press('ControlOrMeta+s'),
  },
  'создают N клавишей Enter, потом кнопка полосы': {
    next: ZULU,
    list: [Y1, ZULU, DIAGRAM_ONE],
    async begin(page: Page) {
      await hold(page, '^writeText .*/schemas/');
      await byTestId(page, 'create-schema').click();
      await field(page).fill(ZULU);
      await page.keyboard.press('Enter');
    },
    save: (page: Page) => bar(page).click(),
  },
};

for (const [name, { next, list, begin, save }] of Object.entries(WAYS)) {
  test(`S-9: ${name}, запись контрактов отказывает: X открыта, красная полоса, Ctrl+S`, async ({
    page,
  }) => {
    const { contractsPath, errors } = await lost(page);

    await begin(page);
    await waitParked(page);
    await save(page);
    await page.evaluate((filePath) => window.__SSD_TEST__!.failNextWrite(filePath), contractsPath);
    await release(page, 20);

    await expectState(page, 'error');
    await expect.poll(() => onDisk(page)).toEqual(list);
    await expect(page.locator('main [inert]')).toHaveCount(0);
    expect(await openName(page)).toBe(DIAGRAM_ONE);
    await expect(alerts(page).filter({ hasText: OF_CONTRACTS })).toHaveCount(1);
    await expect(alerts(page)).toHaveCount(1);
    await expect(alerts(page)).toContainText(contractsPath);
    await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
    expect(await live(page, contractsPath)).toBe(false);

    // лист живой: узел берёт выделение и сдвиг, сдвиг отменяется
    await byTestId(page, 'canvas-node').filter({ hasText: 'Alpha' }).click();
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Alpha');

    await page.keyboard.press('ControlOrMeta+s');
    await expectState(page, 'saved');
    await expect(alerts(page)).toHaveCount(0);
    expect(await live(page, contractsPath)).toBe(true);
    expect(await fileText(page, contractsPath)).toContain('mine');
    expect(await openName(page)).toBe(DIAGRAM_ONE);

    // и тот же переход теперь уводит
    await schemaItem(page, Y1).getByText(Y1, { exact: true }).click();
    await expect.poll(() => openName(page)).toBe(Y1);
    await expect(alerts(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`S-9, контроль: ${name}, диск исправен: открыта ${next}, контракты X на диске`, async ({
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
    await expect.poll(() => live(page, contractsPath)).toBe(true);
    expect(await fileText(page, contractsPath)).toContain('mine');
    await expect(alerts(page)).toHaveCount(0);
    await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

/** «Экспорт» - начатое поверх X, и X остаётся под его окном (SSD-905); «Настройки» новую схему не держат. */
const BUTTONS = [
  { button: 'Export', under: DIAGRAM_ONE },
  { button: 'Settings', under: ZULU },
];

for (const { button, under } of BUTTONS) {
  test(`создают N, X сохраняют, «${button}» нажат, пока пишутся контракты X: щелчок срабатывает, открыта ${under}`, async ({
    page,
  }) => {
    const { contractsPath, errors } = await lost(page);
    const { begin, save, list } = WAYS['создают N клавишей Enter, потом кнопка полосы'];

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
    // меньше предела ожидания в 1 с
    await expect.poll(() => live(page, contractsPath)).toBe(true);
    await pause(page, 250);
    expect(await openName(page), 'под нажатой кнопкой схема прежняя').toBe(DIAGRAM_ONE);
    await expect(dialogs(page)).toHaveCount(0);

    await page.mouse.up();
    await expect(dialogs(page).getByRole('heading', { name: button, exact: true })).toHaveCount(1);
    await expect.poll(() => onDisk(page)).toEqual(list);
    await expect.poll(() => openName(page)).toBe(under);
    expect(await fileText(page, contractsPath)).toContain('mine');
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await pause(page, 600);
    expect(await openName(page)).toBe(under);
    await expect(alerts(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

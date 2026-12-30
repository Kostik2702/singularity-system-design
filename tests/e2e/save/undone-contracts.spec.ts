import { expect, test, type Page } from '@playwright/test';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import { alerts, expectState, filesOf, PROJECT, reopen, setAutosave, tid } from './support';

// SSD-931, S-1, S-6 и S-10 глазами человека: другая программа убрала запись схемы и стёрла её контракты, человек правит
// контракт, переименовывает схему (запись возвращается) и нажимает «Отменить». Внизу не «Сохранено», Ctrl+S кладёт
// контракты на диск, после перезагрузки они на месте. Ожидания - из сценариев тикета.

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

function nameField(page: Page) {
  return page.getByRole('textbox', { name: 'Message name', exact: true }).first();
}

/** Файл хранилища страницы, каким его видит приложение: стирания у тестовой ручки нет, файл убирают из карты. */
function live(page: Page, path: string): Promise<boolean> {
  return page.evaluate((filePath) => [...window.__MAPS__!].some((map) => map.has(filePath)), path);
}

/** Правка контракта, схема возвращена переименованием, автосохранение выключено. */
async function returned(page: Page) {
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
  const { cPath } = await openWorld(page, { ...QUEUE_WORLD, contracts: { e_oq: [MESSAGE] } });
  const paths = { cPath, sPath: cPath.replace(/\.contracts\.json$/, '.json') };

  await setAutosave(page, false);
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await tid(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();

  const manifest = cPath.replace(/\/schemas\/.*$/, '/project.json');
  const raw = JSON.parse((await fileText(page, manifest))!) as { schemas: { file: string }[] };
  const rest = raw.schemas.filter((schema) => !paths.sPath.endsWith(schema.file));

  expect(rest).toHaveLength(raw.schemas.length - 1);
  await page.evaluate(
    async ([path, text, gone]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        map.delete(gone);
      }
    },
    [manifest, JSON.stringify({ ...raw, schemas: rest }), cPath] as const,
  );
  expect(await live(page, cPath)).toBe(false);
  expect(await live(page, paths.sPath)).toBe(true);

  await nameField(page).fill('Order changed');
  await nameField(page).press('Tab');
  await expectState(page, 'dirty');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await renameSchema(page, 'Renamed');
  await expect
    .poll(async () => (await fileText(page, manifest)) ?? '')
    .toContain(paths.sPath.split('/').pop()!);

  return { paths, errors, manifest };
}

async function renameSchema(page: Page, name: string): Promise<void> {
  const item = tid(page, 'schema-item').first();

  await item.hover();
  await item.getByRole('button', { name: 'Rename', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Diagram name' });

  await field.fill(name);
  await field.press('Enter');
  await expect(tid(page, 'schema-item').first()).toContainText(name);
}

async function undo(page: Page): Promise<void> {
  await page.keyboard.press('ControlOrMeta+z');
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await expect(tid(page, 'contract-row')).toContainText('Order created');
  // пока виды сменяются, на странице оба, и у каждого своя строка состояния
  await expect(tid(page, 'save-status')).toHaveCount(1);
}

/** Перезагрузка, проект, контракты связи: в них прежнее название. */
async function readAgain(page: Page): Promise<void> {
  await page.reload();
  await expect(tid(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  await reopen(page, 'Renamed');
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await expect(tid(page, 'contract-row')).toHaveCount(1);
  await expect(tid(page, 'contract-row')).toContainText('Order created');
}

test('S-1: переименовал, «Отменить»: внизу не «Сохранено», Ctrl+S, перезагрузка - контракты на месте', async ({
  page,
}) => {
  const { paths, errors } = await returned(page);

  await undo(page);
  await expectState(page, 'dirty');
  await expect(tid(page, 'save-status')).toContainText('Unsaved');
  expect(await live(page, paths.cPath)).toBe(false);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  expect(await live(page, paths.cPath)).toBe(true);
  expect((await filesOf(page, paths)).names).toEqual(['Order created']);
  await expect(alerts(page)).toHaveCount(0);
  await readAgain(page);
  expect(errors).toEqual([]);
});

test('S-10: вместо Ctrl+S ушёл к проектам: вопрос, «Save» кладёт контракты', async ({ page }) => {
  const { paths, errors } = await returned(page);

  await undo(page);
  await page.getByRole('button', { name: 'Back to projects' }).click();
  await expect(tid(page, 'leave-dialog')).toBeVisible();
  await tid(page, 'leave-save').click();
  await expect(tid(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  expect(await live(page, paths.cPath)).toBe(true);
  await readAgain(page);
  expect(errors).toEqual([]);
});

test('S-6: запись отказала после «Отменить»: внизу ошибка, повтор кладёт контракты', async ({
  page,
}) => {
  const { paths } = await returned(page);

  await undo(page);
  await page.evaluate(() =>
    (
      window as unknown as { __SSD_TEST__: { failNextWrite(end?: string): void } }
    ).__SSD_TEST__.failNextWrite('.contracts.json'),
  );
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'error');
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText(paths.cPath);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  await expect(alerts(page)).toHaveCount(0);
  expect((await filesOf(page, paths)).names).toEqual(['Order created']);
});

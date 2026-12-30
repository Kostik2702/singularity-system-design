import { expect, test, type Page } from '@playwright/test';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import { alerts, expectState, filesOf, PROJECT, reopen, byTestId } from './support';

// SSD-798, S-23 и S-41: открытую схему убирают из проекта снаружи (git, синхронизация), а человек продолжает правку.
// Ожидания - из сценариев тикета. Стирания файла у тестовой ручки страницы нет, поэтому файл убирают из карты,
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
const REVERSED = 'Edge from Orders Queue to Order Service';
const FORWARD = 'Edge from Order Service to Orders Queue';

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

async function moveNode(page: Page): Promise<void> {
  await byTestId(page, 'canvas-node').filter({ hasText: 'Order Service' }).click();
  await page.keyboard.press('ArrowRight');
}

async function quiet(page: Page) {
  await expectState(page, 'saved', 10_000);
  await expect(alerts(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Перезагрузка, проект, контракты связи: в них `name`. */
async function readAgain(page: Page, name: string, label: string): Promise<void> {
  await page.reload();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  await reopen(page);
  await expect(edge(page)).toHaveAttribute('aria-label', label);
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toHaveCount(1);
  await expect(byTestId(page, 'contract-row')).toContainText(name);
}

for (const { act, from, direction, name, label } of [
  {
    act: 'правит поле контракта',
    from: 'n_o',
    direction: 'forward',
    name: 'Order created v3',
    label: FORWARD,
  },
  {
    act: 'разворачивает связь',
    from: 'n_q',
    direction: 'backward',
    name: 'Order created v2',
    label: REVERSED,
  },
  {
    act: 'двигает узел',
    from: 'n_o',
    direction: 'forward',
    name: 'Order created v2',
    label: FORWARD,
  },
]) {
  test(`S-23: схему убрали вместе с файлами, человек ${act}: схема и контракты на диске`, async ({
    page,
  }) => {
    const { paths, errors } = await edited(page);
    const { place } = await filesOf(page, paths);

    if (act !== 'правит поле контракта') {
      await toSheet(page);
    }

    await takeOut(page, paths, [paths.schemaPath, paths.contractsPath]);

    if (act === 'правит поле контракта') {
      await rename(page, 'Order created v3');
    } else if (act === 'двигает узел') {
      await moveNode(page);
    } else {
      await clickEdge(page, 'e_oq');
      await byTestId(page, 'inspector-reverse').click();
    }

    await expect.poll(() => live(page, paths.contractsPath), { timeout: 10_000 }).toBe(true);
    // SSD-835: схема вернулась с правками, и об этом говорит окно; контракты на месте, второй фразы нет
    const apart = page.getByRole('dialog', { name: 'Diagram saved separately' });

    await expect(apart).toHaveCount(1);
    await expect(apart).toContainText('Your changes were saved as a separate diagram');
    await expect(apart).not.toContainText('contracts were not restored');
    await apart.getByRole('button', { name: 'Keep' }).click();
    await quiet(page);
    const files = await filesOf(page, paths);

    expect(files).toMatchObject({ from, direction, names: [name] });

    if (act === 'двигает узел') {
      expect(files.place!.x).toBeGreaterThan(place!.x);
    } else {
      expect(files.place).toEqual(place);
    }

    await readAgain(page, name, label);
    expect(errors).toEqual([]);
  });
}

test('S-41: убрали запись и контракты, файл схемы на месте: узел двинули, контракты вернулись', async ({
  page,
}) => {
  const { paths, errors } = await edited(page);
  const { place } = await filesOf(page, paths);

  await toSheet(page);
  await takeOut(page, paths, [paths.contractsPath]);
  expect(await live(page, paths.schemaPath)).toBe(true);
  await moveNode(page);
  await expect.poll(() => live(page, paths.contractsPath), { timeout: 10_000 }).toBe(true);
  await quiet(page);
  const files = await filesOf(page, paths);

  expect(files).toMatchObject({ from: 'n_o', names: ['Order created v2'] });
  expect(files.place!.x).toBeGreaterThan(place!.x);
  await readAgain(page, 'Order created v2', FORWARD);
  expect(errors).toEqual([]);
});

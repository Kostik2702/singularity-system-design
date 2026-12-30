// SSD-478 CT-T5 (второй заход), группа «первое чтение файла контрактов»: S-01.10…S-01.13.
// Медленное чтение — тестовая ручка хранилища setDelay (7.7): каждая следующая операция стартует через ms.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { AUTH_WORLD, enterContracts, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

function view(page: Page) {
  return byTestId(page, 'contracts-view');
}

function slow(page: Page, ms: number) {
  return page.evaluate((delayMs) => {
    window.__SSD_TEST__!.startLog();
    window.__SSD_TEST__!.takeLog();
    window.__SSD_TEST__!.setDelay(delayMs);
  }, ms);
}

/** Ждёт, пока хранилище выполнит чтение файла контрактов (по журналу операций), и два кадра отрисовки после него. */
async function untilContractsRead(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const testWindow = window as unknown as { __seen?: boolean };
          const log = window.__SSD_TEST__!.takeLog();

          if (
            log.some((entry) => entry.op === 'readText' && entry.path.endsWith('.contracts.json'))
          ) {
            testWindow.__seen = true;
          }

          return testWindow.__seen === true;
        }),
      { timeout: 10_000 },
    )
    .toBe(true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

test.describe('первое чтение', () => {
  test('S-01.10 первый вход читает файл: плейсхолдер, «К схеме» доступна, затем список из 2', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await slow(page, 1500);
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-placeholder')).toBeVisible();
    await expect(byTestId(page, 'contract-row')).toHaveCount(0); // негатив: списка ещё нет
    await expect(page.getByRole('button', { name: 'Back to schema' })).toBeEnabled();
    await expect(byTestId(page, 'contract-row')).toHaveCount(2, { timeout: 10_000 });
    await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  });

  test('S-01.11 «К схеме» во время чтения: вид схемы с тем же выделением, список сам не открывается', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await slow(page, 1500);
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-placeholder')).toBeVisible();
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(byTestId(page, 'canvas-node').first()).toBeVisible();
    await expect(view(page)).toHaveCount(0);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    // чтение заканчивается — вид не открывается (ждём дольше задержки; контроль: вход после этого открывает вид)
    await untilContractsRead(page);
    await expect(view(page)).toHaveCount(0);
    await slow(page, 0);
    await enterContracts(page);
    await expect(byTestId(page, 'contract-row')).toHaveCount(2);
  });

  test('S-01.12 число в панели исправляется после чтения: «Contracts (3)» → «Contracts (2)», без «Не сохранено»', async ({
    page,
  }) => {
    const world = {
      ...AUTH_WORLD,
      edges: AUTH_WORLD.edges.map((edge) =>
        edge.id === 'e_web_auth' ? { ...edge, count: 3 } : edge,
      ),
    };

    await openWorld(page, world);
    await selectEdge(page, 'Web App', 'Auth Service');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (3)');
    await enterContracts(page);
    await expect(byTestId(page, 'contract-row')).toHaveCount(2);
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(byTestId(page, 'canvas-node').first()).toBeVisible();
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
    await expect(page.getByText(/unsaved|not saved/i)).toHaveCount(0);
  });

  test('S-01.13 отменённое чтение не открывает список; повторный вход снова показывает плейсхолдер, затем список', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await slow(page, 1500);
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-placeholder')).toBeVisible();
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await untilContractsRead(page);
    await expect(view(page)).toHaveCount(0);
    await expect(byTestId(page, 'canvas-node').first()).toBeVisible();
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-placeholder')).toBeVisible();
    await expect(byTestId(page, 'contract-row')).toHaveCount(2, { timeout: 10_000 });
  });
});

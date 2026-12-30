// The first read of the contracts file. A slow read comes from the storage test handle setDelay: every later operation
// starts after that many ms.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { AUTH_WORLD, enterContracts, openWorld, selectEdge } from './support/world';
import { contractsView } from './support/rows';

test.use({ locale: 'en-US' });

function slow(page: Page, ms: number) {
  return page.evaluate((delayMs) => {
    window.__SSD_TEST__!.startLog();
    window.__SSD_TEST__!.takeLog();
    window.__SSD_TEST__!.setDelay(delayMs);
  }, ms);
}

/** Also waits two frames, so that the result of the read is painted. */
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
    await expect(byTestId(page, 'contract-row')).toHaveCount(0); // The list is not there yet.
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
    await expect(contractsView(page)).toHaveCount(0);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    // The view must not open by itself when the read ends; entering afterwards is the control that it can.
    await untilContractsRead(page);
    await expect(contractsView(page)).toHaveCount(0);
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
    await expect(contractsView(page)).toHaveCount(0);
    await expect(byTestId(page, 'canvas-node').first()).toBeVisible();
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-placeholder')).toBeVisible();
    await expect(byTestId(page, 'contract-row')).toHaveCount(2, { timeout: 10_000 });
  });
});

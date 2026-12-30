// SSD-478 CT-T5, группа «вход»: S-01.1…S-01.9, S-13.1, S-13.3, S-13.7 (требования docs/contracts/requirements.md US-01, US-13).
// NFR-02: в виде контрактов нет ни одного `.react-flow` (проверка в каждом тесте входа через enteredView).
import { expect, test, type Page } from '@playwright/test';
import { canvasOf, byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  TYPES_WORLD,
  clickEdge,
  enterContracts,
  QUEUE_WORLD,
  openWorld,
  selectEdge,
} from './support/world';

test.use({ locale: 'en-US' });

/** После входа: вид контрактов на данном уровне, листа нет (NFR-02), с контролем — на листе `.react-flow` был. */
async function expectNoSheet(page: Page): Promise<void> {
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(page.locator('.react-flow')).toHaveCount(0);
  await expect(canvasOf(page)).toHaveCount(0);
}

function trail(page: Page) {
  return page.getByRole('navigation', { name: 'Contracts' });
}

test.describe('вход из панели', () => {
  test('S-01.1 вход из панели одной связи: «Contracts (2)», путь, лист не показан', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD, { schemaName: 'Overview' });
    // контроль: до входа `.react-flow` в DOM есть — запрос находит образец
    await expect(page.locator('.react-flow')).toHaveCount(1);
    await selectEdge(page, 'Web App', 'Auth Service');
    const entry = byTestId(page, 'contracts-entry');

    await expect(entry).toHaveAccessibleName('Contracts (2)');
    await entry.click();
    await expectNoSheet(page);
    await expect(byTestId(page, 'contracts-view')).toHaveAttribute('data-level', 'list');
    await expect(trail(page)).toContainText('Overview');
    await expect(trail(page)).toContainText('Web App → Auth Service · HTTP');
    await expect(
      page.getByRole('navigation', { name: 'Contracts' }).getByRole('button').first(),
    ).toHaveText('Overview');
  });

  const TYPES: [string, string, string?][] = [
    ['HTTP', 'e_http'],
    ['WebSocket', 'e_websocket', 'websocket'],
    ['gRPC', 'e_grpc', 'grpc'],
    ['Async', 'e_async', 'async'],
    ['Data', 'e_data', 'data'],
    ['Generic', 'e_generic', 'generic'],
  ];

  for (const [label, edgeId] of TYPES) {
    test(`S-01.2 действие есть у связи любого типа без контрактов: ${label}`, async ({ page }) => {
      await openWorld(page, TYPES_WORLD);
      await selectEdge(page, `A ${edgeId.slice(2)}`, `B ${edgeId.slice(2)}`);
      await expect(byTestId(page, 'inspector-type')).toContainText(label);
      await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (0)');
    });
  }

  test('S-01.3 связь незнакомого типа из файла: «Contracts (0)», при входе форма новых — Generic', async ({
    page,
  }) => {
    await openWorld(page, TYPES_WORLD);
    await selectEdge(page, 'A soap', 'B soap');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (0)');
    await enterContracts(page);
    await expectNoSheet(page);
    await page.getByRole('button', { name: 'Add contract' }).click();
    await expect(
      page
        .getByRole('heading', { name: 'Contract not filled in', level: 2 })
        .or(page.getByRole('article')),
    ).toBeVisible();
    // форма Generic: поле «Operation» есть, поля «Path» (HTTP) нет
    await expect(page.getByRole('textbox', { name: 'Path', exact: true })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Operation name', exact: true })).toBeVisible();
  });

  test('S-01.4 связь узла с самим собой: путь заканчивается «Auth Service → Auth Service · Generic»', async ({
    page,
  }) => {
    await openWorld(page, TYPES_WORLD);
    await selectEdge(page, 'Auth Service', 'Auth Service');
    await enterContracts(page);
    await expectNoSheet(page);
    await expect(trail(page)).toContainText('Auth Service → Auth Service · Generic');
  });

  test('S-01.5 входа нет при неподходящем выделении (узел, заметка, пустое место, очередь)', async ({
    page,
  }) => {
    await openWorld(page, TYPES_WORLD);
    const entry = byTestId(page, 'contracts-entry');

    // контроль: у выделенной связи вход есть тем же запросом
    await selectEdge(page, 'A http', 'B http');
    await expect(entry).toHaveCount(1);

    for (const name of ['Auth Service', 'Orders Queue', 'TODO']) {
      await byTestId(page, 'canvas-node').filter({ hasText: name }).first().click();
      await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'node');
      await expect(entry, name).toHaveCount(0);
      await expect(byTestId(page, 'contracts-hint'), name).toHaveCount(0);
    }

    const canvasBox = (await canvasOf(page).boundingBox())!;

    await page.mouse.click(canvasBox.x + canvasBox.width - 30, canvasBox.y + 30);
    await expect(entry).toHaveCount(0);
    await expect(byTestId(page, 'contracts-hint')).toHaveCount(0);
  });

  test('S-01.5 две несвязанные связи: входа нет, подсказка показана', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_bau', 'Shift');
    await expect(byTestId(page, 'contracts-entry')).toHaveCount(0);
    await expect(byTestId(page, 'contracts-hint')).toBeVisible();
  });

  test('S-01.7 возврат через путь в верхней панели: «Overview» → лист со связью выделенной', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD, { schemaName: 'Overview' });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await page.getByTestId('contract-row').first().locator('[data-row-key]').click();
    await expect(byTestId(page, 'contracts-view')).toHaveAttribute('data-level', 'detail');
    await expectNoSheet(page);
    await trail(page).getByRole('button', { name: 'Overview' }).click();
    await expect(canvasOf(page)).toBeVisible();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
  });

  test('S-01.8 число в действии обновляется после правки: 0 → 1', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Auth Service', 'Billing');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (0)');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Add contract' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(canvasOf(page)).toBeVisible();
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (1)');
  });

  test('S-01.9 перезапуск открывает вид схемы, а не контрактов', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await page.reload();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
    await expect(canvasOf(page)).toBeVisible();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  });
});

// ——— цепочка через очередь (US-13) ———

test.describe('цепочка через очередь', () => {
  const chainEntry = (page: Page) => byTestId(page, 'contracts-entry');

  test('S-13.1 вход в цепочку: действие «Контракты Order Service ⇄ Billing через Orders Queue»', async ({
    page,
  }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await expect(chainEntry(page)).toHaveCount(1);
    await expect(chainEntry(page)).toHaveAccessibleName(/Order Service.*Billing.*Orders Queue/);
    await chainEntry(page).click();
    await expectNoSheet(page);
  });

  const PAIRS: [string, string, string, boolean][] = [
    ['e_oq', 'e_qb', 'Order Service → Orders Queue + Orders Queue → Billing', true],
    ['e_qb', 'e_oq', 'в обратном порядке: тот же вход', true],
    ['e_oq', 'e_iq', 'оба публикуют в одну очередь', true],
    ['e_oq', 'e_bau', 'нет общего конца', false],
    ['e_qb', 'e_bau', 'общий конец не Queue', false],
    ['e_oq', 'e_qb_http', 'вторая связь не Async', false],
  ];

  for (const [first, second, label, has] of PAIRS) {
    test(`S-13.3 две связи — цепочка: ${label} (${has ? 'вход есть' : 'входа нет'})`, async ({
      page,
    }) => {
      await openWorld(page, QUEUE_WORLD);
      await clickEdge(page, first);
      await clickEdge(page, second, 'Shift');

      if (has) {
        await expect(chainEntry(page)).toHaveCount(1);
      } else {
        await expect(chainEntry(page)).toHaveCount(0);
        await expect(byTestId(page, 'contracts-hint')).toBeVisible();
      }
    });
  }

  test('S-13.7 возврат из цепочки к схеме выделяет обе связи', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await chainEntry(page).click();
    await expectNoSheet(page);
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(canvasOf(page)).toBeVisible();
    const selected = page.locator('[data-testid=canvas-edge][data-selected=true]');

    await expect(selected).toHaveCount(2);
    await expect(selected.nth(0)).toHaveAttribute('data-edge-id', /e_oq|e_qb/);
    await expect(selected.nth(1)).toHaveAttribute('data-edge-id', /e_oq|e_qb/);
  });
});

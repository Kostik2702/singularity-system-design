// SSD-875: когда код вида контрактов уже загружен, вид меняется в самом нажатии. Сценарии S-1…S-3, S-5…S-7, S-9 тикета
// в настоящем браузере; ожидания из FR-1…FR-3. S-4 и счёт вызовов S-5 — юнит-уровень, в этом файле их нет. «В самом нажатии» = в первой же задаче после события click: сообщение
// MessageChannel, отправленное перехватом click, обрабатывается раньше всего, что приложение отложило из обработчика.
import { expect, test, type Page } from '@playwright/test';
import { blockOf, box, editor, rows, saved } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import { startLog, takeLog } from './support/nfr';
import {
  AUTH_WORLD,
  clickEdge,
  openWorld,
  QUEUE_WORLD,
  schemaText,
  selectEdge,
  type World,
} from './support/world';

test.use({ locale: 'en-US' });

const EDGE = 'e_web_auth';

function row(page: Page, id: string, edge = EDGE) {
  return page.locator(`[data-row-key="${edge}/${id}"]`);
}

function getEntry(page: Page) {
  return byTestId(page, 'contracts-entry');
}

function back(page: Page) {
  return page.getByRole('button', { name: 'Back to schema', exact: true }).first();
}

function status(page: Page) {
  return page.locator('[data-testid=frame-status]:visible');
}

type State = { view: boolean; sheetHidden: boolean };

/** Что в документе в первой задаче после следующего события click. */
async function armFirstTask(page: Page): Promise<void> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __first?: Promise<State> };

    type State = { view: boolean; sheetHidden: boolean };
    testWindow.__first = new Promise<State>((resolve) => {
      document.addEventListener(
        'click',
        () => {
          const channel = new MessageChannel();

          channel.port1.onmessage = () => {
            const canvas = document.querySelector('[data-testid=canvas]');

            resolve({
              view: document.querySelector('[data-testid=contracts-view]') !== null,
              sheetHidden: canvas !== null && canvas.closest('[hidden]') !== null,
            });
          };

          channel.port2.postMessage(0);
        },
        { capture: true, once: true },
      );
    });
  });
}

function firstTask(page: Page) {
  return page.evaluate(() => (window as unknown as { __first: Promise<State> }).__first);
}

const SHOWN: State = { view: true, sheetHidden: true };

/** Вход мышью с проверкой первой задачи. */
async function instantClick(page: Page): Promise<void> {
  await armFirstTask(page);
  await getEntry(page).click();
  expect(await firstTask(page), 'первая задача после click').toEqual(SHOWN);
}

async function toSheet(page: Page): Promise<void> {
  await back(page).click();
  await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  await expect(getEntry(page)).toBeFocused();
}

async function reads(page: Page, contractsPath: string) {
  return (await takeLog(page)).filter(
    (entry) => entry.op === 'readText' && entry.path === contractsPath,
  ).length;
}

/** Правка контракта, после которой документ удержан шагом истории. */
async function editDetail(page: Page, id: string, edge = EDGE): Promise<void> {
  await row(page, id, edge).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await box(editor(page), 'Path').fill('/held');
  await saved(page);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Back to list', exact: true }).click();
}

async function openAuth(page: Page) {
  const world = await openWorld(page, AUTH_WORLD);

  await startLog(page);
  await selectEdge(page, 'Web App', 'Auth Service');

  return world;
}

/** Первый вход и возврат: код вида после этого загружен. */
async function enterAndReturn(page: Page): Promise<void> {
  await getEntry(page).click();
  await expect(row(page, 'c1')).toBeFocused();
  await toSheet(page);
}

async function announced(page: Page) {
  await expect(status(page)).not.toHaveText('');

  return (await status(page).textContent()) ?? '';
}

for (const document of ['удержан правкой', 'надо прочитать'] as const) {
  test(`S-1 повторный вход, связь, документ ${document}: вид в самом нажатии, фокус и объявление прежние`, async ({
    page,
  }) => {
    const { contractsPath } = await openAuth(page);

    await getEntry(page).click();
    await expect(row(page, 'c1')).toBeFocused();
    const first = await announced(page);

    expect(first).toContain('2');

    if (document === 'удержан правкой') {
      await row(page, 'c2').click();
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await box(editor(page), 'Path').fill('/held');
      await saved(page);
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.getByRole('button', { name: 'Back to list', exact: true }).click();
    }

    await toSheet(page);
    await takeLog(page);
    await instantClick(page);
    await expect(row(page, 'c1')).toBeFocused();
    await expect(status(page)).toHaveText(first);
    expect(await reads(page, contractsPath)).toBe(document === 'удержан правкой' ? 0 : 1);
  });
}

test('S-1 повторный вход в цепочку e_oq и e_qb, документ удержан правкой', async ({ page }) => {
  await openWorld(page, QUEUE_WORLD);
  await clickEdge(page, 'e_oq');
  await getEntry(page).click();
  await expect(row(page, 'm1', 'e_oq')).toBeFocused();
  await row(page, 'm1', 'e_oq').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await blockOf(editor(page), 'Payload').first().waitFor({ state: 'attached' });
  await box(editor(page), 'Behavior').fill('held');
  await saved(page);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Back to list', exact: true }).click();
  await toSheet(page);
  const chain = async () => {
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
  };

  await chain();
  await getEntry(page).click();
  await expect(byTestId(page, 'contracts-sides')).toBeVisible();
  await expect(rows(page).first().locator('[data-row-key]')).toBeFocused();
  const count = await rows(page).count();
  const first = await announced(page);

  await toSheet(page);
  await chain();
  await instantClick(page);
  await expect(rows(page)).toHaveCount(count);
  await expect(rows(page).first().locator('[data-row-key]')).toBeFocused();
  await expect(status(page)).toHaveText(first);
});

/** Вторая схема с одним контрактом: того же проекта или другого, без перезагрузки страницы. */
async function otherSchema(page: Page, where: 'схема' | 'проект'): Promise<string> {
  const world: World = {
    ...AUTH_WORLD,
    contracts: { [EDGE]: [AUTH_WORLD.contracts![EDGE]![0]!] },
  };

  if (where === 'схема') {
    await byTestId(page, 'create-schema').click();
    await expect(byTestId(page, 'schema-name-editor')).toBeVisible();
    await page.keyboard.press('Enter');
  } else {
    await byTestId(page, 'btn-back').click();
    await byTestId(page, 'create-project').click();
    await page.getByRole('dialog').locator('input').fill('Beta');
    await page.keyboard.press('Enter');
    await byTestId(page, 'create-first-schema').click();
  }

  await expect(byTestId(page, 'canvas-node')).toHaveCount(0);
  await expect(byTestId(page, 'title-block')).toBeVisible();
  const contractsFilePath = await page.evaluate(
    async ([body, contracts]) => {
      const snap = JSON.parse(window.sessionStorage.getItem('ssd.web-storage.v1')!) as {
        nodes: { path: string; data?: string }[];
      };
      const read = (pathData: string) =>
        new TextDecoder().decode(
          Uint8Array.from(atob(pathData), (character) => character.charCodeAt(0)),
        );
      const empty = snap.nodes.filter((node) => {
        if (node.data === undefined || !node.path.endsWith('.json')) {
          return false;
        }

        const parsed = JSON.parse(read(node.data)) as { nodes?: unknown[] };

        return Array.isArray(parsed.nodes) && parsed.nodes.length === 0;
      });

      if (empty.length !== 1) {
        throw new Error(`пустых схем ${empty.length}`);
      }

      const own = JSON.parse(read(empty[0]!.data!)) as { id: string; name: string };
      const sheet = { ...(JSON.parse(body!) as object), id: own.id, name: own.name };
      const path = empty[0]!.path;
      const contractsPath = path.replace(/\.json$/, '.contracts.json');

      await window.__SSD_TEST__!.putFile(path, JSON.stringify(sheet));
      await window.__SSD_TEST__!.putFile(
        contractsPath,
        JSON.stringify({ formatVersion: 1, schemaId: own.id, edges: JSON.parse(contracts!) }),
      );

      return contractsPath;
    },
    [schemaText(world), JSON.stringify(world.contracts)] as const,
  );

  if (where === 'схема') {
    await byTestId(page, 'schema-item').first().click();
    await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
    await byTestId(page, 'schema-item').nth(1).click();
  } else {
    await byTestId(page, 'btn-back').click();
    await byTestId(page, 'project-row').filter({ hasText: 'Beta' }).click();
  }

  await expect(byTestId(page, 'canvas-node')).toHaveCount(3);

  return contractsFilePath;
}

for (const where of ['схема', 'проект'] as const) {
  test(`S-2 код загружен один раз на окно: ${where === 'схема' ? 'другая схема' : 'другой проект'}`, async ({
    page,
  }) => {
    await openAuth(page);
    await enterAndReturn(page);
    const contractsPath = await otherSchema(page, where);

    await selectEdge(page, 'Web App', 'Auth Service');
    await takeLog(page);
    await instantClick(page);
    await expect(row(page, 'c1')).toBeFocused();
    await expect(rows(page)).toHaveCount(1);
    expect(await reads(page, contractsPath)).toBe(1);
  });
}

for (const [name, press] of [
  ['щелчок мыши', (page: Page) => getEntry(page).click()],
  ['Enter', (page: Page) => page.keyboard.press('Enter')],
  ['пробел', (page: Page) => page.keyboard.press(' ')],
] as const) {
  test(`S-3 ${name}: вид в первой задаче после click`, async ({ page }) => {
    await openAuth(page);
    await enterAndReturn(page);
    await expect(getEntry(page)).toBeFocused();
    await armFirstTask(page);
    await press(page);
    expect(await firstTask(page)).toEqual(SHOWN);
    await expect(rows(page)).toHaveCount(2);
    await expect(row(page, 'c1')).toBeFocused();
  });
}

for (const loaded of [false, true]) {
  test(`S-5 два нажатия подряд, код ${loaded ? 'загружен' : 'ещё не загружен'}: один вход`, async ({
    page,
  }) => {
    const { contractsPath } = await openAuth(page);

    if (loaded) {
      await enterAndReturn(page);
    }

    await takeLog(page);
    await getEntry(page).evaluate((element) => {
      (element as HTMLElement).click();
      (element as HTMLElement).click();
    });
    await expect(row(page, 'c1')).toBeFocused();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(1);
    expect(await reads(page, contractsPath)).toBe(1);
    await toSheet(page);
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 200))),
    );
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  });
}

for (const count of [2, 0] as const) {
  test(`S-6 Enter удержан на повторном входе, контрактов ${count}`, async ({ page }) => {
    await openWorld(page, {
      ...AUTH_WORLD,
      contracts: { [EDGE]: count === 0 ? [] : AUTH_WORLD.contracts![EDGE]! },
    });
    await selectEdge(page, 'Web App', 'Auth Service');
    const first =
      count === 0
        ? page.getByRole('button', { name: 'Add contract', exact: true })
        : row(page, 'c1');

    await getEntry(page).click();
    await expect(first).toBeFocused();
    await toSheet(page);
    // первый повтор без паузы: keydown, keydown подряд
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');

    for (let i = 0; i < 4; i++) {
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      await page.keyboard.down('Enter');
    }

    await page.keyboard.up('Enter');
    await expect(byTestId(page, 'contracts-view')).toHaveAttribute('data-level', 'list');
    await expect(rows(page)).toHaveCount(count);
    await expect(first).toBeFocused();
    await expect(page.locator('[data-testid=btn-undo]:visible')).toBeDisabled();
  });
}

test('S-7 документ отпущен: повторный вход читает файл один раз', async ({ page }) => {
  const { contractsPath } = await openAuth(page);

  await enterAndReturn(page);
  await takeLog(page);
  await getEntry(page).click();
  await expect(row(page, 'c1')).toBeFocused();
  expect(await reads(page, contractsPath)).toBe(1);
});

test('S-7 удержан шагом истории: файл не читается, правка на месте', async ({ page }) => {
  const { contractsPath } = await openAuth(page);

  await getEntry(page).click();
  await editDetail(page, 'c2');
  await toSheet(page);
  await takeLog(page);
  await getEntry(page).click();
  await expect(row(page, 'c2')).toContainText('/held');
  expect(await reads(page, contractsPath)).toBe(0);
});

test('S-7 правка отменена, запись ещё идёт: не читается, документ не отпущен из-под вида', async ({
  page,
}) => {
  const { contractsPath } = await openAuth(page);

  await getEntry(page).click();
  await editDetail(page, 'c2');
  await page.evaluate(() => window.__SSD_TEST__!.setDelay(1500));
  await page.locator('[data-testid=btn-undo]:visible').click();
  await expect(row(page, 'c2')).toContainText('/me');
  await toSheet(page);
  await takeLog(page);
  await getEntry(page).click();
  const writes: string[] = [];

  await expect
    .poll(async () => {
      for (const entry of await takeLog(page)) {
        if (entry.path.startsWith(contractsPath)) {
          writes.push(entry.op);
        }
      }

      return writes.some((op) => op.startsWith('write'));
    })
    .toBe(true);
  await saved(page);
  await page.evaluate(() => window.__SSD_TEST__!.setDelay(0));
  expect(writes.filter((op) => op === 'readText')).toEqual([]);
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, 'c2')).toContainText('/me');
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
});

test('S-9 повторный вход: скрытый лист снят через кадр и задачу после показа вида', async ({
  page,
}) => {
  await openAuth(page);
  await enterAndReturn(page);
  await page.evaluate(() => {
    const testWindow = window as unknown as { __sheet?: Promise<{ now: boolean; later: boolean }> };
    const canvas = () => document.querySelector('[data-testid=canvas]') !== null;
    const task = () =>
      new Promise<void>((done) => {
        const channel = new MessageChannel();

        channel.port1.onmessage = () => done();
        channel.port2.postMessage(0);
      });

    testWindow.__sheet = new Promise((resolve) => {
      const seen = new MutationObserver(() => {
        if (document.querySelector('[data-testid=contracts-view]') === null) {
          return;
        }

        seen.disconnect();
        const now = canvas();

        requestAnimationFrame(() =>
          setTimeout(async () => {
            await task();
            await task();
            resolve({ now, later: canvas() });
          }, 0),
        );
      });

      seen.observe(document.body, { childList: true, subtree: true });
    });
  });
  await getEntry(page).click();
  expect(
    await page.evaluate(() => (window as unknown as { __sheet: Promise<unknown> }).__sheet),
  ).toEqual({ now: true, later: false });
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
});

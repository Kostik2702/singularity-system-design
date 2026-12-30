import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  expectState,
  PERSIST_URL,
  recordDialogs,
  reloadAndReopen,
  setAutosave,
} from '@tests/e2e/save/support';
import {
  blank,
  connect,
  edges,
  nodes,
  openEmptySheet,
  place,
  selectNode,
  setType,
  takeSnapshot,
  byTestId,
} from './support';

// SSD-267 (решение владельца Q23): смена типа узла со связями на тип без связей (Note) в панели свойств
// сначала спрашивает «Изменить/Отмена» с числом связей. «Изменить» — тип и связи одной записью истории;
// «Отмена» и Esc — ничего не меняется; клавиши листа под вопросом не работают; без связей и для других
// типов — без вопроса. Проверки — по листу (узлы, линии), по селекту типа и по истории (Ctrl/Cmd+Z).

test.use({ locale: 'en-US' });

function confirm(page: Page): Locator {
  return byTestId(page, 'change-type-confirm');
}

function typeSelect(page: Page): Locator {
  return byTestId(page, 'inspector-type');
}

/** Лист: Alpha (client) → Sigma (service) → Gamma (database), и Alpha → Delta (cache), которая Sigma не касается. */
async function sheetWithEdges(page: Page, url = '/') {
  await openEmptySheet(page, { project: 'Chat', url });
  const first = await place(page, { type: 'client', name: 'Alpha', x: 60, y: 120 });
  const service = await place(page, { type: 'service', name: 'Sigma', x: 420, y: 120 });
  const third = await place(page, { type: 'database', name: 'Gamma', x: 780, y: 120 });
  const fourth = await place(page, { type: 'cache', name: 'Delta', x: 60, y: 420 });

  await connect(page, { node: first, side: 'right' }, { node: service, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await connect(page, { node: service, side: 'right' }, { node: third, side: 'left' });
  await expect(edges(page)).toHaveCount(2);
  await connect(page, { node: first, side: 'bottom' }, { node: fourth, side: 'top' });
  await expect(edges(page)).toHaveCount(3);
  await blank(page);
  const sigmaId = (await service.getAttribute('data-node-id'))!;
  const sigma = page.locator(`[data-testid=canvas-node][data-node-id="${sigmaId}"]`);

  return { a: first, sigma, c: third, fourth };
}

/** Выделяет Sigma и выбирает Note: вопрос открыт, а лист и селект ещё прежние. */
async function askNote(page: Page, sigma: Locator) {
  await selectNode(page, sigma);
  await setType(page, 'Note');
  await expect(confirm(page)).toBeVisible();
}

test.describe('SSD-267: вопрос перед сменой типа на тип без связей', () => {
  test('C1: вопрос называет число связей; пока ответа нет, лист не меняется', async ({ page }) => {
    const { sigma } = await sheetWithEdges(page);
    const before = await takeSnapshot(page);

    await askNote(page, sigma);
    await expect(confirm(page)).toContainText('2 edges of this node will be removed');
    await expect(sigma).toHaveAttribute('data-node-type', 'service');
    await expect(typeSelect(page)).toHaveText('Service');
    expect(await takeSnapshot(page)).toEqual(before);
  });

  test('C2: «Change» — тип Note, обе связи Sigma удалены, чужая осталась; один Ctrl/Cmd+Z возвращает всё, повтор снова убирает', async ({
    page,
  }) => {
    const { sigma } = await sheetWithEdges(page);
    const before = await takeSnapshot(page);

    await askNote(page, sigma);
    await byTestId(page, 'change-type-confirm-ok').click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    await expect(typeSelect(page)).toHaveText('Note');
    await expect(edges(page)).toHaveCount(1);
    await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(0);

    await blank(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(sigma).toHaveAttribute('data-node-type', 'service');
    await expect(edges(page)).toHaveCount(3);
    expect(await takeSnapshot(page)).toEqual(before);

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    await expect(edges(page)).toHaveCount(1);
  });

  for (const answer of ['Cancel', 'Escape'] as const) {
    test(`C3: «${answer}» — ничего не меняется, селект показывает Service, записи в истории нет`, async ({
      page,
    }) => {
      const { sigma } = await sheetWithEdges(page);
      const before = await takeSnapshot(page);

      await askNote(page, sigma);

      if (answer === 'Cancel') {
        await byTestId(page, 'change-type-confirm-cancel').click();
      } else {
        await page.keyboard.press('Escape');
      }

      await expect(confirm(page)).toHaveCount(0);
      await expect(typeSelect(page)).toHaveText('Service');
      await expect(sigma).toHaveAttribute('data-node-type', 'service');
      expect(await takeSnapshot(page)).toEqual(before);

      // последняя запись истории — связь Alpha → Delta, а не смена типа
      await blank(page);
      await page.keyboard.press('ControlOrMeta+z');
      await expect(edges(page)).toHaveCount(2);
      await expect(sigma).toHaveAttribute('data-node-type', 'service');
    });
  }

  test('C4: Delete, Backspace, Ctrl/Cmd+Z и Ctrl/Cmd+Shift+Z под вопросом не меняют лист и историю', async ({
    page,
  }) => {
    const { sigma } = await sheetWithEdges(page);

    // в истории есть что отменить и что повторить: связь Alpha → Delta отменена
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edges(page)).toHaveCount(2);
    const before = await takeSnapshot(page);

    await askNote(page, sigma);

    for (const key of ['Delete', 'Backspace', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z']) {
      await page.keyboard.press(key);
      await expect
        .poll(() => takeSnapshot(page), { message: `${key}: лист не меняется` })
        .toEqual(before);
      await expect(confirm(page)).toBeVisible();
    }

    await byTestId(page, 'change-type-confirm-cancel').click();
    await expect(confirm(page)).toHaveCount(0);
    expect(await takeSnapshot(page)).toEqual(before);

    // контроль: без вопроса те же клавиши работают на этом листе
    await blank(page);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(edges(page)).toHaveCount(3);
    await selectNode(page, sigma);
    await page.keyboard.press('Delete');
    await expect(nodes(page)).toHaveCount(3);
  });

  test('C5: узел без связей становится Note без вопроса; узел со связями становится Database без вопроса, связи на месте', async ({
    page,
  }) => {
    const { sigma, fourth } = await sheetWithEdges(page);

    // контроль запроса: у узла со связями тот же выбор Note открывает вопрос
    await askNote(page, sigma);
    await byTestId(page, 'change-type-confirm-cancel').click();
    await expect(confirm(page)).toHaveCount(0);

    const gateway = await place(page, { type: 'gateway', name: 'Lone', x: 780, y: 420 });

    await selectNode(page, gateway);
    await setType(page, 'Note');
    await expect(gateway).toHaveAttribute('data-node-type', 'note');
    await expect(confirm(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(3);

    await blank(page);
    await selectNode(page, sigma);
    await setType(page, 'Database');
    await expect(sigma).toHaveAttribute('data-node-type', 'database');
    await expect(confirm(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(3);
    await expect(fourth).toHaveAttribute('data-node-type', 'cache');
  });

  test('C6: после «Change» сохранённая схема — без связей Sigma (перезагрузка)', async ({
    page,
  }) => {
    recordDialogs(page);
    const { sigma } = await sheetWithEdges(page, PERSIST_URL);

    await setAutosave(page, { isOn: true });
    await askNote(page, sigma);
    await byTestId(page, 'change-type-confirm-ok').click();
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(4);
    await expect(page.locator('[data-testid=canvas-node][data-node-type=note]')).toHaveCount(1);
    await expect(edges(page)).toHaveCount(1);
  });
});

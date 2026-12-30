import { expect, test, type Locator, type Page } from '@playwright/test';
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

// SSD-212: заметка не принимает связей. Смена типа на Note удаляет все связи узла одним шагом отмены;
// связь к заметке протянуть нельзя. Проверки — по листу (линии), по панели свойств (связи узла из модели)
// и по повторной смене типа обратно: если связи остались в модели, они проявятся снова.

test.use({ locale: 'en-US' });

function rows(page: Page): Locator {
  return byTestId(page, 'inspector-edge-row');
}

/** Лист: Alpha (client) → Sigma (service) → Gamma (database), и Alpha → Delta (cache), которая Sigma не касается. */
async function sheetWithEdges(page: Page) {
  await openEmptySheet(page, { project: 'Notes' });
  const first = await place(page, { type: 'client', name: 'Alpha', x: 60, y: 120 });
  const sigma = await place(page, { type: 'service', name: 'Sigma', x: 420, y: 120 });
  const third = await place(page, { type: 'database', name: 'Gamma', x: 780, y: 120 });
  const fourth = await place(page, { type: 'cache', name: 'Delta', x: 60, y: 420 });

  await connect(page, { node: first, side: 'right' }, { node: sigma, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await connect(page, { node: sigma, side: 'right' }, { node: third, side: 'left' });
  await expect(edges(page)).toHaveCount(2);
  await connect(page, { node: first, side: 'bottom' }, { node: fourth, side: 'top' });
  await expect(edges(page)).toHaveCount(3);
  await blank(page);

  return { a: first, sigmaNode: sigma, c: third, d: fourth };
}

async function edgeIdsOf(page: Page): Promise<string[]> {
  return (await takeSnapshot(page)).edges.map((edge) => edge.id);
}

test.describe('SSD-212: заметка и связи', () => {
  test('N1: смена типа на Note убирает входящую и исходящую связи, чужая связь остаётся; один Ctrl/Cmd+Z возвращает тип и связи', async ({
    page,
  }) => {
    const { sigmaNode } = await sheetWithEdges(page);
    const sigmaId = (await sigmaNode.getAttribute('data-node-id'))!;
    const sigma = page.locator(`[data-testid=canvas-node][data-node-id="${sigmaId}"]`);

    // контроль: до смены типа панель свойств показывает обе связи узла
    await selectNode(page, sigma);
    await expect(rows(page)).toHaveCount(2);
    await blank(page);
    const before = await takeSnapshot(page);

    expect(before.edges).toHaveLength(3);

    await selectNode(page, sigma);
    await setType(page, 'Note');
    // SSD-267: у узла со связями смена на Note сначала спрашивает; ответ «Change»
    await byTestId(page, 'change-type-confirm-ok').click();
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    // на листе осталась только связь Alpha → Delta
    await expect(edges(page)).toHaveCount(1);
    // и в модели у узла связей нет: панель свойств их не перечисляет
    await expect(rows(page)).toHaveCount(0);

    await blank(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(sigma).toHaveAttribute('data-node-type', 'service');
    await expect(edges(page)).toHaveCount(3);
    expect(await takeSnapshot(page)).toEqual(before);

    // повтор снова убирает обе связи
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    await expect(edges(page)).toHaveCount(1);
  });

  test('N2: связи удалены, а не спрятаны: узел, ставший заметкой и вернувшийся в Service, остаётся без связей', async ({
    page,
  }) => {
    const { sigmaNode } = await sheetWithEdges(page);
    const sigmaId = (await sigmaNode.getAttribute('data-node-id'))!;
    const sigma = page.locator(`[data-testid=canvas-node][data-node-id="${sigmaId}"]`);
    const kept = (await edgeIdsOf(page)).length;

    expect(kept).toBe(3);

    await selectNode(page, sigma);
    await setType(page, 'Note');
    // SSD-267: у узла со связями смена на Note сначала спрашивает; ответ «Change»
    await byTestId(page, 'change-type-confirm-ok').click();
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    await setType(page, 'Service');
    await expect(sigma).toHaveAttribute('data-node-type', 'service');
    await expect(rows(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(1);
  });

  test('N3: связь, протянутая к заметке, не создаётся; та же связь к сервису создаётся (контроль жеста)', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Notes' });
    const first = await place(page, { type: 'client', name: 'Alpha', x: 60, y: 120 });
    const note = await place(page, { type: 'note', name: 'Memo', x: 480, y: 120 });
    const second = await place(page, { type: 'service', name: 'Beta', x: 60, y: 460 });

    await expect(nodes(page)).toHaveCount(3);

    // к телу заметки: точек соединения у неё нет, жест кончается над её телом
    const box = (await note.boundingBox())!;

    await first.hover();
    const handle = (await first.locator('.react-flow__handle-right').first().boundingBox())!;

    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(note.locator('.react-flow__handle')).toHaveCount(0);

    // контроль: тот же жест к телу сервиса создаёт связь
    const target = (await second.boundingBox())!;

    await first.hover();
    const bottom = (await first.locator('.react-flow__handle-bottom').first().boundingBox())!;

    await page.mouse.move(bottom.x + bottom.width / 2, bottom.y + bottom.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(edges(page)).toHaveCount(1);

    // у заметки связей нет и в модели
    await blank(page);
    await selectNode(page, note);
    await expect(rows(page)).toHaveCount(0);
    await blank(page);
    await selectNode(page, first);
    await expect(rows(page)).toHaveCount(1);
  });
});

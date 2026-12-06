import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  EDGE_LABEL,
  blank,
  canvasOf,
  connect,
  counts,
  dropNode,
  edges,
  nodeByName,
  nodes,
  numberIn,
  openEmptySheet,
  place,
  selectEdgeVia,
  selectNode,
  setName,
  setType,
  snapshot,
  tid,
  type EdgeType,
} from './support';

test.use({ locale: 'en-US' });

const undo = (page: Page) => tid(page, 'btn-undo');
const redo = (page: Page) => tid(page, 'btn-redo');

/** Положение узла на листе, в пикселях экрана. */
async function boxOf(node: Locator) {
  return (await node.boundingBox())!;
}

async function edgeDash(page: Page, type: EdgeType): Promise<string> {
  return page
    .locator(`[data-testid=canvas-edge][data-edge-type=${type}] .react-flow__edge-path`)
    .first()
    .evaluate((el) => getComputedStyle(el).strokeDasharray);
}

test.describe('Редактор: операции на листе', () => {
  /** Допуск 8 px: точка броска лежит внутри рамки узла. */
  async function expectDropInside(
    canvas: { x: number; y: number },
    d: { x: number; y: number },
    node: Locator,
  ) {
    const box = await boxOf(node);
    expect(canvas.x + d.x, `x ${JSON.stringify(d)}`).toBeGreaterThanOrEqual(box.x - 8);
    expect(canvas.x + d.x, `x ${JSON.stringify(d)}`).toBeLessThanOrEqual(box.x + box.width + 8);
    expect(canvas.y + d.y, `y ${JSON.stringify(d)}`).toBeGreaterThanOrEqual(box.y - 8);
    expect(canvas.y + d.y, `y ${JSON.stringify(d)}`).toBeLessThanOrEqual(box.y + box.height + 8);
  }

  test('E4, П2: узел из палитры появляется в месте броска; разные точки дают разные места', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const canvas = (await canvasOf(page).boundingBox())!;
    // первый узел на пустом листе проверяется отдельно (E4d); здесь он только занимает лист
    await dropNode(page, 'cache', 40, 40);
    const centres: { x: number; y: number }[] = [];
    for (const d of [
      { x: 120, y: 140 },
      { x: 520, y: 300 },
      { x: 300, y: 500 },
    ]) {
      const node = await dropNode(page, 'service', d.x, d.y);
      await expectDropInside(canvas, d, node);
      const box = await boxOf(node);
      centres.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
    // контроль: места действительно разные
    expect(new Set(centres.map((c) => `${Math.round(c.x)}:${Math.round(c.y)}`)).size).toBe(3);
    expect(centres[1]!.x - centres[0]!.x).toBeGreaterThan(300);
  });

  test('E4d, П2: первый узел на пустом листе появляется в месте броска', async ({ page }) => {
    // ДЕФЕКТ D1: первый брошенный на пустой лист узел встаёт в центр листа (fitView, canvas.tsx:185)
    test.fail(
      true,
      'ДЕФЕКТ D1: первый узел на пустом листе смещается в центр, а не в место броска',
    );
    await openEmptySheet(page);
    const canvas = (await canvasOf(page).boundingBox())!;
    const d = { x: 120, y: 140 };
    const node = await dropNode(page, 'service', d.x, d.y);
    await expectDropInside(canvas, d, node);
  });

  test('E5, П2: бросок каждого пункта палитры создаёт узел именно этого типа', async ({ page }) => {
    await openEmptySheet(page);
    const items = await page
      .locator('[data-testid=palette-item]')
      .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.nodeType ?? ''));
    expect(items).toHaveLength(8);
    let i = 0;
    for (const type of items) {
      const node = await dropNode(
        page,
        type as Parameters<typeof dropNode>[1],
        60 + (i % 4) * 200,
        60 + Math.floor(i / 4) * 200,
      );
      await expect(node).toHaveAttribute('data-node-type', type);
      i += 1;
    }
    await expect(tid(page, 'node-count')).toContainText('8');
  });

  test('E6, E7, П3: соединение создаёт связь; связь узла с самим собой — нет', async ({ page }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 100, 200, 'Alpha');
    const b = await place(page, 'service', 500, 200, 'Beta');
    // отрицательный: узел с самим собой
    await connect(page, a, 'right', a, 'left');
    await page.waitForTimeout(150);
    expect((await counts(page)).edges).toBe(0);
    await expect(tid(page, 'edge-count')).toContainText('0');
    await expect(undo(page)).toBeEnabled(); // действия «создать узел» уже в истории
    // контроль: тем же жестом между разными узлами связь появляется
    await connect(page, a, 'right', b, 'left');
    await expect(edges(page)).toHaveCount(1);
    await expect(tid(page, 'edge-count')).toContainText('1');
    // и это ровно одна связь, а не две
    await page.waitForTimeout(150);
    expect((await counts(page)).edges).toBe(1);
  });

  test('E7b: попытка связи с самим собой не меняет историю', async ({ page }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 100, 200, 'Alpha');
    await place(page, 'service', 500, 200, 'Beta');
    // откатываем создание всего до одного узла, чтобы проверить длину истории по числу отмен
    await undo(page).click(); // переименование Beta
    await undo(page).click(); // создание Beta
    await expect(nodes(page)).toHaveCount(1);
    await connect(page, a, 'top', a, 'bottom');
    await page.waitForTimeout(150);
    await expect(edges(page)).toHaveCount(0);
    // новая запись в истории не появилась: один redo всё ещё доступен (новое действие его бы сбросило)
    await expect(redo(page)).toBeEnabled();
  });

  test('E8, E9, E10, П4: правка в панели свойств сразу видна на листе', async ({ page }) => {
    await openEmptySheet(page);
    const node = await dropNode(page, 'service', 300, 250);
    await selectNode(page, node);
    await setName(page, 'Billing API');
    // без потери фокуса и без нажатия Enter
    await expect(tid(page, 'inspector-name')).toBeFocused();
    await expect(nodeByName(page, 'Billing API')).toHaveCount(1);
    await expect(nodeByName(page, 'Billing API')).toContainText('Billing API');

    await setType(page, 'Database');
    await expect(nodes(page).first()).toHaveAttribute('data-node-type', 'database');
    await expect(nodes(page).first()).toContainText('database');

    await tid(page, 'inspector-description').fill('Хранит счета и платежи');
    await blank(page);
    await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'empty');
    await nodes(page).first().click();
    await expect(tid(page, 'inspector-description')).toHaveValue('Хранит счета и платежи');
    await expect(tid(page, 'inspector-name')).toHaveValue('Billing API');
    // контроль: у другого узла описание другое
    const other = await dropNode(page, 'cache', 300, 450);
    await selectNode(page, other);
    await expect(tid(page, 'inspector-description')).toHaveValue('');
  });

  test('E8b: пустое имя не принимается, лист сохраняет прежнее', async ({ page }) => {
    await openEmptySheet(page);
    const node = await dropNode(page, 'service', 300, 250);
    await selectNode(page, node);
    await setName(page, 'Keep me');
    await tid(page, 'inspector-name').fill('');
    await expect(nodeByName(page, 'Keep me')).toHaveCount(1);
  });

  test('E11, П5: смена типа связи меняет вид линии (async пунктир, http сплошная)', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 100, 250, 'Alpha');
    const b = await place(page, 'service', 500, 250, 'Beta');
    await connect(page, a, 'right', b, 'left');
    await expect(edges(page)).toHaveCount(1);

    const types: EdgeType[] = ['http', 'async', 'websocket', 'grpc', 'data', 'generic'];
    const looks = new Map<EdgeType, { dash: string; start: boolean; end: boolean }>();
    for (const type of types) {
      await selectEdgeVia(page, a, 'Beta');
      await setType(page, EDGE_LABEL[type]);
      await expect(edges(page).first()).toHaveAttribute('data-edge-type', type);
      await blank(page);
      const look = await edges(page)
        .first()
        .locator('.react-flow__edge-path')
        .first()
        .evaluate((el) => ({
          dash: getComputedStyle(el).strokeDasharray,
          start: !!el.getAttribute('marker-start'),
          end: !!el.getAttribute('marker-end'),
        }));
      looks.set(type, look);
    }
    // спецификация §7: пунктир — асинхронное сообщение, сплошная — запрос и ответ
    expect(looks.get('async')!.dash).not.toBe('none');
    expect(looks.get('http')!.dash).toBe('none');
    for (const solid of ['http', 'grpc', 'data', 'generic', 'websocket'] as const) {
      expect(looks.get(solid)!.dash, `${solid} сплошная`).toBe('none');
    }
    // стрелка на конце есть у всех; на начале (двусторонние) — хотя бы у одного типа, но не у всех
    for (const type of types) expect(looks.get(type)!.end, `${type} marker-end`).toBe(true);
    const both = types.filter((t) => looks.get(t)!.start);
    expect(both.length).toBeGreaterThan(0);
    expect(both.length).toBeLessThan(types.length);
    expect(await edgeDash(page, 'generic')).toBe('none');
  });

  test('E12, E13, П6: удаление узла удаляет его связи, отмена возвращает всё, повтор удаляет снова', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 60, 200, 'Alpha');
    const b = await place(page, 'service', 400, 200, 'Beta');
    const c = await place(page, 'database', 740, 200, 'Gamma');
    const d = await place(page, 'queue', 400, 480, 'Delta');
    await connect(page, a, 'right', b, 'left'); // A-B
    await connect(page, b, 'right', c, 'left'); // B-C
    await connect(page, d, 'top', a, 'bottom'); // D-A, не касается Beta
    await expect(edges(page)).toHaveCount(3);
    await selectEdgeVia(page, b, 'Gamma');
    await setType(page, 'Data');
    await blank(page);

    const before = await snapshot(page);
    expect(before.nodes).toHaveLength(4);
    expect(before.edges.map((e) => e.type).sort()).toHaveLength(3);

    await selectNode(page, b);
    await tid(page, 'inspector-delete').click();
    await expect(nodes(page)).toHaveCount(3);
    await expect(edges(page)).toHaveCount(1); // остаётся только D-A
    await expect(tid(page, 'node-count')).toContainText('3');
    await expect(tid(page, 'edge-count')).toContainText('1');
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
    await selectNode(page, a);
    await expect(tid(page, 'inspector-edge-row')).toHaveCount(1);
    await expect(tid(page, 'inspector-edge-row')).toContainText('Delta');
    const after = await snapshot(page);

    await undo(page).click();
    await expect(nodes(page)).toHaveCount(4);
    await expect(edges(page)).toHaveCount(3);
    expect(await snapshot(page)).toEqual(before); // те же id, типы, места и линии
    await nodeByName(page, 'Beta').click();
    await expect(tid(page, 'inspector-edge-row')).toHaveCount(2);

    await redo(page).click();
    await expect(nodes(page)).toHaveCount(3);
    await expect(edges(page)).toHaveCount(1);
    expect(await snapshot(page)).toEqual(after);
    await expect(redo(page)).toBeDisabled();
  });

  test('E24: клавиша Delete удаляет выделенный узел на листе, но не при вводе в поле', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 100, 200, 'Alpha');
    await place(page, 'service', 500, 200, 'Beta');
    await selectNode(page, a);
    const id = await a.getAttribute('data-node-id');
    const same = page.locator(`[data-testid=canvas-node][data-node-id="${id}"]`);
    await tid(page, 'inspector-name').focus();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await expect(nodes(page)).toHaveCount(2);
    await expect(tid(page, 'inspector-name')).toHaveValue('Alph');
    await blank(page);
    await selectNode(page, same);
    await page.keyboard.press('Delete');
    await expect(nodes(page)).toHaveCount(1);
    await expect(same).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(nodes(page)).toHaveCount(2);
  });

  test('E23: выделение узла и снятие, панель свойств следует за выделением', async ({ page }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 100, 200, 'Alpha');
    const b = await place(page, 'service', 500, 200, 'Beta');
    await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'empty');
    await selectNode(page, a);
    await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'node');
    await expect(tid(page, 'inspector-name')).toHaveValue('Alpha');
    await expect(b).toHaveAttribute('data-selected', 'false');
    await selectNode(page, b);
    await expect(a).toHaveAttribute('data-selected', 'false');
    await expect(tid(page, 'inspector-name')).toHaveValue('Beta');
    await blank(page);
    await expect(b).toHaveAttribute('data-selected', 'false');
    await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'empty');
  });

  test('E21: масштаб — кнопки меняют zoom-level в нужную сторону', async ({ page }) => {
    await openEmptySheet(page);
    const level = tid(page, 'zoom-level');
    const start = await numberIn(level);
    expect(start).toBeGreaterThan(10);
    expect(start).toBeLessThan(400);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect.poll(() => numberIn(level)).toBeGreaterThan(start);
    const zoomed = await numberIn(level);
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect.poll(() => numberIn(level)).toBeLessThan(start);
    expect(zoomed).toBeGreaterThan(start);
  });
});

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
  takeSnapshot,
  byTestId,
  type EdgeType,
  undoButton,
  redoButton,
} from './support';

test.use({ locale: 'en-US' });

/** Position of a node on the sheet, screen pixels. */
async function boxOf(node: Locator) {
  return (await node.boundingBox())!;
}

async function edgeDash(page: Page, type: EdgeType): Promise<string> {
  return page
    .locator(`[data-testid=canvas-edge][data-edge-type=${type}] .react-flow__edge-path`)
    .first()
    .evaluate((element) => getComputedStyle(element).strokeDasharray);
}

/** Four nodes and three edges; the edge B-C is of type Data. */
async function buildLinkedSheet(page: Page) {
  await openEmptySheet(page);
  const first = await place(page, { type: 'client', name: 'Alpha', x: 60, y: 200 });
  const second = await place(page, { type: 'service', name: 'Beta', x: 400, y: 200 });
  const third = await place(page, { type: 'database', name: 'Gamma', x: 740, y: 200 });
  const fourth = await place(page, { type: 'queue', name: 'Delta', x: 400, y: 480 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' }); // A-B
  await connect(page, { node: second, side: 'right' }, { node: third, side: 'left' }); // B-C
  await connect(page, { node: fourth, side: 'top' }, { node: first, side: 'bottom' }); // D-A, which does not touch Beta
  await expect(edges(page)).toHaveCount(3);
  await selectEdgeVia(page, second, 'Gamma');
  await setType(page, 'Data');
  await blank(page);

  return { first, second };
}

interface Counts {
  nodes: number;
  edges: number;
}

async function expectSheetCounts(page: Page, expected: Counts): Promise<void> {
  await expect(nodes(page)).toHaveCount(expected.nodes);
  await expect(edges(page)).toHaveCount(expected.edges);
}

async function expectCounters(page: Page, expected: { nodes: string; edges: string }) {
  await expect(byTestId(page, 'node-count')).toContainText(expected.nodes);
  await expect(byTestId(page, 'edge-count')).toContainText(expected.edges);
}

test.describe('Редактор: операции на листе', () => {
  /** An 8 px tolerance: the drop point lies inside the node box. */
  async function expectDropInside(
    canvas: { x: number; y: number },
    target: { x: number; y: number },
    node: Locator,
  ) {
    const box = await boxOf(node);

    expect(canvas.x + target.x, `x ${JSON.stringify(target)}`).toBeGreaterThanOrEqual(box.x - 8);
    expect(canvas.x + target.x, `x ${JSON.stringify(target)}`).toBeLessThanOrEqual(
      box.x + box.width + 8,
    );
    expect(canvas.y + target.y, `y ${JSON.stringify(target)}`).toBeGreaterThanOrEqual(box.y - 8);
    expect(canvas.y + target.y, `y ${JSON.stringify(target)}`).toBeLessThanOrEqual(
      box.y + box.height + 8,
    );
  }

  test('E4, П2: узел из палитры появляется в месте броска; разные точки дают разные места', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const canvas = (await canvasOf(page).boundingBox())!;

    // The place of the first node of an empty sheet is not what is checked here, it only takes the sheet
    await dropNode(page, 'cache', { x: 40, y: 40 });
    const centres: { x: number; y: number }[] = [];

    for (const target of [
      { x: 120, y: 140 },
      { x: 520, y: 300 },
      { x: 300, y: 500 },
    ]) {
      const node = await dropNode(page, 'service', target);

      await expectDropInside(canvas, target, node);
      const box = await boxOf(node);

      centres.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }

    // Control: the places really differ
    expect(
      new Set(centres.map((centre) => `${Math.round(centre.x)}:${Math.round(centre.y)}`)).size,
    ).toBe(3);
    expect(centres[1]!.x - centres[0]!.x).toBeGreaterThan(300);
  });

  test('E4d, П2: первый узел на пустом листе появляется в месте броска', async ({ page }) => {
    await openEmptySheet(page);
    const canvas = (await canvasOf(page).boundingBox())!;
    const target = { x: 120, y: 140 };
    const node = await dropNode(page, 'service', target);

    await expectDropInside(canvas, target, node);
  });

  test('E5, П2: бросок каждого пункта палитры создаёт узел именно этого типа', async ({ page }) => {
    await openEmptySheet(page);
    const items = await page
      .locator('[data-testid=palette-item]')
      .evaluateAll((elements) =>
        elements.map((element) => (element as HTMLElement).dataset.nodeType ?? ''),
      );

    expect(items).toHaveLength(8);
    let i = 0;

    for (const type of items) {
      const node = await dropNode(page, type as Parameters<typeof dropNode>[1], {
        x: 60 + (i % 4) * 200,
        y: 60 + Math.floor(i / 4) * 200,
      });

      await expect(node).toHaveAttribute('data-node-type', type);
      i += 1;
    }

    await expect(byTestId(page, 'node-count')).toContainText('8');
  });

  test('E6, П3: соединение двух узлов создаёт ровно одну связь', async ({ page }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 100, y: 200 });
    const second = await place(page, { type: 'service', name: 'Beta', x: 500, y: 200 });

    expect((await counts(page)).edges).toBe(0);
    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await expect(edges(page)).toHaveCount(1);
    await expect(byTestId(page, 'edge-count')).toContainText('1');
    // And it is exactly one link, not two
    await page.waitForTimeout(150);
    expect((await counts(page)).edges).toBe(1);
  });

  // A link from a node to itself is allowed, see tests/e2e/editor/edges/self-loop.spec.ts.

  test('E8, E9, E10, П4: правка в панели свойств сразу видна на листе', async ({ page }) => {
    await openEmptySheet(page);
    const node = await dropNode(page, 'service', { x: 300, y: 250 });

    await selectNode(page, node);
    await setName(page, 'Billing API');
    // Without losing focus and without Enter
    await expect(byTestId(page, 'inspector-name')).toBeFocused();
    await expect(nodeByName(page, 'Billing API')).toHaveCount(1);
    await expect(nodeByName(page, 'Billing API')).toContainText('Billing API');

    await setType(page, 'Database');
    await expect(nodes(page).first()).toHaveAttribute('data-node-type', 'database');
    await expect(nodes(page).first()).toContainText('database');

    await byTestId(page, 'inspector-description').fill('Хранит счета и платежи');
    await blank(page);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'empty');
    await nodes(page).first().click();
    await expect(byTestId(page, 'inspector-description')).toHaveValue('Хранит счета и платежи');
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Billing API');
    // Control: another node has another description
    const other = await dropNode(page, 'cache', { x: 300, y: 450 });

    await selectNode(page, other);
    await expect(byTestId(page, 'inspector-description')).toHaveValue('');
  });

  test('E8b: пустое имя не принимается, лист сохраняет прежнее', async ({ page }) => {
    await openEmptySheet(page);
    const node = await dropNode(page, 'service', { x: 300, y: 250 });

    await selectNode(page, node);
    await setName(page, 'Keep me');
    await byTestId(page, 'inspector-name').fill('');
    await expect(nodeByName(page, 'Keep me')).toHaveCount(1);
  });

  test('E11, П5: смена типа связи меняет вид линии (async пунктир, http сплошная)', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 100, y: 250 });
    const second = await place(page, { type: 'service', name: 'Beta', x: 500, y: 250 });

    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await expect(edges(page)).toHaveCount(1);

    const types: EdgeType[] = ['http', 'async', 'websocket', 'grpc', 'data', 'generic'];
    const looks = new Map<EdgeType, { dash: string; hasStart: boolean; hasEnd: boolean }>();

    for (const type of types) {
      await selectEdgeVia(page, first, 'Beta');
      await setType(page, EDGE_LABEL[type]);
      await expect(edges(page).first()).toHaveAttribute('data-edge-type', type);
      await blank(page);
      const look = await edges(page)
        .first()
        .locator('.react-flow__edge-path')
        .first()
        .evaluate((element) => ({
          dash: getComputedStyle(element).strokeDasharray,
          hasStart: Boolean(element.getAttribute('marker-start')),
          hasEnd: Boolean(element.getAttribute('marker-end')),
        }));

      looks.set(type, look);
    }

    // A dashed line is an asynchronous message, a solid one is a request and its answer
    expect(looks.get('async')!.dash).not.toBe('none');
    expect(looks.get('http')!.dash).toBe('none');

    for (const solid of ['http', 'grpc', 'data', 'generic', 'websocket'] as const) {
      expect(looks.get(solid)!.dash, `${solid} сплошная`).toBe('none');
    }

    // Every type has an arrow at the end; at the start (two-way) at least one type has one, but not all
    for (const type of types) {
      expect(looks.get(type)!.hasEnd, `${type} marker-end`).toBe(true);
    }

    const both = types.filter((typeName) => looks.get(typeName)!.hasStart);

    expect(both.length).toBeGreaterThan(0);
    expect(both.length).toBeLessThan(types.length);
    expect(await edgeDash(page, 'generic')).toBe('none');
  });

  test('E12, E13, П6: удаление узла удаляет его связи, отмена возвращает всё', async ({ page }) => {
    const { first, second } = await buildLinkedSheet(page);
    const before = await takeSnapshot(page);

    expect(before.nodes).toHaveLength(4);
    expect(before.edges.map((edge) => edge.type).sort()).toHaveLength(3);

    await selectNode(page, second);
    await byTestId(page, 'inspector-delete').click();
    await expectSheetCounts(page, { nodes: 3, edges: 1 }); // Only D-A is left
    await expectCounters(page, { nodes: '3', edges: '1' });
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
    await selectNode(page, first);
    await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(1);
    await expect(byTestId(page, 'inspector-edge-row')).toContainText('Delta');

    await undoButton(page).click();
    await expectSheetCounts(page, { nodes: 4, edges: 3 });
    expect(await takeSnapshot(page)).toEqual(before); // The same ids, types, places and lines
    await nodeByName(page, 'Beta').click();
    await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(2);
  });

  test('E12, E13: повтор после отмены снова удаляет узел и его связи', async ({ page }) => {
    const { second } = await buildLinkedSheet(page);

    await selectNode(page, second);
    await byTestId(page, 'inspector-delete').click();
    await expectSheetCounts(page, { nodes: 3, edges: 1 });
    const after = await takeSnapshot(page);

    await undoButton(page).click();
    await expectSheetCounts(page, { nodes: 4, edges: 3 });
    await redoButton(page).click();
    await expectSheetCounts(page, { nodes: 3, edges: 1 });
    expect(await takeSnapshot(page)).toEqual(after);
    await expect(redoButton(page)).toBeDisabled();
  });

  test('E24: клавиша Delete удаляет выделенный узел на листе, но не при вводе в поле', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 100, y: 200 });

    await place(page, { type: 'service', name: 'Beta', x: 500, y: 200 });
    await selectNode(page, first);
    const id = await first.getAttribute('data-node-id');
    const same = page.locator(`[data-testid=canvas-node][data-node-id="${id}"]`);

    await byTestId(page, 'inspector-name').focus();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await expect(nodes(page)).toHaveCount(2);
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Alph');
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
    const first = await place(page, { type: 'client', name: 'Alpha', x: 100, y: 200 });
    const second = await place(page, { type: 'service', name: 'Beta', x: 500, y: 200 });

    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'empty');
    await selectNode(page, first);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'node');
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Alpha');
    await expect(second).toHaveAttribute('data-selected', 'false');
    await selectNode(page, second);
    await expect(first).toHaveAttribute('data-selected', 'false');
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Beta');
    await blank(page);
    await expect(second).toHaveAttribute('data-selected', 'false');
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'empty');
  });

  test('E21: масштаб — кнопки меняют zoom-level в нужную сторону', async ({ page }) => {
    await openEmptySheet(page);
    const level = byTestId(page, 'zoom-level');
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

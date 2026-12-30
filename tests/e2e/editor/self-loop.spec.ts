// SSD-89: связь узла с самим собой (решение владельца 2026-12-06, docs/concept-and-poc-plan.md §6 п.9, §7).
// Кейсы E7, E7b–E7f в tests/e2e/editor/TEST-CASES.md.
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  EDGE_LABEL,
  blank,
  connect,
  counts,
  dropNode,
  edgeLabel,
  edges,
  expectNodesApart,
  nodes,
  openEmptySheet,
  place,
  selectNode,
  takeSnapshot,
  setType,
  byTestId,
  type Side,
} from './support';

test.use({ locale: 'en-US' });

function undo(page: Page) {
  return byTestId(page, 'btn-undo');
}

function redo(page: Page) {
  return byTestId(page, 'btn-redo');
}

const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

type Box = { x: number; y: number; width: number; height: number };

function loopLine(page: Page) {
  return edges(page).first().locator('.react-flow__edge-path').first();
}

async function box(locator: Locator): Promise<Box> {
  const bounds = await locator.boundingBox();

  if (!bounds) {
    throw new Error('no bounding box');
  }

  return bounds;
}

/** Линия связи выступает за рамку узла справа и сверху (спецификация §6 п.9, §7: петля снаружи узла). */
async function expectLoopOutside(page: Page, node: Locator): Promise<void> {
  const nodeBox = await box(node);
  const lineBox = await box(loopLine(page));

  expect(lineBox.width, 'линия имеет ширину').toBeGreaterThan(10);
  expect(lineBox.height, 'линия имеет высоту').toBeGreaterThan(10);
  expect(lineBox.x + lineBox.width, 'линия уходит правее правой стороны узла').toBeGreaterThan(
    nodeBox.x + nodeBox.width + 10,
  );
  expect(lineBox.y, 'линия поднимается выше верхней стороны узла').toBeLessThan(nodeBox.y - 10);
}

/** Тянет мышью из точки в точку экрана (для заметки, у которой нет точек соединения). */
async function dragBetween(
  page: Page,
  left: { x: number; y: number },
  right: { x: number; y: number },
): Promise<void> {
  await page.mouse.move(left.x, left.y);
  await page.mouse.down();
  await page.mouse.move(right.x, right.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

async function handleCentre(node: Locator, side: Side) {
  const rect = await box(node.locator(`.react-flow__handle-${side}`).first());

  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** Точка на линии связи по доле длины пути, в пикселях экрана. */
async function pointOnLine(line: Locator, fraction: number): Promise<{ x: number; y: number }> {
  return line.evaluate((element, ratio) => {
    const path = element as unknown as SVGPathElement;
    const point = path.getPointAtLength(path.getTotalLength() * ratio);
    const matrix = path.getScreenCTM()!;

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, fraction);
}

/** Клик по линии связи (по участку вне подписи). */
async function clickLoop(page: Page): Promise<void> {
  const line = await pointOnLine(loopLine(page), 0.15);

  await page.mouse.click(line.x, line.y);
}

test.describe('Редактор: связь узла с самим собой', () => {
  test('E7, E7b, E7c, П3: жест от узла к нему же создаёт одну связь-петлю снаружи узла; одна запись истории', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 200, y: 300 });

    await expect(edges(page)).toHaveCount(0);
    const before = await takeSnapshot(page);

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    await expect(byTestId(page, 'edge-count')).toContainText('1');
    await page.waitForTimeout(150);
    expect((await counts(page)).edges).toBe(1); // ровно одна, а не две
    expect(await nodes(page).count()).toBe(1);

    // у связи один и тот же узел на обоих концах: инспектор узла показывает её в строках связей
    const created = await takeSnapshot(page);

    expect(created.edges).toHaveLength(1);
    expect(created.edges[0]!.type).toBeTruthy();
    expect(created.edges[0]!.path).not.toBe('');
    // новая связь — типа generic, её подпись — название типа
    expect(created.edges[0]!.type).toBe('generic');
    await expect(edgeLabel(page, created.edges[0]!.id)).toHaveText(EDGE_LABEL.generic);

    // видна на листе петлёй снаружи узла
    await expectLoopOutside(page, first);
    // подпись видна и лежит выше узла (на верхнем участке)
    const label = edgeLabel(page, created.edges[0]!.id);

    await expect(label).toBeVisible();
    expect((await box(label)).y + (await box(label)).height).toBeLessThan((await box(first)).y + 4);

    // одна запись истории: одна отмена убирает связь, но не переименование узла и не сам узел
    await undo(page).click();
    await expect(edges(page)).toHaveCount(0);
    await expect(byTestId(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(1);
    expect(await takeSnapshot(page)).toEqual(before);
    await expect(redo(page)).toBeEnabled();

    await redo(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await takeSnapshot(page)).toEqual(created);
    await expect(redo(page)).toBeDisabled();
    await expectLoopOutside(page, first);

    // и после повтора одна отмена снова убирает именно связь
    await undo(page).click();
    await expect(edges(page)).toHaveCount(0);
    await expect(nodes(page)).toHaveCount(1);
  });

  test('E7: любая пара разных точек одного узла создаёт связь; точка к самой себе — ничего', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'service', name: 'Alpha', x: 300, y: 300 });

    // отрицательный контроль: от точки к ней же
    for (const side of SIDES) {
      await connect(page, { node: first, side }, { node: first, side });
      await page.waitForTimeout(100);
      expect((await counts(page)).edges, `${side}→${side}`).toBe(0);
      // «нажал и отпустил на точке» — это клик по точке (React Flow начинает соединение щелчками);
      // клик по пустому месту его отменяет, иначе следующий клик по другой точке замкнёт связь
      await blank(page);
    }

    // 12 упорядоченных пар разных точек: каждая даёт ровно одну связь, отмена убирает её
    for (const from of SIDES) {
      for (const to of SIDES) {
        if (from === to) {
          continue;
        }

        await connect(page, { node: first, side: from }, { node: first, side: to });
        await expect(edges(page), `${from}→${to}`).toHaveCount(1);
        await page.waitForTimeout(100);
        expect((await counts(page)).edges, `${from}→${to}: одна`).toBe(1);
        await undo(page).click();
        await expect(edges(page), `${from}→${to}: отмена`).toHaveCount(0);
      }
    }
  });

  test('E7d, П3, П5, П6: связь узла с самим собой выбирается кликом, меняет тип, удаляется; отмена возвращает', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 200, y: 300 });

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    await blank(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');

    // выбор кликом по линии
    await clickLoop(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');

    // смена типа: async — пунктир, и подпись следует за типом
    await setType(page, EDGE_LABEL.async);
    await expect(edges(page).first()).toHaveAttribute('data-edge-type', 'async');
    const loopId = (await edges(page).first().getAttribute('data-edge-id'))!;

    await expect(edgeLabel(page, loopId)).toHaveText(EDGE_LABEL.async);
    const dash = await loopLine(page).evaluate(
      (element) => getComputedStyle(element).strokeDasharray,
    );

    expect(dash).not.toBe('none');
    await setType(page, EDGE_LABEL.http);
    await expect(edges(page).first()).toHaveAttribute('data-edge-type', 'http');
    expect(
      await loopLine(page).evaluate((element) => getComputedStyle(element).strokeDasharray),
    ).toBe('none');
    await setType(page, EDGE_LABEL.async);
    const typed = await takeSnapshot(page);

    // удаление: клавишей Delete на листе
    await blank(page);
    await clickLoop(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await page.keyboard.press('Delete');
    await expect(edges(page)).toHaveCount(0);
    await expect(byTestId(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(1);

    await undo(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await takeSnapshot(page)).toEqual(typed);
    await redo(page).click();
    await expect(edges(page)).toHaveCount(0);
  });

  test('E7d, П6: удаление узла удаляет его петлю; отмена возвращает обоих', async ({ page }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 200, y: 300 });

    await place(page, { type: 'service', name: 'Beta', x: 700, y: 300 });
    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    const before = await takeSnapshot(page);

    await selectNode(page, first);
    await byTestId(page, 'inspector-delete').click();
    await expect(nodes(page)).toHaveCount(1);
    await expect(edges(page)).toHaveCount(0);
    await expect(byTestId(page, 'edge-count')).toContainText('0');

    await undo(page).click();
    await expect(nodes(page)).toHaveCount(2);
    await expect(edges(page)).toHaveCount(1);
    expect(await takeSnapshot(page)).toEqual(before);
  });

  test('E7: петля и обычная связь того же узла живут рядом; отмена убирает именно петлю', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 150, y: 300 });
    const second = await place(page, { type: 'service', name: 'Beta', x: 650, y: 300 });

    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await expect(edges(page)).toHaveCount(1);
    const withOrdinary = await takeSnapshot(page);

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(2);
    await page.waitForTimeout(150);
    expect((await counts(page)).edges).toBe(2);
    const both = await takeSnapshot(page);

    expect(new Set(both.edges.map((edge) => edge.path)).size).toBe(2); // разные линии
    await undo(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await takeSnapshot(page)).toEqual(withOrdinary);
  });

  test('E7e, П3: заметку связать нельзя ни с узлом, ни с самой собой; обычный узел тем же приёмом связывается', async ({
    page,
  }) => {
    await openEmptySheet(page);
    // Заметку тянут влево и вверх (около 180 и 90 px): она стоит в середине листа, чтобы жесты шли
    // внутри листа. У края листа тяга уводит указатель за край, лист сам сдвигается, и узлы уезжают.
    const dropped = await dropNode(page, 'note', { x: 450, y: 160 });
    const noteId = await dropped.getAttribute('data-node-id');
    const note = page.locator(`[data-testid=canvas-node][data-node-id="${noteId}"]`);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 150, y: 420 });
    const second = await place(page, { type: 'service', name: 'Beta', x: 650, y: 420 });

    await blank(page);
    await expectNodesApart(page);
    const firstStart = await box(first);
    const secondStart = await box(second);

    // у заметки нет точек соединения, у обычного узла они есть (контроль, что селектор что-то находит)
    await note.hover();
    await expect(note.locator('.react-flow__handle')).toHaveCount(0);
    await first.hover();
    expect(await first.locator('.react-flow__handle').count()).toBeGreaterThanOrEqual(4);

    // Рамка заметки измеряется перед каждым жестом: тяга за заметку её двигает, а не соединяет.
    const spots = async () => {
      const noteBox = await box(note);

      return {
        mid: { x: noteBox.x + noteBox.width / 2, y: noteBox.y + noteBox.height / 2 },
        right: { x: noteBox.x + noteBox.width - 1, y: noteBox.y + noteBox.height / 2 },
        left: { x: noteBox.x + 1, y: noteBox.y + noteBox.height / 2 },
        top: { x: noteBox.x + noteBox.width / 2, y: noteBox.y + 1 },
      };
    };

    // заметка → сама (от края к краю, от края к середине)
    await dragBetween(page, (await spots()).right, (await spots()).left);
    const s1 = await spots();

    await dragBetween(page, s1.right, s1.top);
    const s2 = await spots();

    await dragBetween(page, s2.mid, s2.right);
    // узел → заметка (на середину и на край)
    await dragBetween(page, await handleCentre(second, 'top'), (await spots()).mid);
    await dragBetween(page, await handleCentre(first, 'top'), (await spots()).right);
    await dragBetween(page, await handleCentre(first, 'right'), (await spots()).left);
    // заметка → узел
    await dragBetween(page, (await spots()).right, await handleCentre(second, 'left'));
    expect((await counts(page)).edges, 'ни одной связи с заметкой').toBe(0);
    await expect(byTestId(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(3);
    // лист за время жестов не сдвигался: обычные узлы на тех же местах
    expect(await box(first), 'Alpha не сдвинулся').toEqual(firstStart);
    expect(await box(second), 'Beta не сдвинулся').toEqual(secondStart);

    // контроль: тем же приёмом (мышь от точки к точке по координатам экрана) обычные узлы связываются
    await first.hover();
    await dragBetween(page, await handleCentre(first, 'right'), await handleCentre(second, 'left'));
    await expect(edges(page)).toHaveCount(1);
    await second.hover();
    await dragBetween(page, await handleCentre(second, 'right'), await handleCentre(second, 'top'));
    await expect(edges(page)).toHaveCount(2);
  });
});

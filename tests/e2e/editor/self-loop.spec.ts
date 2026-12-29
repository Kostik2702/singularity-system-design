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
  snapshot,
  setType,
  tid,
  type Side,
} from './support';

test.use({ locale: 'en-US' });

const undo = (page: Page) => tid(page, 'btn-undo');
const redo = (page: Page) => tid(page, 'btn-redo');
const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

type Box = { x: number; y: number; width: number; height: number };

const loopLine = (page: Page) => edges(page).first().locator('.react-flow__edge-path').first();

async function box(l: Locator): Promise<Box> {
  const b = await l.boundingBox();

  if (!b) {
    throw new Error('no bounding box');
  }

  return b;
}

/** Линия связи выступает за рамку узла справа и сверху (спецификация §6 п.9, §7: петля снаружи узла). */
async function expectLoopOutside(page: Page, node: Locator): Promise<void> {
  const n = await box(node);
  const l = await box(loopLine(page));

  expect(l.width, 'линия имеет ширину').toBeGreaterThan(10);
  expect(l.height, 'линия имеет высоту').toBeGreaterThan(10);
  expect(l.x + l.width, 'линия уходит правее правой стороны узла').toBeGreaterThan(
    n.x + n.width + 10,
  );
  expect(l.y, 'линия поднимается выше верхней стороны узла').toBeLessThan(n.y - 10);
}

/** Тянет мышью из точки в точку экрана (для заметки, у которой нет точек соединения). */
async function dragBetween(
  page: Page,
  a: { x: number; y: number },
  b: { x: number; y: number },
): Promise<void> {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

async function handleCentre(node: Locator, side: Side) {
  const b = await box(node.locator(`.react-flow__handle-${side}`).first());

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Точка на линии связи по доле длины пути, в пикселях экрана. */
async function pointOnLine(line: Locator, fraction: number): Promise<{ x: number; y: number }> {
  return line.evaluate((el, f) => {
    const p = el as unknown as SVGPathElement;
    const pt = p.getPointAtLength(p.getTotalLength() * f);
    const m = p.getScreenCTM()!;

    return { x: pt.x * m.a + pt.y * m.c + m.e, y: pt.x * m.b + pt.y * m.d + m.f };
  }, fraction);
}

/** Клик по линии связи (по участку вне подписи). */
async function clickLoop(page: Page): Promise<void> {
  const p = await pointOnLine(loopLine(page), 0.15);

  await page.mouse.click(p.x, p.y);
}

test.describe('Редактор: связь узла с самим собой', () => {
  test('E7, E7b, E7c, П3: жест от узла к нему же создаёт одну связь-петлю снаружи узла; одна запись истории', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 200, 300, 'Alpha');

    await expect(edges(page)).toHaveCount(0);
    const before = await snapshot(page);

    await connect(page, a, 'right', a, 'top');
    await expect(edges(page)).toHaveCount(1);
    await expect(tid(page, 'edge-count')).toContainText('1');
    await page.waitForTimeout(150);
    expect((await counts(page)).edges).toBe(1); // ровно одна, а не две
    expect(await nodes(page).count()).toBe(1);

    // у связи один и тот же узел на обоих концах: инспектор узла показывает её в строках связей
    const created = await snapshot(page);

    expect(created.edges).toHaveLength(1);
    expect(created.edges[0]!.type).toBeTruthy();
    expect(created.edges[0]!.path).not.toBe('');
    // новая связь — типа generic, её подпись — название типа
    expect(created.edges[0]!.type).toBe('generic');
    await expect(edgeLabel(page, created.edges[0]!.id)).toHaveText(EDGE_LABEL.generic);

    // видна на листе петлёй снаружи узла
    await expectLoopOutside(page, a);
    // подпись видна и лежит выше узла (на верхнем участке)
    const label = edgeLabel(page, created.edges[0]!.id);

    await expect(label).toBeVisible();
    expect((await box(label)).y + (await box(label)).height).toBeLessThan((await box(a)).y + 4);

    // одна запись истории: одна отмена убирает связь, но не переименование узла и не сам узел
    await undo(page).click();
    await expect(edges(page)).toHaveCount(0);
    await expect(tid(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(1);
    expect(await snapshot(page)).toEqual(before);
    await expect(redo(page)).toBeEnabled();

    await redo(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await snapshot(page)).toEqual(created);
    await expect(redo(page)).toBeDisabled();
    await expectLoopOutside(page, a);

    // и после повтора одна отмена снова убирает именно связь
    await undo(page).click();
    await expect(edges(page)).toHaveCount(0);
    await expect(nodes(page)).toHaveCount(1);
  });

  test('E7: любая пара разных точек одного узла создаёт связь; точка к самой себе — ничего', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const a = await place(page, 'service', 300, 300, 'Alpha');

    // отрицательный контроль: от точки к ней же
    for (const side of SIDES) {
      await connect(page, a, side, a, side);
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

        await connect(page, a, from, a, to);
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
    const a = await place(page, 'client', 200, 300, 'Alpha');

    await connect(page, a, 'right', a, 'top');
    await expect(edges(page)).toHaveCount(1);
    await blank(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');

    // выбор кликом по линии
    await clickLoop(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');

    // смена типа: async — пунктир, и подпись следует за типом
    await setType(page, EDGE_LABEL.async);
    await expect(edges(page).first()).toHaveAttribute('data-edge-type', 'async');
    const loopId = (await edges(page).first().getAttribute('data-edge-id'))!;

    await expect(edgeLabel(page, loopId)).toHaveText(EDGE_LABEL.async);
    const dash = await loopLine(page).evaluate((el) => getComputedStyle(el).strokeDasharray);

    expect(dash).not.toBe('none');
    await setType(page, EDGE_LABEL.http);
    await expect(edges(page).first()).toHaveAttribute('data-edge-type', 'http');
    expect(await loopLine(page).evaluate((el) => getComputedStyle(el).strokeDasharray)).toBe(
      'none',
    );
    await setType(page, EDGE_LABEL.async);
    const typed = await snapshot(page);

    // удаление: клавишей Delete на листе
    await blank(page);
    await clickLoop(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await page.keyboard.press('Delete');
    await expect(edges(page)).toHaveCount(0);
    await expect(tid(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(1);

    await undo(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await snapshot(page)).toEqual(typed);
    await redo(page).click();
    await expect(edges(page)).toHaveCount(0);
  });

  test('E7d, П6: удаление узла удаляет его петлю; отмена возвращает обоих', async ({ page }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 200, 300, 'Alpha');

    await place(page, 'service', 700, 300, 'Beta');
    await connect(page, a, 'right', a, 'top');
    await expect(edges(page)).toHaveCount(1);
    const before = await snapshot(page);

    await selectNode(page, a);
    await tid(page, 'inspector-delete').click();
    await expect(nodes(page)).toHaveCount(1);
    await expect(edges(page)).toHaveCount(0);
    await expect(tid(page, 'edge-count')).toContainText('0');

    await undo(page).click();
    await expect(nodes(page)).toHaveCount(2);
    await expect(edges(page)).toHaveCount(1);
    expect(await snapshot(page)).toEqual(before);
  });

  test('E7: петля и обычная связь того же узла живут рядом; отмена убирает именно петлю', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 150, 300, 'Alpha');
    const b = await place(page, 'service', 650, 300, 'Beta');

    await connect(page, a, 'right', b, 'left');
    await expect(edges(page)).toHaveCount(1);
    const withOrdinary = await snapshot(page);

    await connect(page, a, 'right', a, 'top');
    await expect(edges(page)).toHaveCount(2);
    await page.waitForTimeout(150);
    expect((await counts(page)).edges).toBe(2);
    const both = await snapshot(page);

    expect(new Set(both.edges.map((e) => e.path)).size).toBe(2); // разные линии
    await undo(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await snapshot(page)).toEqual(withOrdinary);
  });

  test('E7e, П3: заметку связать нельзя ни с узлом, ни с самой собой; обычный узел тем же приёмом связывается', async ({
    page,
  }) => {
    await openEmptySheet(page);
    // Заметку тянут влево и вверх (около 180 и 90 px): она стоит в середине листа, чтобы жесты шли
    // внутри листа. У края листа тяга уводит указатель за край, лист сам сдвигается, и узлы уезжают.
    const dropped = await dropNode(page, 'note', 450, 160);
    const noteId = await dropped.getAttribute('data-node-id');
    const note = page.locator(`[data-testid=canvas-node][data-node-id="${noteId}"]`);
    const a = await place(page, 'client', 150, 420, 'Alpha');
    const b = await place(page, 'service', 650, 420, 'Beta');

    await blank(page);
    await expectNodesApart(page);
    const aStart = await box(a);
    const bStart = await box(b);

    // у заметки нет точек соединения, у обычного узла они есть (контроль, что селектор что-то находит)
    await note.hover();
    await expect(note.locator('.react-flow__handle')).toHaveCount(0);
    await a.hover();
    expect(await a.locator('.react-flow__handle').count()).toBeGreaterThanOrEqual(4);

    // Рамка заметки измеряется перед каждым жестом: тяга за заметку её двигает, а не соединяет.
    const spots = async () => {
      const nb = await box(note);

      return {
        mid: { x: nb.x + nb.width / 2, y: nb.y + nb.height / 2 },
        right: { x: nb.x + nb.width - 1, y: nb.y + nb.height / 2 },
        left: { x: nb.x + 1, y: nb.y + nb.height / 2 },
        top: { x: nb.x + nb.width / 2, y: nb.y + 1 },
      };
    };

    // заметка → сама (от края к краю, от края к середине)
    await dragBetween(page, (await spots()).right, (await spots()).left);
    const s1 = await spots();

    await dragBetween(page, s1.right, s1.top);
    const s2 = await spots();

    await dragBetween(page, s2.mid, s2.right);
    // узел → заметка (на середину и на край)
    await dragBetween(page, await handleCentre(b, 'top'), (await spots()).mid);
    await dragBetween(page, await handleCentre(a, 'top'), (await spots()).right);
    await dragBetween(page, await handleCentre(a, 'right'), (await spots()).left);
    // заметка → узел
    await dragBetween(page, (await spots()).right, await handleCentre(b, 'left'));
    expect((await counts(page)).edges, 'ни одной связи с заметкой').toBe(0);
    await expect(tid(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(3);
    // лист за время жестов не сдвигался: обычные узлы на тех же местах
    expect(await box(a), 'Alpha не сдвинулся').toEqual(aStart);
    expect(await box(b), 'Beta не сдвинулся').toEqual(bStart);

    // контроль: тем же приёмом (мышь от точки к точке по координатам экрана) обычные узлы связываются
    await a.hover();
    await dragBetween(page, await handleCentre(a, 'right'), await handleCentre(b, 'left'));
    await expect(edges(page)).toHaveCount(1);
    await b.hover();
    await dragBetween(page, await handleCentre(b, 'right'), await handleCentre(b, 'top'));
    await expect(edges(page)).toHaveCount(2);
  });
});

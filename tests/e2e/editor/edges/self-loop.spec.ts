// A link of a node to itself, see docs/concept-and-poc-plan.md and the cases in tests/e2e/editor/TEST-CASES.md.
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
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
  rectOf,
  redoButton,
  undoButton,
  type Side,
} from '@tests/e2e/editor/support';
import { edgePath, onLine } from './waypoints-support';

test.use({ locale: 'en-US' });

const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

/** The loop lies outside the node: past its right side and above its top. */
async function expectLoopOutside(page: Page, node: Locator): Promise<void> {
  const nodeBox = await rectOf(node);
  const lineBox = await rectOf(edgePath(page));

  expect(lineBox.width, 'линия имеет ширину').toBeGreaterThan(10);
  expect(lineBox.height, 'линия имеет высоту').toBeGreaterThan(10);
  expect(lineBox.x + lineBox.width, 'линия уходит правее правой стороны узла').toBeGreaterThan(
    nodeBox.x + nodeBox.width + 10,
  );
  expect(lineBox.y, 'линия поднимается выше верхней стороны узла').toBeLessThan(nodeBox.y - 10);
}

/** For a note, which has no connection points. */
async function dragBetween(page: Page, { from, to }: { from: Point; to: Point }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

async function handleCentre(node: Locator, side: Side) {
  const rect = await rectOf(node.locator(`.react-flow__handle-${side}`).first());

  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** Clicks the link on a stretch away from its label. */
async function clickLoop(page: Page): Promise<void> {
  const line = await onLine(page, 0.15);

  await page.mouse.click(line.x, line.y);
}

/** The frame of a note is measured before every gesture: a drag over a note moves it instead of connecting. */
async function noteSpots(note: Locator) {
  const noteBox = await rectOf(note);

  return {
    mid: { x: noteBox.x + noteBox.width / 2, y: noteBox.y + noteBox.height / 2 },
    right: { x: noteBox.x + noteBox.width - 1, y: noteBox.y + noteBox.height / 2 },
    left: { x: noteBox.x + 1, y: noteBox.y + noteBox.height / 2 },
    top: { x: noteBox.x + noteBox.width / 2, y: noteBox.y + 1 },
  };
}

interface NoteGestures {
  note: Locator;
  first: Locator;
  second: Locator;
}

/** Every gesture that would link two ordinary points, with the note on one end or on both. */
async function tryToLinkNote(page: Page, { note, first, second }: NoteGestures): Promise<void> {
  await dragBetween(page, {
    from: (await noteSpots(note)).right,
    to: (await noteSpots(note)).left,
  });
  const spotsAfterFirstLoop = await noteSpots(note);

  await dragBetween(page, { from: spotsAfterFirstLoop.right, to: spotsAfterFirstLoop.top });
  const spotsAfterSecondLoop = await noteSpots(note);

  await dragBetween(page, { from: spotsAfterSecondLoop.mid, to: spotsAfterSecondLoop.right });
  await dragBetween(page, {
    from: await handleCentre(second, 'top'),
    to: (await noteSpots(note)).mid,
  });
  await dragBetween(page, {
    from: await handleCentre(first, 'top'),
    to: (await noteSpots(note)).right,
  });
  await dragBetween(page, {
    from: await handleCentre(first, 'right'),
    to: (await noteSpots(note)).left,
  });
  await dragBetween(page, {
    from: (await noteSpots(note)).right,
    to: await handleCentre(second, 'left'),
  });
}

async function expectLabelAbove(page: Page, { edgeId, node }: { edgeId: string; node: Locator }) {
  const label = edgeLabel(page, edgeId);

  await expect(label).toBeVisible();
  const labelBox = await rectOf(label);

  expect(labelBox.y + labelBox.height).toBeLessThan((await rectOf(node)).y + 4);
}

async function expectOnlyNode(page: Page): Promise<void> {
  await expect(edges(page)).toHaveCount(0);
  await expect(nodes(page)).toHaveCount(1);
}

test.describe('Редактор: связь узла с самим собой', () => {
  test('E7, E7b, E7c, П3: жест от узла к нему же создаёт одну связь-петлю снаружи узла', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 200, y: 300 });

    await expect(edges(page)).toHaveCount(0);
    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    await expect(byTestId(page, 'edge-count')).toContainText('1');
    await page.waitForTimeout(150);
    // Exactly one link, not two
    expect(await counts(page)).toEqual({ nodes: 1, edges: 1 });

    const created = await takeSnapshot(page);
    const [loop] = created.edges;

    expect(created.edges).toHaveLength(1);
    expect(loop!.type).toBeTruthy();
    expect(loop!.path).not.toBe('');
    // A new link is generic and its label is the name of the type
    expect(loop!.type).toBe('generic');
    await expect(edgeLabel(page, loop!.id)).toHaveText(EDGE_LABEL.generic);
    await expectLoopOutside(page, first);
    await expectLabelAbove(page, { edgeId: loop!.id, node: first });
  });

  test('E7c, П3: связь-петля это одна запись истории: отмена и повтор убирают и возвращают именно её', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 200, y: 300 });
    const before = await takeSnapshot(page);

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    const created = await takeSnapshot(page);

    await undoButton(page).click();

    await expectOnlyNode(page);
    await expect(byTestId(page, 'edge-count')).toContainText('0');
    expect(await takeSnapshot(page)).toEqual(before);
    await expect(redoButton(page)).toBeEnabled();
    await redoButton(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await takeSnapshot(page)).toEqual(created);
    await expect(redoButton(page)).toBeDisabled();
    await expectLoopOutside(page, first);
    // After the redo one undo again removes the link and not the node
    await undoButton(page).click();
    await expectOnlyNode(page);
  });

  test('E7: любая пара разных точек одного узла создаёт связь; точка к самой себе — ничего', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'service', name: 'Alpha', x: 300, y: 300 });

    // A point to itself makes no link.
    for (const side of SIDES) {
      await connect(page, { node: first, side }, { node: first, side });
      await page.waitForTimeout(100);
      expect((await counts(page)).edges, `${side}→${side}`).toBe(0);
      // A press and release on a point starts a connection by clicks; a click on an empty place cancels it, or the next
      // click closes a link.
      await blank(page);
    }

    for (const from of SIDES) {
      for (const to of SIDES) {
        if (from === to) {
          continue;
        }

        await connect(page, { node: first, side: from }, { node: first, side: to });
        await expect(edges(page), `${from}→${to}`).toHaveCount(1);
        await page.waitForTimeout(100);
        expect((await counts(page)).edges, `${from}→${to}: одна`).toBe(1);
        await undoButton(page).click();
        await expect(edges(page), `${from}→${to}: отмена`).toHaveCount(0);
      }
    }
  });

  test('E7d, П3, П5, П6: связь узла с самим собой выбирается кликом, меняет тип', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 200, y: 300 });

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    await blank(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');

    await clickLoop(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');

    await setType(page, EDGE_LABEL.async);
    await expect(edges(page).first()).toHaveAttribute('data-edge-type', 'async');
    const loopId = (await edges(page).first().getAttribute('data-edge-id'))!;

    await expect(edgeLabel(page, loopId)).toHaveText(EDGE_LABEL.async);
    const dash = await edgePath(page).evaluate(
      (element) => getComputedStyle(element).strokeDasharray,
    );

    expect(dash).not.toBe('none');
    await setType(page, EDGE_LABEL.http);
    await expect(edges(page).first()).toHaveAttribute('data-edge-type', 'http');
    expect(
      await edgePath(page).evaluate((element) => getComputedStyle(element).strokeDasharray),
    ).toBe('none');
  });

  test('E7d, П6: связь узла с самим собой удаляется клавишей; отмена возвращает', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 200, y: 300 });

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    await blank(page);
    await clickLoop(page);
    await setType(page, EDGE_LABEL.async);
    await expect(edges(page).first()).toHaveAttribute('data-edge-type', 'async');
    const typed = await takeSnapshot(page);

    await blank(page);
    await clickLoop(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await page.keyboard.press('Delete');

    await expect(edges(page)).toHaveCount(0);
    await expect(byTestId(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(1);
    await undoButton(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await takeSnapshot(page)).toEqual(typed);
    await redoButton(page).click();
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

    await undoButton(page).click();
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

    expect(new Set(both.edges.map((edge) => edge.path)).size).toBe(2);
    await undoButton(page).click();
    await expect(edges(page)).toHaveCount(1);
    expect(await takeSnapshot(page)).toEqual(withOrdinary);
  });

  test('E7e, П3: заметку связать нельзя ни с узлом, ни с самой собой; обычный узел тем же приёмом связывается', async ({
    page,
  }) => {
    await openEmptySheet(page);
    // The note is dragged left and up, so it stands in the middle: a drag past the edge of the sheet would pan it.
    const dropped = await dropNode(page, 'note', { x: 450, y: 160 });
    const noteId = await dropped.getAttribute('data-node-id');
    const note = page.locator(`[data-testid=canvas-node][data-node-id="${noteId}"]`);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 150, y: 420 });
    const second = await place(page, { type: 'service', name: 'Beta', x: 650, y: 420 });

    await blank(page);
    await expectNodesApart(page);
    const firstStart = await rectOf(first);
    const secondStart = await rectOf(second);

    // Control: the selector finds points on an ordinary node, a note has none.
    await note.hover();
    await expect(note.locator('.react-flow__handle')).toHaveCount(0);
    await first.hover();
    expect(await first.locator('.react-flow__handle').count()).toBeGreaterThanOrEqual(4);

    await tryToLinkNote(page, { note, first, second });

    expect((await counts(page)).edges, 'ни одной связи с заметкой').toBe(0);
    await expect(byTestId(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(3);
    // The sheet did not pan during the gestures.
    expect(await rectOf(first), 'Alpha не сдвинулся').toEqual(firstStart);
    expect(await rectOf(second), 'Beta не сдвинулся').toEqual(secondStart);

    // Control: the same mouse gestures by screen coordinates link ordinary nodes.
    await first.hover();
    await dragBetween(page, {
      from: await handleCentre(first, 'right'),
      to: await handleCentre(second, 'left'),
    });
    await expect(edges(page)).toHaveCount(1);
    await second.hover();
    await dragBetween(page, {
      from: await handleCentre(second, 'right'),
      to: await handleCentre(second, 'top'),
    });
    await expect(edges(page)).toHaveCount(2);
  });
});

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
  edgeIdsOf,
} from '@tests/e2e/editor/support';

// A note takes no links: a change of type to Note removes them in one undo step and none can be drawn to it. Checked by
// the lines, the properties panel and a change back: links left in the model would show up again.

test.use({ locale: 'en-US' });

function rows(page: Page): Locator {
  return byTestId(page, 'inspector-edge-row');
}

/** Alpha (client) → Sigma (service) → Gamma (database), and Alpha → Delta (cache), which does not touch Sigma. */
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

test.describe('SSD-212: заметка и связи', () => {
  test('N1: смена типа на Note убирает входящую и исходящую связи, чужая связь остаётся; один Ctrl/Cmd+Z возвращает тип и связи', async ({
    page,
  }) => {
    const { sigmaNode } = await sheetWithEdges(page);
    const sigmaId = (await sigmaNode.getAttribute('data-node-id'))!;
    const sigma = page.locator(`[data-testid=canvas-node][data-node-id="${sigmaId}"]`);

    // Control: before the change of type the properties panel shows both links of the node
    await selectNode(page, sigma);
    await expect(rows(page)).toHaveCount(2);
    await blank(page);
    const before = await takeSnapshot(page);

    expect(before.edges).toHaveLength(3);

    await selectNode(page, sigma);
    await setType(page, 'Note');
    // A node with links asks before turning into Note; the answer is "Change"
    await byTestId(page, 'change-type-confirm-ok').click();
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    // Only the link Alpha → Delta is left on the sheet
    await expect(edges(page)).toHaveCount(1);
    // Nor does the model have links of the node: the properties panel lists none
    await expect(rows(page)).toHaveCount(0);

    await blank(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(sigma).toHaveAttribute('data-node-type', 'service');
    await expect(edges(page)).toHaveCount(3);
    expect(await takeSnapshot(page)).toEqual(before);

    // Redo removes both links again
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
    // A node with links asks before turning into Note; the answer is "Change"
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

    // To the body of the note: it has no connection points, the gesture ends over its body
    const box = (await note.boundingBox())!;

    await first.hover();
    const handle = (await first.locator('.react-flow__handle-right').first().boundingBox())!;

    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(note.locator('.react-flow__handle')).toHaveCount(0);

    // Control: the same gesture to the body of a service makes a link
    const target = (await second.boundingBox())!;

    await first.hover();
    const bottom = (await first.locator('.react-flow__handle-bottom').first().boundingBox())!;

    await page.mouse.move(bottom.x + bottom.width / 2, bottom.y + bottom.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(edges(page)).toHaveCount(1);

    // The model has no links of the note either
    await blank(page);
    await selectNode(page, note);
    await expect(rows(page)).toHaveCount(0);
    await blank(page);
    await selectNode(page, first);
    await expect(rows(page)).toHaveCount(1);
  });
});

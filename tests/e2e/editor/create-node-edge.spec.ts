// SSD-375 / UX-05: выделение после создания (B-13), подсветка цели (B-14), свободное место (B-10), точный дубль (B-09).
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  NODE_TYPES,
  canvasOf,
  connect,
  dropNode as rawDrop,
  edges,
  nodes,
  openEmptySheet,
  place,
  selectNode,
  setType,
  byTestId,
  type NodeType,
} from './support';

test.use({ locale: 'en-US' });

/** dropNode returns nodes.last(), which is lazy and moves on with the next node: pin it by id. */
async function dropNode(page: Page, type: NodeType, x: number, y: number): Promise<Locator> {
  const id = await (await rawDrop(page, type, { x, y })).getAttribute('data-node-id');

  return page.locator(`[data-testid=canvas-node][data-node-id="${id}"]`);
}

type Box = { x: number; y: number; width: number; height: number };

function overlap(left: Box, right: Box) {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

function selected(page: Page) {
  return page.locator('[data-testid=canvas-node][data-selected=true]');
}

function targets(page: Page) {
  return page.locator('[data-testid=canvas-node][data-connect-target=true]');
}

function alert(page: Page) {
  return page.getByRole('alert');
}

async function edgeCount(page: Page) {
  return Number(((await byTestId(page, 'edge-count').textContent()) ?? '').replace(/\D/g, ''));
}

function item(page: Page, type: NodeType) {
  return page.locator(`[data-testid=palette-item][data-node-type=${type}]`);
}

test.describe('B-13: after creation the node is selected', () => {
  for (const type of NODE_TYPES) {
    test(`+ drop ${type}: one selected, inspector shows it`, async ({ page }) => {
      await openEmptySheet(page);
      const first = await dropNode(page, 'client', 100, 100);
      const node = await dropNode(page, type, 500, 300);

      await expect(selected(page)).toHaveCount(1);
      await expect(node).toHaveAttribute('data-selected', 'true');
      await expect(first).toHaveAttribute('data-selected', 'false');
      await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'node');
    });
  }

  test('+ Enter and click on the palette item select the new node', async ({ page }) => {
    await openEmptySheet(page);
    await item(page, 'service').focus();
    await page.keyboard.press('Enter');
    await expect(nodes(page)).toHaveCount(1);
    await expect(selected(page)).toHaveCount(1);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'node');
    await item(page, 'cache').focus();
    await page.keyboard.press('Enter');
    await expect(nodes(page)).toHaveCount(2);
    await expect(selected(page)).toHaveCount(1);
    await expect(nodes(page).last()).toHaveAttribute('data-selected', 'true');
    await expect(nodes(page).last()).toHaveAttribute('data-node-type', 'cache');
  });

  test('+ click on a palette item adds one node and selects it', async ({ page }) => {
    await openEmptySheet(page);
    await item(page, 'cache').click();
    await expect(nodes(page)).toHaveCount(1);
    await expect(nodes(page).first()).toHaveAttribute('data-node-type', 'cache');
    await expect(selected(page)).toHaveCount(1);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'node');
    await item(page, 'queue').click();
    await expect(nodes(page)).toHaveCount(2);
    await expect(selected(page)).toHaveCount(1);
    await expect(nodes(page).last()).toHaveAttribute('data-node-type', 'queue');
  });

  test('- a drag from the palette adds exactly one node (no extra click-add)', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'service', 400, 300);
    await expect(nodes(page)).toHaveCount(1);
    await expect(byTestId(page, 'node-count')).toHaveText('1 node');
  });

  test('+ Ctrl+Z after a drop removes the node and the selection', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'service', 300, 300);
    await expect(selected(page)).toHaveCount(1);
    await byTestId(page, 'btn-undo').click();
    await expect(nodes(page)).toHaveCount(0);
    await expect(selected(page)).toHaveCount(0);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'empty');
    await expect(byTestId(page, 'inspector')).toContainText('Nothing selected');
  });

  test('- a rejected/neutral state: before any drop nothing is selected (control)', async ({
    page,
  }) => {
    await openEmptySheet(page);
    await expect(selected(page)).toHaveCount(0);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'empty');
  });
});

test.describe('B-14: target highlight while a connection is dragged', () => {
  test('+ target only: border = selection colour; none after leaving the node and after release; no note', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 100, y: 100 });
    const second = await place(page, { type: 'service', name: 'Beta', x: 500, y: 100 });
    const note = await place(page, { type: 'note', name: 'Memo', x: 500, y: 350 });
    const third = await place(page, { type: 'cache', name: 'Gamma', x: 100, y: 350 });

    // control: a selected node's border colour
    await selectNode(page, third);
    const selection = await third.evaluate((element) => getComputedStyle(element).borderTopColor);

    await blankClick(page);
    await expect(targets(page)).toHaveCount(0);

    await first.hover();
    const box = (await first.locator('.react-flow__handle-right').first().boundingBox())!;
    const bounds = (await second.boundingBox())!;
    const noteBox = (await note.boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { steps: 8 });
    await expect(targets(page)).toHaveCount(1);
    await expect(second).toHaveAttribute('data-connect-target', 'true');
    expect(await second.evaluate((element) => getComputedStyle(element).borderTopColor)).toBe(
      selection,
    );
    await expect(first).not.toHaveAttribute('data-connect-target', 'true');
    // over the note: nothing
    await page.mouse.move(noteBox.x + noteBox.width / 2, noteBox.y + noteBox.height / 2, {
      steps: 8,
    });
    await expect(targets(page)).toHaveCount(0);
    // back over Beta, then leave it for empty space
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { steps: 8 });
    await expect(targets(page)).toHaveCount(1);
    const sheet = (await canvasOf(page).boundingBox())!;

    await page.mouse.move(sheet.x + sheet.width - 60, sheet.y + sheet.height - 60, { steps: 8 });
    await expect(targets(page)).toHaveCount(0);
    await page.mouse.up();
    await expect(targets(page)).toHaveCount(0);
    expect(await edgeCount(page)).toBe(0);
    // release on the body: edge made, flag gone
    await first.hover();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { steps: 8 });
    await expect(second).toHaveAttribute('data-connect-target', 'true');
    await page.mouse.up();
    await expect(targets(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(1);
  });

  test('- no drag: no node carries the attribute even when hovered', async ({ page }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 100, y: 100 });

    await first.hover();
    await expect(targets(page)).toHaveCount(0);
  });
});

async function blankClick(page: Page) {
  const canvasBox = (await canvasOf(page).boundingBox())!;

  await page.mouse.click(canvasBox.x + canvasBox.width - 30, canvasBox.y + 30);
}

test.describe('B-10: a dropped node does not cover another', () => {
  test('+ drop 5 px from the centre of an existing node: no overlap; free drop keeps place', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await dropNode(page, 'service', 300, 300);
    const firstBox = (await first.boundingBox())!;
    const centerX = 300 + 5;
    const second = await dropNode(page, 'cache', centerX, 300);
    const bounds = (await second.boundingBox())!;

    expect(overlap((await first.boundingBox())!, bounds)).toBe(false);
    expect(bounds.x).toBeGreaterThan(firstBox.x); // moved right-down
    expect(bounds.y).toBeGreaterThan(firstBox.y);
    // free place: node is centred on the drop point
    const third = await dropNode(page, 'queue', 800, 150);
    const sheet = (await canvasOf(page).boundingBox())!;
    const contentBounds = (await third.boundingBox())!;

    expect(Math.abs(contentBounds.x + contentBounds.width / 2 - (sheet.x + 800))).toBeLessThan(16);
    expect(Math.abs(contentBounds.y + contentBounds.height / 2 - (sheet.y + 150))).toBeLessThan(16);
  });

  test('+ many drops on the same point never overlap pairwise', async ({ page }) => {
    await openEmptySheet(page);

    for (let i = 0; i < 4; i++) {
      await dropNode(page, 'service', 300 + i, 300);
    }

    const boxes: Box[] = [];

    for (const locator of await nodes(page).all()) {
      boxes.push((await locator.boundingBox())!);
    }

    for (const [i, box] of boxes.entries()) {
      for (const other of boxes.slice(i + 1)) {
        expect(overlap(box, other)).toBe(false);
      }
    }
  });

  test('- dragging an existing node onto another is not restricted', async ({ page }) => {
    await openEmptySheet(page);
    const first = await dropNode(page, 'service', 200, 200);
    const second = await dropNode(page, 'cache', 600, 200);
    const firstBox = (await first.boundingBox())!;
    const bounds = (await second.boundingBox())!;

    await page.mouse.move(bounds.x + 20, bounds.y + 20);
    await page.mouse.down();
    await page.mouse.move(firstBox.x + 20, firstBox.y + 20, { steps: 10 });
    await page.mouse.up();
    expect(overlap((await first.boundingBox())!, (await second.boundingBox())!)).toBe(true);
  });
});

test.describe('B-09: exact duplicate edge', () => {
  const link = async (page: Page, from: Locator, to: Locator) =>
    connect(page, { node: from, side: 'right' }, { node: to, side: 'left' });

  test('+/- duplicate refused, retype allows the second, retype to twin applies with a notice', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Client', x: 100, y: 100 });
    const second = await place(page, { type: 'service', name: 'Service', x: 600, y: 100 });

    await link(page, first, second);
    await expect(edges(page)).toHaveCount(1);
    expect(await edgeCount(page)).toBe(1);
    await link(page, first, second);
    await expect(alert(page)).toContainText(
      'This edge already exists: Client → Service, type “Generic”. Change the type of the existing edge before adding a second one.',
    );
    await expect(edges(page)).toHaveCount(1);
    await expect(byTestId(page, 'edge-count')).toHaveText('1 edge');
    // retype the first to HTTP
    await edges(page).first().locator('.react-flow__edge-path').first().click({ force: true });
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await setType(page, 'HTTP');
    await link(page, first, second);
    await expect(edges(page)).toHaveCount(2);
    await expect(byTestId(page, 'edge-count')).toHaveText('2 edges');
    // reverse direction is allowed
    await link(page, second, first);
    await expect(edges(page)).toHaveCount(3);
  });

  test('+ retyping to a twin is applied and noticed', async ({ page }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Client', x: 100, y: 100 });
    const second = await place(page, { type: 'service', name: 'Service', x: 600, y: 100 });

    await link(page, first, second);
    await edges(page).first().locator('.react-flow__edge-path').first().click({ force: true });
    await setType(page, 'HTTP');
    await link(page, first, second); // generic, allowed
    await expect(edges(page)).toHaveCount(2);
    // select the generic one via the node's edge rows and make it HTTP
    await blankClick(page);
    await selectNode(page, first);
    const rows = byTestId(page, 'inspector-edge-row');

    await expect(rows).toHaveCount(2);

    for (const i of [0, 1]) {
      await rows.nth(i).click();

      if (!((await byTestId(page, 'inspector-type').textContent()) ?? '').includes('HTTP')) {
        break;
      }

      await selectNode(page, first);
    }

    await setType(page, 'HTTP');
    await expect(alert(page)).toContainText(
      'Nodes Client and Service now have two identical edges of type “HTTP”.',
    );
    await expect(edges(page)).toHaveCount(2);
    await expect(byTestId(page, 'inspector-type')).toContainText('HTTP');
  });

  test('+/- self-loop: first allowed, exact duplicate refused; other type between same pair allowed', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Client', x: 300, y: 200 });

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    await connect(page, { node: first, side: 'bottom' }, { node: first, side: 'left' });
    await expect(alert(page)).toContainText('Client → Client');
    await expect(edges(page)).toHaveCount(1);
  });
});

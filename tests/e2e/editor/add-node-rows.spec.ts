import { expect, test, type Page } from '@playwright/test';
import { canvasOf, nodes, openEmptySheet, byTestId, NODE_TYPES, type NodeType } from './support';

type Box = { x: number; y: number; width: number; height: number };

function overlap(left: Box, right: Box) {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

function item(page: Page, type: NodeType) {
  return page.locator(`[data-testid=palette-item][data-node-type=${type}]`);
}

/** Enter on the palette item `type`, then the box of the node it added (read from the DOM). */
async function pressEnter(page: Page, type: NodeType): Promise<Box> {
  const before = await nodes(page).count();

  await item(page, type).focus();
  await page.keyboard.press('Enter');
  await expect(nodes(page)).toHaveCount(before + 1);
  const last = nodes(page).last();

  await expect(last).toHaveAttribute('data-node-type', type);

  return (await last.boundingBox())!;
}

async function expectInsideAndClear(page: Page, boxes: Box[]) {
  const sheet = (await canvasOf(page).boundingBox())!;
  const stamp = (await byTestId(page, 'title-block').boundingBox())!;

  boxes.forEach((box, i) => {
    const line = `node ${i + 1} at ${box.x},${box.y}`;

    expect(box.x, `${line}: left`).toBeGreaterThanOrEqual(sheet.x - 0.5);
    expect(box.y, `${line}: top`).toBeGreaterThanOrEqual(sheet.y - 0.5);
    expect(box.x + box.width, `${line}: right`).toBeLessThanOrEqual(sheet.x + sheet.width + 0.5);
    expect(box.y + box.height, `${line}: bottom`).toBeLessThanOrEqual(sheet.y + sheet.height + 0.5);
    expect(overlap(box, stamp), `${line}: under the stamp`).toBe(false);
  });
}

function expectNoOverlap(boxes: Box[]) {
  for (let i = 0; i < boxes.length; i++) {
    for (let index = i + 1; index < boxes.length; index++) {
      expect(overlap(boxes[i]!, boxes[index]!), `nodes ${i + 1} and ${index + 1} overlap`).toBe(
        false,
      );
    }
  }
}

/** Rows left to right: a neighbour in the same row is further right; a new row is lower or wraps to the top. */
function expectRows(boxes: Box[], minSameRow = Math.floor(boxes.length / 2)) {
  let sameRow = 0;

  for (let i = 1; i < boxes.length; i++) {
    const previous = boxes[i - 1]!;
    const current = boxes[i]!;

    if (Math.abs(previous.y + previous.height / 2 - (current.y + current.height / 2)) < 30) {
      expect(current.x, `node ${i + 1} is right of node ${i} in the row`).toBeGreaterThan(
        previous.x,
      );
      sameRow++;
    }
  }

  // not a diagonal: most steps stay in the row
  expect(sameRow, 'steps within a row').toBeGreaterThanOrEqual(minSameRow);
}

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
];

for (const viewportSize of VIEWPORTS) {
  test.describe(`${viewportSize.width}x${viewportSize.height}`, () => {
    test(`R1 Enter x20 on 100%: 20 distinct places in rows, inside the sheet, off the stamp`, async ({
      page,
    }, info) => {
      await openEmptySheet(page, { project: 'Rows', url: '/', viewport: viewportSize });
      expect(await byTestId(page, 'zoom-level').textContent()).toContain('100');
      const boxes: Box[] = [];

      for (let i = 0; i < 20; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      info.annotations.push({ type: 'first', description: JSON.stringify(boxes[0]) });
      const places = new Set(
        boxes.map((nodeBox) => `${Math.round(nodeBox.x)},${Math.round(nodeBox.y)}`),
      );

      expect(places.size, '20 distinct places').toBe(20);
      await expectInsideAndClear(page, boxes);
      // 1280x720 holds 19 cells off the stamp; the 20th falls back to the diagonal and may lie over a node
      expectNoOverlap(viewportSize.height >= 900 ? boxes : boxes.slice(0, 19));
      expectRows(boxes);
      // the first node: centred on the sheet, as before (UX-01)
      const sheet = (await canvasOf(page).boundingBox())!;
      const box = boxes[0]!;

      expect(Math.abs(box.x + box.width / 2 - (sheet.x + sheet.width / 2))).toBeLessThanOrEqual(
        box.width,
      );
      expect(Math.abs(box.y + box.height / 2 - (sheet.y + sheet.height / 2))).toBeLessThanOrEqual(
        box.height * 2,
      );
    });

    test(`R2 mixed types incl. note: no overlaps, inside, off the stamp, rows`, async ({
      page,
    }) => {
      await openEmptySheet(page, { project: 'Mixed', url: '/', viewport: viewportSize });
      const boxes: Box[] = [];

      for (let i = 0; i < 12; i++) {
        const nodeType = i % 3 === 1 ? 'note' : NODE_TYPES[i % NODE_TYPES.length]!;

        boxes.push(await pressEnter(page, nodeType as NodeType));
      }

      await expectInsideAndClear(page, boxes);
      expectNoOverlap(boxes);
      expectRows(boxes, 3);
    });

    test(`R3 zoomed in: Enter x6 stays inside the visible sheet, off the stamp`, async ({
      page,
    }) => {
      await openEmptySheet(page, { project: 'Zoom', url: '/', viewport: viewportSize });
      const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true });

      await zoomIn.click();
      await zoomIn.click();
      const level = Number(
        ((await byTestId(page, 'zoom-level').textContent()) ?? '').replace(/\D/g, ''),
      );

      expect(level).toBeGreaterThan(100);
      const boxes: Box[] = [];
      // at 144% 1280x720 holds 4 cells, 1440x900 holds 6
      const count = viewportSize.height >= 900 ? 6 : 4;

      for (let i = 0; i < count; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      await expectInsideAndClear(page, boxes);
      expectNoOverlap(boxes);

      if (viewportSize.height >= 900) {
        expectRows(boxes, 3);
      }
    });

    test(`R6 panned sheet: Enter x6 stays inside the visible sheet, off the stamp`, async ({
      page,
    }) => {
      await openEmptySheet(page, { project: 'Pan', url: '/', viewport: viewportSize });
      const viewport = () =>
        page.locator('[data-canvas-viewport]').getAttribute('data-canvas-viewport');
      const before = await viewport();
      const canvasBox = (await canvasOf(page).boundingBox())!;

      await page.mouse.move(canvasBox.x + 200, canvasBox.y + 200);
      await page.mouse.wheel(150, 200);
      await expect.poll(viewport, 'the wheel panned').not.toBe(before);
      const boxes: Box[] = [];

      for (let i = 0; i < 6; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      await expectInsideAndClear(page, boxes);
      expectNoOverlap(boxes);
      expectRows(boxes, 2);
    });

    test(`R4 zoomed out: Enter x20 stays inside, off the stamp`, async ({ page }) => {
      await openEmptySheet(page, { project: 'ZoomOut', url: '/', viewport: viewportSize });
      const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });

      await zoomOut.click();
      await zoomOut.click();
      const level = Number(
        ((await byTestId(page, 'zoom-level').textContent()) ?? '').replace(/\D/g, ''),
      );

      expect(level).toBeLessThan(100);
      const boxes: Box[] = [];

      for (let i = 0; i < 20; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      await expectInsideAndClear(page, boxes);
      expectNoOverlap(boxes);
      expectRows(boxes);
    });

    test(`R7 zoomed in, view full: Enter x9 never piles two nodes on one place`, async ({
      page,
    }) => {
      await openEmptySheet(page, { project: 'ZoomFull', url: '/', viewport: viewportSize });
      const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true });

      await zoomIn.click();
      await zoomIn.click();
      const boxes: Box[] = [];

      for (let i = 0; i < 9; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      await expectInsideAndClear(page, boxes);
      const places = new Set(
        boxes.map((nodeBox) => `${Math.round(nodeBox.x)},${Math.round(nodeBox.y)}`),
      );

      expect(places.size, '9 distinct places').toBe(9);
    });

    test(`R5 full view: Enter x60 never leaves the sheet or enters the stamp`, async ({ page }) => {
      await openEmptySheet(page, { project: 'Full', url: '/', viewport: viewportSize });
      const boxes: Box[] = [];

      for (let i = 0; i < 60; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      await expectInsideAndClear(page, boxes);
      const places = new Set(
        boxes.map((nodeBox) => `${Math.round(nodeBox.x)},${Math.round(nodeBox.y)}`),
      );

      // the distinct cells fill first; afterwards nodes may share a place (documented in addNodeCommand)
      expect(places.size).toBeGreaterThanOrEqual(8);
      await expect(byTestId(page, 'node-count')).toContainText('60');
    });
  });
}

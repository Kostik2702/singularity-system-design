import { expect, test, type Page } from '@playwright/test';
import { canvasOf, nodes, openEmptySheet, tid, NODE_TYPES, type NodeType } from './support';

type Box = { x: number; y: number; width: number; height: number };
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const item = (page: Page, type: NodeType) =>
  page.locator(`[data-testid=palette-item][data-node-type=${type}]`);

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
  const stamp = (await tid(page, 'title-block').boundingBox())!;

  boxes.forEach((b, i) => {
    const l = `node ${i + 1} at ${b.x},${b.y}`;

    expect(b.x, `${l}: left`).toBeGreaterThanOrEqual(sheet.x - 0.5);
    expect(b.y, `${l}: top`).toBeGreaterThanOrEqual(sheet.y - 0.5);
    expect(b.x + b.width, `${l}: right`).toBeLessThanOrEqual(sheet.x + sheet.width + 0.5);
    expect(b.y + b.height, `${l}: bottom`).toBeLessThanOrEqual(sheet.y + sheet.height + 0.5);
    expect(overlap(b, stamp), `${l}: under the stamp`).toBe(false);
  });
}

function expectNoOverlap(boxes: Box[]) {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      expect(overlap(boxes[i]!, boxes[j]!), `nodes ${i + 1} and ${j + 1} overlap`).toBe(false);
    }
  }
}

/** Rows left to right: a neighbour in the same row is further right; a new row is lower or wraps to the top. */
function expectRows(boxes: Box[], minSameRow = Math.floor(boxes.length / 2)) {
  let sameRow = 0;

  for (let i = 1; i < boxes.length; i++) {
    const a = boxes[i - 1]!;
    const b = boxes[i]!;

    if (Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) < 30) {
      expect(b.x, `node ${i + 1} is right of node ${i} in the row`).toBeGreaterThan(a.x);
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

for (const vp of VIEWPORTS) {
  test.describe(`${vp.width}x${vp.height}`, () => {
    test(`R1 Enter x20 on 100%: 20 distinct places in rows, inside the sheet, off the stamp`, async ({
      page,
    }, info) => {
      await openEmptySheet(page, 'Rows', '/', vp);
      expect(await tid(page, 'zoom-level').textContent()).toContain('100');
      const boxes: Box[] = [];

      for (let i = 0; i < 20; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      info.annotations.push({ type: 'first', description: JSON.stringify(boxes[0]) });
      const places = new Set(boxes.map((b) => `${Math.round(b.x)},${Math.round(b.y)}`));

      expect(places.size, '20 distinct places').toBe(20);
      await expectInsideAndClear(page, boxes);
      // 1280x720 holds 19 cells off the stamp; the 20th falls back to the diagonal and may lie over a node
      expectNoOverlap(vp.height >= 900 ? boxes : boxes.slice(0, 19));
      expectRows(boxes);
      // the first node: centred on the sheet, as before (UX-01)
      const sheet = (await canvasOf(page).boundingBox())!;
      const c = boxes[0]!;

      expect(Math.abs(c.x + c.width / 2 - (sheet.x + sheet.width / 2))).toBeLessThanOrEqual(
        c.width,
      );
      expect(Math.abs(c.y + c.height / 2 - (sheet.y + sheet.height / 2))).toBeLessThanOrEqual(
        c.height * 2,
      );
    });

    test(`R2 mixed types incl. note: no overlaps, inside, off the stamp, rows`, async ({
      page,
    }) => {
      await openEmptySheet(page, 'Mixed', '/', vp);
      const boxes: Box[] = [];

      for (let i = 0; i < 12; i++) {
        const t = i % 3 === 1 ? 'note' : NODE_TYPES[i % NODE_TYPES.length]!;

        boxes.push(await pressEnter(page, t as NodeType));
      }

      await expectInsideAndClear(page, boxes);
      expectNoOverlap(boxes);
      expectRows(boxes, 3);
    });

    test(`R3 zoomed in: Enter x6 stays inside the visible sheet, off the stamp`, async ({
      page,
    }) => {
      await openEmptySheet(page, 'Zoom', '/', vp);
      const zin = page.getByRole('button', { name: 'Zoom in', exact: true });

      await zin.click();
      await zin.click();
      const level = Number(
        ((await tid(page, 'zoom-level').textContent()) ?? '').replace(/\D/g, ''),
      );

      expect(level).toBeGreaterThan(100);
      const boxes: Box[] = [];
      // at 144% 1280x720 holds 4 cells, 1440x900 holds 6
      const n = vp.height >= 900 ? 6 : 4;

      for (let i = 0; i < n; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      await expectInsideAndClear(page, boxes);
      expectNoOverlap(boxes);

      if (vp.height >= 900) {
        expectRows(boxes, 3);
      }
    });

    test(`R6 panned sheet: Enter x6 stays inside the visible sheet, off the stamp`, async ({
      page,
    }) => {
      await openEmptySheet(page, 'Pan', '/', vp);
      const viewport = () =>
        page.locator('[data-canvas-viewport]').getAttribute('data-canvas-viewport');
      const before = await viewport();
      const c = (await canvasOf(page).boundingBox())!;

      await page.mouse.move(c.x + 200, c.y + 200);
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
      await openEmptySheet(page, 'ZoomOut', '/', vp);
      const zout = page.getByRole('button', { name: 'Zoom out', exact: true });

      await zout.click();
      await zout.click();
      const level = Number(
        ((await tid(page, 'zoom-level').textContent()) ?? '').replace(/\D/g, ''),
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
      await openEmptySheet(page, 'ZoomFull', '/', vp);
      const zin = page.getByRole('button', { name: 'Zoom in', exact: true });

      await zin.click();
      await zin.click();
      const boxes: Box[] = [];

      for (let i = 0; i < 9; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      await expectInsideAndClear(page, boxes);
      const places = new Set(boxes.map((b) => `${Math.round(b.x)},${Math.round(b.y)}`));

      expect(places.size, '9 distinct places').toBe(9);
    });

    test(`R5 full view: Enter x60 never leaves the sheet or enters the stamp`, async ({ page }) => {
      await openEmptySheet(page, 'Full', '/', vp);
      const boxes: Box[] = [];

      for (let i = 0; i < 60; i++) {
        boxes.push(await pressEnter(page, 'service'));
      }

      await expectInsideAndClear(page, boxes);
      const places = new Set(boxes.map((b) => `${Math.round(b.x)},${Math.round(b.y)}`));

      // the distinct cells fill first; afterwards nodes may share a place (documented in addNodeCommand)
      expect(places.size).toBeGreaterThanOrEqual(8);
      await expect(tid(page, 'node-count')).toContainText('60');
    });
  });
}

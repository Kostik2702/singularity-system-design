/// <reference lib="dom" />
// A new node and a new bend while a part of the sheet beyond the limit (±8000, last place ±7992) is in view.
import { expect, test, type Page } from '@playwright/test';
import { canvasOf, nodes, byTestId, bendHandles, isOverlapping } from '@tests/e2e/editor/support';
import type { Point } from '@/common/types/canvas/point';
import {
  bendsAt,
  expectBends,
  openSheet,
  panTo,
  pickEdge,
  save,
  toScreen,
  undoOnly,
} from './sheet-limit-support';

test.use({ locale: 'en-US' });

function item(page: Page) {
  return page.locator('[data-testid=palette-item][data-node-type=service]');
}

test.describe('a new node when the sheet is scrolled past the limit', () => {
  for (const [view, how] of [
    [{ x: 12000, y: 12000 }, 'click'],
    [{ x: 12000, y: 12000 }, 'drag'],
    [{ x: -14000, y: 0 }, 'click'],
    [{ x: 7600, y: 0 }, 'drag to the right border'],
  ] as [Point, string][]) {
    test(`view from ${view.x}, ${view.y}: ${how}`, async ({ page }) => {
      await openSheet(page, { nodes: [{ id: 'A', x: 0, y: 0 }] });
      await panTo(page, view, { x: 0, y: 0 });
      const box = (await canvasOf(page).boundingBox())!;
      const target = how === 'drag' ? { x: 300, y: 300 } : { x: Math.floor(box.width) - 3, y: 300 };

      for (let i = 0; i < 2; i++) {
        if (how === 'click') {
          await item(page).click();
        } else {
          await item(page).dragTo(canvasOf(page), { targetPosition: target });
        }

        await expect(nodes(page)).toHaveCount(2 + i);
      }

      const added = await page
        .locator('.react-flow__node:not([data-id="A"])')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-id')!));
      const saved = await save(page);
      const places = added.map((id) => saved.nodes[id]!);

      expect(places).toHaveLength(2);

      for (const spot of places) {
        expect(Math.abs(spot.x), `x ${spot.x}`).toBeLessThanOrEqual(7992);
        expect(Math.abs(spot.y), `y ${spot.y}`).toBeLessThanOrEqual(7992);
      }

      // The first node stands on the limit of every axis the view is beyond
      if (view.x !== 0) {
        expect(Math.abs(places[0]!.x)).toBe(7992);
      }

      if (view.y !== 0) {
        expect(places[0]!.y).toBe(7992);
      }

      expect(places[1], 'the second is not on top of the first').not.toEqual(places[0]);
      const selected = page.locator('[data-testid=canvas-node][data-selected=true]');

      await expect(selected).toHaveCount(1);
      await expect(selected).toHaveAttribute('data-node-id', added[1]!);
      expect(saved.nodes.A, 'the earlier node is in place').toEqual({ x: 0, y: 0 });
    });
  }
});

test.describe('a new node at the limit: not on another point and not under the title block', () => {
  for (const [name, view] of [
    ['the view is entirely past the limit', { x: 12000, y: 12000 }],
    ['the sheet corner is in view', { x: -8250, y: -8200 }],
  ] as [string, Point][]) {
    test(`Enter 40 times in a row, ${name}: no two at one point`, async ({ page }) => {
      await openSheet(page, { nodes: [{ id: 'A', x: 0, y: 7000 }] });
      await panTo(page, view, { x: 0, y: 0 });
      await item(page).focus();

      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Enter');
      }

      await expect(nodes(page)).toHaveCount(41);
      const places = Object.values((await save(page)).nodes).map((spot) => `${spot.x}, ${spot.y}`);

      expect(new Set(places).size).toBe(41);
    });
  }

  for (const side of ['left', 'top']) {
    test(`a drop next to the title block, ${side} limit in view: the node is not under the title block`, async ({
      page,
    }) => {
      await openSheet(page, { nodes: [{ id: 'A', x: 0, y: 0 }] });
      const canvasBox = (await canvasOf(page).boundingBox())!;
      const box = (await byTestId(page, 'title-block').boundingBox())!;
      const isLeft = side === 'left';

      // The limit runs so that a node pressed to it after the place is chosen would lie under the title block
      await panTo(
        page,
        isLeft ? { x: -7992, y: 0 } : { x: 0, y: -7992 },
        isLeft ? { x: canvasBox.width - 250, y: 100 } : { x: 300, y: canvasBox.height - 90 },
      );
      await item(page).dragTo(canvasOf(page), {
        targetPosition: isLeft
          ? { x: canvasBox.width - 420, y: canvasBox.height - 60 }
          : { x: canvasBox.width - 150, y: canvasBox.height - 200 },
      });
      await expect(nodes(page)).toHaveCount(2);
      const bounds = (await nodes(page).last().boundingBox())!;
      const isCovering = isOverlapping(bounds, box);

      expect(isCovering, 'the node is under the title block').toBe(false);
    });
  }
});

// The point of the first row is on the vertical start of the line (x = 15000 + 92): with equal shifts it leaves
// downwards.
test.describe('a new bend on a line past the limit', () => {
  const line = (page: Page) =>
    page.locator('.react-flow__edge-path').first().getAttribute('d') as Promise<string>;

  async function expectBendOnLine(page: Page, at: Point): Promise<void> {
    const [spot] = await bendsAt(page);

    expect(spot!.y, 'the bend is on the line').toBe(32);
    expect(Math.abs(spot!.x - at.x)).toBeLessThanOrEqual(6);
    const xs = (await line(page)).match(/-?[\d.]+/g)!.map(Number);

    expect(xs.filter((_, i) => i % 2 === 1).every((y) => y === 32)).toBe(true);
  }

  for (const [firstPoint, secondPoint, at, bend] of [
    [
      { x: 15000, y: 9000 },
      { x: 15600, y: 9600 },
      { x: 15092, y: 9150 },
      { x: 7992, y: 7992 },
    ],
    [
      { x: 7992, y: 0 },
      { x: 7992, y: 600 },
      { x: 8084, y: 300 },
      { x: 7992, y: 300 },
    ],
    [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 390, y: 32 }, null],
  ] as [Point, Point, Point, Point | null][]) {
    test(`nodes at ${firstPoint.x}, ${firstPoint.y} and ${secondPoint.x}, ${secondPoint.y}`, async ({
      page,
    }) => {
      await openSheet(page, {
        nodes: [
          { id: 'A', ...firstPoint },
          { id: 'B', ...secondPoint },
        ],
        edges: [{ id: 'e1', from: 'A', to: 'B' }],
      });
      await panTo(page, firstPoint, { x: 60, y: 60 });
      await pickEdge(page, 'e1');
      await expect(bendHandles(page)).toHaveCount(0);
      const before = await line(page);
      const spot = await toScreen(page, at);

      await page.mouse.dblclick(spot.x, spot.y);
      await expect(bendHandles(page)).toHaveCount(1);

      if (bend === null) {
        await expectBendOnLine(page, at);
      } else {
        await expectBends(page, [bend]);
      }

      const saved = await save(page);

      expect(saved.edges.e1!.waypoints).toHaveLength(1);
      expect(saved.nodes.A).toEqual(firstPoint);
      expect(saved.nodes.B).toEqual(secondPoint);
      await undoOnly(page);
      await expect(bendHandles(page)).toHaveCount(0);
      expect(await line(page), 'the line is unchanged').toBe(before);
      await expect(byTestId(page, 'btn-redo')).toBeEnabled();
    });
  }
});

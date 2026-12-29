/// <reference lib="dom" />
// SSD-198, S-8 и S-9: новый узел и новый излом, когда на виду часть листа за границей (±8000, место ±7992).
import { expect, test, type Page } from '@playwright/test';
import { canvasOf, nodes, tid } from '@tests/e2e/editor/support';
import {
  bendEls,
  bendsAt,
  expectBends,
  openSheet,
  panTo,
  pickEdge,
  save,
  toScreen,
  undoOnly,
  type Pt,
} from './sheet-limit-support';

test.use({ locale: 'en-US' });

const item = (page: Page) => page.locator('[data-testid=palette-item][data-node-type=service]');

test.describe('S-8 новый узел, когда лист прокручен за границу', () => {
  for (const [view, how] of [
    [{ x: 12000, y: 12000 }, 'щелчок'],
    [{ x: 12000, y: 12000 }, 'перетаскивание'],
    [{ x: -14000, y: 0 }, 'щелчок'],
    [{ x: 7600, y: 0 }, 'перетаскивание к правому краю'],
  ] as [Pt, string][]) {
    test(`вид от ${view.x}, ${view.y}: ${how}`, async ({ page }) => {
      await openSheet(page, { nodes: [{ id: 'A', x: 0, y: 0 }] });
      await panTo(page, view, { x: 0, y: 0 });
      const box = (await canvasOf(page).boundingBox())!;
      const target =
        how === 'перетаскивание' ? { x: 300, y: 300 } : { x: Math.floor(box.width) - 3, y: 300 };

      for (let i = 0; i < 2; i++) {
        if (how === 'щелчок') {
          await item(page).click();
        } else {
          await item(page).dragTo(canvasOf(page), { targetPosition: target });
        }

        await expect(nodes(page)).toHaveCount(2 + i);
      }

      const added = await page
        .locator('.react-flow__node:not([data-id="A"])')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-id')!));
      const saved = await save(page);
      const places = added.map((id) => saved.nodes[id]!);

      expect(places).toHaveLength(2);

      for (const p of places) {
        expect(Math.abs(p.x), `x ${p.x}`).toBeLessThanOrEqual(7992);
        expect(Math.abs(p.y), `y ${p.y}`).toBeLessThanOrEqual(7992);
      }

      // первый стоит на самой границе по каждой оси, по которой вид за ней
      if (view.x !== 0) {
        expect(Math.abs(places[0]!.x)).toBe(7992);
      }

      if (view.y !== 0) {
        expect(places[0]!.y).toBe(7992);
      }

      expect(places[1], 'второй не на первом').not.toEqual(places[0]);
      const selected = page.locator('[data-testid=canvas-node][data-selected=true]');

      await expect(selected).toHaveCount(1);
      await expect(selected).toHaveAttribute('data-node-id', added[1]!);
      expect(saved.nodes.A, 'прежний узел на месте').toEqual({ x: 0, y: 0 });
    });
  }
});

test.describe('S-8 новый узел у границы: не в чужой точке и не под штампом', () => {
  for (const [name, view] of [
    ['вид целиком за границей', { x: 12000, y: 12000 }],
    ['угол листа на виду', { x: -8250, y: -8200 }],
  ] as [string, Pt][]) {
    test(`Enter 40 раз подряд, ${name}: двух в одной точке нет`, async ({ page }) => {
      await openSheet(page, { nodes: [{ id: 'A', x: 0, y: 7000 }] });
      await panTo(page, view, { x: 0, y: 0 });
      await item(page).focus();

      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Enter');
      }

      await expect(nodes(page)).toHaveCount(41);
      const places = Object.values((await save(page)).nodes).map((p) => `${p.x}, ${p.y}`);

      expect(new Set(places).size).toBe(41);
    });
  }

  for (const side of ['левая', 'верхняя']) {
    test(`бросок рядом со штампом, ${side} граница на виду: узел не под штампом`, async ({
      page,
    }) => {
      await openSheet(page, { nodes: [{ id: 'A', x: 0, y: 0 }] });
      const b = (await canvasOf(page).boundingBox())!;
      const s = (await tid(page, 'title-block').boundingBox())!;
      const left = side === 'левая';

      // граница проходит так, что узел, прижатый к ней после выбора места, лёг бы под штамп
      await panTo(
        page,
        left ? { x: -7992, y: 0 } : { x: 0, y: -7992 },
        left ? { x: b.width - 250, y: 100 } : { x: 300, y: b.height - 90 },
      );
      await item(page).dragTo(canvasOf(page), {
        targetPosition: left
          ? { x: b.width - 420, y: b.height - 60 }
          : { x: b.width - 150, y: b.height - 200 },
      });
      await expect(nodes(page)).toHaveCount(2);
      const n = (await nodes(page).last().boundingBox())!;
      const over =
        n.x < s.x + s.width && s.x < n.x + n.width && n.y < s.y + s.height && s.y < n.y + n.height;

      expect(over, 'узел под штампом').toBe(false);
    });
  }
});

// Точка первой строки - на отвесном начале линии (x = 15000 + 92): при равных сдвигах линия выходит вниз.
test.describe('S-9 новый излом на линии за границей', () => {
  const line = (page: Page) =>
    page.locator('.react-flow__edge-path').first().getAttribute('d') as Promise<string>;

  for (const [a, b, at, bend] of [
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
  ] as [Pt, Pt, Pt, Pt | null][]) {
    test(`узлы на ${a.x}, ${a.y} и ${b.x}, ${b.y}`, async ({ page }) => {
      await openSheet(page, {
        nodes: [
          { id: 'A', ...a },
          { id: 'B', ...b },
        ],
        edges: [{ id: 'e1', from: 'A', to: 'B' }],
      });
      await panTo(page, a, { x: 60, y: 60 });
      await pickEdge(page, 'e1');
      await expect(bendEls(page)).toHaveCount(0);
      const before = await line(page);
      const s = await toScreen(page, at);

      await page.mouse.dblclick(s.x, s.y);
      await expect(bendEls(page)).toHaveCount(1);

      if (bend !== null) {
        await expectBends(page, [bend]);
      } else {
        const [p] = await bendsAt(page);

        expect(p!.y, 'излом на линии').toBe(32);
        expect(Math.abs(p!.x - at.x)).toBeLessThanOrEqual(6);
        const xs = (await line(page)).match(/-?[\d.]+/g)!.map(Number);

        expect(xs.filter((_, i) => i % 2 === 1).every((y) => y === 32)).toBe(true);
      }

      const saved = await save(page);

      expect(saved.edges.e1!.waypoints).toHaveLength(1);
      expect(saved.nodes.A).toEqual(a);
      expect(saved.nodes.B).toEqual(b);
      await undoOnly(page);
      await expect(bendEls(page)).toHaveCount(0);
      expect(await line(page), 'линия прежняя').toBe(before);
      await expect(tid(page, 'btn-redo')).toBeEnabled();
    });
  }
});

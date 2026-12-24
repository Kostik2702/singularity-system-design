/// <reference lib="dom" />
// A bend drag with real mouse buttons: a browser reports one more button pressed as a move, not as a
// new press, and such a move does not cut the drag off.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, tid } from './support';

type Point = { x: number; y: number };

const handles = (page: Page): Locator => tid(page, 'canvas-waypoint');

async function centre(l: Locator): Promise<Point> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** How far the drawn handle is from the pointer, px: a followed pointer is within half a grid step. */
const offBy = async (page: Page, to: Point) => {
  const at = await centre(handles(page).first());
  return Math.max(Math.abs(at.x - to.x), Math.abs(at.y - to.y));
};

/** Two nodes, a link between them and one bend on it, put by a double click on the line. */
async function sheetWithBend(page: Page): Promise<void> {
  const a = await place(page, 'service', 260, 200, 'Alpha');
  const b = await place(page, 'database', 700, 520, 'Beta');
  await connect(page, a, 'right', b, 'left');
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
  const at = await edges(page)
    .first()
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((el) => {
      const p = el as unknown as SVGPathElement;
      const m = p.getScreenCTM()!;
      const q = p.getPointAtLength(p.getTotalLength() * 0.35);
      return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
    });
  await page.mouse.dblclick(at.x, at.y);
  await expect(handles(page)).toHaveCount(1);
}

test.use({ locale: 'en-US' });

test('the secondary button held in the middle of a bend drag does not cut it off; one undo takes the whole drag back', async ({
  page,
}) => {
  await openEmptySheet(page);
  await sheetWithBend(page);
  const handle = handles(page).first();
  const before = (await handle.getAttribute('transform'))!;
  const c = await centre(handle);
  // the distance that is allowed: half of the 12 grid at the zoom of the sheet, and a pixel of rounding
  const scale = await handle.evaluate((el) => (el as unknown as SVGGElement).getScreenCTM()!.a);
  const near = 6 * scale + 1;

  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  const first = { x: c.x + 48, y: c.y + 24 };
  await page.mouse.move(first.x, first.y, { steps: 4 });
  expect(await offBy(page, first)).toBeLessThanOrEqual(near);

  await page.mouse.down({ button: 'right' });
  const both = { x: c.x + 120, y: c.y + 72 };
  await page.mouse.move(both.x, both.y, { steps: 4 });
  expect(await offBy(page, both), 'follows with two buttons held').toBeLessThanOrEqual(near);
  await page.mouse.up({ button: 'right' });
  await page.mouse.up();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(handles(page).first()).toHaveAttribute('transform', before);
});

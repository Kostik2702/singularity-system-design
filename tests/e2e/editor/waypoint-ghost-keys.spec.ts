/// <reference lib="dom" />
// SSD-428: призрачная точка, у которой координаты не менялись, остаётся тем же DOM-узлом, пока тянут ручку
// (ключ призрака стабилен между перерисовками; иначе React пересоздаёт узел и ломает hover и перетаскивание).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, tid } from './support';

type Marked = Element & { __mark?: string };
const handles = (page: Page): Locator => tid(page, 'canvas-waypoint');
const ghosts = (page: Page): Locator => tid(page, 'canvas-waypoint-ghost');
const edgePath = (page: Page): Locator =>
  edges(page).first().locator('.react-flow__edge-path').first();
const onLine = (page: Page, frac: number) =>
  edgePath(page).evaluate((el, f) => {
    const p = el as unknown as SVGPathElement;
    const m = p.getScreenCTM()!;
    const q = p.getPointAtLength(p.getTotalLength() * f);

    return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
  }, frac);

test.use({ locale: 'en-US' });

test('K1: a ghost whose place did not change is the same DOM node while a neighbouring handle is dragged', async ({
  page,
}) => {
  await openEmptySheet(page);
  const a = await place(page, 'service', 260, 200, 'Alpha');
  const b = await place(page, 'database', 700, 520, 'Beta');

  await connect(page, a, 'right', b, 'left');
  await blank(page);
  const p = await onLine(page, 0.2);

  await page.mouse.click(p.x, p.y);
  const q1 = await onLine(page, 0.35);

  await page.mouse.dblclick(q1.x, q1.y);
  const q2 = await onLine(page, 0.85);

  await page.mouse.dblclick(q2.x, q2.y);
  await expect(handles(page)).toHaveCount(2);
  const before = await ghosts(page).evaluateAll((els) =>
    els.map((e) => {
      (e as Marked).__mark = e.getAttribute('transform') ?? '';

      return e.getAttribute('transform');
    }),
  );
  const box = (await handles(page).first().boundingBox())!;
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 20, c.y, { steps: 4 });
  await page.mouse.move(c.x + 40, c.y, { steps: 4 });
  const during = await ghosts(page).evaluateAll((els) =>
    els.map((e) => ({ at: e.getAttribute('transform'), mark: (e as Marked).__mark ?? null })),
  );

  await page.mouse.up();
  // control: the ghosts at the dragged handle moved (new place = new node), so the check is not empty
  expect(
    during.some((d) => d.mark === null),
    'some ghost moved with the handle',
  ).toBe(true);
  // the ghosts far from the handle did not move: they are the very nodes marked before the drag
  const unmoved = during.filter((d) => d.at !== null && before.includes(d.at));

  expect(unmoved.length, 'at least one ghost keeps its place').toBeGreaterThan(0);

  for (const d of unmoved) {
    expect(d.mark, `ghost at ${d.at} is the same DOM node`).toBe(d.at);
  }
});

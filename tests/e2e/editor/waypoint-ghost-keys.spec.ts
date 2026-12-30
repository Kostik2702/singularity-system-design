/// <reference lib="dom" />
// SSD-428: призрачная точка, у которой координаты не менялись, остаётся тем же DOM-узлом, пока тянут ручку
// (ключ призрака стабилен между перерисовками; иначе React пересоздаёт узел и ломает hover и перетаскивание).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, byTestId } from './support';

type Marked = Element & { __mark?: string };

function handles(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

function ghosts(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint-ghost');
}

function edgePath(page: Page): Locator {
  return edges(page).first().locator('.react-flow__edge-path').first();
}

function onLine(page: Page, share: number) {
  return edgePath(page).evaluate((element, fraction) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM()!;
    const point = path.getPointAtLength(path.getTotalLength() * fraction);

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, share);
}

test.use({ locale: 'en-US' });

test('K1: a ghost whose place did not change is the same DOM node while a neighbouring handle is dragged', async ({
  page,
}) => {
  await openEmptySheet(page);
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await blank(page);
  const line = await onLine(page, 0.2);

  await page.mouse.click(line.x, line.y);
  const q1 = await onLine(page, 0.35);

  await page.mouse.dblclick(q1.x, q1.y);
  const q2 = await onLine(page, 0.85);

  await page.mouse.dblclick(q2.x, q2.y);
  await expect(handles(page)).toHaveCount(2);
  const before = await ghosts(page).evaluateAll((elements) =>
    elements.map((element) => {
      (element as Marked).__mark = element.getAttribute('transform') ?? '';

      return element.getAttribute('transform');
    }),
  );
  const box = (await handles(page).first().boundingBox())!;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 20, centre.y, { steps: 4 });
  await page.mouse.move(centre.x + 40, centre.y, { steps: 4 });
  const during = await ghosts(page).evaluateAll((elements) =>
    elements.map((element) => ({
      at: element.getAttribute('transform'),
      mark: (element as Marked).__mark ?? null,
    })),
  );

  await page.mouse.up();
  // control: the ghosts at the dragged handle moved (new place = new node), so the check is not empty
  expect(
    during.some((drawn) => drawn.mark === null),
    'some ghost moved with the handle',
  ).toBe(true);
  // the ghosts far from the handle did not move: they are the very nodes marked before the drag
  const unmoved = during.filter((drawn) => drawn.at !== null && before.includes(drawn.at));

  expect(unmoved.length, 'at least one ghost keeps its place').toBeGreaterThan(0);

  for (const drawn of unmoved) {
    expect(drawn.mark, `ghost at ${drawn.at} is the same DOM node`).toBe(drawn.at);
  }
});

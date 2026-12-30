/// <reference lib="dom" />
// SSD-198, S-8: место нового узла у границы листа со всех сторон, в углах, в трёх масштабах и много раз подряд.
import { expect, test, type Page } from '@playwright/test';
import { canvasOf, nodes, byTestId } from '@tests/e2e/editor/support';
import { openSheet, panTo, save, type Point } from './sheet-limit-support';

test.use({ locale: 'en-US' });

const LAST = 7992;

type Kind = 'service' | 'note';

function item(page: Page, kind: Kind = 'service') {
  return page.locator(`[data-testid=palette-item][data-node-type=${kind}]`);
}

type How = 'щелчок' | 'Enter' | 'бросок';
const HOW: How[] = ['щелчок', 'Enter', 'бросок'];

/** Где граница: -1 слева или сверху, 1 справа или снизу, 0 - по этой оси её на виду нет. */
const SIDES: [string, -1 | 0 | 1, -1 | 0 | 1][] = [
  ['слева', -1, 0],
  ['сверху', 0, -1],
  ['справа', 1, 0],
  ['снизу', 0, 1],
  ['слева сверху', -1, -1],
  ['справа сверху', 1, -1],
  ['слева снизу', -1, 1],
  ['справа снизу', 1, 1],
];

async function add(page: Page, how: How, at: Point, kind: Kind = 'service'): Promise<void> {
  const before = await nodes(page).count();

  if (how === 'щелчок') {
    await item(page, kind).click();
  } else if (how === 'Enter') {
    await item(page, kind).press('Enter');
  } else {
    await item(page, kind).dragTo(canvasOf(page), { targetPosition: at });
  }

  await expect(nodes(page)).toHaveCount(before + 1);
}

async function zoomTo(page: Page, target: 50 | 100 | 200): Promise<void> {
  const level = async () =>
    Number(((await byTestId(page, 'zoom-level').textContent()) ?? '').replace(/\D/g, ''));
  const name = target < 100 ? 'Zoom out' : 'Zoom in';
  const there = async () => (target < 100 ? (await level()) <= target : (await level()) >= target);

  for (let i = 0; i < 12 && !(await there()); i++) {
    await page.getByRole('button', { name, exact: true }).click();
  }

  expect(await there(), `масштаб ${target}`).toBe(true);
}

/** Последний узел целиком на виду, и штамп его не закрывает. */
async function expectInSight(page: Page, label: string): Promise<void> {
  const canvasBox = (await canvasOf(page).boundingBox())!;
  const box = (await byTestId(page, 'title-block').boundingBox())!;
  const bounds = (await nodes(page).last().boundingBox())!;

  expect(bounds.x, `${label}: слева`).toBeGreaterThanOrEqual(canvasBox.x - 0.5);
  expect(bounds.y, `${label}: сверху`).toBeGreaterThanOrEqual(canvasBox.y - 0.5);
  expect(bounds.x + bounds.width, `${label}: справа`).toBeLessThanOrEqual(
    canvasBox.x + canvasBox.width + 0.5,
  );
  expect(bounds.y + bounds.height, `${label}: снизу`).toBeLessThanOrEqual(
    canvasBox.y + canvasBox.height + 0.5,
  );
  const over =
    bounds.x < box.x + box.width &&
    box.x < bounds.x + bounds.width &&
    bounds.y < box.y + box.height &&
    box.y < bounds.y + bounds.height;

  expect(over, `${label}: под штампом`).toBe(false);
}

/** Места узлов, кроме исходного: внутри границы и все разные. */
async function placesOf(page: Page, count: number): Promise<Point[]> {
  const all = Object.entries((await save(page)).nodes);
  const places = all.filter(([id]) => id !== 'A').map(([, place]) => place);

  expect(places).toHaveLength(count);

  for (const point of places) {
    expect(Math.abs(point.x), `x ${point.x}`).toBeLessThanOrEqual(LAST);
    expect(Math.abs(point.y), `y ${point.y}`).toBeLessThanOrEqual(LAST);
  }

  expect(new Set(places.map((point) => `${point.x}, ${point.y}`)).size, 'разных мест').toBe(count);

  return places;
}

/** Исходный узел далеко от всех видов: он не мешает и даёт листу содержимое. */
function start(page: Page) {
  return openSheet(page, { nodes: [{ id: 'A', x: 3000, y: 3000 }] });
}

for (const zoom of [50, 100, 200] as const) {
  for (const [side, stepX, stepY] of SIDES) {
    test(`граница ${side} на виду, ${zoom} %: узел на виду, мимо штампа, внутри границы`, async ({
      page,
    }) => {
      await start(page);
      await zoomTo(page, zoom);
      const canvasBox = (await canvasOf(page).boundingBox())!;
      const box = (await byTestId(page, 'title-block').boundingBox())!;
      // крайнее место - на трети вида: за границей видно пустое, внутри есть место для узла
      const third = {
        x: Math.round(canvasBox.width * 0.35),
        y: Math.round(canvasBox.height * 0.35),
      };

      await panTo(page, { x: stepX * LAST, y: stepY * LAST }, third);
      const targets: Record<string, Point> = {
        'на штамп': { x: box.x - canvasBox.x + box.width / 2, y: box.y - canvasBox.y - 6 },
        'за границу': {
          x: stepX < 0 ? 4 : canvasBox.width - 4,
          y: stepY > 0 ? canvasBox.height - 4 : 4,
        },
      };

      await add(page, 'щелчок', third);
      await expectInSight(page, 'щелчок');
      await add(page, 'Enter', third);
      await expectInSight(page, 'Enter');

      for (const [name, at] of Object.entries(targets)) {
        await add(page, 'бросок', at);
        await expectInSight(page, `бросок ${name}`);
      }

      await placesOf(page, 4);
    });
  }
}

for (const [side, stepX, stepY] of SIDES) {
  for (const how of HOW) {
    test(`вид целиком за границей ${side}, ${how}: на границе или внутрь от неё`, async ({
      page,
    }) => {
      await start(page);
      const canvasBox = (await canvasOf(page).boundingBox())!;
      const middle = { x: Math.round(canvasBox.width / 2), y: Math.round(canvasBox.height / 2) };

      await panTo(page, { x: stepX * 12000, y: stepY * 12000 }, middle);
      await add(page, how, middle);
      await add(page, how, middle);
      const places = await placesOf(page, 2);
      const [first, second] = await nodes(page).evaluateAll((elements) =>
        elements.slice(-2).map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();

          return { x, y, width, height };
        }),
      );
      const over =
        first!.x < second!.x + second!.width &&
        second!.x < first!.x + first!.width &&
        first!.y < second!.y + second!.height &&
        second!.y < first!.y + first!.height;

      expect(over, 'место внутрь листа есть: второй не поверх первого').toBe(false);
      const outermost = (axis: 'x' | 'y') =>
        Math.max(...places.map((point) => Math.abs(point[axis])));

      if (stepX !== 0) {
        expect(outermost('x')).toBe(LAST);
      }

      if (stepY !== 0) {
        expect(outermost('y')).toBe(LAST);
      }

      for (const point of places) {
        if (stepX !== 0) {
          expect(Math.sign(point.x), 'с той же стороны листа').toBe(stepX);
        }

        if (stepY !== 0) {
          expect(Math.sign(point.y), 'с той же стороны листа').toBe(stepY);
        }
      }
    });
  }
}

for (const how of HOW) {
  for (const [name, point] of [
    ['у левой границы', { x: -LAST, y: 0 }],
    ['в углу справа снизу', { x: LAST, y: LAST }],
    ['внутри листа', { x: 0, y: 0 }],
  ] as [string, Point][]) {
    test(`60 узлов подряд, ${how}, ${name}: 60 разных мест`, async ({ page }) => {
      test.slow();
      await start(page);
      const canvasBox = (await canvasOf(page).boundingBox())!;
      const middle = { x: Math.round(canvasBox.width / 2), y: Math.round(canvasBox.height / 2) };

      await panTo(page, point, middle);

      for (let i = 0; i < 60; i++) {
        await add(page, how, middle);
      }

      await placesOf(page, 60);
    });
  }
}

// Указатель у края вида или вид почти занят: сдвиги указателя долго не меняют места. Пока на виду есть место
// сетки, каждый узел целиком на виду, мимо штампа и не точно на другом. `from` - левый верхний угол вида.
type Spot = 'справа снизу' | 'справа сверху' | 'слева снизу' | 'над штампом';
const WIDE = { width: 1440, height: 900 };
const SMALL = { width: 1024, height: 640 };

for (const [name, from, zoom, size, how, spot, count, kind] of [
  ['внутри листа', { x: -3000, y: -3000 }, 100, WIDE, 'бросок', 'справа снизу', 6, 'service'],
  ['внутри листа', { x: -3000, y: -3000 }, 100, WIDE, 'бросок', 'справа снизу', 6, 'note'],
  ['угол листа', { x: -8092, y: -8092 }, 100, WIDE, 'бросок', 'справа снизу', 6, 'service'],
  ['внутри листа', { x: 1000, y: 1000 }, 100, WIDE, 'бросок', 'справа сверху', 30, 'service'],
  ['начало листа', { x: 0, y: 0 }, 100, WIDE, 'бросок', 'справа снизу', 30, 'service'],
  ['внутри листа', { x: -3000, y: -3000 }, 200, WIDE, 'бросок', 'слева снизу', 12, 'service'],
  ['внутри листа', { x: -3000, y: -3000 }, 200, SMALL, 'бросок', 'над штампом', 26, 'service'],
  ['внутри листа', { x: -3000, y: -3000 }, 200, SMALL, 'Enter', 'справа снизу', 26, 'service'],
] as [string, Point, 100 | 200, typeof WIDE, How, Spot, number, Kind][]) {
  test(`${count} x ${kind} в одно место, ${name}, окно ${size.width}, ${zoom} %, ${how}${how === 'бросок' ? ` ${spot}` : ''}: все на виду`, async ({
    page,
  }) => {
    test.slow();
    await start(page);
    await page.setViewportSize(size);

    if (zoom !== 100) {
      await zoomTo(page, zoom);
    }

    await panTo(page, from, { x: 0, y: 0 });
    const canvasBox = (await canvasOf(page).boundingBox())!;
    const box = (await byTestId(page, 'title-block').boundingBox())!;
    const at = {
      'справа снизу': { x: canvasBox.width - 5, y: canvasBox.height - 5 },
      'справа сверху': { x: canvasBox.width - 5, y: 5 },
      'слева снизу': { x: 5, y: canvasBox.height - 5 },
      'над штампом': { x: box.x - canvasBox.x + box.width / 2, y: box.y - canvasBox.y - 6 },
    }[spot];

    for (let i = 1; i <= count; i++) {
      await add(page, how, at, kind);
      await expectInSight(page, `узел ${i}`);
    }

    await placesOf(page, count);
  });
}

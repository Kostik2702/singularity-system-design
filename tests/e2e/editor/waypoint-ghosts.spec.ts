/// <reference lib="dom" />
// UX-03 (SSD-343): заготовки изломов у выделенной связи и двойной щелчок, который не зумит.
// Ожидания — из критериев спеки (docs/ux-review/2026-12-12-ux-epic.md, UX-03) и из геометрии линии, посчитанной здесь.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, byTestId } from './support';

type Point = { x: number; y: number };
const GRID = 12; // шаг сетки листа (SNAP_STEP)
// окно ожидания после щелчка: вдвое больше задержки одиночного клика по заготовке (250 мс), см. G4b/G4c;
// что окна хватает, показывает G4: в нём одиночный клик успевает добавить излом
const CLICK_WINDOW = 500;

function ghosts(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint-ghost');
}

function handles(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

function labelOf(page: Page): Locator {
  return byTestId(page, 'canvas-edge-label').first();
}

function edgePath(page: Page): Locator {
  return edges(page).first().locator('.react-flow__edge-path').first();
}

function undoKey(page: Page) {
  return page.keyboard.press('ControlOrMeta+z');
}

async function zoom(page: Page) {
  return (await byTestId(page, 'zoom-level').textContent()) ?? '';
}

async function viewport(page: Page) {
  return (await page.locator('.react-flow__viewport').getAttribute('style')) ?? '';
}

// n кадров отрисовки: анимация зума двойным щелчком за это время уже меняет transform листа
function frames(page: Page, count: number) {
  return page.evaluate(
    (frameCount) =>
      new Promise<void>((done) => {
        const step = (left: number) =>
          left === 0 ? done() : requestAnimationFrame(() => step(left - 1));

        step(frameCount);
      }),
    count,
  );
}

function pause(page: Page, ms: number) {
  return page.evaluate((delay) => new Promise<void>((done) => setTimeout(done, delay)), ms);
}

async function tokens(page: Page) {
  return ((await edgePath(page).getAttribute('d')) ?? '').match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
}

/** Углы линии без изломов (smoothstep): начало, контрольные точки скруглений Q, конец — в координатах листа. */
async function readCorners(page: Page): Promise<Point[]> {
  const palette = await tokens(page);
  const out: Point[] = [];
  let last: Point | null = null;

  for (let i = 0; i < palette.length; i++) {
    const command = palette[i]!;

    if (command === 'M') {
      out.push({ x: Number(palette[i + 1]), y: Number(palette[i + 2]) });
    }

    if (command === 'Q') {
      out.push({ x: Number(palette[i + 1]), y: Number(palette[i + 2]) });
    }

    if (command === 'L') {
      last = { x: Number(palette[i + 1]), y: Number(palette[i + 2]) };
    }

    if (command === 'Q') {
      last = { x: Number(palette[i + 3]), y: Number(palette[i + 4]) };
    }
  }

  out.push(last!);

  return out;
}

async function toScreen(page: Page, point: Point): Promise<Point> {
  return edgePath(page).evaluate((element, spot) => {
    const matrix = (element as unknown as SVGPathElement).getScreenCTM()!;

    return {
      x: spot.x * matrix.a + spot.y * matrix.c + matrix.e,
      y: spot.x * matrix.b + spot.y * matrix.d + matrix.f,
    };
  }, point);
}

async function onLine(page: Page, share: number): Promise<Point> {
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

async function centre(locator: Locator): Promise<Point> {
  const bounds = (await locator.boundingBox())!;

  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

async function at(locator: Locator): Promise<Point> {
  const transform = (await locator.getAttribute('transform')) ?? '';
  const match = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(transform);

  if (!match) {
    throw new Error(`no translate in "${transform}"`);
  }

  return { x: Number(match[1]), y: Number(match[2]) };
}

async function twoNodes(page: Page): Promise<void> {
  await openEmptySheet(page);
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
}

async function selectEdge(page: Page): Promise<void> {
  const point = await onLine(page, 0.2);

  await page.mouse.click(point.x, point.y);
  await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
}

/** Середина первого (горизонтального) отрезка Z-линии, привязанная к сетке вдоль отрезка: здесь стоит заготовка. */
async function firstLegGhostSpot(page: Page): Promise<Point> {
  const corners = await readCorners(page);

  expect(corners.length, `Z-линия: 4 угла, получено ${JSON.stringify(corners)}`).toBe(4);
  expect(corners[0]!.y, 'первый отрезок горизонтален').toBe(corners[1]!.y);

  return { x: Math.round((corners[0]!.x + corners[1]!.x) / 2 / GRID) * GRID, y: corners[0]!.y };
}

/** Ручки после излома в точке первого отрезка: сам излом и два угла Z (форма та же, UX-02 P4); так же даёт двойной щелчок по линии на базе 0abd6bd. */
async function bendAtFirstLeg(page: Page, spot: Point): Promise<Point[]> {
  const corners = await readCorners(page);

  return [spot, corners[1]!, corners[2]!];
}

async function handlePoints(page: Page): Promise<Point[]> {
  const count = await handles(page).count();
  const out: Point[] = [];

  for (let i = 0; i < count; i++) {
    out.push(await at(handles(page).nth(i)));
  }

  return out;
}

function overlap(
  left: { x: number; y: number; width: number; height: number },
  right: typeof left,
) {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

test.use({ locale: 'en-US' });

test.describe('UX-03 заготовки изломов', () => {
  for (const target of ['лист', 'подпись', 'линия+5px'] as const) {
    test(`G1 (кр.1): двойной щелчок — ${target} — не зумит`, async ({ page }) => {
      await twoNodes(page);
      const z0 = await zoom(page);
      const v0 = await viewport(page);
      let point: Point;

      if (target === 'лист') {
        const box = (await byTestId(page, 'canvas').boundingBox())!;

        point = { x: box.x + box.width - 60, y: box.y + 60 };
      } else if (target === 'подпись') {
        point = await centre(labelOf(page));
      } else {
        const spot = await onLine(page, 0.35);

        point = { x: spot.x + 5, y: spot.y };
      }

      await page.mouse.dblclick(point.x, point.y);
      await frames(page, 30);
      expect(await viewport(page), `${target}: transform листа после двойного щелчка`).toBe(v0);
      expect(await zoom(page), `${target}: zoom-level`).toBe(z0);
    });
  }

  test('G2 (кр.2): двойной щелчок по подписи — ровно один излом, форма та же', async ({ page }) => {
    await twoNodes(page);
    const d0 = await tokens(page);

    await expect(handles(page)).toHaveCount(0);
    const point = await centre(labelOf(page));

    await page.mouse.dblclick(point.x, point.y);
    await expect(handles(page), 'двойной щелчок по подписи добавил излом').toHaveCount(1);
    await pause(page, CLICK_WINDOW);
    await expect(handles(page), 'ровно один излом').toHaveCount(1);
    expect(await tokens(page), 'форма до и после').toEqual(d0);
    expect(await zoom(page)).toBe('100%');
  });

  test('G3 (кр.3): заготовки у выделенной — по одной на отрезок; у невыделенной нет; с изломами есть', async ({
    page,
  }) => {
    await twoNodes(page);
    // контроль запроса «нет»: тот же локатор находит заготовки после выделения
    await expect(ghosts(page), 'невыделенная связь без заготовок').toHaveCount(0);
    await selectEdge(page);
    await expect(ghosts(page), 'по одной заготовке на отрезок Z-линии (3)').toHaveCount(3);
    await expect(ghosts(page).first()).toBeVisible();
    await blank(page);
    await expect(ghosts(page), 'после снятия выделения заготовок нет').toHaveCount(0);

    // два излома нормального шага: заготовки на отрезках между ручками есть, ни одна не под ручкой
    for (const fraction of [0.3, 0.7]) {
      const point = await onLine(page, fraction);

      await page.mouse.dblclick(point.x, point.y);
    }

    await expect(handles(page)).toHaveCount(2);
    const count = await ghosts(page).count();

    expect(
      count,
      'заготовок не меньше, чем отрезков у линии с 2 изломами (3)',
    ).toBeGreaterThanOrEqual(3);
    const heights = [await at(handles(page).nth(0)), await at(handles(page).nth(1))];

    for (let i = 0; i < count; i++) {
      const point = await at(ghosts(page).nth(i));

      for (const spot of heights) {
        expect(
          Math.hypot(point.x - spot.x, point.y - spot.y),
          `заготовка ${i} не под ручкой`,
        ).toBeGreaterThanOrEqual(GRID);
      }
    }
  });

  test('G4 (кр.4): клик по заготовке — излом в её координатах (сетка), один Ctrl+Z убирает', async ({
    page,
  }) => {
    await twoNodes(page);
    await selectEdge(page);
    const d0 = await tokens(page);
    const spot = await firstLegGhostSpot(page);
    const want = await bendAtFirstLeg(page, spot);
    const point = await toScreen(page, spot);

    await page.mouse.click(point.x, point.y);
    expect(
      await handles(page).count(),
      'сразу после клика излома ещё нет (ждёт второго щелчка)',
    ).toBe(0);
    await expect(handles(page), 'одиночный клик по заготовке добавил излом').toHaveCount(3);
    expect(await handlePoints(page), 'излом в точке заготовки, углы Z на месте').toEqual(want);
    await undoKey(page);
    await expect(handles(page)).toHaveCount(0);
    expect(await tokens(page), 'Ctrl+Z вернул линию').toEqual(d0);
    await expect(edges(page)).toHaveCount(1);
  });

  test('G4b (кр.4, задержка): двойной щелчок по заготовке — ровно один излом; один Ctrl+Z', async ({
    page,
  }) => {
    await twoNodes(page);
    await selectEdge(page);
    const d0 = await tokens(page);
    const spot = await firstLegGhostSpot(page);

    await expect(ghosts(page).first(), 'заготовка первого отрезка на месте').toHaveAttribute(
      'transform',
      `translate(${spot.x} ${spot.y})`,
    );
    const want = await bendAtFirstLeg(page, spot);
    const point = await toScreen(page, spot);

    await page.mouse.dblclick(point.x, point.y);
    await expect(handles(page)).toHaveCount(3);
    await pause(page, CLICK_WINDOW);
    await expect(handles(page), 'отложенный клик не добавил второй излом').toHaveCount(3);
    expect(await handlePoints(page), 'один излом в точке щелчка').toEqual(want);
    expect(await zoom(page)).toBe('100%');
    await undoKey(page);
    await expect(handles(page), 'один Ctrl+Z убрал излом').toHaveCount(0);
    expect(await tokens(page)).toEqual(d0);
  });

  test('G4c (задержка): два одиночных клика с паузой > 250 мс в одну точку', async ({ page }) => {
    await twoNodes(page);
    await selectEdge(page);
    const spot = await firstLegGhostSpot(page);
    const point = await toScreen(page, spot);
    const want = await bendAtFirstLeg(page, spot);

    await page.mouse.click(point.x, point.y);
    await expect(handles(page)).toHaveCount(3);
    await pause(page, CLICK_WINDOW);
    await page.mouse.click(point.x, point.y); // теперь здесь ручка: она поверх заготовок
    await pause(page, CLICK_WINDOW);
    expect(await handlePoints(page), 'второй клик попал в ручку, а не в заготовку').toEqual(want);
    await undoKey(page);
    await expect(handles(page)).toHaveCount(0);
  });

  test('G5 (кр.5): заготовка (элемент с testid) не пересекается с подписью «Generic»', async ({
    page,
  }) => {
    await twoNodes(page);
    await expect(labelOf(page)).toHaveText('Generic');
    await selectEdge(page);
    await expect(ghosts(page), 'заготовка есть и на отрезке под подписью').toHaveCount(3);
    const labelBox = (await labelOf(page).boundingBox())!;

    for (let i = 0; i < 3; i++) {
      const ghostBox = (await ghosts(page).nth(i).boundingBox())!;

      expect(
        overlap(ghostBox, labelBox),
        `заготовка ${i} ${JSON.stringify(ghostBox)} vs подпись ${JSON.stringify(labelBox)}`,
      ).toBe(false);
    }
  });

  test('G8 (кр.8): Tab по ручкам не заходит в заготовки', async ({ page }) => {
    await twoNodes(page);

    for (const fraction of [0.3, 0.7]) {
      const point = await onLine(page, fraction);

      await page.mouse.dblclick(point.x, point.y);
    }

    await expect(handles(page)).toHaveCount(2);
    await expect(ghosts(page).first()).toBeVisible();
    const seen: string[] = [];

    await handles(page).first().focus();

    for (let i = 0; i < 4; i++) {
      seen.push(
        await page.evaluate(
          () =>
            document.activeElement?.closest('[data-testid]')?.getAttribute('data-testid') ?? 'none',
        ),
      );
      await page.keyboard.press('Tab');
    }

    expect(seen[0]).toBe('canvas-waypoint');
    expect(seen[1], 'вторая ручка идёт следом').toBe('canvas-waypoint');
    expect(seen, 'фокус не попал в заготовку').not.toContain('canvas-waypoint-ghost');
    await expect(ghosts(page).first()).toHaveAttribute('aria-label', 'Add bend');
  });

  test('G9 (риск): ручка рядом с заготовкой перетаскивается, выделение не теряется', async ({
    page,
  }) => {
    await twoNodes(page);
    const point = await onLine(page, 0.35);

    await page.mouse.dblclick(point.x, point.y);
    await expect(handles(page)).toHaveCount(1);
    await expect(ghosts(page).first()).toBeVisible();
    const handle = handles(page).first();
    const start = await at(handle);
    const spot = await centre(handle);

    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.mouse.move(spot.x + 40, spot.y + 24, { steps: 6 });
    await page.mouse.up();
    await expect(handles(page)).toHaveCount(1);
    expect(await at(handles(page).first()), 'ручка сдвинулась').not.toEqual(start);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    expect(await zoom(page)).toBe('100%');
  });
});

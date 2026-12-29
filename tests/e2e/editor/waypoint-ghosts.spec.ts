/// <reference lib="dom" />
// UX-03 (SSD-343): заготовки изломов у выделенной связи и двойной щелчок, который не зумит.
// Ожидания — из критериев спеки (docs/ux-review/2026-12-12-ux-epic.md, UX-03) и из геометрии линии, посчитанной здесь.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, tid } from './support';

type Point = { x: number; y: number };
const GRID = 12; // шаг сетки листа (SNAP_STEP)
// окно ожидания после щелчка: вдвое больше задержки одиночного клика по заготовке (250 мс), см. G4b/G4c;
// что окна хватает, показывает G4: в нём одиночный клик успевает добавить излом
const CLICK_WINDOW = 500;
const ghosts = (page: Page): Locator => tid(page, 'canvas-waypoint-ghost');
const handles = (page: Page): Locator => tid(page, 'canvas-waypoint');
const labelOf = (page: Page): Locator => tid(page, 'canvas-edge-label').first();
const edgePath = (page: Page): Locator =>
  edges(page).first().locator('.react-flow__edge-path').first();
const undoKey = (page: Page) => page.keyboard.press('ControlOrMeta+z');
const zoom = async (page: Page) => (await tid(page, 'zoom-level').textContent()) ?? '';
const viewport = async (page: Page) =>
  (await page.locator('.react-flow__viewport').getAttribute('style')) ?? '';
// n кадров отрисовки: анимация зума двойным щелчком за это время уже меняет transform листа
const frames = (page: Page, n: number) =>
  page.evaluate(
    (k) =>
      new Promise<void>((done) => {
        const step = (left: number) =>
          left === 0 ? done() : requestAnimationFrame(() => step(left - 1));

        step(k);
      }),
    n,
  );
const pause = (page: Page, ms: number) =>
  page.evaluate((t) => new Promise<void>((done) => setTimeout(done, t)), ms);
const tokens = async (page: Page) =>
  ((await edgePath(page).getAttribute('d')) ?? '').match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];

/** Углы линии без изломов (smoothstep): начало, контрольные точки скруглений Q, конец — в координатах листа. */
async function corners(page: Page): Promise<Point[]> {
  const t = await tokens(page);
  const out: Point[] = [];
  let last: Point | null = null;

  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;

    if (c === 'M') {
      out.push({ x: Number(t[i + 1]), y: Number(t[i + 2]) });
    }

    if (c === 'Q') {
      out.push({ x: Number(t[i + 1]), y: Number(t[i + 2]) });
    }

    if (c === 'L') {
      last = { x: Number(t[i + 1]), y: Number(t[i + 2]) };
    }

    if (c === 'Q') {
      last = { x: Number(t[i + 3]), y: Number(t[i + 4]) };
    }
  }

  out.push(last!);

  return out;
}

async function toScreen(page: Page, p: Point): Promise<Point> {
  return edgePath(page).evaluate((el, q) => {
    const m = (el as unknown as SVGPathElement).getScreenCTM()!;

    return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
  }, p);
}

async function onLine(page: Page, frac: number): Promise<Point> {
  return edgePath(page).evaluate((el, f) => {
    const p = el as unknown as SVGPathElement;
    const m = p.getScreenCTM()!;
    const q = p.getPointAtLength(p.getTotalLength() * f);

    return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
  }, frac);
}

async function centre(l: Locator): Promise<Point> {
  const b = (await l.boundingBox())!;

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function at(l: Locator): Promise<Point> {
  const t = (await l.getAttribute('transform')) ?? '';
  const m = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(t);

  if (!m) {
    throw new Error(`no translate in "${t}"`);
  }

  return { x: Number(m[1]), y: Number(m[2]) };
}

async function twoNodes(page: Page): Promise<void> {
  await openEmptySheet(page);
  const a = await place(page, 'service', 260, 200, 'Alpha');
  const b = await place(page, 'database', 700, 520, 'Beta');

  await connect(page, a, 'right', b, 'left');
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
}

async function selectEdge(page: Page): Promise<void> {
  const p = await onLine(page, 0.2);

  await page.mouse.click(p.x, p.y);
  await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
}

/** Середина первого (горизонтального) отрезка Z-линии, привязанная к сетке вдоль отрезка: здесь стоит заготовка. */
async function firstLegGhostSpot(page: Page): Promise<Point> {
  const c = await corners(page);

  expect(c.length, `Z-линия: 4 угла, получено ${JSON.stringify(c)}`).toBe(4);
  expect(c[0]!.y, 'первый отрезок горизонтален').toBe(c[1]!.y);

  return { x: Math.round((c[0]!.x + c[1]!.x) / 2 / GRID) * GRID, y: c[0]!.y };
}

/** Ручки после излома в точке первого отрезка: сам излом и два угла Z (форма та же, UX-02 P4); так же даёт двойной щелчок по линии на базе 0abd6bd. */
async function bendAtFirstLeg(page: Page, spot: Point): Promise<Point[]> {
  const c = await corners(page);

  return [spot, c[1]!, c[2]!];
}

async function handlePoints(page: Page): Promise<Point[]> {
  const n = await handles(page).count();
  const out: Point[] = [];

  for (let i = 0; i < n; i++) {
    out.push(await at(handles(page).nth(i)));
  }

  return out;
}

const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.use({ locale: 'en-US' });

test.describe('UX-03 заготовки изломов', () => {
  for (const target of ['лист', 'подпись', 'линия+5px'] as const) {
    test(`G1 (кр.1): двойной щелчок — ${target} — не зумит`, async ({ page }) => {
      await twoNodes(page);
      const z0 = await zoom(page);
      const v0 = await viewport(page);
      let p: Point;

      if (target === 'лист') {
        const c = (await tid(page, 'canvas').boundingBox())!;

        p = { x: c.x + c.width - 60, y: c.y + 60 };
      } else if (target === 'подпись') {
        p = await centre(labelOf(page));
      } else {
        const q = await onLine(page, 0.35);

        p = { x: q.x + 5, y: q.y };
      }

      await page.mouse.dblclick(p.x, p.y);
      await frames(page, 30);
      expect(await viewport(page), `${target}: transform листа после двойного щелчка`).toBe(v0);
      expect(await zoom(page), `${target}: zoom-level`).toBe(z0);
    });
  }

  test('G2 (кр.2): двойной щелчок по подписи — ровно один излом, форма та же', async ({ page }) => {
    await twoNodes(page);
    const d0 = await tokens(page);

    await expect(handles(page)).toHaveCount(0);
    const l = await centre(labelOf(page));

    await page.mouse.dblclick(l.x, l.y);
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
    for (const f of [0.3, 0.7]) {
      const p = await onLine(page, f);

      await page.mouse.dblclick(p.x, p.y);
    }

    await expect(handles(page)).toHaveCount(2);
    const n = await ghosts(page).count();

    expect(n, 'заготовок не меньше, чем отрезков у линии с 2 изломами (3)').toBeGreaterThanOrEqual(
      3,
    );
    const hs = [await at(handles(page).nth(0)), await at(handles(page).nth(1))];

    for (let i = 0; i < n; i++) {
      const g = await at(ghosts(page).nth(i));

      for (const h of hs) {
        expect(
          Math.hypot(g.x - h.x, g.y - h.y),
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
    const s = await toScreen(page, spot);

    await page.mouse.click(s.x, s.y);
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
    const s = await toScreen(page, spot);

    await page.mouse.dblclick(s.x, s.y);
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
    const s = await toScreen(page, spot);
    const want = await bendAtFirstLeg(page, spot);

    await page.mouse.click(s.x, s.y);
    await expect(handles(page)).toHaveCount(3);
    await pause(page, CLICK_WINDOW);
    await page.mouse.click(s.x, s.y); // теперь здесь ручка: она поверх заготовок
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
    const lb = (await labelOf(page).boundingBox())!;

    for (let i = 0; i < 3; i++) {
      const gb = (await ghosts(page).nth(i).boundingBox())!;

      expect(
        overlap(gb, lb),
        `заготовка ${i} ${JSON.stringify(gb)} vs подпись ${JSON.stringify(lb)}`,
      ).toBe(false);
    }
  });

  test('G8 (кр.8): Tab по ручкам не заходит в заготовки', async ({ page }) => {
    await twoNodes(page);

    for (const f of [0.3, 0.7]) {
      const p = await onLine(page, f);

      await page.mouse.dblclick(p.x, p.y);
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
    const p = await onLine(page, 0.35);

    await page.mouse.dblclick(p.x, p.y);
    await expect(handles(page)).toHaveCount(1);
    await expect(ghosts(page).first()).toBeVisible();
    const h = handles(page).first();
    const start = await at(h);
    const c = await centre(h);

    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 40, c.y + 24, { steps: 6 });
    await page.mouse.up();
    await expect(handles(page)).toHaveCount(1);
    expect(await at(handles(page).first()), 'ручка сдвинулась').not.toEqual(start);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    expect(await zoom(page)).toBe('100%');
  });
});

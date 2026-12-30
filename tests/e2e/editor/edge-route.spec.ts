/// <reference lib="dom" />
// SSD-363 (проверка SSD-342, UX-02): маршрут связи после изломов. Оракулы — правила P1–P4 спеки
// docs/ux-review/2026-12-12-ux-epic.md «UX-02», проверяются по DOM (d пути, прямоугольники узлов),
// а не по коду маршрутизатора.
import { promises as fs } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  asText,
  openSeeded,
  runExport,
  seedProjects,
  writtenFiles,
} from '@tests/e2e/export/support';
import {
  blank,
  connect,
  edges,
  nodeByName,
  openEmptySheet,
  place,
  replaceEmptySheet,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });
type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

function handles(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

function pathElement(page: Page, id?: string): Locator {
  return (id ? edges(page).and(page.locator(`[data-edge-id="${id}"]`)) : edges(page).first())
    .locator('.react-flow__edge-path')
    .first();
}

/**
 * `d` as painted once the editor is idle: a bent line is looked for in a render that follows the
 * one that moved its handle or node (SSD-342), so it is read after two frames, never mid-way.
 */
async function pathDataOf(page: Page, id?: string) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

  return (await pathElement(page, id).getAttribute('d')) ?? '';
}

/** Handles that are on screen: an element in the DOM that the user cannot see is not a handle. */
function shownHandles(page: Page): Locator {
  return handles(page).filter({ visible: true });
}

/** Углы ломаной из d (M/L/Q, абсолютные): точки M и L и вершины Q; точки посреди прямой убраны. */
function parseCorners(pathData: string): Point[] {
  const tokens = pathData.match(/[MLQ]|-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? [];
  const raw: Point[] = [];
  let i = 0;

  while (i < tokens.length) {
    const command = tokens[i++]!;

    if (command !== 'M' && command !== 'L' && command !== 'Q') {
      throw new Error(`d: ${pathData}`);
    }

    raw.push({ x: +tokens[i]!, y: +tokens[i + 1]! });
    i += command === 'Q' ? 4 : 2;
  }

  const out: Point[] = [];

  for (const point of raw) {
    const previous = out[out.length - 1];

    if (previous && previous.x === point.x && previous.y === point.y) {
      continue;
    }

    out.push(point);
  }

  const result: Point[] = [];

  for (let index = 0; index < out.length; index++) {
    const previousPoint = result[result.length - 1],
      point = out[index]!,
      nextPoint = out[index + 1];
    const straight =
      previousPoint &&
      nextPoint &&
      ((previousPoint.x === point.x &&
        point.x === nextPoint.x &&
        (point.y - previousPoint.y) * (nextPoint.y - point.y) > 0) ||
        (previousPoint.y === point.y &&
          point.y === nextPoint.y &&
          (point.x - previousPoint.x) * (nextPoint.x - point.x) > 0));

    if (!straight) {
      result.push(point);
    }
  }

  return result;
}

function signsOf(left: Point, right: Point): [number, number] {
  return [Math.sign(right.x - left.x), Math.sign(right.y - left.y)];
}

/** P3: ни разворота на 180°, ни двух отрезков на одной прямой с общим участком. Возвращает нарушения. */
function p3(points: Point[]): string[] {
  const diagonals: string[] = [];

  for (let i = 1; i < points.length; i++) {
    if (points[i]!.x !== points[i - 1]!.x && points[i]!.y !== points[i - 1]!.y) {
      diagonals.push(`diag ${i}`);
    }
  }

  for (let i = 2; i < points.length; i++) {
    const first = signsOf(points[i - 2]!, points[i - 1]!),
      second = signsOf(points[i - 1]!, points[i]!);

    if (first[0] === -second[0] && first[1] === -second[1]) {
      diagonals.push(`u-turn at ${JSON.stringify(points[i - 1])}`);
    }
  }

  for (let i = 1; i < points.length; i++) {
    for (let index = i + 1; index < points.length; index++) {
      const [firstPoint, secondPoint, thirdPoint, fourthPoint] = [
        points[i - 1]!,
        points[i]!,
        points[index - 1]!,
        points[index]!,
      ];
      const overlaps = (a1: number, a2: number, b1: number, b2: number) =>
        Math.min(Math.max(a1, a2), Math.max(b1, b2)) > Math.max(Math.min(a1, a2), Math.min(b1, b2));

      if (
        firstPoint.y === secondPoint.y &&
        thirdPoint.y === fourthPoint.y &&
        firstPoint.y === thirdPoint.y &&
        overlaps(firstPoint.x, secondPoint.x, thirdPoint.x, fourthPoint.x)
      ) {
        diagonals.push(`overlap row ${firstPoint.y}`);
      }

      if (
        firstPoint.x === secondPoint.x &&
        thirdPoint.x === fourthPoint.x &&
        firstPoint.x === thirdPoint.x &&
        overlaps(firstPoint.y, secondPoint.y, thirdPoint.y, fourthPoint.y)
      ) {
        diagonals.push(`overlap col ${firstPoint.x}`);
      }
    }
  }

  return diagonals;
}

/** Точки линии на экране через каждые 2 px длины и её экранная матрица. */
async function readSamples(page: Page, id?: string): Promise<Point[]> {
  return pathElement(page, id).evaluate((element) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM()!;
    const length = path.getTotalLength();
    const out: { x: number; y: number }[] = [];

    for (let offset = 0; offset <= length; offset += 2) {
      const spot = path.getPointAtLength(offset);

      out.push({
        x: spot.x * matrix.a + spot.y * matrix.c + matrix.e,
        y: spot.x * matrix.b + spot.y * matrix.d + matrix.f,
      });
    }

    const point = path.getPointAtLength(length);

    out.push({
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    });

    return out;
  });
}

async function toScreen(page: Page, point: Point): Promise<Point> {
  return pathElement(page).evaluate((element, spot) => {
    const matrix = (element as unknown as SVGPathElement).getScreenCTM()!;

    return {
      x: spot.x * matrix.a + spot.y * matrix.c + matrix.e,
      y: spot.x * matrix.b + spot.y * matrix.d + matrix.f,
    };
  }, point);
}

function strictlyIn(point: Point, box: Box, margin = 2) {
  return (
    point.x > box.x + margin &&
    point.x < box.x + box.width - margin &&
    point.y > box.y + margin &&
    point.y < box.y + box.height - margin
  );
}

/** P2 по экрану: ни одна точка линии не лежит внутри прямоугольника узла. */
async function p2(page: Page, boxes: Box[], id?: string): Promise<number> {
  const samples = await readSamples(page, id);

  return samples.filter((point) => boxes.some((box) => strictlyIn(point, box))).length;
}

/** P1 на входе: последние 10 px линии лежат вне узла и идут к его стороне снаружи. */
async function entersFromOutside(page: Page, box: Box, id?: string): Promise<string> {
  const samples = await readSamples(page, id);
  const end = samples[samples.length - 1]!;
  const before = samples[samples.length - 6]!; // ~10 px до конца
  const inside = strictlyIn(before, box, 0);
  const dx = end.x - before.x,
    dy = end.y - before.y;
  // направление внутрь: к центру узла
  const centerX = box.x + box.width / 2,
    centerY = box.y + box.height / 2;
  const towards = dx * (centerX - end.x) + dy * (centerY - end.y) > 0;

  if (inside) {
    return 'inside';
  }

  if (towards) {
    return 'ok';
  }

  return `away (d=${dx.toFixed(1)},${dy.toFixed(1)})`;
}

async function dragHandle(page: Page, to: Point): Promise<void> {
  const box = (await handles(page).first().boundingBox())!;

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

async function lineAt(page: Page, share: number): Promise<Point> {
  return pathElement(page).evaluate((element, fraction) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM()!;
    const point = path.getPointAtLength(path.getTotalLength() * fraction);

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, share);
}

async function openWith(
  page: Page,
  layout: { nodeA: Point; nodeB: Point },
  list: { id: string; from: string; to: string; waypoints: Point[] }[],
) {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  const schema = {
    formatVersion: 1,
    id: 'X',
    kind: 'architecture',
    name: 'D',
    nodes: [
      { id: 'n_a', type: 'service', name: 'Alpha' },
      { id: 'n_b', type: 'database', name: 'Beta' },
    ],
    edges: list.map((entry) => ({
      id: entry.id,
      type: 'http',
      from: { node: entry.from },
      to: { node: entry.to },
    })),
    layout: {
      nodes: { n_a: layout.nodeA, n_b: layout.nodeB },
      edges: Object.fromEntries(list.map((entry) => [entry.id, { waypoints: entry.waypoints }])),
    },
  };

  await replaceEmptySheet(page, JSON.stringify(schema));
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(edges(page)).toHaveCount(list.length);
}

async function nodeBox(page: Page, name: string): Promise<Box> {
  return (await nodeByName(page, name).boundingBox())!;
}

test.describe('UX-02: маршрут связи после изломов', () => {
  test('R1 B-02 (+): излом над целью справа — линия входит в левую сторону снаружи, не сквозь узлы', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'service', name: 'Src', x: 260, y: 200 });
    const second = await place(page, { type: 'database', name: 'Tgt', x: 700, y: 520 });

    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await blank(page);
    const at = await lineAt(page, 0.35);

    await page.mouse.dblclick(at.x, at.y);
    await expect(handles(page)).toHaveCount(1);
    const targetBox = await nodeBox(page, 'Tgt');

    await dragHandle(page, { x: targetBox.x + targetBox.width + 60, y: targetBox.y - 80 });
    await blank(page);
    const pathData = await pathDataOf(page);
    const sourceBox = await nodeBox(page, 'Src');

    expect(await entersFromOutside(page, targetBox), `вход в Service, d=${pathData}`).toBe('ok');
    expect(await p2(page, [sourceBox, targetBox]), `точек линии внутри узлов, d=${pathData}`).toBe(
      0,
    );
    expect(p3(parseCorners(pathData)), `P3, d=${pathData}`).toEqual([]);
    await expect(edges(page).first().locator('.react-flow__edge-path').first()).toHaveAttribute(
      'marker-end',
      /url/,
    );
  });

  test('R2 B-03 (+): излом на 200 px вбок от вертикали — обход без тупика, вход сверху снаружи', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'service', name: 'Tgt', x: 400, y: 150 });
    const second = await place(page, { type: 'database', name: 'Database', x: 400, y: 480 });

    await connect(page, { node: first, side: 'bottom' }, { node: second, side: 'top' });
    await blank(page);
    const at = await lineAt(page, 0.3);

    await page.mouse.dblclick(at.x, at.y);
    await expect(handles(page)).toHaveCount(1);
    const handleBox = (await handles(page).first().boundingBox())!;

    await dragHandle(page, {
      x: handleBox.x + handleBox.width / 2 + 200,
      y: handleBox.y + handleBox.height / 2,
    });
    await blank(page);
    const pathData = await pathDataOf(page);
    const corners = parseCorners(pathData);

    expect(p3(corners), `P3, d=${pathData}`).toEqual([]);
    const databaseBox = await nodeBox(page, 'Database');

    expect(await entersFromOutside(page, databaseBox), `d=${pathData}`).toBe('ok');
    expect(await p2(page, [await nodeBox(page, 'Tgt'), databaseBox]), `d=${pathData}`).toBe(0);
    // линия ушла вбок (обход), а не осталась прямой: есть точка правее обоих узлов
    const samples = await readSamples(page);

    expect(Math.max(...samples.map((point) => point.x))).toBeGreaterThan(
      databaseBox.x + databaseBox.width,
    );
  });

  test('R3 (−) двойной щелчок по каждому отрезку обхода, включая короткие у узла, форму не меняет', async ({
    page,
  }) => {
    await openWith(page, { nodeA: { x: 100, y: 200 }, nodeB: { x: 100, y: 500 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', waypoints: [{ x: 492, y: 400 }] },
    ]);
    const first = await pathDataOf(page);
    const legs = parseCorners(first);
    const log: string[] = [];
    let added = 1; // the edge has one bend already; its handle shows once the edge is selected

    for (let i = 1; i < legs.length; i++) {
      const [start, end] = [legs[i - 1]!, legs[i]!];
      let done = false;

      for (const fraction of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        const point = await toScreen(page, {
          x: start.x + (end.x - start.x) * fraction,
          y: start.y + (end.y - start.y) * fraction,
        });
        const onEdge = await page.evaluate(({ x, y }) => {
          const element = document.elementFromPoint(x, y);

          return (
            !!element?.closest('[data-testid=canvas-edge]') &&
            !element?.closest('[data-testid=canvas-waypoint]')
          );
        }, point);

        if (!onEdge) {
          continue;
        }

        const n0 = await shownHandles(page).count();

        expect(n0, 'every handle in the DOM is on screen').toBe(await handles(page).count());
        await page.mouse.dblclick(point.x, point.y);
        added++;
        // SSD-342 lead decision on F3: extra bends at corners are allowed, the shape must stay
        await expect
          .poll(() => shownHandles(page).count(), `ручек после щелчка по отрезку ${i}`)
          .toBeGreaterThan(n0);
        const now = await pathDataOf(page);

        log.push(
          `leg ${i} ${JSON.stringify(start)}→${JSON.stringify(end)} f=${fraction} same=${now === first}`,
        );
        expect(now, `отрезок ${i} (${JSON.stringify(start)}→${JSON.stringify(end)})`).toBe(first);
        done = true;
        break;
      }

      if (!done) {
        log.push(`leg ${i} ${JSON.stringify(start)}→${JSON.stringify(end)}: NOT CLICKABLE`);
      }
    }

    console.log('ANN', 'legs', log.join(' | '));
    expect(added - 1, log.join(' | ')).toBe(legs.length - 1);
  });

  test('R4 (−) излом перетащен внутрь узла-цели: линия остаётся ортогональной и входит снаружи', async ({
    page,
  }) => {
    await openWith(page, { nodeA: { x: 100, y: 200 }, nodeB: { x: 600, y: 200 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', waypoints: [{ x: 360, y: 96 }] },
    ]);
    const bounds = await nodeBox(page, 'Beta');

    await blank(page);
    const mid = await lineAt(page, 0.1);

    await page.mouse.click(mid.x, mid.y);
    await expect(handles(page)).toHaveCount(1);
    await dragHandle(page, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
    await blank(page);
    const pathData = await pathDataOf(page);

    expect(pathData).not.toContain('NaN');
    expect(parseCorners(pathData).length).toBeGreaterThan(1);
    const diagonals = p3(parseCorners(pathData)).filter((name) => name.startsWith('diag'));

    expect(diagonals, pathData).toEqual([]);
    const inside = await p2(page, [await nodeBox(page, 'Alpha'), bounds]);

    console.log(
      'ANN',
      'bend-in-node',
      `entry=${await entersFromOutside(page, bounds)} insidePts=${inside} d=${pathData}`,
    );
    expect(await entersFromOutside(page, bounds), pathData).toBe('ok');
  });

  test('R5 (+) два излома в 12 px от цели: P1–P3 держатся', async ({ page }) => {
    await openWith(page, { nodeA: { x: 100, y: 200 }, nodeB: { x: 600, y: 200 } }, [
      {
        id: 'e_1',
        from: 'n_a',
        to: 'n_b',
        waypoints: [
          { x: 588, y: 144 },
          { x: 588, y: 300 },
        ],
      },
    ]);
    const pathData = await pathDataOf(page);
    const bounds = await nodeBox(page, 'Beta');

    expect(p3(parseCorners(pathData)), pathData).toEqual([]);
    expect(await p2(page, [await nodeBox(page, 'Alpha'), bounds]), pathData).toBe(0);
    expect(await entersFromOutside(page, bounds), pathData).toBe('ok');
    const corners = parseCorners(pathData);
    const onLine = (point: Point) =>
      corners.some(
        (spot, i) =>
          i > 0 &&
          ((spot.x === point.x &&
            corners[i - 1]!.x === point.x &&
            (point.y - spot.y) * (point.y - corners[i - 1]!.y) <= 0) ||
            (spot.y === point.y &&
              corners[i - 1]!.y === point.y &&
              (point.x - spot.x) * (point.x - corners[i - 1]!.x) <= 0)),
      );

    expect(onLine({ x: 588, y: 144 }) && onLine({ x: 588, y: 300 }), `P4 d=${pathData}`).toBe(true);
  });

  test('R6 (+) встречные связи с изломами: обе входят снаружи, не сквозь узлы', async ({
    page,
  }) => {
    await openWith(page, { nodeA: { x: 100, y: 200 }, nodeB: { x: 600, y: 380 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', waypoints: [{ x: 900, y: 120 }] },
      { id: 'e_2', from: 'n_b', to: 'n_a', waypoints: [{ x: -96, y: 480 }] },
    ]);
    const firstBox = await nodeBox(page, 'Alpha'),
      bounds = await nodeBox(page, 'Beta');

    for (const [id, target] of [
      ['e_1', bounds],
      ['e_2', firstBox],
    ] as const) {
      const pathData = await pathDataOf(page, id);

      expect(p3(parseCorners(pathData)), `${id} d=${pathData}`).toEqual([]);
      expect(await p2(page, [firstBox, bounds], id), `${id} d=${pathData}`).toBe(0);
      expect(await entersFromOutside(page, target, id), `${id} d=${pathData}`).toBe('ok');
    }
  });
});

test.describe('UX-02: экспорт', () => {
  test.use({ locale: 'ru-RU' });
  test('R7 экспорт: SVG содержит тот же путь, что редактор; PNG сохраняется для осмотра; обход за изломом не обрезан', async ({
    page,
  }) => {
    const schema = {
      formatVersion: 1,
      id: 'sch_route001',
      kind: 'architecture',
      name: 'Route',
      nodes: [
        { id: 'n_a', type: 'service', name: 'Alpha' },
        { id: 'n_b', type: 'database', name: 'Beta' },
      ],
      edges: [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }],
      layout: {
        nodes: { n_a: { x: 0, y: 0 }, n_b: { x: 480, y: 0 } },
        edges: { e_1: { waypoints: [{ x: -100, y: 32 }] } },
      },
    };

    await seedProjects(page, [
      {
        folder: 'route',
        id: 'prj_route001',
        name: 'RouteP',
        schemas: [
          {
            id: 'sch_route001',
            file: 'schemas/route.json',
            name: 'Route',
            text: JSON.stringify(schema),
          },
        ],
      },
    ]);
    await openSeeded(page, 'RouteP', 'Route');
    await expect(edges(page)).toHaveCount(1);
    const editorPathData = await pathDataOf(page);
    const ys = parseCorners(editorPathData).map((point) => point.y);

    // обход уходит за пределы изломов и узлов (иначе случай не проверяет рамку)
    expect(Math.min(...ys) < 0 || Math.max(...ys) > 64, editorPathData).toBe(true);
    await runExport(page, 'Текущая схема', 'svg');
    const svg = await writtenFiles(page, '.svg');

    expect(svg.length).toBeGreaterThan(0);
    const text = asText(svg[svg.length - 1]!);

    await fs.writeFile(test.info().outputPath('route.svg'), text);
    expect(text, 'SVG содержит путь редактора').toContain(`d="${editorPathData}"`);
    await runExport(page, 'Текущая схема', 'png');
    const png = await writtenFiles(page, '.png');

    expect(png.length).toBeGreaterThan(0);
    await fs.writeFile(
      test.info().outputPath('route.png'),
      Uint8Array.from(png[png.length - 1]!.bytes),
    );
    console.log('ANN', 'editor-d', editorPathData);
  });
});

// SSD-363 r4, решение владельца 2026-12-12: пока тянут ручку излома или узел, изогнутая линия рисуется
// старым способом (без поиска обхода); поиск — один раз при отпускании. Оракул без кода маршрутизатора:
// излом стоит над целью, старый способ идёт от него вниз сквозь цель к её левой стороне (точки внутри
// узла есть), найденная линия входит в цель снаружи (P2: точек внутри нет).
test.describe('UX-02: линия при перетаскивании', () => {
  const OVER_TARGET = [{ id: 'e_1', from: 'n_a', to: 'n_b', waypoints: [{ x: 880, y: 140 }] }];
  const NODE_A_AND_NODE_B = { nodeA: { x: 100, y: 200 }, nodeB: { x: 800, y: 200 } };

  test('D1 (+) ручка: при нажатии без хода линия прежняя, на ходах — старым способом, после отпускания — в обход; одна отмена', async ({
    page,
  }) => {
    await openWith(page, NODE_A_AND_NODE_B, OVER_TARGET);
    const bounds = await nodeBox(page, 'Beta');
    const d0 = await pathDataOf(page);

    expect(await p2(page, [bounds]), 'открытый лист: в обход цели').toBe(0);
    const near = await lineAt(page, 0.04);

    await page.mouse.click(near.x, near.y);
    await expect(handles(page)).toHaveCount(1);
    const box = (await handles(page).first().boundingBox())!;
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();
    expect(await pathDataOf(page), 'нажатие без хода линию не меняет').toBe(d0);

    for (let step = 1; step <= 3; step++) {
      await page.mouse.move(centre.x + 3 * step, centre.y + 4 * step);
      await pathDataOf(page);
      expect(await p2(page, [bounds]), `ход ${step}: старым способом, сквозь цель`).toBeGreaterThan(
        0,
      );
    }

    await page.mouse.up();
    const up = await pathDataOf(page);

    expect(await p2(page, [bounds]), 'после отпускания: в обход цели').toBe(0);
    await byTestId(page, 'btn-undo').click();
    expect(await pathDataOf(page), 'одна отмена возвращает линию').toBe(d0);
    await expect(byTestId(page, 'btn-undo'), 'перетаскивание — один шаг истории').toBeDisabled();
    await byTestId(page, 'btn-redo').click();
    expect(await pathDataOf(page)).toBe(up);
  });

  test('D2 (+) узел-источник: на ходах старым способом, после отпускания — в обход; Esc посреди хода ручки — в обход', async ({
    page,
  }) => {
    await openWith(page, NODE_A_AND_NODE_B, OVER_TARGET);
    const bounds = await nodeBox(page, 'Beta');
    const first = await nodeBox(page, 'Alpha');
    const centre = { x: first.x + first.width / 2, y: first.y + first.height / 2 };

    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();

    for (let step = 1; step <= 4; step++) {
      await page.mouse.move(centre.x - 4 * step, centre.y + 3 * step);
      await pathDataOf(page);

      // первый ход только начинает перетаскивание в React Flow
      if (step > 1) {
        expect(await p2(page, [bounds]), `ход ${step}: старым способом`).toBeGreaterThan(0);
      }
    }

    await page.mouse.up();
    await pathDataOf(page);
    expect(await p2(page, [bounds]), 'после отпускания узла: в обход цели').toBe(0);

    const near = await lineAt(page, 0.04);

    await page.mouse.click(near.x, near.y);
    await expect(handles(page)).toHaveCount(1);
    const box = (await handles(page).first().boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 6, box.y + box.height / 2 + 8, { steps: 2 });
    await pathDataOf(page);
    expect(await p2(page, [bounds]), 'ход ручки: старым способом').toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(handles(page), 'Esc снимает выделение: ручек нет').toHaveCount(0);
    await pathDataOf(page);
    expect(
      await p2(page, [bounds]),
      'после Esc посреди хода: в обход, старый способ не залип',
    ).toBe(0);
    await page.mouse.up();
  });

  test('D3 (−) стрелки двигают узел: линия в обход на каждом шаге, не старым способом', async ({
    page,
  }) => {
    await openWith(page, NODE_A_AND_NODE_B, OVER_TARGET);
    const bounds = await nodeBox(page, 'Beta');
    const d0 = await pathDataOf(page);

    await nodeByName(page, 'Alpha').click();
    const seen = new Set([d0]);

    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowLeft']) {
      await page.keyboard.press(key);
      seen.add(await pathDataOf(page));
      expect(await p2(page, [bounds]), `${key}: в обход цели`).toBe(0);
    }

    expect(seen.size, 'контроль: узел сдвинулся, линия менялась').toBeGreaterThan(1);
  });
});

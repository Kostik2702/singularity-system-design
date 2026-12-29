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
  tid,
} from './support';

test.use({ locale: 'en-US' });
type Pt = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

const handles = (page: Page): Locator => tid(page, 'canvas-waypoint');
const pathEl = (page: Page, id?: string): Locator =>
  (id ? edges(page).and(page.locator(`[data-edge-id="${id}"]`)) : edges(page).first())
    .locator('.react-flow__edge-path')
    .first();
/**
 * `d` as painted once the editor is idle: a bent line is looked for in a render that follows the
 * one that moved its handle or node (SSD-342), so it is read after two frames, never mid-way.
 */
const dOf = async (page: Page, id?: string) => {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

  return (await pathEl(page, id).getAttribute('d')) ?? '';
};

/** Handles that are on screen: an element in the DOM that the user cannot see is not a handle. */
const shownHandles = (page: Page): Locator => handles(page).filter({ visible: true });

/** Углы ломаной из d (M/L/Q, абсолютные): точки M и L и вершины Q; точки посреди прямой убраны. */
function corners(d: string): Pt[] {
  const t = d.match(/[MLQ]|-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? [];
  const raw: Pt[] = [];
  let i = 0;

  while (i < t.length) {
    const c = t[i++]!;

    if (c !== 'M' && c !== 'L' && c !== 'Q') {
      throw new Error(`d: ${d}`);
    }

    raw.push({ x: +t[i]!, y: +t[i + 1]! });
    i += c === 'Q' ? 4 : 2;
  }

  const out: Pt[] = [];

  for (const p of raw) {
    const prev = out[out.length - 1];

    if (prev && prev.x === p.x && prev.y === p.y) {
      continue;
    }

    out.push(p);
  }

  const res: Pt[] = [];

  for (let k = 0; k < out.length; k++) {
    const a = res[res.length - 1],
      p = out[k]!,
      b = out[k + 1];
    const straight =
      a &&
      b &&
      ((a.x === p.x && p.x === b.x && (p.y - a.y) * (b.y - p.y) > 0) ||
        (a.y === p.y && p.y === b.y && (p.x - a.x) * (b.x - p.x) > 0));

    if (!straight) {
      res.push(p);
    }
  }

  return res;
}

const sgn = (a: Pt, b: Pt): [number, number] => [Math.sign(b.x - a.x), Math.sign(b.y - a.y)];

/** P3: ни разворота на 180°, ни двух отрезков на одной прямой с общим участком. Возвращает нарушения. */
function p3(p: Pt[]): string[] {
  const v: string[] = [];

  for (let i = 1; i < p.length; i++) {
    if (p[i]!.x !== p[i - 1]!.x && p[i]!.y !== p[i - 1]!.y) {
      v.push(`diag ${i}`);
    }
  }

  for (let i = 2; i < p.length; i++) {
    const a = sgn(p[i - 2]!, p[i - 1]!),
      b = sgn(p[i - 1]!, p[i]!);

    if (a[0] === -b[0] && a[1] === -b[1]) {
      v.push(`u-turn at ${JSON.stringify(p[i - 1])}`);
    }
  }

  for (let i = 1; i < p.length; i++) {
    for (let j = i + 1; j < p.length; j++) {
      const [a, b, c, d] = [p[i - 1]!, p[i]!, p[j - 1]!, p[j]!];
      const ov = (a1: number, a2: number, b1: number, b2: number) =>
        Math.min(Math.max(a1, a2), Math.max(b1, b2)) > Math.max(Math.min(a1, a2), Math.min(b1, b2));

      if (a.y === b.y && c.y === d.y && a.y === c.y && ov(a.x, b.x, c.x, d.x)) {
        v.push(`overlap row ${a.y}`);
      }

      if (a.x === b.x && c.x === d.x && a.x === c.x && ov(a.y, b.y, c.y, d.y)) {
        v.push(`overlap col ${a.x}`);
      }
    }
  }

  return v;
}

/** Точки линии на экране через каждые 2 px длины и её экранная матрица. */
async function samples(page: Page, id?: string): Promise<Pt[]> {
  return pathEl(page, id).evaluate((el) => {
    const p = el as unknown as SVGPathElement;
    const m = p.getScreenCTM()!;
    const L = p.getTotalLength();
    const out: { x: number; y: number }[] = [];

    for (let s = 0; s <= L; s += 2) {
      const q = p.getPointAtLength(s);

      out.push({ x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f });
    }

    const q = p.getPointAtLength(L);

    out.push({ x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f });

    return out;
  });
}

async function toScreen(page: Page, f: Pt): Promise<Pt> {
  return pathEl(page).evaluate((el, q) => {
    const m = (el as unknown as SVGPathElement).getScreenCTM()!;

    return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
  }, f);
}

const strictlyIn = (p: Pt, b: Box, m = 2) =>
  p.x > b.x + m && p.x < b.x + b.width - m && p.y > b.y + m && p.y < b.y + b.height - m;

/** P2 по экрану: ни одна точка линии не лежит внутри прямоугольника узла. */
async function p2(page: Page, boxes: Box[], id?: string): Promise<number> {
  const s = await samples(page, id);

  return s.filter((q) => boxes.some((b) => strictlyIn(q, b))).length;
}

/** P1 на входе: последние 10 px линии лежат вне узла и идут к его стороне снаружи. */
async function entersFromOutside(page: Page, box: Box, id?: string): Promise<string> {
  const s = await samples(page, id);
  const end = s[s.length - 1]!;
  const before = s[s.length - 6]!; // ~10 px до конца
  const inside = strictlyIn(before, box, 0);
  const dx = end.x - before.x,
    dy = end.y - before.y;
  // направление внутрь: к центру узла
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  const towards = dx * (cx - end.x) + dy * (cy - end.y) > 0;

  if (inside) {
    return 'inside';
  }

  if (towards) {
    return 'ok';
  }

  return `away (d=${dx.toFixed(1)},${dy.toFixed(1)})`;
}

async function dragHandle(page: Page, to: Pt): Promise<void> {
  const b = (await handles(page).first().boundingBox())!;

  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

async function lineAt(page: Page, frac: number): Promise<Pt> {
  return pathEl(page).evaluate((el, f) => {
    const p = el as unknown as SVGPathElement;
    const m = p.getScreenCTM()!;
    const q = p.getPointAtLength(p.getTotalLength() * f);

    return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
  }, frac);
}

async function openWith(
  page: Page,
  layout: { a: Pt; b: Pt },
  list: { id: string; from: string; to: string; wps: Pt[] }[],
) {
  await openEmptySheet(page, 'Chat', '/?storage=session');
  const schema = {
    formatVersion: 1,
    id: 'X',
    kind: 'architecture',
    name: 'D',
    nodes: [
      { id: 'n_a', type: 'service', name: 'Alpha' },
      { id: 'n_b', type: 'database', name: 'Beta' },
    ],
    edges: list.map((e) => ({
      id: e.id,
      type: 'http',
      from: { node: e.from },
      to: { node: e.to },
    })),
    layout: {
      nodes: { n_a: layout.a, n_b: layout.b },
      edges: Object.fromEntries(list.map((e) => [e.id, { waypoints: e.wps }])),
    },
  };

  await replaceEmptySheet(page, JSON.stringify(schema));
  await page.reload();
  await tid(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(edges(page)).toHaveCount(list.length);
}

const nodeBox = async (page: Page, name: string): Promise<Box> =>
  (await nodeByName(page, name).boundingBox())!;

test.describe('UX-02: маршрут связи после изломов', () => {
  test('R1 B-02 (+): излом над целью справа — линия входит в левую сторону снаружи, не сквозь узлы', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const a = await place(page, 'service', 260, 200, 'Src');
    const b = await place(page, 'database', 700, 520, 'Tgt');

    await connect(page, a, 'right', b, 'left');
    await blank(page);
    const at = await lineAt(page, 0.35);

    await page.mouse.dblclick(at.x, at.y);
    await expect(handles(page)).toHaveCount(1);
    const sb = await nodeBox(page, 'Tgt');

    await dragHandle(page, { x: sb.x + sb.width + 60, y: sb.y - 80 });
    await blank(page);
    const d = await dOf(page);
    const ca = await nodeBox(page, 'Src');

    expect(await entersFromOutside(page, sb), `вход в Service, d=${d}`).toBe('ok');
    expect(await p2(page, [ca, sb]), `точек линии внутри узлов, d=${d}`).toBe(0);
    expect(p3(corners(d)), `P3, d=${d}`).toEqual([]);
    await expect(edges(page).first().locator('.react-flow__edge-path').first()).toHaveAttribute(
      'marker-end',
      /url/,
    );
  });

  test('R2 B-03 (+): излом на 200 px вбок от вертикали — обход без тупика, вход сверху снаружи', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const a = await place(page, 'service', 400, 150, 'Tgt');
    const b = await place(page, 'database', 400, 480, 'Database');

    await connect(page, a, 'bottom', b, 'top');
    await blank(page);
    const at = await lineAt(page, 0.3);

    await page.mouse.dblclick(at.x, at.y);
    await expect(handles(page)).toHaveCount(1);
    const hb = (await handles(page).first().boundingBox())!;

    await dragHandle(page, { x: hb.x + hb.width / 2 + 200, y: hb.y + hb.height / 2 });
    await blank(page);
    const d = await dOf(page);
    const c = corners(d);

    expect(p3(c), `P3, d=${d}`).toEqual([]);
    const db = await nodeBox(page, 'Database');

    expect(await entersFromOutside(page, db), `d=${d}`).toBe('ok');
    expect(await p2(page, [await nodeBox(page, 'Tgt'), db]), `d=${d}`).toBe(0);
    // линия ушла вбок (обход), а не осталась прямой: есть точка правее обоих узлов
    const s = await samples(page);

    expect(Math.max(...s.map((q) => q.x))).toBeGreaterThan(db.x + db.width);
  });

  test('R3 (−) двойной щелчок по каждому отрезку обхода, включая короткие у узла, форму не меняет', async ({
    page,
  }) => {
    await openWith(page, { a: { x: 100, y: 200 }, b: { x: 100, y: 500 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', wps: [{ x: 492, y: 400 }] },
    ]);
    const first = await dOf(page);
    const legs = corners(first);
    const log: string[] = [];
    let added = 1; // the edge has one bend already; its handle shows once the edge is selected

    for (let i = 1; i < legs.length; i++) {
      const [a, b] = [legs[i - 1]!, legs[i]!];
      let done = false;

      for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        const p = await toScreen(page, { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
        const onEdge = await page.evaluate(({ x, y }) => {
          const e = document.elementFromPoint(x, y);

          return (
            !!e?.closest('[data-testid=canvas-edge]') &&
            !e?.closest('[data-testid=canvas-waypoint]')
          );
        }, p);

        if (!onEdge) {
          continue;
        }

        const n0 = await shownHandles(page).count();

        expect(n0, 'every handle in the DOM is on screen').toBe(await handles(page).count());
        await page.mouse.dblclick(p.x, p.y);
        added++;
        // SSD-342 lead decision on F3: extra bends at corners are allowed, the shape must stay
        await expect
          .poll(() => shownHandles(page).count(), `ручек после щелчка по отрезку ${i}`)
          .toBeGreaterThan(n0);
        const now = await dOf(page);

        log.push(`leg ${i} ${JSON.stringify(a)}→${JSON.stringify(b)} f=${f} same=${now === first}`);
        expect(now, `отрезок ${i} (${JSON.stringify(a)}→${JSON.stringify(b)})`).toBe(first);
        done = true;
        break;
      }

      if (!done) {
        log.push(`leg ${i} ${JSON.stringify(a)}→${JSON.stringify(b)}: NOT CLICKABLE`);
      }
    }

    console.log('ANN', 'legs', log.join(' | '));
    expect(added - 1, log.join(' | ')).toBe(legs.length - 1);
  });

  test('R4 (−) излом перетащен внутрь узла-цели: линия остаётся ортогональной и входит снаружи', async ({
    page,
  }) => {
    await openWith(page, { a: { x: 100, y: 200 }, b: { x: 600, y: 200 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', wps: [{ x: 360, y: 96 }] },
    ]);
    const bb = await nodeBox(page, 'Beta');

    await blank(page);
    const mid = await lineAt(page, 0.1);

    await page.mouse.click(mid.x, mid.y);
    await expect(handles(page)).toHaveCount(1);
    await dragHandle(page, { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 });
    await blank(page);
    const d = await dOf(page);

    expect(d).not.toContain('NaN');
    expect(corners(d).length).toBeGreaterThan(1);
    const v = p3(corners(d)).filter((x) => x.startsWith('diag'));

    expect(v, d).toEqual([]);
    const inside = await p2(page, [await nodeBox(page, 'Alpha'), bb]);

    console.log(
      'ANN',
      'bend-in-node',
      `entry=${await entersFromOutside(page, bb)} insidePts=${inside} d=${d}`,
    );
    expect(await entersFromOutside(page, bb), d).toBe('ok');
  });

  test('R5 (+) два излома в 12 px от цели: P1–P3 держатся', async ({ page }) => {
    await openWith(page, { a: { x: 100, y: 200 }, b: { x: 600, y: 200 } }, [
      {
        id: 'e_1',
        from: 'n_a',
        to: 'n_b',
        wps: [
          { x: 588, y: 144 },
          { x: 588, y: 300 },
        ],
      },
    ]);
    const d = await dOf(page);
    const bb = await nodeBox(page, 'Beta');

    expect(p3(corners(d)), d).toEqual([]);
    expect(await p2(page, [await nodeBox(page, 'Alpha'), bb]), d).toBe(0);
    expect(await entersFromOutside(page, bb), d).toBe('ok');
    const c = corners(d);
    const onLine = (p: Pt) =>
      c.some(
        (q, i) =>
          i > 0 &&
          ((q.x === p.x && c[i - 1]!.x === p.x && (p.y - q.y) * (p.y - c[i - 1]!.y) <= 0) ||
            (q.y === p.y && c[i - 1]!.y === p.y && (p.x - q.x) * (p.x - c[i - 1]!.x) <= 0)),
      );

    expect(onLine({ x: 588, y: 144 }) && onLine({ x: 588, y: 300 }), `P4 d=${d}`).toBe(true);
  });

  test('R6 (+) встречные связи с изломами: обе входят снаружи, не сквозь узлы', async ({
    page,
  }) => {
    await openWith(page, { a: { x: 100, y: 200 }, b: { x: 600, y: 380 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', wps: [{ x: 900, y: 120 }] },
      { id: 'e_2', from: 'n_b', to: 'n_a', wps: [{ x: -96, y: 480 }] },
    ]);
    const ab = await nodeBox(page, 'Alpha'),
      bb = await nodeBox(page, 'Beta');

    for (const [id, tgt] of [
      ['e_1', bb],
      ['e_2', ab],
    ] as const) {
      const d = await dOf(page, id);

      expect(p3(corners(d)), `${id} d=${d}`).toEqual([]);
      expect(await p2(page, [ab, bb], id), `${id} d=${d}`).toBe(0);
      expect(await entersFromOutside(page, tgt, id), `${id} d=${d}`).toBe('ok');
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
    const editorD = await dOf(page);
    const ys = corners(editorD).map((p) => p.y);

    // обход уходит за пределы изломов и узлов (иначе случай не проверяет рамку)
    expect(Math.min(...ys) < 0 || Math.max(...ys) > 64, editorD).toBe(true);
    await runExport(page, 'Текущая схема', 'svg');
    const svg = await writtenFiles(page, '.svg');

    expect(svg.length).toBeGreaterThan(0);
    const text = asText(svg[svg.length - 1]!);

    await fs.writeFile(test.info().outputPath('route.svg'), text);
    expect(text, 'SVG содержит путь редактора').toContain(`d="${editorD}"`);
    await runExport(page, 'Текущая схема', 'png');
    const png = await writtenFiles(page, '.png');

    expect(png.length).toBeGreaterThan(0);
    await fs.writeFile(
      test.info().outputPath('route.png'),
      Uint8Array.from(png[png.length - 1]!.bytes),
    );
    console.log('ANN', 'editor-d', editorD);
  });
});

// SSD-363 r4, решение владельца 2026-12-12: пока тянут ручку излома или узел, изогнутая линия рисуется
// старым способом (без поиска обхода); поиск — один раз при отпускании. Оракул без кода маршрутизатора:
// излом стоит над целью, старый способ идёт от него вниз сквозь цель к её левой стороне (точки внутри
// узла есть), найденная линия входит в цель снаружи (P2: точек внутри нет).
test.describe('UX-02: линия при перетаскивании', () => {
  const OVER_TARGET = [{ id: 'e_1', from: 'n_a', to: 'n_b', wps: [{ x: 880, y: 140 }] }];
  const AB = { a: { x: 100, y: 200 }, b: { x: 800, y: 200 } };

  test('D1 (+) ручка: при нажатии без хода линия прежняя, на ходах — старым способом, после отпускания — в обход; одна отмена', async ({
    page,
  }) => {
    await openWith(page, AB, OVER_TARGET);
    const bb = await nodeBox(page, 'Beta');
    const d0 = await dOf(page);

    expect(await p2(page, [bb]), 'открытый лист: в обход цели').toBe(0);
    const near = await lineAt(page, 0.04);

    await page.mouse.click(near.x, near.y);
    await expect(handles(page)).toHaveCount(1);
    const h = (await handles(page).first().boundingBox())!;
    const c = { x: h.x + h.width / 2, y: h.y + h.height / 2 };

    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    expect(await dOf(page), 'нажатие без хода линию не меняет').toBe(d0);

    for (let k = 1; k <= 3; k++) {
      await page.mouse.move(c.x + 3 * k, c.y + 4 * k);
      await dOf(page);
      expect(await p2(page, [bb]), `ход ${k}: старым способом, сквозь цель`).toBeGreaterThan(0);
    }

    await page.mouse.up();
    const up = await dOf(page);

    expect(await p2(page, [bb]), 'после отпускания: в обход цели').toBe(0);
    await tid(page, 'btn-undo').click();
    expect(await dOf(page), 'одна отмена возвращает линию').toBe(d0);
    await expect(tid(page, 'btn-undo'), 'перетаскивание — один шаг истории').toBeDisabled();
    await tid(page, 'btn-redo').click();
    expect(await dOf(page)).toBe(up);
  });

  test('D2 (+) узел-источник: на ходах старым способом, после отпускания — в обход; Esc посреди хода ручки — в обход', async ({
    page,
  }) => {
    await openWith(page, AB, OVER_TARGET);
    const bb = await nodeBox(page, 'Beta');
    const a = await nodeBox(page, 'Alpha');
    const c = { x: a.x + a.width / 2, y: a.y + a.height / 2 };

    await page.mouse.move(c.x, c.y);
    await page.mouse.down();

    for (let k = 1; k <= 4; k++) {
      await page.mouse.move(c.x - 4 * k, c.y + 3 * k);
      await dOf(page);

      // первый ход только начинает перетаскивание в React Flow
      if (k > 1) {
        expect(await p2(page, [bb]), `ход ${k}: старым способом`).toBeGreaterThan(0);
      }
    }

    await page.mouse.up();
    await dOf(page);
    expect(await p2(page, [bb]), 'после отпускания узла: в обход цели').toBe(0);

    const near = await lineAt(page, 0.04);

    await page.mouse.click(near.x, near.y);
    await expect(handles(page)).toHaveCount(1);
    const h = (await handles(page).first().boundingBox())!;

    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + 6, h.y + h.height / 2 + 8, { steps: 2 });
    await dOf(page);
    expect(await p2(page, [bb]), 'ход ручки: старым способом').toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(handles(page), 'Esc снимает выделение: ручек нет').toHaveCount(0);
    await dOf(page);
    expect(await p2(page, [bb]), 'после Esc посреди хода: в обход, старый способ не залип').toBe(0);
    await page.mouse.up();
  });

  test('D3 (−) стрелки двигают узел: линия в обход на каждом шаге, не старым способом', async ({
    page,
  }) => {
    await openWith(page, AB, OVER_TARGET);
    const bb = await nodeBox(page, 'Beta');
    const d0 = await dOf(page);

    await nodeByName(page, 'Alpha').click();
    const seen = new Set([d0]);

    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowLeft']) {
      await page.keyboard.press(key);
      seen.add(await dOf(page));
      expect(await p2(page, [bb]), `${key}: в обход цели`).toBe(0);
    }

    expect(seen.size, 'контроль: узел сдвинулся, линия менялась').toBeGreaterThan(1);
  });
});

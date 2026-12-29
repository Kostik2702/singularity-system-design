// SSD-99, SSD-123: подпись связи лежит в слое подписей выше всех линий (src/canvas/edge-label.tsx),
// а не внутри элемента связи. Кейсы E25, E26 в tests/e2e/editor/TEST-CASES.md (предложены, SSD-123).
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  EDGE_LABEL,
  blank,
  connect,
  edgeLabel,
  edges,
  openEmptySheet,
  place,
  selectNode,
  snapshot,
  tid,
} from './support';

test.use({ locale: 'en-US' });

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };

async function rect(l: Locator): Promise<Rect> {
  const b = await l.boundingBox();

  if (!b) {
    throw new Error('no bounding box');
  }

  return b;
}

const inside = (r: Rect, p: Point): boolean =>
  p.x > r.x && p.x < r.x + r.width && p.y > r.y && p.y < r.y + r.height;

const centre = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

const edgeEl = (page: Page, id: string): Locator =>
  page.locator(`[data-testid=canvas-edge][data-edge-id="${id}"]`);

/** Точки линии связи на экране: `count` точек с равным шагом по длине пути. */
async function pathPoints(page: Page, id: string, count: number): Promise<Point[]> {
  return edgeEl(page, id)
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((el, n) => {
      const p = el as unknown as SVGPathElement;
      const m = p.getScreenCTM()!;
      const total = p.getTotalLength();

      return Array.from({ length: n }, (_, i) => {
        const pt = p.getPointAtLength((total * (i + 0.5)) / n);

        return { x: pt.x * m.a + pt.y * m.c + m.e, y: pt.x * m.b + pt.y * m.d + m.f };
      });
    }, count);
}

/** Верхний элемент в точке экрана: id связи, если это её подпись, иначе описание элемента. */
async function topAt(page: Page, p: Point): Promise<string> {
  return page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);

    if (!el) {
      return 'nothing';
    }

    const label = el.closest('[data-testid=canvas-edge-label]') as HTMLElement | null;

    if (label) {
      return `label:${label.dataset.edgeId}`;
    }

    return `other:${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`;
  }, p);
}

/** Две связи: вертикальная линия второй идёт под подписью первой. */
async function twoCrossingEdges(page: Page) {
  await openEmptySheet(page);
  const client = await place(page, 'client', 150, 300, 'Alpha');
  const service = await place(page, 'service', 600, 300, 'Beta');
  const database = await place(page, 'database', 375, 80, 'Gamma');
  const queue = await place(page, 'queue', 375, 430, 'Delta');

  await connect(page, client, 'right', service, 'left');
  await expect(edges(page)).toHaveCount(1);
  const first = (await snapshot(page)).edges[0]!.id;

  await connect(page, database, 'bottom', queue, 'top');
  await expect(edges(page)).toHaveCount(2);
  const second = (await snapshot(page)).edges.find((e) => e.id !== first)!.id;

  await expect(edgeLabel(page, first)).toHaveText(EDGE_LABEL.generic);
  await expect(edgeLabel(page, second)).toHaveText(EDGE_LABEL.generic);
  await blank(page);

  return { first, second, database };
}

test.describe('Редактор: подписи связей в слое над линиями', () => {
  test('E25: линия другой связи не перекрывает подпись — в обычном состоянии, при выделенной связи и при выделенном узле', async ({
    page,
  }) => {
    const { first, second, database } = await twoCrossingEdges(page);
    const firstLabel = edgeLabel(page, first);

    const expectLabelOnTop = async (stage: string) => {
      const box = await rect(firstLabel);
      // условие опыта: линия второй связи проходит под подписью первой (иначе проверять нечего)
      const crossing = (await pathPoints(page, second, 400)).filter((p) => inside(box, p));

      expect(
        crossing.length,
        `${stage}: линия второй связи проходит под подписью первой`,
      ).toBeGreaterThan(3);

      for (const p of crossing) {
        expect(await topAt(page, p), `${stage}: точка линии (${p.x | 0}, ${p.y | 0})`).toBe(
          `label:${first}`,
        );
      }

      expect(await topAt(page, centre(box)), `${stage}: центр подписи`).toBe(`label:${first}`);
    };

    await expectLabelOnTop('без выделения');

    // выделенная связь: библиотека поднимает её линию над остальными
    const p = (await pathPoints(page, second, 10))[1]!;

    await page.mouse.click(p.x, p.y);
    await expect(edgeEl(page, second)).toHaveAttribute('data-selected', 'true');
    await expectLabelOnTop('вторая связь выделена');

    // выделенный узел: библиотека поднимает линии его связей
    await blank(page);
    await selectNode(page, database);
    await expect(edgeEl(page, second)).toHaveAttribute('data-selected', 'false');
    await expectLabelOnTop('узел выделен');
  });

  test('E26: щелчок по подписи выделяет её связь, в том числе там, где под ней идёт линия другой связи', async ({
    page,
  }) => {
    const { first, second } = await twoCrossingEdges(page);
    const firstBox = await rect(edgeLabel(page, first));
    const secondBox = await rect(edgeLabel(page, second));

    // подпись второй связи: выбрана только она, в панели свойств связь
    await page.mouse.click(centre(secondBox).x, centre(secondBox).y);
    await expect(edgeEl(page, second)).toHaveAttribute('data-selected', 'true');
    await expect(edgeEl(page, first)).toHaveAttribute('data-selected', 'false');
    await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await expect(tid(page, 'inspector-type')).toHaveText(EDGE_LABEL.generic);

    // подпись первой связи в точке, под которой идёт линия второй (и не лежит подпись второй)
    await blank(page);
    await expect(edgeEl(page, second)).toHaveAttribute('data-selected', 'false');
    const under = (await pathPoints(page, second, 400)).filter(
      (p) => inside(firstBox, p) && !inside(secondBox, p),
    );

    expect(under.length, 'есть точка линии второй связи под подписью первой').toBeGreaterThan(0);
    const spot = under[Math.floor(under.length / 2)]!;

    expect(await topAt(page, spot), 'в точке сверху подпись первой связи').toBe(`label:${first}`);
    await page.mouse.click(spot.x, spot.y);
    await expect(edgeEl(page, first)).toHaveAttribute('data-selected', 'true');
    await expect(edgeEl(page, second)).toHaveAttribute('data-selected', 'false');
    await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
  });

  test('E26: щелчок по подписи петли выделяет петлю', async ({ page }) => {
    await openEmptySheet(page);
    const a = await place(page, 'client', 200, 300, 'Alpha');

    await connect(page, a, 'right', a, 'top');
    await expect(edges(page)).toHaveCount(1);
    const id = (await snapshot(page)).edges[0]!.id;

    await blank(page);
    await expect(edgeEl(page, id)).toHaveAttribute('data-selected', 'false');

    const c = centre(await rect(edgeLabel(page, id)));

    await page.mouse.click(c.x, c.y);
    await expect(edgeEl(page, id)).toHaveAttribute('data-selected', 'true');
    await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await expect(tid(page, 'inspector-type')).toHaveText(EDGE_LABEL.generic);
  });
});

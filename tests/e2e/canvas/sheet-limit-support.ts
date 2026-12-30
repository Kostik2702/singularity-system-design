/// <reference lib="dom" />
// SSD-198: помощники сквозных тестов границы листа (±8000, крайнее место сетки ±7992).
import { expect, type Locator, type Page } from '@playwright/test';
import { canvasOf, byTestId } from '@tests/e2e/editor/support';
import { openSeeded, seedProjects, writtenFiles, asText } from '@tests/e2e/export/support';
import { viewOf } from '@tests/e2e/contracts/support/world';

export type Point = { x: number; y: number };
export interface SheetNode extends Point {
  id: string;
  type?: string;
}
export interface SheetEdge {
  id: string;
  from: string;
  to: string;
  name?: string;
  bends?: Point[];
}
export interface Sheet {
  nodes: SheetNode[];
  edges?: SheetEdge[];
}
type Layout = { nodes: Record<string, Point>; edges: Record<string, { waypoints: Point[] }> };

const FILE = 'schemas/limit.json';

/** Текст файла схемы; отступы нарочно не такие, как пишет приложение: перезапись видна по байтам. */
export function sheetText({ nodes, edges = [] }: Sheet): string {
  return JSON.stringify(
    {
      formatVersion: 1,
      id: 'sch_limit001',
      kind: 'architecture',
      name: 'Limit',
      nodes: nodes.map((node) => ({
        id: node.id,
        type: node.type ?? 'service',
        name: `Node ${node.id}`,
      })),
      edges: edges.map((edge) => ({
        id: edge.id,
        type: 'http',
        from: { node: edge.from },
        to: { node: edge.to },
        ...(edge.name === undefined ? {} : { name: edge.name }),
      })),
      layout: {
        nodes: Object.fromEntries(nodes.map(({ id, x, y }) => [id, { x, y }])),
        edges: Object.fromEntries(edges.map((edge) => [edge.id, { waypoints: edge.bends ?? [] }])),
      },
    },
    null,
    7,
  );
}

/** Открывает лист из файла в масштабе 100 %. */
export async function openSheet(page: Page, sheet: Sheet): Promise<void> {
  await seedProjects(page, [
    {
      folder: 'limit',
      id: 'prj_limit001',
      name: 'Limits',
      schemas: [{ id: 'sch_limit001', file: FILE, name: 'Limit', text: sheetText(sheet) }],
    },
  ]);
  await openSeeded(page, 'Limits', 'Limit');
  await expect(canvasOf(page)).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(sheet.nodes.length);
  await page.keyboard.press('ControlOrMeta+0');
  await expect(byTestId(page, 'zoom-level')).toHaveText('100%');
}

export async function fileOf(page: Page): Promise<string> {
  return asText((await writtenFiles(page, FILE))[0]!);
}

export async function save(page: Page): Promise<Layout> {
  if (await byTestId(page, 'btn-save').isEnabled()) {
    await byTestId(page, 'btn-save').click();
  }

  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');

  return (JSON.parse(await fileOf(page)) as { layout: Layout }).layout;
}

/** Точка листа -> точка экрана. */
export async function toScreen(page: Page, point: Point): Promise<Point> {
  const canvasBox = (await canvasOf(page).boundingBox())!;
  const view = await viewOf(page);

  return {
    x: canvasBox.x + view.x + point.x * view.zoom,
    y: canvasBox.y + view.y + point.y * view.zoom,
  };
}

/** Прокручивает лист мышью так, чтобы точка листа `point` стала на `at` от левого верхнего угла листа. */
export async function panTo(page: Page, point: Point, at: Point): Promise<void> {
  const canvasBox = (await canvasOf(page).boundingBox())!;

  for (let i = 0; i < 6; i++) {
    const now = await toScreen(page, point);
    const dx = canvasBox.x + at.x - now.x;
    const dy = canvasBox.y + at.y - now.y;

    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
      // d3-zoom гасит щелчок, пока не сработает его таймер после прокрутки: дать странице кадр
      await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + 12, { steps: 3 });
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0))),
      );

      return;
    }

    const from = await page.evaluate(({ x, y, width, height }) => {
      for (let pointY = y + 30; pointY < y + height - 30; pointY += 20) {
        for (let px = x + 30; px < x + width - 30; px += 20) {
          if (document.elementFromPoint(px, pointY)?.classList.contains('react-flow__pane')) {
            return { x: px, y: pointY };
          }
        }
      }

      return null;
    }, canvasBox);

    expect(from, 'на листе есть пустое место').not.toBeNull();
    await page.mouse.move(from!.x, from!.y);
    await page.mouse.down();
    await page.mouse.move(from!.x + dx, from!.y + dy, { steps: 2 });
    await page.mouse.up();
  }

  throw new Error('лист не прокрутился к нужному месту');
}

function pointOf(transform: string | null): Point {
  const match = /translate\((-?[\d.]+)(?:px)?[ ,]+(-?[\d.]+)(?:px)?\)/.exec(transform ?? '');

  if (!match) {
    throw new Error(`нет translate в «${transform}»`);
  }

  return { x: Number(match[1]), y: Number(match[2]) };
}

export function nodeElement(page: Page, id: string): Locator {
  return page.locator(`.react-flow__node[data-id="${id}"]`);
}

/** Место узла на листе: то, что нарисовано. */
export async function nodeAt(page: Page, id: string): Promise<Point> {
  return pointOf(
    await nodeElement(page, id).evaluate((element) => (element as HTMLElement).style.transform),
  );
}

export function bendElements(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

export async function bendsAt(page: Page): Promise<Point[]> {
  return (
    await bendElements(page).evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('transform') ?? ''),
    )
  ).map(pointOf);
}

export function expectNode(page: Page, id: string, at: Point, label = id) {
  return expect.poll(() => nodeAt(page, id), { message: label }).toEqual(at);
}

export function expectBends(page: Page, at: Point[], label = 'изломы') {
  return expect.poll(() => bendsAt(page), { message: label }).toEqual(at);
}

export async function centre(locator: Locator): Promise<Point> {
  const bounds = (await locator.boundingBox())!;

  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

/**
 * Нажимает на объект и начинает его тянуть. React Flow отсчитывает сдвиг узла от указателя после первого
 * движения, а не от нажатия, поэтому оно маленькое; возвращает точку, от которой считать сдвиг.
 */
export async function grab(page: Page, locator: Locator): Promise<Point> {
  const point = await centre(locator);

  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 2, point.y);

  return { x: point.x + 2, y: point.y };
}

/**
 * Ставит указатель в точку, где React Flow не прокручивает лист сам (дальше 40 px от краёв), и ждёт,
 * пока вид перестанет меняться: после этого место под указателем не зависит от скорости машины.
 */
export async function moveAndSettle(page: Page, point: Point): Promise<void> {
  const canvasBox = (await canvasOf(page).boundingBox())!;
  const edge = Math.min(
    point.x - canvasBox.x,
    point.y - canvasBox.y,
    canvasBox.x + canvasBox.width - point.x,
    canvasBox.y + canvasBox.height - point.y,
  );

  expect(edge, 'указатель вне полос прокрутки у края').toBeGreaterThan(40);
  await page.mouse.move(point.x, point.y);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<boolean>((done) => {
              const view = document.querySelector<HTMLElement>('.react-flow__viewport')!;
              const before = view.style.transform;

              requestAnimationFrame(() =>
                requestAnimationFrame(() => done(view.style.transform === before)),
              );
            }),
        ),
      { message: 'лист стоит' },
    )
    .toBe(true);
}

/** Выделяет связь щелчком по видимому месту её линии, не занятому ручкой или подписью. */
export async function pickEdge(page: Page, id: string): Promise<void> {
  const edge = page.locator(`[data-testid=canvas-edge][data-edge-id="${id}"]`);
  const at = await edge
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((element) => {
      const path = element as unknown as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const owner = element.closest('.react-flow__edge');
      const length = path.getTotalLength();

      for (let offset = 24; offset < length; offset += 12) {
        const point = path.getPointAtLength(offset);
        const spot = {
          x: point.x * matrix.a + point.y * matrix.c + matrix.e,
          y: point.x * matrix.b + point.y * matrix.d + matrix.f,
        };
        const hit = document.elementFromPoint(spot.x, spot.y);

        if (hit !== null && owner !== null && hit.closest('.react-flow__edge') === owner) {
          return spot;
        }
      }

      return null;
    });

  expect(at, 'линия связи видна на листе').not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect(edge).toHaveAttribute('data-selected', 'true');
}

export function undo(page: Page) {
  return page.keyboard.press('ControlOrMeta+z');
}

export function redo(page: Page) {
  return page.keyboard.press('ControlOrMeta+Shift+z');
}

/** Правок нет: отменять нечего, статус «Сохранено». */
export async function expectUntouched(page: Page): Promise<void> {
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
}

/** Правка сделана, и она одна: одна отмена, и отменять больше нечего. */
export async function undoOnly(page: Page): Promise<void> {
  await expect(byTestId(page, 'btn-undo')).toBeEnabled();
  await undo(page);
  await expect(byTestId(page, 'btn-undo'), 'шаг отмены был один').toBeDisabled();
}

/** Выделяет все узлы, фокус на узле `id`: стрелки двигают их вместе. */
export async function selectAll(page: Page, id: string, count: number): Promise<void> {
  await nodeElement(page, id).click();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.locator('[data-testid=canvas-node][data-selected=true]')).toHaveCount(count);
  await nodeElement(page, id).focus();
}

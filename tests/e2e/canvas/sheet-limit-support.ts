/// <reference lib="dom" />
// SSD-198: помощники сквозных тестов границы листа (±8000, крайнее место сетки ±7992).
import { expect, type Locator, type Page } from '@playwright/test';
import { canvasOf, tid } from '@tests/e2e/editor/support';
import { openSeeded, seedProjects, writtenFiles, asText } from '@tests/e2e/export/support';
import { viewOf } from '@tests/e2e/contracts/support/world';

export type Pt = { x: number; y: number };
export interface SheetNode extends Pt {
  id: string;
  type?: string;
}
export interface SheetEdge {
  id: string;
  from: string;
  to: string;
  name?: string;
  bends?: Pt[];
}
export interface Sheet {
  nodes: SheetNode[];
  edges?: SheetEdge[];
}
type Layout = { nodes: Record<string, Pt>; edges: Record<string, { waypoints: Pt[] }> };

const FILE = 'schemas/limit.json';

/** Текст файла схемы; отступы нарочно не такие, как пишет приложение: перезапись видна по байтам. */
export function sheetText({ nodes, edges = [] }: Sheet): string {
  return JSON.stringify(
    {
      formatVersion: 1,
      id: 'sch_limit001',
      kind: 'architecture',
      name: 'Limit',
      nodes: nodes.map((n) => ({ id: n.id, type: n.type ?? 'service', name: `Node ${n.id}` })),
      edges: edges.map((e) => ({
        id: e.id,
        type: 'http',
        from: { node: e.from },
        to: { node: e.to },
        ...(e.name === undefined ? {} : { name: e.name }),
      })),
      layout: {
        nodes: Object.fromEntries(nodes.map(({ id, x, y }) => [id, { x, y }])),
        edges: Object.fromEntries(edges.map((e) => [e.id, { waypoints: e.bends ?? [] }])),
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
  await expect(tid(page, 'zoom-level')).toHaveText('100%');
}

export const fileOf = async (page: Page): Promise<string> =>
  asText((await writtenFiles(page, FILE))[0]!);

export async function save(page: Page): Promise<Layout> {
  if (await tid(page, 'btn-save').isEnabled()) {
    await tid(page, 'btn-save').click();
  }

  await expect(tid(page, 'save-status')).toHaveAttribute('data-state', 'saved');

  return (JSON.parse(await fileOf(page)) as { layout: Layout }).layout;
}

/** Точка листа -> точка экрана. */
export async function toScreen(page: Page, p: Pt): Promise<Pt> {
  const c = (await canvasOf(page).boundingBox())!;
  const v = await viewOf(page);

  return { x: c.x + v.x + p.x * v.zoom, y: c.y + v.y + p.y * v.zoom };
}

/** Прокручивает лист мышью так, чтобы точка листа `p` стала на `at` от левого верхнего угла листа. */
export async function panTo(page: Page, p: Pt, at: Pt): Promise<void> {
  const c = (await canvasOf(page).boundingBox())!;

  for (let i = 0; i < 6; i++) {
    const now = await toScreen(page, p);
    const dx = c.x + at.x - now.x;
    const dy = c.y + at.y - now.y;

    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
      // d3-zoom гасит щелчок, пока не сработает его таймер после прокрутки: дать странице кадр
      await page.mouse.move(c.x + c.width / 2, c.y + 12, { steps: 3 });
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0))),
      );

      return;
    }

    const from = await page.evaluate(({ x, y, width, height }) => {
      for (let py = y + 30; py < y + height - 30; py += 20) {
        for (let px = x + 30; px < x + width - 30; px += 20) {
          if (document.elementFromPoint(px, py)?.classList.contains('react-flow__pane')) {
            return { x: px, y: py };
          }
        }
      }

      return null;
    }, c);

    expect(from, 'на листе есть пустое место').not.toBeNull();
    await page.mouse.move(from!.x, from!.y);
    await page.mouse.down();
    await page.mouse.move(from!.x + dx, from!.y + dy, { steps: 2 });
    await page.mouse.up();
  }

  throw new Error('лист не прокрутился к нужному месту');
}

const xy = (t: string | null): Pt => {
  const m = /translate\((-?[\d.]+)(?:px)?[ ,]+(-?[\d.]+)(?:px)?\)/.exec(t ?? '');

  if (!m) {
    throw new Error(`нет translate в «${t}»`);
  }

  return { x: Number(m[1]), y: Number(m[2]) };
};

export const nodeEl = (page: Page, id: string): Locator =>
  page.locator(`.react-flow__node[data-id="${id}"]`);
/** Место узла на листе: то, что нарисовано. */
export const nodeAt = async (page: Page, id: string): Promise<Pt> =>
  xy(await nodeEl(page, id).evaluate((el) => (el as HTMLElement).style.transform));
export const bendEls = (page: Page): Locator => tid(page, 'canvas-waypoint');
export const bendsAt = async (page: Page): Promise<Pt[]> =>
  (
    await bendEls(page).evaluateAll((els) => els.map((el) => el.getAttribute('transform') ?? ''))
  ).map(xy);

export const expectNode = (page: Page, id: string, at: Pt, label = id) =>
  expect.poll(() => nodeAt(page, id), { message: label }).toEqual(at);
export const expectBends = (page: Page, at: Pt[], label = 'изломы') =>
  expect.poll(() => bendsAt(page), { message: label }).toEqual(at);

export async function centre(l: Locator): Promise<Pt> {
  const b = (await l.boundingBox())!;

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/**
 * Нажимает на объект и начинает его тянуть. React Flow отсчитывает сдвиг узла от указателя после первого
 * движения, а не от нажатия, поэтому оно маленькое; возвращает точку, от которой считать сдвиг.
 */
export async function grab(page: Page, l: Locator): Promise<Pt> {
  const c = await centre(l);

  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 2, c.y);

  return { x: c.x + 2, y: c.y };
}

/**
 * Ставит указатель в точку, где React Flow не прокручивает лист сам (дальше 40 px от краёв), и ждёт,
 * пока вид перестанет меняться: после этого место под указателем не зависит от скорости машины.
 */
export async function moveAndSettle(page: Page, p: Pt): Promise<void> {
  const c = (await canvasOf(page).boundingBox())!;
  const edge = Math.min(p.x - c.x, p.y - c.y, c.x + c.width - p.x, c.y + c.height - p.y);

  expect(edge, 'указатель вне полос прокрутки у края').toBeGreaterThan(40);
  await page.mouse.move(p.x, p.y);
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
    .evaluate((el) => {
      const path = el as unknown as SVGPathElement;
      const m = path.getScreenCTM()!;
      const owner = el.closest('.react-flow__edge');
      const length = path.getTotalLength();

      for (let l = 24; l < length; l += 12) {
        const q = path.getPointAtLength(l);
        const p = { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
        const hit = document.elementFromPoint(p.x, p.y);

        if (hit !== null && owner !== null && hit.closest('.react-flow__edge') === owner) {
          return p;
        }
      }

      return null;
    });

  expect(at, 'линия связи видна на листе').not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect(edge).toHaveAttribute('data-selected', 'true');
}

export const undo = (page: Page) => page.keyboard.press('ControlOrMeta+z');
export const redo = (page: Page) => page.keyboard.press('ControlOrMeta+Shift+z');

/** Правок нет: отменять нечего, статус «Сохранено». */
export async function expectUntouched(page: Page): Promise<void> {
  await expect(tid(page, 'btn-undo')).toBeDisabled();
  await expect(tid(page, 'save-status')).toHaveAttribute('data-state', 'saved');
}

/** Правка сделана, и она одна: одна отмена, и отменять больше нечего. */
export async function undoOnly(page: Page): Promise<void> {
  await expect(tid(page, 'btn-undo')).toBeEnabled();
  await undo(page);
  await expect(tid(page, 'btn-undo'), 'шаг отмены был один').toBeDisabled();
}

/** Выделяет все узлы, фокус на узле `id`: стрелки двигают их вместе. */
export async function selectAll(page: Page, id: string, count: number): Promise<void> {
  await nodeEl(page, id).click();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.locator('[data-testid=canvas-node][data-selected=true]')).toHaveCount(count);
  await nodeEl(page, id).focus();
}

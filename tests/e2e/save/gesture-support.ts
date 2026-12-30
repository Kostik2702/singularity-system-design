/// <reference lib="dom" />
// SSD-878: общий мир и жесты create-gesture.spec.ts и rename-gesture.spec.ts. X открыта, Y вторая в списке, Z создаётся.
import { expect, type Page } from '@playwright/test';
import { blank, nodes, type NodeType } from '@tests/e2e/editor/support';
import { http, openWorld, viewOf } from '@tests/e2e/contracts/support/world';
import { expectState, nodeByName, reloadAndReopen, setAutosave, byTestId } from './support';

export const DIAGRAM_ONE = 'Diagram 1';
export const DIAGRAM_TWO = 'Diagram 2';
export const DIAGRAM_THREE = 'Diagram 3';
/** Шаг сетки листа. */
export const STEP = 12;
export const SLOW = 200;
export const SPEEDS = [
  ['быстро', 0],
  ['медленно', SLOW],
] as const;
export type Point = { x: number; y: number };
export type Sheet = {
  nodes: { id: string; type: string; name: string }[];
  edges: { from: { node: string }; to: { node: string } }[];
  layout: { nodes: Record<string, Point> };
};

export function getPaletteItem(page: Page, type: NodeType) {
  return page.locator(`[data-testid=palette-item][data-node-type=${type}]`);
}

export function field(page: Page) {
  return page.getByRole('textbox', { name: 'Diagram name' });
}

export function inspectorName(page: Page) {
  return byTestId(page, 'inspector-name');
}

export function dialogs(page: Page) {
  return page.getByRole('dialog');
}

export function column(page: Page) {
  return page.locator('aside').first();
}

export function pause(page: Page, ms: number) {
  return page.evaluate((wait) => new Promise((done) => setTimeout(done, wait)), ms);
}

export function middle(box: { x: number; y: number; width: number; height: number }): Point {
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
}

export async function centre(page: Page, of: ReturnType<typeof getPaletteItem>): Promise<Point> {
  return middle((await of.boundingBox())!);
}

/** Точка пустого места листа: далеко от штампа и от обоих узлов X. */
export async function emptySpot(page: Page): Promise<Point> {
  const box = (await byTestId(page, 'canvas').boundingBox())!;

  return { x: box.x + box.width * 0.62, y: box.y + box.height * 0.3 };
}

export async function openName(page: Page) {
  return (await page.locator('[data-testid=schema-item][data-active=true]').innerText()).trim();
}

export async function typesOn(page: Page) {
  return (
    await nodes(page).evaluateAll((all) =>
      all.map((element) => element.getAttribute('data-node-type')),
    )
  ).sort();
}

/** Что лежит на диске: название схемы -> её лист, по списку project.json. */
export async function disk(
  page: Page,
): Promise<{ names: string[]; sheets: Record<string, Sheet>; texts: Record<string, string> }> {
  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };
    const read = (end: string) => {
      const { data } = snap.nodes.find((node) => node.path.endsWith(end))!;

      return new TextDecoder().decode(
        Uint8Array.from(atob(data!), (character) => character.charCodeAt(0)),
      );
    };

    const { schemas } = JSON.parse(read('/project.json')) as {
      schemas: { name: string; file: string }[];
    };
    const texts = Object.fromEntries(
      schemas.map((schema) => [schema.name, read(`/${schema.file}`)]),
    );

    return {
      names: schemas.map((schema) => schema.name),
      texts,
      sheets: Object.fromEntries(
        Object.entries(texts).map(([name, text]) => [name, JSON.parse(text) as never]),
      ),
    };
  });
}

export async function typesIn(page: Page, name: string) {
  return (await disk(page)).sheets[name]?.nodes.map((node) => node.type).sort();
}

/**
 * Проект из `total` схем: X с узлами Alpha и Beta (`edge` - и связь между ними, `contract` - с одним контрактом),
 * остальные пустые. Открыта X, всё сохранено.
 */
export async function start(
  page: Page,
  options: {
    autosave?: boolean;
    edge?: boolean;
    contract?: boolean;
    total?: number;
    viewport?: { width: number; height: number };
  } = {},
): Promise<void> {
  const edge = { id: 'e_1', type: 'http', from: 'n_a', to: 'n_b' };

  await openWorld(
    page,
    {
      nodes: [
        { id: 'n_a', type: 'client', name: 'Alpha', x: 120, y: 120 },
        { id: 'n_b', type: 'database', name: 'Beta', x: 600, y: 420 },
      ],
      edges: options.edge || options.contract ? [edge] : [],
    } as never,
    options.viewport ? { viewport: options.viewport } : {},
  );
  // снимок хранилища правят целиком: ручка страницы пишет мимо него, и перезагрузка её записи не помнит
  await page.evaluate(
    ([total, contracts]) => {
      const key = 'ssd.web-storage.v1';
      const snap = JSON.parse(sessionStorage.getItem(key)!) as {
        nodes: { path: string; data?: string }[];
      };
      const at = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
      const manifest = JSON.parse(atob(at.data!)) as {
        schemas: { id: string; name: string; file: string }[];
      };
      const first = manifest.schemas[0]!;
      const like = snap.nodes.find((node) => node.path.endsWith(`/${first.file}`))!;
      const put = (file: string, body: unknown) => {
        const path = at.path.replace(/project\.json$/, file);

        snap.nodes = snap.nodes.filter((node) => node.path !== path);
        snap.nodes.push({ ...like, path, data: btoa(JSON.stringify(body)) });
      };

      if (contracts !== null) {
        put(first.file.replace(/\.json$/, '.contracts.json'), {
          formatVersion: 1,
          schemaId: first.id,
          edges: { e_1: [contracts] },
        });
      }

      for (let index = 2; index <= total; index++) {
        const [id, name, file] = [
          `sch_more_${index}`,
          index === 2 ? 'Diagram 2' : `Flow ${index}`,
          `schemas/more-${index}.json`,
        ];

        manifest.schemas.push({ ...first, id, name, file });
        const layout = { nodes: {}, edges: {} };

        put(file, {
          formatVersion: 1,
          id,
          kind: 'architecture',
          name,
          nodes: [],
          edges: [],
          layout,
        });
      }

      at.data = btoa(JSON.stringify(manifest));
      sessionStorage.setItem(key, JSON.stringify(snap));
    },
    [options.total ?? 2, options.contract ? http('c_1') : null] as const,
  );
  await reloadAndReopen(page);
  await expect(byTestId(page, 'schema-item')).toHaveCount(options.total ?? 2);
  await expect(nodes(page)).toHaveCount(2);
  await setAutosave(page, { isOn: options.autosave ?? true });
  await expectState(page, 'saved');
}

export async function plus(page: Page, name = DIAGRAM_THREE): Promise<void> {
  await byTestId(page, 'create-schema').click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(name);
}

/** Alpha сдвинут мышью: правка X. */
export async function shiftAlpha(page: Page): Promise<void> {
  const at = await centre(page, nodeByName(page, 'Alpha'));

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 2, at.y + 2);
  await page.mouse.move(at.x + 96, at.y + 48, { steps: 6 });
  await page.mouse.up();
}

export async function placeOf(page: Page, name: string, node: string) {
  return (await disk(page)).sheets[name]!.layout.nodes[node];
}

/** Берёт тип и ведёт его к точке; кнопка остаётся нажатой. */
export async function carry(
  page: Page,
  type: NodeType,
  { to, holdMs = 0 }: { to: Point; holdMs?: number },
): Promise<void> {
  const from = await centre(page, getPaletteItem(page, type));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
  await page.mouse.move(to.x - 6, to.y, { steps: 5 });
  const until = Date.now() + holdMs;

  for (let i = 0; Date.now() < until; i++) {
    await page.mouse.move(to.x - 6 - (i % 2), to.y);
    await pause(page, 40);
  }

  await page.mouse.move(to.x, to.y, { steps: 2 });
}

export async function drop(page: Page, type: NodeType, ms = 0): Promise<Point> {
  const to = await emptySpot(page);

  await carry(page, type, { to, holdMs: ms });
  await page.mouse.up();

  return to;
}

export async function link(page: Page, to: 'точка' | 'тело' | 'пусто', stopMs = 0): Promise<void> {
  const from = await centre(
    page,
    nodeByName(page, 'Alpha').locator('.react-flow__handle-right').first(),
  );
  const beta = nodeByName(page, 'Beta');

  const dropPoint = async () => {
    if (to === 'точка') {
      return centre(page, beta.locator('.react-flow__handle-left').first());
    }

    if (to === 'тело') {
      return centre(page, beta);
    }

    return { x: from.x + 60, y: (await centre(page, beta)).y + 90 };
  };

  const at = await dropPoint();

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + at.x) / 2, (from.y + at.y) / 2, { steps: 8 });

  if (stopMs > 0) {
    await pause(page, stopMs);
  }

  await page.mouse.move(at.x, at.y, { steps: 8 });
  await page.mouse.up();
}

export async function typeInName(page: Page, text = 'abc'): Promise<void> {
  await inspectorName(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

export async function selectAlpha(page: Page) {
  await nodeByName(page, 'Alpha').click();
  await expect(inspectorName(page)).toHaveValue('Alpha');
}

/** Создание кончилось: поля нет, открыта `name`, в списке и на диске одни и те же схемы. */
export async function ended(
  page: Page,
  name: string,
  list = [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
): Promise<void> {
  await expect.poll(() => openName(page), { timeout: 10_000 }).toBe(name);
  await expect(field(page)).toHaveCount(0);
  await expect.poll(async () => (await disk(page)).names, { timeout: 10_000 }).toEqual(list);
  await expect
    .poll(async () =>
      (await byTestId(page, 'schema-item').allInnerTexts()).map((text) => text.trim()),
    )
    .toEqual(list);
}

/** В Z на листе и, с автосохранением, на диске ровно эти типы; в X по-прежнему двое. */
export async function nodesOfSheet(
  page: Page,
  types: string[],
  name = DIAGRAM_THREE,
): Promise<void> {
  await expect.poll(() => typesOn(page)).toEqual([...types].sort());
  await expect.poll(() => typesIn(page, name), { timeout: 10_000 }).toEqual([...types].sort());
  expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
}

/** Лист принимает щелчок, «+» открывает поле. */
export async function usable(page: Page): Promise<void> {
  await expect(dialogs(page)).toHaveCount(0);
  await expect(page.locator('main [inert]')).toHaveCount(0);
  await blank(page);
  await byTestId(page, 'create-schema').click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
}

/** Центр узла не дальше шага сетки от точки экрана. */
export async function under(page: Page, type: NodeType, at: Point): Promise<void> {
  const { zoom } = await viewOf(page);
  const point = await centre(
    page,
    page.locator(`[data-testid=canvas-node][data-node-type=${type}]`),
  );

  expect(Math.abs(point.x - at.x), `x: ${point.x} и ${at.x}`).toBeLessThanOrEqual(STEP * zoom + 1);
  expect(Math.abs(point.y - at.y), `y: ${point.y} и ${at.y}`).toBeLessThanOrEqual(STEP * zoom + 1);
}

/** Кадр за кадром, пока кнопка нажата: где пункт палитры и какая схема открыта. */
export async function watchPress(
  page: Page,
  type: NodeType,
): Promise<() => Promise<{ tops: number[]; open: string[]; questions: number; frames: number }>> {
  await page.evaluate((selector) => {
    const seen = { tops: new Set<number>(), open: new Set<string>(), questions: 0, frames: 0 };
    let on = false;
    const look = () => {
      if (!on) {
        return;
      }

      seen.frames += 1;
      seen.tops.add(Math.round(document.querySelector(selector)!.getBoundingClientRect().top));
      seen.open.add(
        document
          .querySelector<HTMLElement>('[data-testid=schema-item][data-active=true]')!
          .innerText.trim(),
      );

      if (document.querySelector('[role=dialog]')) {
        seen.questions += 1;
      }

      requestAnimationFrame(look);
    };

    window.addEventListener(
      'pointerdown',
      () => {
        on = true;
        look();
      },
      {
        capture: true,
        once: true,
      },
    );

    for (const end of ['drop', 'pointerup', 'dragend']) {
      window.addEventListener(
        end,
        () => {
          look();
          on = false;
        },
        true,
      );
    }

    (window as unknown as { __SEEN__: typeof seen }).__SEEN__ = seen;
  }, `[data-testid=palette-item][data-node-type=${type}]`);

  return async () => {
    const seen = await page.evaluate(() => {
      const watch = (
        window as unknown as {
          __SEEN__: { tops: Set<number>; open: Set<string>; questions: number; frames: number };
        }
      ).__SEEN__;

      return {
        tops: [...watch.tops],
        open: [...watch.open],
        questions: watch.questions,
        frames: watch.frames,
      };
    });

    expect(seen.frames, 'кадры в самом деле сняты').toBeGreaterThan(3);

    return seen;
  };
}

/** Сколько раз с этого мига появлялось окно. */
export async function countDialogs(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __DIALOGS__: number };

    testWindow.__DIALOGS__ = 0;
    let there = false;

    new MutationObserver(() => {
      const now = document.querySelector('[role=dialog]') !== null;

      if (now && !there) {
        testWindow.__DIALOGS__ += 1;
      }

      there = now;
    }).observe(document, { childList: true, subtree: true });
  });

  return () => page.evaluate(() => (window as unknown as { __DIALOGS__: number }).__DIALOGS__);
}

/** Откажет следующая запись самого файла X; остальные записи её не снимают. */
export function refuseX(page: Page) {
  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };
    const { data } = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
    const { schemas } = JSON.parse(atob(data!)) as { schemas: { file: string }[] };

    (
      window as unknown as { __SSD_TEST__: { failNextWrite(end: string): void } }
    ).__SSD_TEST__.failNextWrite(schemas[0]!.file);
  });
}

export function answer(page: Page, what: 'save' | 'discard' | 'cancel') {
  return byTestId(page, `leave-${what}`).click();
}

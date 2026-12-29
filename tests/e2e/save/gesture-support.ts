/// <reference lib="dom" />
// SSD-878: общий мир и жесты create-gesture.spec.ts и rename-gesture.spec.ts. X открыта, Y вторая в списке, Z создаётся.
import { expect, type Page } from '@playwright/test';
import { blank, nodes, type NodeType } from '@tests/e2e/editor/support';
import { http, openWorld, viewOf } from '@tests/e2e/contracts/support/world';
import { expectState, nodeByName, reloadAndReopen, setAutosave, tid } from './support';

export const X = 'Diagram 1';
export const Y = 'Diagram 2';
export const Z = 'Diagram 3';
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

export const key = (page: Page, type: NodeType) =>
  page.locator(`[data-testid=palette-item][data-node-type=${type}]`);
export const field = (page: Page) => page.getByRole('textbox', { name: 'Diagram name' });
export const inspectorName = (page: Page) => tid(page, 'inspector-name');
export const dialogs = (page: Page) => page.getByRole('dialog');
export const column = (page: Page) => page.locator('aside').first();
export const pause = (page: Page, ms: number) =>
  page.evaluate((wait) => new Promise((done) => setTimeout(done, wait)), ms);

export const middle = (b: { x: number; y: number; width: number; height: number }): Point => ({
  x: b.x + b.width / 2,
  y: b.y + b.height / 2,
});
export const centre = async (page: Page, of: ReturnType<typeof key>): Promise<Point> =>
  middle((await of.boundingBox())!);
/** Точка пустого места листа: далеко от штампа и от обоих узлов X. */
export const emptySpot = async (page: Page): Promise<Point> => {
  const b = (await tid(page, 'canvas').boundingBox())!;

  return { x: b.x + b.width * 0.62, y: b.y + b.height * 0.3 };
};

export const openName = async (page: Page) =>
  (await page.locator('[data-testid=schema-item][data-active=true]').innerText()).trim();
export const typesOn = async (page: Page) =>
  (
    await nodes(page).evaluateAll((all) => all.map((el) => el.getAttribute('data-node-type')))
  ).sort();

/** Что лежит на диске: название схемы -> её лист, по списку project.json. */
export async function disk(
  page: Page,
): Promise<{ names: string[]; sheets: Record<string, Sheet>; texts: Record<string, string> }> {
  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };
    const read = (end: string) => {
      const { data } = snap.nodes.find((n) => n.path.endsWith(end))!;

      return new TextDecoder().decode(Uint8Array.from(atob(data!), (c) => c.charCodeAt(0)));
    };

    const { schemas } = JSON.parse(read('/project.json')) as {
      schemas: { name: string; file: string }[];
    };
    const texts = Object.fromEntries(schemas.map((s) => [s.name, read(`/${s.file}`)]));

    return {
      names: schemas.map((s) => s.name),
      texts,
      sheets: Object.fromEntries(
        Object.entries(texts).map(([name, text]) => [name, JSON.parse(text) as never]),
      ),
    };
  });
}

export const typesIn = async (page: Page, name: string) =>
  (await disk(page)).sheets[name]?.nodes.map((n) => n.type).sort();

/**
 * Проект из `total` схем: X с узлами Alpha и Beta (`edge` - и связь между ними, `contract` - с одним контрактом),
 * остальные пустые. Открыта X, всё сохранено.
 */
export async function start(
  page: Page,
  o: {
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
      edges: o.edge || o.contract ? [edge] : [],
    } as never,
    o.viewport ? { viewport: o.viewport } : {},
  );
  // снимок хранилища правят целиком: ручка страницы пишет мимо него, и перезагрузка её записи не помнит
  await page.evaluate(
    ([total, contracts]) => {
      const key = 'ssd.web-storage.v1';
      const snap = JSON.parse(sessionStorage.getItem(key)!) as {
        nodes: { path: string; data?: string }[];
      };
      const at = snap.nodes.find((n) => n.path.endsWith('/project.json'))!;
      const manifest = JSON.parse(atob(at.data!)) as {
        schemas: { id: string; name: string; file: string }[];
      };
      const first = manifest.schemas[0]!;
      const like = snap.nodes.find((n) => n.path.endsWith(`/${first.file}`))!;
      const put = (file: string, body: unknown) => {
        const path = at.path.replace(/project\.json$/, file);

        snap.nodes = snap.nodes.filter((n) => n.path !== path);
        snap.nodes.push({ ...like, path, data: btoa(JSON.stringify(body)) });
      };

      if (contracts !== null) {
        put(first.file.replace(/\.json$/, '.contracts.json'), {
          formatVersion: 1,
          schemaId: first.id,
          edges: { e_1: [contracts] },
        });
      }

      for (let n = 2; n <= total; n++) {
        const [id, name, file] = [
          `sch_more_${n}`,
          n === 2 ? 'Diagram 2' : `Flow ${n}`,
          `schemas/more-${n}.json`,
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
    [o.total ?? 2, o.contract ? http('c_1') : null] as const,
  );
  await reloadAndReopen(page);
  await expect(tid(page, 'schema-item')).toHaveCount(o.total ?? 2);
  await expect(nodes(page)).toHaveCount(2);
  await setAutosave(page, o.autosave ?? true);
  await expectState(page, 'saved');
}

export async function plus(page: Page, name = Z): Promise<void> {
  await tid(page, 'create-schema').click();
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

export const placeOf = async (page: Page, name: string, node: string) =>
  (await disk(page)).sheets[name]!.layout.nodes[node];

/** Берёт тип и ведёт его к точке; кнопка остаётся нажатой. */
export async function carry(page: Page, type: NodeType, to: Point, ms = 0): Promise<void> {
  const from = await centre(page, key(page, type));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
  await page.mouse.move(to.x - 6, to.y, { steps: 5 });
  const until = Date.now() + ms;

  for (let i = 0; Date.now() < until; i++) {
    await page.mouse.move(to.x - 6 - (i % 2), to.y);
    await pause(page, 40);
  }

  await page.mouse.move(to.x, to.y, { steps: 2 });
}

export async function drop(page: Page, type: NodeType, ms = 0): Promise<Point> {
  const to = await emptySpot(page);

  await carry(page, type, to, ms);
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

export const selectAlpha = async (page: Page) => {
  await nodeByName(page, 'Alpha').click();
  await expect(inspectorName(page)).toHaveValue('Alpha');
};

/** Создание кончилось: поля нет, открыта `name`, в списке и на диске одни и те же схемы. */
export async function ended(page: Page, name: string, list = [X, Y, Z]): Promise<void> {
  await expect.poll(() => openName(page), { timeout: 10_000 }).toBe(name);
  await expect(field(page)).toHaveCount(0);
  await expect.poll(async () => (await disk(page)).names, { timeout: 10_000 }).toEqual(list);
  await expect
    .poll(async () => (await tid(page, 'schema-item').allInnerTexts()).map((s) => s.trim()))
    .toEqual(list);
}

/** В Z на листе и, с автосохранением, на диске ровно эти типы; в X по-прежнему двое. */
export async function nodesOfZ(page: Page, types: string[], name = Z): Promise<void> {
  await expect.poll(() => typesOn(page)).toEqual([...types].sort());
  await expect.poll(() => typesIn(page, name), { timeout: 10_000 }).toEqual([...types].sort());
  expect(await typesIn(page, X)).toEqual(['client', 'database']);
}

/** Лист принимает щелчок, «+» открывает поле. */
export async function usable(page: Page): Promise<void> {
  await expect(dialogs(page)).toHaveCount(0);
  await expect(page.locator('main [inert]')).toHaveCount(0);
  await blank(page);
  await tid(page, 'create-schema').click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
}

/** Центр узла не дальше шага сетки от точки экрана. */
export async function under(page: Page, type: NodeType, at: Point): Promise<void> {
  const { zoom } = await viewOf(page);
  const c = await centre(page, page.locator(`[data-testid=canvas-node][data-node-type=${type}]`));

  expect(Math.abs(c.x - at.x), `x: ${c.x} и ${at.x}`).toBeLessThanOrEqual(STEP * zoom + 1);
  expect(Math.abs(c.y - at.y), `y: ${c.y} и ${at.y}`).toBeLessThanOrEqual(STEP * zoom + 1);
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

    window.addEventListener('pointerdown', () => ((on = true), look()), {
      capture: true,
      once: true,
    });

    for (const end of ['drop', 'pointerup', 'dragend']) {
      window.addEventListener(end, () => (look(), (on = false)), true);
    }

    (window as unknown as { __SEEN__: typeof seen }).__SEEN__ = seen;
  }, `[data-testid=palette-item][data-node-type=${type}]`);

  return async () => {
    const seen = await page.evaluate(() => {
      const s = (
        window as unknown as {
          __SEEN__: { tops: Set<number>; open: Set<string>; questions: number; frames: number };
        }
      ).__SEEN__;

      return { tops: [...s.tops], open: [...s.open], questions: s.questions, frames: s.frames };
    });

    expect(seen.frames, 'кадры в самом деле сняты').toBeGreaterThan(3);

    return seen;
  };
}

/** Сколько раз с этого мига появлялось окно. */
export async function countDialogs(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const w = window as unknown as { __DIALOGS__: number };

    w.__DIALOGS__ = 0;
    let there = false;

    new MutationObserver(() => {
      const now = document.querySelector('[role=dialog]') !== null;

      if (now && !there) {
        w.__DIALOGS__ += 1;
      }

      there = now;
    }).observe(document, { childList: true, subtree: true });
  });

  return () => page.evaluate(() => (window as unknown as { __DIALOGS__: number }).__DIALOGS__);
}

/** Откажет следующая запись самого файла X; остальные записи её не снимают. */
export const refuseX = (page: Page) =>
  page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };
    const { data } = snap.nodes.find((n) => n.path.endsWith('/project.json'))!;
    const { schemas } = JSON.parse(atob(data!)) as { schemas: { file: string }[] };

    (
      window as unknown as { __SSD_TEST__: { failNextWrite(end: string): void } }
    ).__SSD_TEST__.failNextWrite(schemas[0]!.file);
  });
export const answer = (page: Page, what: 'save' | 'discard' | 'cancel') =>
  tid(page, `leave-${what}`).click();

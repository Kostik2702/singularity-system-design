/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test';

export const NODE_TYPES = [
  'client',
  'service',
  'database',
  'cache',
  'queue',
  'gateway',
  'external',
  'note',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Названия типов в реестре (спецификация §7): английские во всех языках. */
export const NODE_LABEL: Record<NodeType, string> = {
  client: 'Client',
  service: 'Service',
  database: 'Database',
  cache: 'Cache',
  queue: 'Queue',
  gateway: 'Gateway',
  external: 'External',
  note: 'Note',
};

export const EDGE_LABEL = {
  http: 'HTTP',
  websocket: 'WebSocket',
  grpc: 'gRPC',
  async: 'Async',
  data: 'Data',
  generic: 'Generic',
} as const;
export type EdgeType = keyof typeof EDGE_LABEL;

export type Side = 'top' | 'right' | 'bottom' | 'left';

export const tid = (page: Page, id: string): Locator => page.getByTestId(id);
export const canvasOf = (page: Page): Locator => tid(page, 'canvas');
export const nodes = (page: Page): Locator => tid(page, 'canvas-node');
export const edges = (page: Page): Locator => tid(page, 'canvas-edge');
/** Подпись связи: она лежит в слое подписей над всеми линиями, а не внутри элемента связи (SSD-99). */
export const edgeLabel = (page: Page, edgeId: string): Locator =>
  page.locator(`[data-testid=canvas-edge-label][data-edge-id="${edgeId}"]`);
export const nodeByName = (page: Page, name: string): Locator =>
  nodes(page).filter({ hasText: name });

/** Проект → открыть → новая схема, всё через интерфейс. Возвращает страницу с пустым листом. */
export async function openEmptySheet(
  page: Page,
  project = 'Chat',
  url = '/',
  viewport = { width: 1440, height: 900 },
): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(url);
  await tid(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(project);
  await page.keyboard.press('Enter');
  // A-12 (SSD-348): новый проект открывается сам — сразу его редактор без схем, без щелчка по строке.
  await expect(tid(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await tid(page, 'create-first-schema').click();
  await expect(tid(page, 'title-block')).toBeVisible();
  await expect(canvasOf(page)).toBeVisible();
  await expect(tid(page, 'node-count')).toContainText('0');
}

export async function counts(page: Page): Promise<{ nodes: number; edges: number }> {
  return { nodes: await nodes(page).count(), edges: await edges(page).count() };
}

/** Бросает пункт палитры на лист в точку (x, y) относительно левого верхнего угла листа. */
export async function dropNode(page: Page, type: NodeType, x: number, y: number): Promise<Locator> {
  const before = await nodes(page).count();

  await page
    .locator(`[data-testid=palette-item][data-node-type=${type}]`)
    .dragTo(canvasOf(page), { targetPosition: { x, y } });
  await expect(nodes(page)).toHaveCount(before + 1);

  return nodes(page).last();
}

/**
 * Узлы лежат целиком в пределах листа, не перекрывают друг друга и штамп. Лист не перецентровывается,
 * узел остаётся там, куда брошен, и жесты по координатам экрана попадают только туда, где узлы разведены.
 */
export async function expectNodesApart(page: Page): Promise<void> {
  const sheet = (await canvasOf(page).boundingBox())!;
  const stamp = await tid(page, 'title-block').boundingBox();
  const items: { name: string; x: number; y: number; width: number; height: number }[] = [];

  for (const node of await nodes(page).all()) {
    const b = (await node.boundingBox())!;

    items.push({ name: ((await node.textContent()) ?? '').slice(0, 24), ...b });
  }

  const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  for (const a of items) {
    expect(a.x, `${a.name}: левый край в пределах листа`).toBeGreaterThanOrEqual(sheet.x);
    expect(a.y, `${a.name}: верхний край в пределах листа`).toBeGreaterThanOrEqual(sheet.y);
    expect(a.x + a.width, `${a.name}: правый край в пределах листа`).toBeLessThanOrEqual(
      sheet.x + sheet.width,
    );
    expect(a.y + a.height, `${a.name}: нижний край в пределах листа`).toBeLessThanOrEqual(
      sheet.y + sheet.height,
    );

    if (stamp) {
      expect(overlap(a, stamp), `${a.name} не лежит на штампе`).toBe(false);
    }
  }

  for (const [i, a] of items.entries()) {
    for (const b of items.slice(i + 1)) {
      expect(overlap(a, b), `узлы «${a.name}» и «${b.name}» не перекрываются`).toBe(false);
    }
  }
}

/** Клик по пустому месту листа (правый верхний угол) снимает выделение. */
export async function blank(page: Page): Promise<void> {
  const c = (await canvasOf(page).boundingBox())!;

  await page.mouse.click(c.x + c.width - 30, c.y + 30);
}

async function handleCentre(node: Locator, side: Side) {
  const box = await node.locator(`.react-flow__handle-${side}`).first().boundingBox();

  if (!box) {
    throw new Error(`no handle ${side}`);
  }

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Тянет связь мышью от точки соединения одного узла к точке другого. */
export async function connect(
  page: Page,
  from: Locator,
  fromSide: Side,
  to: Locator,
  toSide: Side,
): Promise<void> {
  await from.hover(); // точки соединения проявляются при наведении
  const a = await handleCentre(from, fromSide);
  const b = await handleCentre(to, toSide);

  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 10 });
  await page.mouse.up();
}

/** Выделяет узел кликом и ждёт, пока панель свойств покажет его. */
export async function selectNode(page: Page, node: Locator): Promise<void> {
  await node.click();
  await expect(node).toHaveAttribute('data-selected', 'true');
}

export async function setName(page: Page, name: string): Promise<void> {
  await tid(page, 'inspector-name').fill(name);
}

/** Меняет тип выделенного узла или связи в выпадающем списке панели свойств. */
export async function setType(page: Page, label: string): Promise<void> {
  await tid(page, 'inspector-type').click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

/** Выделяет связь через строку «связи узла» панели свойств соседнего узла. */
export async function selectEdgeVia(page: Page, node: Locator, neighbour: string): Promise<void> {
  await blank(page);
  await selectNode(page, node);
  await tid(page, 'inspector-edge-row').filter({ hasText: neighbour }).first().click();
  await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

/** Размещает узел заданного типа в точке и сразу называет его. */
export async function place(
  page: Page,
  type: NodeType,
  x: number,
  y: number,
  name: string,
): Promise<Locator> {
  const node = await dropNode(page, type, x, y);

  await selectNode(page, node);
  await setName(page, name);
  const named = nodeByName(page, name);

  await expect(named).toHaveCount(1);
  await blank(page);

  return named;
}

export type Snapshot = {
  nodes: { id: string; type: string; text: string; x: number; y: number }[];
  edges: { id: string; type: string; text: string; path: string }[];
};

/**
 * Снимок состояния листа по DOM: узлы (id, тип, подпись, положение на экране) и связи
 * (id, тип, подпись, геометрия линии — по ней видно, к каким узлам она приходит).
 * Выделение в снимок не входит: оно не часть данных.
 */
export async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const ns = [...document.querySelectorAll('[data-testid=canvas-node]')].map((el) => {
      const r = el.getBoundingClientRect();

      return {
        id: (el as HTMLElement).dataset.nodeId ?? '',
        type: (el as HTMLElement).dataset.nodeType ?? '',
        text: (el.textContent ?? '').trim(),
        x: Math.round(r.x),
        y: Math.round(r.y),
      };
    });
    // подпись связи лежит в слое подписей (SSD-99), её находят по id связи
    const labels = new Map(
      [...document.querySelectorAll('[data-testid=canvas-edge-label]')].map((el) => [
        (el as HTMLElement).dataset.edgeId ?? '',
        (el.textContent ?? '').trim(),
      ]),
    );
    const es = [...document.querySelectorAll('[data-testid=canvas-edge]')].map((el) => {
      const id = (el as HTMLElement).dataset.edgeId ?? '';

      return {
        id,
        type: (el as HTMLElement).dataset.edgeType ?? '',
        text: labels.get(id) ?? '',
        path: el.querySelector('.react-flow__edge-path')?.getAttribute('d') ?? '',
      };
    });

    ns.sort((a, b) => a.id.localeCompare(b.id));
    es.sort((a, b) => a.id.localeCompare(b.id));

    return { nodes: ns, edges: es };
  });
}

export async function numberIn(locator: Locator): Promise<number> {
  const text = (await locator.textContent()) ?? '';
  const m = /\d+/.exec(text);

  if (!m) {
    throw new Error(`no number in "${text}"`);
  }

  return Number(m[0]);
}

/** Ключ снимка хранилища веб-сборки при `?storage=session`: файлы проекта в base64 в sessionStorage. */
export const SNAPSHOT_KEY = 'ssd.web-storage.v1';

/**
 * Подменяет файл единственной пустой схемы в снимке хранилища текстом `text` (id схемы остаётся
 * прежним: на него ссылается файл проекта; имя берётся прежнее, если в тексте его нет). Вызывать на
 * странице, открытой с `?storage=session` после `openEmptySheet`, затем перезагрузить страницу.
 * Возвращает записанные данные (base64), чтобы сверить с ними файл после операции.
 */
export async function replaceEmptySheet(page: Page, text: string): Promise<string> {
  const written = await page.evaluate(
    ([key, body]) => {
      const snap = JSON.parse(window.sessionStorage.getItem(key!)!) as {
        nodes: { path: string; kind: string; data?: string }[];
      };
      const toBase64 = (t: string): string => {
        let bin = '';

        for (const b of new TextEncoder().encode(t)) {
          bin += String.fromCharCode(b);
        }

        return btoa(bin);
      };

      const done: string[] = [];

      for (const item of snap.nodes) {
        if (item.kind !== 'file' || !item.path.endsWith('.json')) {
          continue;
        }

        const parsed = JSON.parse(atob(item.data!)) as {
          id: string;
          name: string;
          nodes?: unknown[];
        };

        if (Array.isArray(parsed.nodes) && parsed.nodes.length === 0) {
          const sheet = JSON.parse(body!) as { id: string; name?: string };

          sheet.id = parsed.id;
          sheet.name ??= parsed.name;
          item.data = toBase64(JSON.stringify(sheet));
          done.push(item.data);
        }
      }

      window.sessionStorage.setItem(key!, JSON.stringify(snap));

      return done;
    },
    [SNAPSHOT_KEY, text] as const,
  );

  expect(written.length, 'в снимке одна пустая схема: её файл заменён').toBe(1);

  return written[0]!;
}

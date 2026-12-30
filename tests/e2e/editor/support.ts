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

export function byTestId(page: Page, id: string): Locator {
  return page.getByTestId(id);
}

export function canvasOf(page: Page): Locator {
  return byTestId(page, 'canvas');
}

export function nodes(page: Page): Locator {
  return byTestId(page, 'canvas-node');
}

export function edges(page: Page): Locator {
  return byTestId(page, 'canvas-edge');
}

/** Подпись связи: она лежит в слое подписей над всеми линиями, а не внутри элемента связи (SSD-99). */
export function edgeLabel(page: Page, edgeId: string): Locator {
  return page.locator(`[data-testid=canvas-edge-label][data-edge-id="${edgeId}"]`);
}

export function nodeByName(page: Page, name: string): Locator {
  return nodes(page).filter({ hasText: name });
}

interface OpenSheetOptions {
  project?: string;
  url?: string;
  viewport?: { width: number; height: number };
}

/** Проект → открыть → новая схема, всё через интерфейс. Возвращает страницу с пустым листом. */
export async function openEmptySheet(
  page: Page,
  { project = 'Chat', url = '/', viewport = { width: 1440, height: 900 } }: OpenSheetOptions = {},
): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(url);
  await byTestId(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(project);
  await page.keyboard.press('Enter');
  // A-12 (SSD-348): новый проект открывается сам — сразу его редактор без схем, без щелчка по строке.
  await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await byTestId(page, 'create-first-schema').click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(canvasOf(page)).toBeVisible();
  await expect(byTestId(page, 'node-count')).toContainText('0');
}

export async function counts(page: Page): Promise<{ nodes: number; edges: number }> {
  return { nodes: await nodes(page).count(), edges: await edges(page).count() };
}

/** Бросает пункт палитры на лист в точку (x, y) относительно левого верхнего угла листа. */
export async function dropNode(
  page: Page,
  type: NodeType,
  { x, y }: { x: number; y: number },
): Promise<Locator> {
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
  const stamp = await byTestId(page, 'title-block').boundingBox();
  const items: { name: string; x: number; y: number; width: number; height: number }[] = [];

  for (const node of await nodes(page).all()) {
    const nodeBox = (await node.boundingBox())!;

    items.push({ name: ((await node.textContent()) ?? '').slice(0, 24), ...nodeBox });
  }

  const overlap = (
    left: { x: number; y: number; width: number; height: number },
    right: typeof left,
  ) =>
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height;

  for (const item of items) {
    expect(item.x, `${item.name}: левый край в пределах листа`).toBeGreaterThanOrEqual(sheet.x);
    expect(item.y, `${item.name}: верхний край в пределах листа`).toBeGreaterThanOrEqual(sheet.y);
    expect(item.x + item.width, `${item.name}: правый край в пределах листа`).toBeLessThanOrEqual(
      sheet.x + sheet.width,
    );
    expect(item.y + item.height, `${item.name}: нижний край в пределах листа`).toBeLessThanOrEqual(
      sheet.y + sheet.height,
    );

    if (stamp) {
      expect(overlap(item, stamp), `${item.name} не лежит на штампе`).toBe(false);
    }
  }

  for (const [i, first] of items.entries()) {
    for (const item of items.slice(i + 1)) {
      expect(overlap(first, item), `узлы «${first.name}» и «${item.name}» не перекрываются`).toBe(
        false,
      );
    }
  }
}

/** Клик по пустому месту листа (правый верхний угол) снимает выделение. */
export async function blank(page: Page): Promise<void> {
  const canvasBox = (await canvasOf(page).boundingBox())!;

  await page.mouse.click(canvasBox.x + canvasBox.width - 30, canvasBox.y + 30);
}

async function handleCentre(node: Locator, side: Side) {
  const box = await node.locator(`.react-flow__handle-${side}`).first().boundingBox();

  if (!box) {
    throw new Error(`no handle ${side}`);
  }

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

interface ConnectionEnd {
  node: Locator;
  side: Side;
}

/** Тянет связь мышью от точки соединения одного узла к точке другого. */
export async function connect(page: Page, from: ConnectionEnd, to: ConnectionEnd): Promise<void> {
  await from.node.hover(); // точки соединения проявляются при наведении
  const start = await handleCentre(from.node, from.side);
  const end = await handleCentre(to.node, to.side);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}

/** Выделяет узел кликом и ждёт, пока панель свойств покажет его. */
export async function selectNode(page: Page, node: Locator): Promise<void> {
  await node.click();
  await expect(node).toHaveAttribute('data-selected', 'true');
}

export async function setName(page: Page, name: string): Promise<void> {
  await byTestId(page, 'inspector-name').fill(name);
}

/** Меняет тип выделенного узла или связи в выпадающем списке панели свойств. */
export async function setType(page: Page, label: string): Promise<void> {
  await byTestId(page, 'inspector-type').click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

/** Выделяет связь через строку «связи узла» панели свойств соседнего узла. */
export async function selectEdgeVia(page: Page, node: Locator, neighbour: string): Promise<void> {
  await blank(page);
  await selectNode(page, node);
  await byTestId(page, 'inspector-edge-row').filter({ hasText: neighbour }).first().click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

interface PlaceOptions {
  type: NodeType;
  name: string;
  x: number;
  y: number;
}

/** Размещает узел заданного типа в точке и сразу называет его. */
export async function place(page: Page, { type, name, x, y }: PlaceOptions): Promise<Locator> {
  const node = await dropNode(page, type, { x, y });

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
export async function takeSnapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const found = [...document.querySelectorAll('[data-testid=canvas-node]')].map((element) => {
      const rect = element.getBoundingClientRect();

      return {
        id: (element as HTMLElement).dataset.nodeId ?? '',
        type: (element as HTMLElement).dataset.nodeType ?? '',
        text: (element.textContent ?? '').trim(),
        x: Math.round(rect.x),
        y: Math.round(rect.y),
      };
    });
    // подпись связи лежит в слое подписей (SSD-99), её находят по id связи
    const labels = new Map(
      [...document.querySelectorAll('[data-testid=canvas-edge-label]')].map((element) => [
        (element as HTMLElement).dataset.edgeId ?? '',
        (element.textContent ?? '').trim(),
      ]),
    );
    const edgeElements = [...document.querySelectorAll('[data-testid=canvas-edge]')].map(
      (element) => {
        const id = (element as HTMLElement).dataset.edgeId ?? '';

        return {
          id,
          type: (element as HTMLElement).dataset.edgeType ?? '',
          text: labels.get(id) ?? '',
          path: element.querySelector('.react-flow__edge-path')?.getAttribute('d') ?? '',
        };
      },
    );

    found.sort((left, right) => left.id.localeCompare(right.id));
    edgeElements.sort((left, right) => left.id.localeCompare(right.id));

    return { nodes: found, edges: edgeElements };
  });
}

export async function numberIn(locator: Locator): Promise<number> {
  const text = (await locator.textContent()) ?? '';
  const match = /\d+/.exec(text);

  if (!match) {
    throw new Error(`no number in "${text}"`);
  }

  return Number(match[0]);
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
      const toBase64 = (content: string): string => {
        let bin = '';

        for (const byte of new TextEncoder().encode(content)) {
          bin += String.fromCharCode(byte);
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

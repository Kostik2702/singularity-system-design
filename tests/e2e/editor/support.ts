/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';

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

/** Type names of the registry: English in every language. */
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

export interface Box extends Point {
  width: number;
  height: number;
}

export function isOverlapping(left: Box, right: Box): boolean {
  const isSharedAcross = left.x < right.x + right.width && right.x < left.x + left.width;
  const isSharedDown = left.y < right.y + right.height && right.y < left.y + left.height;

  return isSharedAcross && isSharedDown;
}

export function shifted(point: Point, x: number, y = 0): Point {
  return { x: point.x + x, y: point.y + y };
}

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

export function bendHandles(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

export function paletteItem(page: Page, type: NodeType): Locator {
  return page.locator(`[data-testid=palette-item][data-node-type=${type}]`);
}

export function nameField(page: Page): Locator {
  return byTestId(page, 'inspector-name');
}

export function descriptionField(page: Page): Locator {
  return byTestId(page, 'inspector-description');
}

export function undoButton(page: Page): Locator {
  return byTestId(page, 'btn-undo');
}

export function redoButton(page: Page): Locator {
  return byTestId(page, 'btn-redo');
}

export function pressUndo(page: Page): Promise<void> {
  return page.keyboard.press('ControlOrMeta+z');
}

/** A link label: it lies in the label layer above all lines, not inside the element of its link. */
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

/** Project, open, new diagram, all through the interface. Leaves the page on an empty sheet. */
export async function openEmptySheet(
  page: Page,
  { project = 'Chat', url = '/', viewport = { width: 1440, height: 900 } }: OpenSheetOptions = {},
): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(url);
  await byTestId(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(project);
  await page.keyboard.press('Enter');
  // A new project opens by itself on its editor with no diagrams, with no click on its row
  await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await byTestId(page, 'create-first-schema').click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(canvasOf(page)).toBeVisible();
  await expect(byTestId(page, 'node-count')).toContainText('0');
}

export async function counts(page: Page): Promise<{ nodes: number; edges: number }> {
  return { nodes: await nodes(page).count(), edges: await edges(page).count() };
}

/** Drops a palette item on the sheet at (x, y) from the top left corner of the sheet. */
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
 * Nodes lie wholly inside the sheet, clear of each other and of the title block. The sheet does not recentre, a node
 * stays where it was dropped, so gestures by screen coordinates hit only nodes kept apart.
 */
export async function expectNodesApart(page: Page): Promise<void> {
  const sheet = (await canvasOf(page).boundingBox())!;
  const stamp = await byTestId(page, 'title-block').boundingBox();
  const items: { name: string; x: number; y: number; width: number; height: number }[] = [];

  for (const node of await nodes(page).all()) {
    const nodeBox = (await node.boundingBox())!;

    items.push({ name: ((await node.textContent()) ?? '').slice(0, 24), ...nodeBox });
  }

  for (const item of items) {
    expect(item.x, `${item.name}: left side within the sheet`).toBeGreaterThanOrEqual(sheet.x);
    expect(item.y, `${item.name}: top side within the sheet`).toBeGreaterThanOrEqual(sheet.y);
    expect(item.x + item.width, `${item.name}: right side within the sheet`).toBeLessThanOrEqual(
      sheet.x + sheet.width,
    );
    expect(item.y + item.height, `${item.name}: bottom side within the sheet`).toBeLessThanOrEqual(
      sheet.y + sheet.height,
    );

    if (stamp) {
      expect(isOverlapping(item, stamp), `${item.name} does not lie on the title block`).toBe(
        false,
      );
    }
  }

  for (const [i, first] of items.entries()) {
    for (const item of items.slice(i + 1)) {
      expect(
        isOverlapping(first, item),
        `nodes "${first.name}" and "${item.name}" do not overlap`,
      ).toBe(false);
    }
  }
}

/** A click on an empty place of the sheet (top right corner) clears the selection. */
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

/** Drags a link with the mouse from a connection point of one node to a point of another. */
export async function connect(page: Page, from: ConnectionEnd, to: ConnectionEnd): Promise<void> {
  await from.node.hover(); // Connection points show on hover
  const start = await handleCentre(from.node, from.side);
  const end = await handleCentre(to.node, to.side);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}

/** Selects a node by a click and waits for the properties panel to show it. */
export async function selectNode(page: Page, node: Locator): Promise<void> {
  await node.click();
  await expect(node).toHaveAttribute('data-selected', 'true');
}

export async function setName(page: Page, name: string): Promise<void> {
  await byTestId(page, 'inspector-name').fill(name);
}

/** Changes the type of the selected node or link in the list of the properties panel. */
export async function setType(page: Page, label: string): Promise<void> {
  await byTestId(page, 'inspector-type').click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

/** Selects a link through the "node links" row of the panel of a neighbouring node. */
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

/** Puts a node of the given type at a point and names it at once. */
export async function place(page: Page, { type, name, x, y }: PlaceOptions): Promise<Locator> {
  const node = await dropNode(page, type, { x, y });

  await selectNode(page, node);
  await setName(page, name);
  const named = nodeByName(page, name);

  await expect(named).toHaveCount(1);
  await blank(page);

  return named;
}

export interface Snapshot {
  nodes: { id: string; type: string; text: string; x: number; y: number }[];
  edges: { id: string; type: string; text: string; path: string }[];
}

/**
 * The sheet as the DOM shows it: nodes (id, type, label, screen position) and links (id, type, label, line geometry,
 * which tells what they join). Selection is not data and is left out.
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
    // A link label lies in the label layer, it is found by the link id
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

/** Key of the storage snapshot of the web build with `?storage=session`: project files in base64 in sessionStorage. */
export const SNAPSHOT_KEY = 'ssd.web-storage.v1';

/**
 * Puts `text` in place of the file of the only empty diagram in the storage snapshot (the id and, if absent, the name
 * stay). Use on a `?storage=session` page after `openEmptySheet`, then reload. Returns the written base64 data.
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

  expect(written.length, 'the snapshot has one empty schema: its file is replaced').toBe(1);

  return written[0]!;
}

export async function edgeIdsOf(page: Page): Promise<string[]> {
  return (await takeSnapshot(page)).edges.map((edge) => edge.id);
}

export async function rectOf(locator: Locator): Promise<Box> {
  const rect = await locator.boundingBox();

  if (!rect) {
    throw new Error('no bounding box');
  }

  return rect;
}

/** The id of the only edge that is not in `before`. */
export async function newEdge(page: Page, before: string[]): Promise<string> {
  const added = (await edgeIdsOf(page)).filter((id) => !before.includes(id));

  expect(added, 'exactly one new edge').toHaveLength(1);

  const [id = ''] = added;

  return id;
}

export async function selectEdgeById(page: Page, node: Locator, id: string): Promise<void> {
  await blank(page);
  await selectNode(page, node);
  await byTestId(page, 'inspector-edge-row')
    .and(page.locator(`[data-edge-id="${id}"]`))
    .click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

/** Two nodes on one level in a project kept in the session: what the lane suites start from. */
export async function openLanePair(page: Page) {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  const first = await place(page, { type: 'client', name: 'Alpha', x: 300, y: 300 });
  const second = await place(page, { type: 'service', name: 'Beta', x: 750, y: 300 });

  return { first, second };
}

export async function viewportStyle(page: Page): Promise<string> {
  return (await page.locator('.react-flow__viewport').getAttribute('style')) ?? '';
}

/** The sheet with its own top bar may stay in the DOM hidden, so only the visible button counts. */
export function visibleUndoButton(page: Page): Locator {
  return page.locator('[data-testid=btn-undo]:visible');
}

export function reverseButton(page: Page): Locator {
  return byTestId(page, 'inspector-reverse');
}

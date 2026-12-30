// The files are put into the storage of the app by its test handle; everything else goes through the roles and names of
// docs/contracts/ux.md (5).
import { expect, type Page } from '@playwright/test';
import type { SsdTestHandle } from '@/common/types/app/platform';
import { openEmptySheet, replaceEmptySheet, byTestId } from '@tests/e2e/editor/support';

// the same type as the platform declares: a second description of the handle broke the typecheck
declare global {
  interface Window {
    __SSD_TEST__?: SsdTestHandle;
  }
}

export interface WorldNode {
  id: string;
  type: string;
  name: string;
  x?: number;
  y?: number;
}
export interface WorldEdge {
  id: string;
  type: string;
  from: string;
  to: string;
  /** the count in the schema index; by default the number of `contracts[id]` */
  count?: number;
}
export interface World {
  nodes: WorldNode[];
  edges: WorldEdge[];
  /** exactly what lies in the contracts file; null means there is no file */
  contracts?: Record<string, Record<string, unknown>[]> | null;
  /** raw text of the file in place of a document, for a damaged one */
  rawContracts?: string;
}

export function http(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: 'http',
    method: 'GET',
    path: '/x',
    ...extra,
  };
}

export const AUTH_WORLD: World = {
  nodes: [
    { id: 'n_web', type: 'client', name: 'Web App', x: 120, y: 120 },
    { id: 'n_auth', type: 'service', name: 'Auth Service', x: 480, y: 120 },
    { id: 'n_bill', type: 'service', name: 'Billing', x: 480, y: 360 },
  ],
  edges: [
    { id: 'e_web_auth', type: 'http', from: 'n_web', to: 'n_auth' },
    { id: 'e_auth_bill', type: 'http', from: 'n_auth', to: 'n_bill' },
  ],
  contracts: {
    e_web_auth: [
      http('c1', { method: 'POST', path: '/login', title: 'Login' }),
      http('c2', { method: 'GET', path: '/me' }),
    ],
  },
};

interface SchemaEdgeRecord {
  id: string;
  type: string;
  from: { node: string };
  to: { node: string };
  contractCount?: number;
}

export function schemaText(world: World): string {
  const nodes = world.nodes.map(({ id, type, name }) => ({ id, type, name }));
  const edges = world.edges.map((edge) => {
    const count = edge.count ?? world.contracts?.[edge.id]?.length ?? 0;

    const record: SchemaEdgeRecord = {
      id: edge.id,
      type: edge.type,
      from: { node: edge.from },
      to: { node: edge.to },
    };

    if (count > 0) {
      record.contractCount = count;
    }

    return record;
  });

  return JSON.stringify({
    formatVersion: 1,
    id: 'sch_placeholder',
    kind: 'architecture',
    name: 'Overview',
    nodes,
    edges,
    layout: {
      nodes: Object.fromEntries(
        world.nodes.map((node, i) => [node.id, { x: node.x ?? i * 200, y: node.y ?? 0 }]),
      ),
      edges: Object.fromEntries(world.edges.map((edge) => [edge.id, { waypoints: [] }])),
    },
  });
}

/** read from the snapshot in sessionStorage */
async function schemaPath(page: Page): Promise<string> {
  return page.evaluate(() => {
    const snap = JSON.parse(window.sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; kind: string; data?: string }[];
    };

    for (const item of snap.nodes) {
      if (item.kind !== 'file' || !item.path.endsWith('.json')) {
        continue;
      }

      const parsed = JSON.parse(atob(item.data!)) as { nodes?: unknown[]; edges?: unknown[] };

      if (Array.isArray(parsed.nodes) && Array.isArray(parsed.edges)) {
        return item.path;
      }
    }

    throw new Error('в снимке нет файла схемы');
  });
}

/** A real project has one name in both places, and the path of the contracts view names the schema by the record. */
async function nameRecordAsFile(page: Page, schemaFilePath: string): Promise<void> {
  await page.evaluate((path) => {
    const key = 'ssd.web-storage.v1';
    const snap = JSON.parse(window.sessionStorage.getItem(key)!) as {
      nodes: { path: string; data?: string }[];
    };
    const read = (data: string): string =>
      new TextDecoder().decode(Uint8Array.from(atob(data), (character) => character.charCodeAt(0)));
    const file = snap.nodes.find((node) => node.path === path)!;
    const { name } = JSON.parse(read(file.data!)) as { name: string };
    const manifest = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
    const project = JSON.parse(read(manifest.data!)) as {
      schemas: { name: string; file: string }[];
    };
    const dir = manifest.path.slice(0, -'project.json'.length);
    const record = project.schemas.find((schema) => dir + schema.file === path);

    if (!record) {
      throw new Error(`в project.json нет записи схемы ${path}`);
    }

    record.name = name;
    let bin = '';

    for (const byte of new TextEncoder().encode(`${JSON.stringify(project, null, 2)}\n`)) {
      bin += String.fromCharCode(byte);
    }

    manifest.data = btoa(bin);
    window.sessionStorage.setItem(key, JSON.stringify(snap));
  }, schemaFilePath);
}

/** The contracts file is laid next to the schema after it was opened: the first entry reads it. */
export async function openWorld(
  page: Page,
  world: World,
  options: { viewport?: { width: number; height: number }; schemaName?: string } = {},
): Promise<{ contractsPath: string }> {
  await openEmptySheet(page, {
    project: 'Chat',
    url: '/?storage=session',
    viewport: options.viewport,
  });
  // without `schemaName` the file takes the name of the record, with it both get the given one
  const doc = JSON.parse(schemaText(world)) as { name?: string };

  doc.name = options.schemaName;
  await replaceEmptySheet(page, JSON.stringify(doc));
  const schemaFilePath = await schemaPath(page);

  if (options.schemaName !== undefined) {
    await nameRecordAsFile(page, schemaFilePath);
  }

  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(world.nodes.length);
  const contractsPath = schemaFilePath.replace(/\.json$/, '.contracts.json');
  const text =
    world.rawContracts ??
    (world.contracts === null || world.contracts === undefined
      ? undefined
      : JSON.stringify({ formatVersion: 1, schemaId: 'x', edges: world.contracts }));

  if (text !== undefined) {
    await page.evaluate(
      async ([path, body]) => {
        const snapId = (JSON.parse(body!) as { schemaId: string }).schemaId;

        void snapId;
        await window.__SSD_TEST__!.putFile(path!, body!);
      },
      [
        contractsPath,
        text.replace('"schemaId":"x"', `"schemaId":"${await schemaId(page, schemaFilePath)}"`),
      ] as const,
    );
  }

  return { contractsPath };
}

async function schemaId(page: Page, schemaFilePath: string): Promise<string> {
  return page.evaluate((path) => {
    const snap = JSON.parse(window.sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };
    const item = snap.nodes.find((node) => node.path === path)!;

    return (JSON.parse(atob(item.data!)) as { id: string }).id;
  }, schemaFilePath);
}

/** through the row of the link in the node inspector */
/** A sheet with a top bar of its own may stay hidden in the DOM. */
export function visibleUndoButton(page: Page) {
  return page.locator('[data-testid=btn-undo]:visible');
}

/** The computed form of a CSS colour, with system colours taken as they are. */
export function colorOf(page: Page, css: string): Promise<string> {
  return page.evaluate((css) => {
    const probe = document.createElement('i');

    probe.style.cssText = `forced-color-adjust:none;background-color:${css}`;
    document.body.append(probe);
    const got = getComputedStyle(probe).backgroundColor;

    probe.remove();

    return got;
  }, css);
}

export async function selectEdge(page: Page, fromName: string, neighbour: string): Promise<void> {
  const node = byTestId(page, 'canvas-node').filter({ hasText: fromName }).first();

  await node.click();
  await byTestId(page, 'inspector-edge-row').filter({ hasText: neighbour }).first().click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

export async function enterContracts(page: Page): Promise<void> {
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
}

/** null means there is no file */
export async function fileText(page: Page, path: string): Promise<string | null> {
  return page.evaluate((filePath) => {
    const snap = JSON.parse(
      window.sessionStorage.getItem('ssd.web-storage.v1') ?? '{"nodes":[]}',
    ) as {
      nodes: { path: string; data?: string }[];
    };
    const item = snap.nodes.find((node) => node.path === filePath);

    return item?.data === undefined
      ? null
      : new TextDecoder().decode(
          Uint8Array.from(atob(item.data), (character) => character.charCodeAt(0)),
        );
  }, path);
}

/** taken from the transform of the React Flow viewport */
export async function viewOf(page: Page): Promise<{ x: number; y: number; zoom: number }> {
  return page.evaluate(() => {
    const element = document.querySelector('.react-flow__viewport') as HTMLElement | null;

    if (!element) {
      throw new Error('нет области просмотра листа');
    }

    const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\((-?[\d.]+)\)/.exec(
      element.style.transform,
    );

    if (!match) {
      throw new Error(`transform: ${element.style.transform}`);
    }

    return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) };
  });
}

/** every link has its own pair of nodes, so the lines do not overlap */
const TYPE_KEYS = ['http', 'websocket', 'grpc', 'async', 'data', 'generic', 'soap'] as const;

export const TYPES_WORLD: World = {
  nodes: [
    ...TYPE_KEYS.flatMap((nodeType, i) => [
      {
        id: `n_${nodeType}_a`,
        type: 'service',
        name: `A ${nodeType}`,
        x: 40 + (i % 4) * 330,
        y: 40 + Math.floor(i / 4) * 150,
      },
      {
        id: `n_${nodeType}_b`,
        type: 'service',
        name: `B ${nodeType}`,
        x: 190 + (i % 4) * 330,
        y: 40 + Math.floor(i / 4) * 150,
      },
    ]),
    { id: 'n_self', type: 'service', name: 'Auth Service', x: 40, y: 400 },
    { id: 'n_note', type: 'note', name: 'TODO', x: 400, y: 400 },
    { id: 'n_queue', type: 'queue', name: 'Orders Queue', x: 700, y: 400 },
  ],
  edges: [
    ...TYPE_KEYS.map((nodeType) => ({
      id: `e_${nodeType}`,
      type: nodeType,
      from: `n_${nodeType}_a`,
      to: `n_${nodeType}_b`,
    })),
    { id: 'e_self', type: 'generic', from: 'n_self', to: 'n_self' },
  ],
  contracts: null,
};

/** Tests do not reach into the store, so the edge is clicked on the sheet. */
export async function clickEdge(
  page: Page,
  edgeId: string,
  modifier?: 'Shift' | 'Meta' | 'Control',
): Promise<void> {
  const edge = page.locator(`[data-testid=canvas-edge][data-edge-id="${edgeId}"]`);
  const line = edge.locator('path').first();

  // `force` skips Playwright's wait for stillness, while a freshly opened sheet still fits its view: a point computed
  // before the fit lands on empty space. Wait for two frames without a shift.
  await line.evaluate(
    (path) =>
      new Promise<void>((done) => {
        const place = () => JSON.stringify(path.getBoundingClientRect());
        let last = place();
        let still = 0;
        const frame = () => {
          const now = place();

          still = now === last ? still + 1 : 0;
          last = now;

          if (still === 2) {
            done();
          } else {
            requestAnimationFrame(frame);
          }
        };

        requestAnimationFrame(frame);
      }),
  );
  await line.click({ force: true, modifiers: modifier ? [modifier] : [] });
}

export const QUEUE_WORLD: World = {
  nodes: [
    { id: 'n_o', type: 'service', name: 'Order Service', x: 60, y: 80 },
    { id: 'n_q', type: 'queue', name: 'Orders Queue', x: 380, y: 80 },
    { id: 'n_b', type: 'service', name: 'Billing', x: 700, y: 80 },
    { id: 'n_i', type: 'service', name: 'Inventory', x: 60, y: 360 },
    { id: 'n_au', type: 'queue', name: 'Audit Queue', x: 700, y: 360 },
    { id: 'n_an', type: 'service', name: 'Analytics', x: 380, y: 360 },
  ],
  edges: [
    { id: 'e_oq', type: 'async', from: 'n_o', to: 'n_q' },
    { id: 'e_qb', type: 'async', from: 'n_q', to: 'n_b' },
    { id: 'e_iq', type: 'async', from: 'n_i', to: 'n_q' },
    { id: 'e_qa', type: 'async', from: 'n_q', to: 'n_an' },
    { id: 'e_bau', type: 'async', from: 'n_b', to: 'n_au' },
    { id: 'e_qb_http', type: 'http', from: 'n_q', to: 'n_b' },
  ],
  contracts: {
    e_oq: [
      { id: 'm1', form: 'async', name: 'OrderCreated', channel: 'orders', direction: 'forward' },
      { id: 'm2', form: 'async', name: 'RefundIssued', channel: 'refunds', direction: 'backward' },
    ],
    e_qb: [
      { id: 'm3', form: 'async', name: 'OrderCreated', channel: 'orders', direction: 'forward' },
      { id: 'm4', form: 'async', name: 'RefundIssued', channel: 'refunds', direction: 'backward' },
    ],
    e_iq: [
      { id: 'm5', form: 'async', name: 'StockReserved', channel: 'stock', direction: 'forward' },
    ],
    e_qa: [{ id: 'm6', form: 'async', name: 'Heartbeat', channel: 'hb', direction: 'forward' }],
  },
};

/** by default the theme follows the system setting */
export async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radio', { name: theme === 'dark' ? 'Dark' : 'Light', exact: true }).click();
  await byTestId(page, 'settings-done').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

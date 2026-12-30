import { expect, test, type Page, type Locator } from '@playwright/test';
import {
  edges,
  nodes,
  openEmptySheet,
  replaceEmptySheet,
  SNAPSHOT_KEY,
  byTestId,
} from '@tests/e2e/editor/support';
import { alertOf } from '@tests/e2e/shared/locators';
import { expectState, FIRST_SCHEMA, PERSIST_URL, recordDialogs } from './support';

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

interface Spec {
  nodes: string[];
  edges: string[];
  layoutNodes?: string[];
  layoutEdges?: string[];
}

/** Replaces the only schema file in the page's session snapshot; returns the data (base64) written. */
async function seed(page: Page, spec: Spec): Promise<string> {
  const nodeList = spec.nodes.map((id, i) => ({
    id,
    type: 'service',
    name: `N${i}`,
    props: { constructor: 1 },
  }));
  const first = spec.nodes[0] ?? 'x';
  const last = spec.nodes[spec.nodes.length - 1] ?? 'x';
  const doc = {
    formatVersion: 1,
    kind: 'architecture',
    nodes: nodeList,
    edges: spec.edges.map((id) => ({
      id,
      type: 'http',
      from: { node: first },
      to: { node: last },
    })),
    layout: {
      nodes: Object.fromEntries(
        (spec.layoutNodes ?? spec.nodes).map((id, i) => [
          id,
          { x: 40 + i * 260, y: 120 + (i % 2) * 150 },
        ]),
      ),
      edges: Object.fromEntries(
        (spec.layoutEdges ?? spec.edges).map((id) => [id, { waypoints: [] }]),
      ),
    },
  };

  return replaceEmptySheet(page, `${JSON.stringify(doc, null, 2)}\n`);
}

function storedFile(page: Page): Promise<{ path: string; data: string }> {
  return page.evaluate((key) => {
    const snap = JSON.parse(sessionStorage.getItem(key)!) as {
      nodes: { path: string; kind: string; data?: string }[];
    };
    const { path, data } = snap.nodes.find(
      (node) => node.kind === 'file' && /\/schemas\/[^/]+\.json$/.test(node.path),
    )!;

    return { path, data: data! };
  }, SNAPSHOT_KEY);
}

async function prepare(page: Page, spec: Spec): Promise<string> {
  await openEmptySheet(page, { project: 'Chat', url: PERSIST_URL });
  await expectState(page, 'saved');
  const written = await seed(page, spec);

  await page.reload();
  await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toHaveCount(1);
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();

  return written;
}

for (const id of ['constructor', 'prototype']) {
  for (const role of ['node', 'edge'] as const) {
    test(`reserved ${role} id "${id}": the diagram is not opened, the user is told which word to replace, the file is not changed`, async ({
      page,
    }) => {
      const errors: string[] = [];

      page.on('pageerror', (error) => errors.push(String(error)));
      const spec: Spec =
        role === 'node'
          ? { nodes: ['n_a', id], edges: ['e_1'] }
          : { nodes: ['n_a', 'n_b'], edges: [id] };
      const written = await prepare(page, spec);
      const { path } = await storedFile(page);
      const section = role === 'node' ? 'Nodes' : 'Edges';

      // The text is the one the owner approved, typed by hand
      await expect(alertOf(page)).toHaveText([
        `Could not open the diagram “${FIRST_SCHEMA}”. The “${section}” section has the id “${id}”, which is a reserved word. Replace it throughout the file and open the diagram again. Path: ${path}`,
      ]);
      await expect(nodes(page)).toHaveCount(0);
      expect((await storedFile(page)).data).toBe(written);
      expect(errors).toEqual([]);
    });
  }
}

test('control: the same seeding with ordinary ids opens (so the alert above is caused by the id)', async ({
  page,
}) => {
  await prepare(page, { nodes: ['n_a', 'n_b'], edges: ['e_1'] });
  await expect(nodes(page)).toHaveCount(2);
  await expect(edges(page)).toHaveCount(1);
  // No refusal in any words, not only the former ones
  await expect(alertOf(page)).toHaveCount(0);
});

test('lookalikes ("Constructor", " constructor", zero-width) are ordinary ids: open and edit', async ({
  page,
}) => {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(String(error)));
  await prepare(page, {
    nodes: ['Constructor', ' constructor', 'constructor​', 'Prototype'],
    edges: ['prototype '],
  });
  await expect(nodes(page)).toHaveCount(4);
  await expect(edges(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});

function byId(page: Page, id: string) {
  return page.locator(`[data-testid=canvas-node][data-node-id="${id}"]`);
}

interface Drag {
  target: Locator;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

async function expectDragUndoable(page: Page, { target, from, to }: Drag): Promise<void> {
  await byTestId(page, 'btn-undo').click();
  const boxUndone = (await target.boundingBox())!;

  expect(Math.round(boxUndone.x - from.x)).toBe(0);
  expect(Math.round(boxUndone.y - from.y)).toBe(0);
  await byTestId(page, 'btn-redo').click();
  const boxRedone = (await target.boundingBox())!;

  expect(Math.round(boxRedone.x - from.x)).toBe(60);
  expect(Math.round(boxRedone.y - from.y)).toBe(Math.round(to.y - from.y));
}

async function expectDeleteUndoable(page: Page, { target, from }: Drag): Promise<void> {
  await target.click();
  await page.keyboard.press('Delete');
  await expect(nodes(page)).toHaveCount(3);
  await byTestId(page, 'btn-undo').click();
  await expect(nodes(page)).toHaveCount(4);
  await expect(edges(page)).toHaveCount(2);
  const boxRestored = (await target.boundingBox())!;

  expect(Math.round(boxRestored.x - from.x)).toBe(60);
  await byTestId(page, 'btn-redo').click();
  await expect(nodes(page)).toHaveCount(3);
  await byTestId(page, 'btn-undo').click();
  await expect(nodes(page)).toHaveCount(4);
}

/** The file written by the app is valid and reopens with the same ids. */
async function expectReopens(page: Page, ids: string[]): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(nodes(page)).toHaveCount(4);

  for (const id of ids) {
    await expect(byId(page, id)).toHaveCount(1);
  }
}

test('Object.prototype keys as ids: open, drag, delete + undo + redo, reload keeps the file valid', async ({
  page,
}) => {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(String(error)));

  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()}`);
    }
  });

  const ids = ['toString', 'hasOwnProperty', '__defineGetter__', 'valueOf'];

  await prepare(page, { nodes: ids, edges: ['isPrototypeOf', 'propertyIsEnumerable'] });
  await expect(nodes(page)).toHaveCount(4);
  await expect(edges(page)).toHaveCount(2);

  for (const id of ids) {
    await expect(byId(page, id)).toHaveCount(1);
  }

  const target = byId(page, 'hasOwnProperty');
  const boxBefore = (await target.boundingBox())!;

  await page.mouse.move(boxBefore.x + boxBefore.width / 2, boxBefore.y + boxBefore.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    boxBefore.x + boxBefore.width / 2 + 60,
    boxBefore.y + boxBefore.height / 2 + 40,
    { steps: 20 },
  );
  await page.mouse.up();
  const boxAfter = (await target.boundingBox())!;

  expect(Math.round(boxAfter.x - boxBefore.x)).toBe(60);
  expect(Math.round(boxAfter.y - boxBefore.y)).toBeGreaterThan(0);

  await expectDragUndoable(page, { target, from: boxBefore, to: boxAfter });

  await expectDeleteUndoable(page, { target, from: boxBefore, to: boxAfter });
  await expectState(page, 'saved', 8000);
  expect(errors).toEqual([]);

  await expectReopens(page, ids);
  // No refusal in any words, not only the former ones
  await expect(alertOf(page)).toHaveCount(0);
});

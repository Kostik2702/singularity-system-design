import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import {
  blank,
  canvasOf,
  connect,
  dropNode,
  edges,
  nodes,
  numberIn,
  openEmptySheet,
  selectEdgeVia,
  selectNode,
  setName,
  setType,
  takeSnapshot,
  byTestId,
  type Snapshot,
  undoButton,
  redoButton,
} from './support';

test.use({ locale: 'en-US' });

function byId(page: Page, id: string): Locator {
  return page.locator(`[data-testid=canvas-node][data-node-id="${id}"]`);
}

interface Drag {
  dx: number;
  dy: number;
  steps?: number;
}

async function dragNode(page: Page, node: Locator, { dx, dy, steps = 30 }: Drag) {
  const nodeBox = (await node.boundingBox())!;
  const x = nodeBox.x + nodeBox.width / 2;
  const y = nodeBox.y + nodeBox.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps });
  await page.mouse.up();
}

async function dropAndId(page: Page, type: Parameters<typeof dropNode>[1], { x, y }: Point) {
  const node = await dropNode(page, type, { x, y });

  return (await node.getAttribute('data-node-id'))!;
}

interface ChainIds {
  client: string;
  service: string;
  database: string;
  queue: string;
  note: string;
}

type Action = [string, () => Promise<void>];

function createActions(page: Page, ids: ChainIds): Action[] {
  return [
    [
      '1 create Client A',
      async () => {
        ids.client = await dropAndId(page, 'client', { x: 60, y: 120 });
      },
    ],
    [
      '2 create Service B',
      async () => {
        ids.service = await dropAndId(page, 'service', { x: 400, y: 120 });
      },
    ],
    [
      '3 create Database C',
      async () => {
        ids.database = await dropAndId(page, 'database', { x: 740, y: 120 });
      },
    ],
    [
      '4 rename A',
      async () => {
        await selectNode(page, byId(page, ids.client));
        await setName(page, 'Alpha');
      },
    ],
    [
      '5 rename B',
      async () => {
        await selectNode(page, byId(page, ids.service));
        await setName(page, 'Beta');
      },
    ],
    ['6 move B', async () => dragNode(page, byId(page, ids.service), { dx: 0, dy: 150 })],
    [
      '7 edge A-B',
      async () =>
        connect(
          page,
          { node: byId(page, ids.client), side: 'right' },
          { node: byId(page, ids.service), side: 'left' },
        ),
    ],
  ];
}

function linkActions(page: Page, ids: ChainIds): Action[] {
  return [
    [
      '8 edge B-C',
      async () =>
        connect(
          page,
          { node: byId(page, ids.service), side: 'right' },
          { node: byId(page, ids.database), side: 'left' },
        ),
    ],
    [
      '9 edge type A-B: WebSocket',
      async () => {
        await selectEdgeVia(page, byId(page, ids.client), 'Beta');
        await setType(page, 'WebSocket');
      },
    ],
    [
      '10 edge type B-C: Async',
      async () => {
        await selectEdgeVia(page, byId(page, ids.database), 'Beta');
        await setType(page, 'Async');
      },
    ],
    [
      '11 create Queue D',
      async () => {
        ids.queue = await dropAndId(page, 'queue', { x: 400, y: 560 });
      },
    ],
    [
      '12 edge B-D',
      async () =>
        connect(
          page,
          { node: byId(page, ids.service), side: 'bottom' },
          { node: byId(page, ids.queue), side: 'top' },
        ),
    ],
    [
      '13 node type B: Gateway',
      async () => {
        await selectNode(page, byId(page, ids.service));
        await setType(page, 'Gateway');
      },
    ],
    [
      '14 node type A: External',
      async () => {
        await selectNode(page, byId(page, ids.client));
        await setType(page, 'External');
      },
    ],
  ];
}

function removeActions(page: Page, ids: ChainIds): Action[] {
  return [
    [
      '15 create Note E',
      async () => {
        ids.note = await dropAndId(page, 'note', { x: 60, y: 560 });
      },
    ],
    [
      '16 delete C (with edge B-C)',
      async () => {
        await selectNode(page, byId(page, ids.database));
        await byTestId(page, 'inspector-delete').click();
      },
    ],
    ['17 move D', async () => dragNode(page, byId(page, ids.queue), { dx: 200, dy: -60 })],
    [
      '18 rename D',
      async () => {
        await selectNode(page, byId(page, ids.queue));
        await setName(page, 'Delta');
      },
    ],
    [
      '19 delete edge B-D',
      async () => {
        await selectEdgeVia(page, byId(page, ids.queue), 'Beta');
        await byTestId(page, 'inspector-delete').click();
      },
    ],
    [
      '20 node type D: Cache',
      async () => {
        await selectNode(page, byId(page, ids.queue));
        await setType(page, 'Cache');
      },
    ],
  ];
}

/** Runs the actions one by one and returns the sheet before the first one and after each. */
async function expectEveryActionToChange(page: Page, actions: Action[]): Promise<Snapshot[]> {
  const states: Snapshot[] = [await takeSnapshot(page)];

  for (const [name, run] of actions) {
    await blank(page);
    await run();
    await blank(page);
    const snapshot = await takeSnapshot(page);

    expect(snapshot, `the "${name}" action changed nothing`).not.toEqual(states[states.length - 1]);
    states.push(snapshot);
  }

  return states;
}

interface Walk {
  from: number;
  to: number;
}

async function expectUndoThrough(page: Page, states: Snapshot[], { from, to }: Walk) {
  for (let index = from; index >= to; index--) {
    await undoButton(page).click();
    await expect.poll(() => takeSnapshot(page), `undo to state ${index}`).toEqual(states[index]);
  }
}

async function expectRedoThrough(page: Page, states: Snapshot[], { from, to }: Walk) {
  for (let index = from; index <= to; index++) {
    await redoButton(page).click();
    await expect.poll(() => takeSnapshot(page), `redo to state ${index}`).toEqual(states[index]);
  }
}

test.describe('Editor: history and counters', () => {
  test('a chain of 20 different actions: undo and redo without discrepancies', async ({ page }) => {
    await openEmptySheet(page, { project: 'History' });
    await expect(undoButton(page)).toBeDisabled();
    await expect(redoButton(page)).toBeDisabled();

    // The sheet is taken first: where the first node of an empty sheet lands is not what this chain checks
    const ids = { client: '', service: '', database: '', queue: '', note: '' };
    const actions = [
      ...createActions(page, ids),
      ...linkActions(page, ids),
      ...removeActions(page, ids),
    ];

    expect(actions).toHaveLength(20);
    const states = await expectEveryActionToChange(page, actions);
    const final = states[20]!;

    // `A`, `B`, `D`, `E` and the one edge `A-B`: `C` is deleted
    expect({ nodes: final.nodes.length, edges: final.edges.length }).toEqual({
      nodes: 4,
      edges: 1,
    });

    // Backwards: after the k-th undo the sheet equals the state before action 20-k+1
    await blank(page);
    await expectUndoThrough(page, states, { from: 19, to: 0 });
    await expect(undoButton(page)).toBeDisabled();
    await expect(nodes(page)).toHaveCount(0);
    await expect(redoButton(page)).toBeEnabled();

    await expectRedoThrough(page, states, { from: 1, to: 20 });
    await expect(redoButton(page)).toBeDisabled();
    await expect(byTestId(page, 'node-count')).toContainText('4');
    await expect(byTestId(page, 'edge-count')).toContainText('1');

    // Half the way there and back once more: no drift has built up
    await expectUndoThrough(page, states, { from: 19, to: 10 });
    await expectRedoThrough(page, states, { from: 11, to: 20 });
  });

  test('a new action after undo drops redo', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'cache', { x: 40, y: 40 });
    await dropNode(page, 'service', { x: 300, y: 200 });
    await undoButton(page).click();
    await expect(nodes(page)).toHaveCount(1);
    await expect(redoButton(page)).toBeEnabled();
    await dropNode(page, 'queue', { x: 500, y: 300 });
    await expect(redoButton(page)).toBeDisabled();
  });

  test('undo and redo shortcuts on the sheet', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'cache', { x: 40, y: 40 });
    await dropNode(page, 'service', { x: 300, y: 200 });
    await blank(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(nodes(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(nodes(page)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(nodes(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(nodes(page)).toHaveCount(2);
    await expect(redoButton(page)).toBeDisabled();
  });

  test('dragging a node is one history entry', async ({ page }) => {
    await openEmptySheet(page);
    const first = await dropAndId(page, 'service', { x: 100, y: 100 });

    await dropNode(page, 'client', { x: 500, y: 300 });
    await blank(page);
    const node = byId(page, first);
    const before = await takeSnapshot(page);
    const start = (await node.boundingBox())!;

    await dragNode(page, node, { dx: 240, dy: 160, steps: 40 }); // 40 mouse moves

    const moved = await takeSnapshot(page);
    const end = (await node.boundingBox())!;

    expect(end.x - start.x).toBeGreaterThan(150);
    expect(end.y - start.y).toBeGreaterThan(100);
    await undoButton(page).click(); // One undo gives the start position
    await expect.poll(() => takeSnapshot(page)).toEqual(before);
    await redoButton(page).click(); // One redo gives the end position
    await expect.poll(() => takeSnapshot(page)).toEqual(moved);
    await undoButton(page).click();
    await expect.poll(() => takeSnapshot(page)).toEqual(before);
    // The next undo takes back the creation of the second node, not a part of the move
    await undoButton(page).click();
    await expect(nodes(page)).toHaveCount(1);
    await expect.poll(async () => (await takeSnapshot(page)).nodes[0]?.id).toBe(first);
    expect((await byId(page, first).boundingBox())!.x).toBe(start.x);
  });

  test('a click and jitter in place write nothing to history', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'service', { x: 100, y: 100 }); // One entry: the creation
    const node = nodes(page).first();

    await node.click();
    await dragNode(page, node, { dx: 0, dy: 0, steps: 5 }); // Pressed, moved on the spot, released
    await blank(page);
    await undoButton(page).click(); // This undo takes back the creation, so the click added no entry
    await expect(nodes(page)).toHaveCount(0);
    await expect(undoButton(page)).toBeDisabled();
  });

  test('the counters equal the number of nodes and edges after each action', async ({ page }) => {
    await openEmptySheet(page);
    const check = async (count: number, expected: number, why: string) => {
      await expect(nodes(page), why).toHaveCount(count);
      await expect(edges(page), why).toHaveCount(expected);
      expect(await numberIn(byTestId(page, 'node-count')), `${why}: nodes`).toBe(count);
      expect(await numberIn(byTestId(page, 'edge-count')), `${why}: edges`).toBe(expected);
    };

    await check(0, 0, 'empty sheet');
    const firstId = await dropAndId(page, 'client', { x: 100, y: 150 });

    await check(1, 0, 'node 1');
    const secondId = await dropAndId(page, 'service', { x: 500, y: 150 });

    await check(2, 0, 'node 2');
    await connect(
      page,
      { node: byId(page, firstId), side: 'right' },
      { node: byId(page, secondId), side: 'left' },
    );
    await check(2, 1, 'an edge');
    const nodeId = await dropAndId(page, 'database', { x: 500, y: 450 });

    await connect(
      page,
      { node: byId(page, secondId), side: 'bottom' },
      { node: byId(page, nodeId), side: 'top' },
    );
    await check(3, 2, 'node 3 and an edge');
    await selectNode(page, byId(page, secondId));
    await byTestId(page, 'inspector-delete').click();
    await check(2, 0, 'a node with edges deleted');
    await undoButton(page).click();
    await check(3, 2, 'undo of the deletion');
    await redoButton(page).click();
    await check(2, 0, 'redo of the deletion');
    // The singular wording
    await selectNode(page, byId(page, firstId));
    await byTestId(page, 'inspector-delete').click();
    await check(1, 0, 'one node');
    await expect(byTestId(page, 'node-count')).toHaveText(/\b1 node\b(?!s)/);
  });

  test('the title block shows the project, the schema, the sheet number and the date', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Stamp Project' });
    const stamp = byTestId(page, 'title-block');

    await expect(byTestId(page, 'title-block-project')).toHaveText('Stamp Project');
    const schemaName = (await byTestId(page, 'title-block-schema').textContent())!.trim();

    expect(schemaName.length).toBeGreaterThan(0);
    await expect(byTestId(page, 'schema-item')).toHaveCount(1);
    await expect(byTestId(page, 'schema-item').first()).toContainText(schemaName);
    await expect(byTestId(page, 'title-block-sheet')).toHaveText('1 of 1');
    // The date is today, in the long format
    const modified = (await byTestId(page, 'title-block-modified').textContent())!;
    const today = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(new Date());

    expect(modified).toBe(today);
    await expect(stamp).toBeVisible();
    // The title block is in the bottom right corner of the sheet
    const canvasBox = (await canvasOf(page).boundingBox())!;
    const box = (await stamp.boundingBox())!;

    expect(box.x + box.width / 2).toBeGreaterThan(canvasBox.x + canvasBox.width / 2);
    expect(box.y + box.height / 2).toBeGreaterThan(canvasBox.y + canvasBox.height / 2);
  });

  test('the title block follows the selected schema', async ({ page }) => {
    await openEmptySheet(page, { project: 'Stamp Project' });
    const schemaName = ((await byTestId(page, 'title-block-schema').textContent()) ?? '').trim();

    // A second diagram is sheet "2 of 2" and the first one "1 of 2"
    await byTestId(page, 'create-schema').click();
    await page.getByTestId('schema-name-editor').locator('input').fill('Second sheet');
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'title-block-schema')).toHaveText('Second sheet');
    await expect(byTestId(page, 'title-block-sheet')).toHaveText('2 of 2');
    await byTestId(page, 'schema-item').first().click();
    await expect(byTestId(page, 'title-block-schema')).toHaveText(schemaName);
    await expect(byTestId(page, 'title-block-sheet')).toHaveText('1 of 2');
    await expect(byTestId(page, 'title-block-project')).toHaveText('Stamp Project');
  });
});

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
      '1 создать Client A',
      async () => {
        ids.client = await dropAndId(page, 'client', { x: 60, y: 120 });
      },
    ],
    [
      '2 создать Service B',
      async () => {
        ids.service = await dropAndId(page, 'service', { x: 400, y: 120 });
      },
    ],
    [
      '3 создать Database C',
      async () => {
        ids.database = await dropAndId(page, 'database', { x: 740, y: 120 });
      },
    ],
    [
      '4 переименовать A',
      async () => {
        await selectNode(page, byId(page, ids.client));
        await setName(page, 'Alpha');
      },
    ],
    [
      '5 переименовать B',
      async () => {
        await selectNode(page, byId(page, ids.service));
        await setName(page, 'Beta');
      },
    ],
    ['6 сдвинуть B', async () => dragNode(page, byId(page, ids.service), { dx: 0, dy: 150 })],
    [
      '7 связь A-B',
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
      '8 связь B-C',
      async () =>
        connect(
          page,
          { node: byId(page, ids.service), side: 'right' },
          { node: byId(page, ids.database), side: 'left' },
        ),
    ],
    [
      '9 тип связи A-B: WebSocket',
      async () => {
        await selectEdgeVia(page, byId(page, ids.client), 'Beta');
        await setType(page, 'WebSocket');
      },
    ],
    [
      '10 тип связи B-C: Async',
      async () => {
        await selectEdgeVia(page, byId(page, ids.database), 'Beta');
        await setType(page, 'Async');
      },
    ],
    [
      '11 создать Queue D',
      async () => {
        ids.queue = await dropAndId(page, 'queue', { x: 400, y: 560 });
      },
    ],
    [
      '12 связь B-D',
      async () =>
        connect(
          page,
          { node: byId(page, ids.service), side: 'bottom' },
          { node: byId(page, ids.queue), side: 'top' },
        ),
    ],
    [
      '13 тип узла B: Gateway',
      async () => {
        await selectNode(page, byId(page, ids.service));
        await setType(page, 'Gateway');
      },
    ],
    [
      '14 тип узла A: External',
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
      '15 создать Note E',
      async () => {
        ids.note = await dropAndId(page, 'note', { x: 60, y: 560 });
      },
    ],
    [
      '16 удалить C (со связью B-C)',
      async () => {
        await selectNode(page, byId(page, ids.database));
        await byTestId(page, 'inspector-delete').click();
      },
    ],
    ['17 сдвинуть D', async () => dragNode(page, byId(page, ids.queue), { dx: 200, dy: -60 })],
    [
      '18 переименовать D',
      async () => {
        await selectNode(page, byId(page, ids.queue));
        await setName(page, 'Delta');
      },
    ],
    [
      '19 удалить связь B-D',
      async () => {
        await selectEdgeVia(page, byId(page, ids.queue), 'Beta');
        await byTestId(page, 'inspector-delete').click();
      },
    ],
    [
      '20 тип узла D: Cache',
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

    expect(snapshot, `действие «${name}» ничего не изменило`).not.toEqual(
      states[states.length - 1],
    );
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
    await expect
      .poll(() => takeSnapshot(page), `отмена до состояния ${index}`)
      .toEqual(states[index]);
  }
}

async function expectRedoThrough(page: Page, states: Snapshot[], { from, to }: Walk) {
  for (let index = from; index <= to; index++) {
    await redoButton(page).click();
    await expect
      .poll(() => takeSnapshot(page), `повтор до состояния ${index}`)
      .toEqual(states[index]);
  }
}

test.describe('Редактор: история и счётчики', () => {
  test('E14, E15, П7: цепочка из 20 разных действий: отмена и повтор без расхождений', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'History' });
    await expect(undoButton(page)).toBeDisabled();
    await expect(redoButton(page)).toBeDisabled();

    // the sheet is taken first: where the first node of an empty sheet lands is not what this chain checks
    const ids = { client: '', service: '', database: '', queue: '', note: '' };
    const actions = [
      ...createActions(page, ids),
      ...linkActions(page, ids),
      ...removeActions(page, ids),
    ];

    expect(actions).toHaveLength(20);
    const states = await expectEveryActionToChange(page, actions);
    const final = states[20]!;

    // A, B, D, E and the one edge A-B: C is deleted
    expect({ nodes: final.nodes.length, edges: final.edges.length }).toEqual({
      nodes: 4,
      edges: 1,
    });

    // backwards: after the k-th undo the sheet equals the state before action 20-k+1
    await blank(page);
    await expectUndoThrough(page, states, { from: 19, to: 0 });
    await expect(undoButton(page)).toBeDisabled();
    await expect(nodes(page)).toHaveCount(0);
    await expect(redoButton(page)).toBeEnabled();

    await expectRedoThrough(page, states, { from: 1, to: 20 });
    await expect(redoButton(page)).toBeDisabled();
    await expect(byTestId(page, 'node-count')).toContainText('4');
    await expect(byTestId(page, 'edge-count')).toContainText('1');

    // half the way there and back once more: no drift has built up
    await expectUndoThrough(page, states, { from: 19, to: 10 });
    await expectRedoThrough(page, states, { from: 11, to: 20 });
  });

  test('E15b: новое действие после отмены сбрасывает повтор', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'cache', { x: 40, y: 40 });
    await dropNode(page, 'service', { x: 300, y: 200 });
    await undoButton(page).click();
    await expect(nodes(page)).toHaveCount(1);
    await expect(redoButton(page)).toBeEnabled();
    await dropNode(page, 'queue', { x: 500, y: 300 });
    await expect(redoButton(page)).toBeDisabled();
  });

  test('E16: горячие клавиши отмены и повтора на листе', async ({ page }) => {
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

  test('E17, П8: перетаскивание узла — одна запись в истории', async ({ page }) => {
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
    await undoButton(page).click(); // one undo gives the start position
    await expect.poll(() => takeSnapshot(page)).toEqual(before);
    await redoButton(page).click(); // one redo gives the end position
    await expect.poll(() => takeSnapshot(page)).toEqual(moved);
    await undoButton(page).click();
    await expect.poll(() => takeSnapshot(page)).toEqual(before);
    // the next undo takes back the creation of the second node, not a part of the move
    await undoButton(page).click();
    await expect(nodes(page)).toHaveCount(1);
    await expect.poll(async () => (await takeSnapshot(page)).nodes[0]?.id).toBe(first);
    expect((await byId(page, first).boundingBox())!.x).toBe(start.x);
  });

  test('E18: клик и дрожание на месте не пишут в историю', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'service', { x: 100, y: 100 }); // one entry: the creation
    const node = nodes(page).first();

    await node.click();
    await dragNode(page, node, { dx: 0, dy: 0, steps: 5 }); // pressed, moved on the spot, released
    await blank(page);
    await undoButton(page).click(); // this undo takes back the creation, so the click added no entry
    await expect(nodes(page)).toHaveCount(0);
    await expect(undoButton(page)).toBeDisabled();
  });

  test('E19, П9: счётчики равны числу узлов и связей после каждого действия', async ({ page }) => {
    await openEmptySheet(page);
    const check = async (count: number, expected: number, why: string) => {
      await expect(nodes(page), why).toHaveCount(count);
      await expect(edges(page), why).toHaveCount(expected);
      expect(await numberIn(byTestId(page, 'node-count')), `${why}: узлы`).toBe(count);
      expect(await numberIn(byTestId(page, 'edge-count')), `${why}: связи`).toBe(expected);
    };

    await check(0, 0, 'пустой лист');
    const firstId = await dropAndId(page, 'client', { x: 100, y: 150 });

    await check(1, 0, 'узел 1');
    const secondId = await dropAndId(page, 'service', { x: 500, y: 150 });

    await check(2, 0, 'узел 2');
    await connect(
      page,
      { node: byId(page, firstId), side: 'right' },
      { node: byId(page, secondId), side: 'left' },
    );
    await check(2, 1, 'связь');
    const nodeId = await dropAndId(page, 'database', { x: 500, y: 450 });

    await connect(
      page,
      { node: byId(page, secondId), side: 'bottom' },
      { node: byId(page, nodeId), side: 'top' },
    );
    await check(3, 2, 'узел 3 и связь');
    await selectNode(page, byId(page, secondId));
    await byTestId(page, 'inspector-delete').click();
    await check(2, 0, 'удалён узел со связями');
    await undoButton(page).click();
    await check(3, 2, 'отмена удаления');
    await redoButton(page).click();
    await check(2, 0, 'повтор удаления');
    // the singular wording
    await selectNode(page, byId(page, firstId));
    await byTestId(page, 'inspector-delete').click();
    await check(1, 0, 'один узел');
    await expect(byTestId(page, 'node-count')).toHaveText(/\b1 node\b(?!s)/);
  });

  test('E20, П9: штамп показывает проект, схему, номер листа и дату', async ({ page }) => {
    await openEmptySheet(page, { project: 'Stamp Project' });
    const stamp = byTestId(page, 'title-block');

    await expect(byTestId(page, 'title-block-project')).toHaveText('Stamp Project');
    const schemaName = (await byTestId(page, 'title-block-schema').textContent())!.trim();

    expect(schemaName.length).toBeGreaterThan(0);
    await expect(byTestId(page, 'schema-item')).toHaveCount(1);
    await expect(byTestId(page, 'schema-item').first()).toContainText(schemaName);
    await expect(byTestId(page, 'title-block-sheet')).toHaveText('1 of 1');
    // the date is today, in the long format
    const modified = (await byTestId(page, 'title-block-modified').textContent())!;
    const today = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(new Date());

    expect(modified).toBe(today);
    await expect(stamp).toBeVisible();
    // the title block is in the bottom right corner of the sheet
    const canvasBox = (await canvasOf(page).boundingBox())!;
    const box = (await stamp.boundingBox())!;

    expect(box.x + box.width / 2).toBeGreaterThan(canvasBox.x + canvasBox.width / 2);
    expect(box.y + box.height / 2).toBeGreaterThan(canvasBox.y + canvasBox.height / 2);
  });

  test('E20, П9: штамп следует за выбранной схемой', async ({ page }) => {
    await openEmptySheet(page, { project: 'Stamp Project' });
    const schemaName = ((await byTestId(page, 'title-block-schema').textContent()) ?? '').trim();

    // a second diagram is sheet "2 of 2" and the first one "1 of 2"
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

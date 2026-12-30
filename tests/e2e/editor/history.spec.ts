import { expect, test, type Locator, type Page } from '@playwright/test';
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
} from './support';

test.use({ locale: 'en-US' });

function undo(page: Page) {
  return byTestId(page, 'btn-undo');
}

function redo(page: Page) {
  return byTestId(page, 'btn-redo');
}

function byId(page: Page, id: string): Locator {
  return page.locator(`[data-testid=canvas-node][data-node-id="${id}"]`);
}

async function dragNode(page: Page, node: Locator, dx: number, dy: number, steps = 30) {
  const nodeBox = (await node.boundingBox())!;
  const x = nodeBox.x + nodeBox.width / 2;
  const y = nodeBox.y + nodeBox.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps });
  await page.mouse.up();
}

async function dropAndId(page: Page, type: Parameters<typeof dropNode>[1], x: number, y: number) {
  const node = await dropNode(page, type, { x, y });

  return (await node.getAttribute('data-node-id'))!;
}

test.describe('Редактор: история и счётчики', () => {
  test('E14, E15, П7: цепочка из 20 разных действий: отмена и повтор без расхождений', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'History' });
    await expect(undo(page)).toBeDisabled();
    await expect(redo(page)).toBeDisabled();

    // сначала занимаем лист: положение первого узла проверяет отдельно E4d
    const ids = { client: '', service: '', database: '', queue: '', note: '' };
    const states: Snapshot[] = [await takeSnapshot(page)];
    const log: string[] = [];

    const actions: [string, () => Promise<void>][] = [
      [
        '1 создать Client A',
        async () => {
          ids.client = await dropAndId(page, 'client', 60, 120);
        },
      ],
      [
        '2 создать Service B',
        async () => {
          ids.service = await dropAndId(page, 'service', 400, 120);
        },
      ],
      [
        '3 создать Database C',
        async () => {
          ids.database = await dropAndId(page, 'database', 740, 120);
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
      ['6 сдвинуть B', async () => dragNode(page, byId(page, ids.service), 0, 150)],
      [
        '7 связь A-B',
        async () =>
          connect(
            page,
            { node: byId(page, ids.client), side: 'right' },
            { node: byId(page, ids.service), side: 'left' },
          ),
      ],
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
          ids.queue = await dropAndId(page, 'queue', 400, 560);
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
      [
        '15 создать Note E',
        async () => {
          ids.note = await dropAndId(page, 'note', 60, 560);
        },
      ],
      [
        '16 удалить C (со связью B-C)',
        async () => {
          await selectNode(page, byId(page, ids.database));
          await byTestId(page, 'inspector-delete').click();
        },
      ],
      ['17 сдвинуть D', async () => dragNode(page, byId(page, ids.queue), 200, -60)],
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

    expect(actions).toHaveLength(20);

    for (const [name, run] of actions) {
      await blank(page);
      await run();
      await blank(page);
      const snapshot = await takeSnapshot(page);

      expect(snapshot, `действие «${name}» ничего не изменило`).not.toEqual(
        states[states.length - 1],
      );
      states.push(snapshot);
      log.push(name);
    }

    const final = states[20]!;

    expect(final.nodes).toHaveLength(4); // A, B, D, E: C удалён
    expect(final.edges).toHaveLength(1); // A-B

    // назад: после k-й отмены лист равен состоянию до действия 20-k+1
    await blank(page);

    for (let index = 19; index >= 0; index--) {
      await undo(page).click();
      await expect
        .poll(() => takeSnapshot(page), `отмена до состояния ${index}`)
        .toEqual(states[index]);
    }

    await expect(undo(page)).toBeDisabled();
    await expect(nodes(page)).toHaveCount(0);
    await expect(redo(page)).toBeEnabled();

    // вперёд
    for (let index = 1; index <= 20; index++) {
      await redo(page).click();
      await expect
        .poll(() => takeSnapshot(page), `повтор до состояния ${index}`)
        .toEqual(states[index]);
    }

    await expect(redo(page)).toBeDisabled();
    await expect(byTestId(page, 'node-count')).toContainText('4');
    await expect(byTestId(page, 'edge-count')).toContainText('1');

    // и ещё раз туда и обратно на половину пути: расхождений не накопилось
    for (let index = 19; index >= 10; index--) {
      await undo(page).click();
      await expect.poll(() => takeSnapshot(page)).toEqual(states[index]);
    }

    for (let index = 11; index <= 20; index++) {
      await redo(page).click();
      await expect.poll(() => takeSnapshot(page)).toEqual(states[index]);
    }
  });

  test('E15b: новое действие после отмены сбрасывает повтор', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'cache', { x: 40, y: 40 });
    await dropNode(page, 'service', { x: 300, y: 200 });
    await undo(page).click();
    await expect(nodes(page)).toHaveCount(1);
    await expect(redo(page)).toBeEnabled();
    await dropNode(page, 'queue', { x: 500, y: 300 });
    await expect(redo(page)).toBeDisabled();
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
    await expect(redo(page)).toBeDisabled();
  });

  test('E17, П8: перетаскивание узла — одна запись в истории', async ({ page }) => {
    await openEmptySheet(page);
    const first = await dropAndId(page, 'service', 100, 100);

    await dropNode(page, 'client', { x: 500, y: 300 });
    await blank(page);
    const node = byId(page, first);
    const before = await takeSnapshot(page);
    const start = (await node.boundingBox())!;

    await dragNode(page, node, 240, 160, 40); // 40 движений мыши

    const moved = await takeSnapshot(page);
    const end = (await node.boundingBox())!;

    expect(end.x - start.x).toBeGreaterThan(150);
    expect(end.y - start.y).toBeGreaterThan(100);
    await undo(page).click(); // одна отмена — исходное положение
    await expect.poll(() => takeSnapshot(page)).toEqual(before);
    await redo(page).click(); // один повтор — конечное положение
    await expect.poll(() => takeSnapshot(page)).toEqual(moved);
    await undo(page).click();
    await expect.poll(() => takeSnapshot(page)).toEqual(before);
    // следующая отмена откатывает уже создание второго узла, а не часть движения
    await undo(page).click();
    await expect(nodes(page)).toHaveCount(1);
    await expect.poll(async () => (await takeSnapshot(page)).nodes[0]?.id).toBe(first);
    expect((await byId(page, first).boundingBox())!.x).toBe(start.x);
  });

  test('E18: клик и дрожание на месте не пишут в историю', async ({ page }) => {
    await openEmptySheet(page);
    await dropNode(page, 'service', { x: 100, y: 100 }); // одна запись: создание
    const node = nodes(page).first();

    await node.click();
    await dragNode(page, node, 0, 0, 5); // нажали, подвигали на месте, отпустили
    await blank(page);
    await undo(page).click(); // эта отмена откатывает создание: значит, клик записи не добавил
    await expect(nodes(page)).toHaveCount(0);
    await expect(undo(page)).toBeDisabled();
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
    const firstId = await dropAndId(page, 'client', 100, 150);

    await check(1, 0, 'узел 1');
    const secondId = await dropAndId(page, 'service', 500, 150);

    await check(2, 0, 'узел 2');
    await connect(
      page,
      { node: byId(page, firstId), side: 'right' },
      { node: byId(page, secondId), side: 'left' },
    );
    await check(2, 1, 'связь');
    const nodeId = await dropAndId(page, 'database', 500, 450);

    await connect(
      page,
      { node: byId(page, secondId), side: 'bottom' },
      { node: byId(page, nodeId), side: 'top' },
    );
    await check(3, 2, 'узел 3 и связь');
    await selectNode(page, byId(page, secondId));
    await byTestId(page, 'inspector-delete').click();
    await check(2, 0, 'удалён узел со связями');
    await undo(page).click();
    await check(3, 2, 'отмена удаления');
    await redo(page).click();
    await check(2, 0, 'повтор удаления');
    // формулировка единственного числа
    await selectNode(page, byId(page, firstId));
    await byTestId(page, 'inspector-delete').click();
    await check(1, 0, 'один узел');
    await expect(byTestId(page, 'node-count')).toHaveText(/\b1 node\b(?!s)/);
  });

  test('E20, П9: штамп показывает проект, схему, номер листа и дату; следует за выбранной схемой', async ({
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
    // дата: сегодня, длинный формат
    const modified = (await byTestId(page, 'title-block-modified').textContent())!;
    const today = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(new Date());

    expect(modified).toBe(today);
    await expect(stamp).toBeVisible();
    // штамп в правом нижнем углу листа
    const canvasBox = (await canvasOf(page).boundingBox())!;
    const box = (await stamp.boundingBox())!;

    expect(box.x + box.width / 2).toBeGreaterThan(canvasBox.x + canvasBox.width / 2);
    expect(box.y + box.height / 2).toBeGreaterThan(canvasBox.y + canvasBox.height / 2);

    // вторая схема: номер листа «2 of 2» у неё, и «1 of 2» у первой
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

// SSD-479 CT-T6, группа «отмена»: US-15 — S-15.1…S-15.3, S-15.5…S-15.9 (FR-89…FR-95). Критерий 3 тикета:
// после отмены удаления связи и узла ОБА файла на «диске» хранилища побайтно равны состоянию до удаления (после
// сохранения). S-15.4 — в export-*.spec.ts, S-15.10 — в compat-*.spec.ts.
import { expect, test, type Page } from '@playwright/test';
import { nodeByName, selectNode, setName, setType, byTestId } from '@tests/e2e/editor/support';
import {
  PROFILE,
  TOKEN,
  blurField,
  box,
  contractsOnDisk,
  diskText,
  dragNode,
  rows,
  saved,
  schemaPathOf,
  tokenWorld,
  type UnknownRecord,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, fileText, http, openWorld, selectEdge, type World } from './support/world';

test.use({ locale: 'en-US' });

// видимая кнопка: лист со своей верхней панелью может оставаться в DOM скрытым
function undoButton(page: Page) {
  return page.locator('[data-testid=btn-undo]:visible');
}

function backToSchema(page: Page) {
  return page.getByRole('button', { name: 'Back to schema' }).click();
}

/** Пять контрактов связи (критерий 1 US-15): «Выдача токена», «Профиль» и ещё три. */
const FIVE: UnknownRecord[] = [
  TOKEN,
  PROFILE,
  http('c_3', { title: 'Logout', method: 'POST', path: '/logout' }),
  http('c_4', { title: 'Refresh', method: 'POST', path: '/oauth/refresh' }),
  http('c_5', { title: 'Keys', method: 'GET', path: '/.well-known/jwks.json' }),
];

/**
 * Оба файла переписаны самим приложением (иначе «до» — текст теста, а не сериализатора): правка названия
 * контракта и её отмена пишут C, сдвиг узла пишет S. Возвращает байты S и C после «Saved».
 */
async function settle(
  page: Page,
  contractsPath: string,
): Promise<{ schemaText: string; contractsText: string }> {
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(byTestId(page, 'contract-editor'), 'Title').fill('Issue token!');
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.title === 'Issue token!',
  );
  await blurField(page);
  await undoButton(page).click();
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.title === 'Issue token',
  );
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await backToSchema(page);
  const schemaBefore = await fileText(page, schemaPathOf(contractsPath));

  await dragNode(page, nodeByName(page, 'Billing'), { dx: 60, dy: 0 });
  await diskText(
    page,
    schemaPathOf(contractsPath),
    (text) => text !== null && text !== schemaBefore,
  );
  await saved(page);

  return {
    schemaText: (await fileText(page, schemaPathOf(contractsPath)))!,
    contractsText: (await fileText(page, contractsPath))!,
  };
}

test('S-15.1 удаление связи с 5 контрактами без диалога и одна отмена: S и C побайтно как до удаления', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, tokenWorld(FIVE));
  const before = await settle(page, contractsPath);

  await selectEdge(page, 'Web App', 'Auth Service');
  await byTestId(page, 'inspector-delete').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-testid=canvas-edge][data-edge-id="e_web_auth"]')).toHaveCount(0);
  await diskText(
    page,
    schemaPathOf(contractsPath),
    (text) => text !== null && !text.includes('e_web_auth'),
  );
  await saved(page);
  // FR-89: удаление связи не пишет C
  expect(await fileText(page, contractsPath)).toBe(before.contractsText);
  await undoButton(page).click();
  await expect(page.locator('[data-testid=canvas-edge][data-edge-id="e_web_auth"]')).toHaveCount(1);
  await diskText(page, schemaPathOf(contractsPath), (text) => text === before.schemaText);
  await saved(page);
  expect(await fileText(page, schemaPathOf(contractsPath))).toBe(before.schemaText);
  expect(await fileText(page, contractsPath)).toBe(before.contractsText);
  // контракты со всем содержимым — и в интерфейсе
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(5);
});

test('S-15.2 удаление узла удаляет контракты его связей; одна отмена возвращает узел, связь и контракты побайтно', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, tokenWorld([TOKEN, PROFILE]));
  const before = await settle(page, contractsPath);

  await selectNode(page, nodeByName(page, 'Auth Service'));
  await byTestId(page, 'inspector-delete').click();
  await expect(nodeByName(page, 'Auth Service')).toHaveCount(0);
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(0);
  await diskText(
    page,
    schemaPathOf(contractsPath),
    (text) => text !== null && !text.includes('n_auth'),
  );
  await saved(page);
  await undoButton(page).click();
  await expect(nodeByName(page, 'Auth Service')).toHaveCount(1);
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(2);
  await diskText(page, schemaPathOf(contractsPath), (text) => text === before.schemaText);
  await saved(page);
  expect(await fileText(page, schemaPathOf(contractsPath))).toBe(before.schemaText);
  expect(await fileText(page, contractsPath)).toBe(before.contractsText);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(2);
});

test('S-15.3 смена типа связи HTTP → gRPC → HTTP: контракты на месте, отметка только у чужой формы', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, tokenWorld([TOKEN, PROFILE]));

  await selectEdge(page, 'Web App', 'Auth Service');
  await setType(page, 'gRPC');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Contracts\s*2$/);
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(2);

  for (let i = 0; i < 2; i++) {
    await expect(rows(page).nth(i)).toContainText('HTTP form, connection type gRPC');
  }

  await page.getByRole('button', { name: 'Add contract' }).click();
  const contractsFile = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.length === 3,
  );

  expect(contractsFile.edges.e_web_auth![2]!.form).toBe('grpc');
  // старые контракты не тронуты
  expect(contractsFile.edges.e_web_auth!.slice(0, 2)).toEqual([TOKEN, PROFILE]);
  await page.getByRole('button', { name: 'Back to list' }).click();
  await backToSchema(page);
  await selectEdge(page, 'Web App', 'Auth Service');
  await setType(page, 'HTTP');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).filter({ hasText: /form, connection type/ })).toHaveCount(1);
  await expect(rows(page).nth(2)).toContainText('gRPC form, connection type HTTP');
  await expect(rows(page).nth(0)).not.toContainText('form, connection type');
});

const QUEUE_WORLD: World = {
  nodes: [
    { id: 'n_o', type: 'service', name: 'Order Service', x: 60, y: 80 },
    { id: 'n_q', type: 'queue', name: 'Orders Queue', x: 380, y: 80 },
    { id: 'n_b', type: 'service', name: 'Billing', x: 700, y: 80 },
  ],
  edges: [
    { id: 'e_oq', type: 'async', from: 'n_o', to: 'n_q' },
    { id: 'e_qb', type: 'async', from: 'n_q', to: 'n_b' },
  ],
  contracts: {
    e_oq: [
      {
        id: 'm1',
        form: 'async',
        name: 'OrderCreated',
        channel: 'orders',
        direction: 'forward',
        payload: [{ id: 'p1', name: 'orderId', type: 'string', required: true }],
      },
    ],
    e_qb: [
      {
        id: 'm2',
        form: 'async',
        name: 'OrderCreated',
        channel: 'orders',
        direction: 'forward',
        payload: [{ id: 'p1', name: 'orderId', type: 'string', required: true }],
      },
    ],
  },
};

test('S-15.5 очередь перестаёт быть очередью: сообщения на обеих связях со всеми полями; отмена — снова общее', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, QUEUE_WORLD);

  await selectEdge(page, 'Order Service', 'Orders Queue');
  await enterContracts(page);
  await expect(page.getByText(/used on 2 connections of this queue/)).toHaveCount(0); // список
  await backToSchema(page);
  await selectNode(page, nodeByName(page, 'Orders Queue'));
  await setType(page, 'Service');
  await expect(nodeByName(page, 'Orders Queue')).toHaveAttribute('data-node-type', 'service');
  const contractsFile = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => (contractsFile.edges.e_oq?.length ?? 0) > 0,
  );

  for (const edgeId of ['e_oq', 'e_qb']) {
    const message = contractsFile.edges[edgeId]!.find(
      (contract) => contract.name === 'OrderCreated',
    )!;

    expect(message).toMatchObject({ form: 'async', channel: 'orders', direction: 'forward' });
    expect(JSON.stringify(message)).toContain('orderId');
  }

  // в интерфейсе: сообщение на связи Order Service → Orders Queue — уже не общее сообщение очереди
  await selectEdge(page, 'Order Service', 'Orders Queue');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await expect(page.getByRole('article')).toContainText('orderId');
  await expect(page.getByText(/used on \d+ connections? of this queue/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to list' }).click();
  await backToSchema(page);
  await undoButton(page).click();
  await expect(nodeByName(page, 'Orders Queue')).toHaveAttribute('data-node-type', 'queue');
  await selectEdge(page, 'Order Service', 'Orders Queue');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  // контроль того же запроса: общее сообщение очереди снова видно
  await expect(page.getByText(/used on 2 connections of this queue/)).toHaveCount(1);
});

test('S-15.6 узел становится очередью, описания расходятся: поля сохранены, у обоих предупреждение', async ({
  page,
}) => {
  const world: World = {
    nodes: [
      { id: 'n_a', type: 'service', name: 'A', x: 60, y: 80 },
      { id: 'n_h', type: 'service', name: 'Hub', x: 380, y: 80 },
      { id: 'n_bb', type: 'service', name: 'B', x: 700, y: 80 },
    ],
    edges: [
      { id: 'e_ah', type: 'async', from: 'n_a', to: 'n_h' },
      { id: 'e_hb', type: 'async', from: 'n_h', to: 'n_bb' },
    ],
    contracts: {
      e_ah: [
        {
          id: 'g1',
          form: 'async',
          name: 'Ping',
          channel: 'ch',
          direction: 'forward',
          payload: [{ id: 'x1', name: 'x', type: 'string' }],
        },
      ],
      e_hb: [
        {
          id: 'g2',
          form: 'async',
          name: 'Ping',
          channel: 'ch',
          direction: 'forward',
          payload: [{ id: 'y1', name: 'y', type: 'string' }],
        },
      ],
    },
  };
  const { contractsPath } = await openWorld(page, world);

  // вход читает C (иначе контрактов в сессии нет); затем — смена типа на схеме
  await selectEdge(page, 'A', 'Hub');
  await enterContracts(page);
  await backToSchema(page);
  await selectNode(page, nodeByName(page, 'Hub'));
  await setType(page, 'Queue');
  await expect(nodeByName(page, 'Hub')).toHaveAttribute('data-node-type', 'queue');
  await saved(page);
  const text = (await fileText(page, contractsPath))!;

  expect(text).toContain('"x"');
  expect(text).toContain('"y"');
  const CONFLICT =
    'The queue already has a message with this channel and name but a different description';

  for (const [from, to] of [
    ['A', 'Hub'],
    ['Hub', 'B'],
  ] as const) {
    await selectEdge(page, from, to);
    await enterContracts(page);
    await rows(page).first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByText(CONFLICT)).not.toHaveCount(0);
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await backToSchema(page);
  }
});

test('S-15.7 узел становится заметкой: подтверждение, одна отмена возвращает связь и 2 контракта', async ({
  page,
}) => {
  const world = tokenWorld([TOKEN, PROFILE]);

  world.edges = world.edges.filter((edge) => edge.id === 'e_web_auth');
  const { contractsPath } = await openWorld(page, world);

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await backToSchema(page);
  await selectNode(page, nodeByName(page, 'Auth Service'));
  await page.evaluate(() => window.__SSD_TEST__!.startLog());
  await setType(page, 'Note');
  await expect(byTestId(page, 'change-type-confirm')).toContainText('1 edge');
  await byTestId(page, 'change-type-confirm-ok').click();
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(0);
  await undoButton(page).click();
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(1);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(2);
  await saved(page);
  // FR-89/FR-90: ни удаление связей сменой типа, ни отмена не переписывают C (журнал ручки с начала шага)
  const writes = (await page.evaluate(() => window.__SSD_TEST__!.takeLog())).filter(
    (entry) => entry.path === contractsPath && !/read|exists|stat|list/i.test(entry.op),
  );

  expect(writes).toEqual([]);
  await expect(rows(page)).toHaveCount(2);
});

test('S-15.7 (Should, FR-92) текст диалога смены на Note называет число удаляемых контрактов', async ({
  page,
}) => {
  // FR-92, решение владельца 2026-12-20 (вариант A): «…Will be removed from this node: N edges and M contracts.»
  const world = tokenWorld([TOKEN, PROFILE]);

  world.edges = world.edges.filter((edge) => edge.id === 'e_web_auth');
  await openWorld(page, world);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await backToSchema(page);
  await selectNode(page, nodeByName(page, 'Auth Service'));
  await setType(page, 'Note');
  await expect(byTestId(page, 'change-type-confirm')).toContainText(
    'Type “Note” takes no edges. Will be removed from this node: 1 edge and 2 contracts.',
  );
});

test('S-15.8 переименование узла: путь и деталь называют новое имя', async ({ page }) => {
  await openWorld(page, tokenWorld([TOKEN, PROFILE]), { schemaName: 'Overview' });
  await selectNode(page, nodeByName(page, 'Auth Service'));
  await setName(page, 'Identity');
  await blurField(page);
  await selectEdge(page, 'Web App', 'Identity');
  await enterContracts(page);
  const trail = page.getByRole('navigation', { name: 'Contracts' });

  // «<проект> / <схема> / <связь>»: проект — кнопка выхода к проектам перед путём, разделители «/»
  await expect(byTestId(page, 'btn-back')).toContainText('Chat');
  await expect(trail).toHaveText('/Overview/Web App → Identity · HTTP');
  await expect(byTestId(page, 'contracts-sides')).toContainText('Identity');
  await expect(byTestId(page, 'contracts-sides')).toContainText('Service · provider');
  await rows(page).first().locator('[data-row-key]').click();
  await expect(page.getByRole('article')).toContainText('Identity');
  await expect(page.getByRole('article')).not.toContainText('Auth Service');
});

test('S-15.9 незнакомая форма из новой версии: запись в C не меняется, в списке «unknown form», только чтение', async ({
  page,
}) => {
  const GRAPHQL: UnknownRecord = {
    // ключи в каноническом порядке (так файл пишет и более новая версия); значения — с вложенностью и Юникодом
    form: 'graphql',
    future: { nested: [1, 'two', { three: true }], ключ: 'значение' },
    id: 'c_gql',
    operation: 'query Viewer { me { id } }',
    title: 'Viewer query',
  };
  const { contractsPath } = await openWorld(page, tokenWorld([TOKEN, GRAPHQL]));

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  const gqlRow = rows(page).filter({ hasText: 'Viewer query' });

  await expect(gqlRow).toContainText('unknown form');
  // правка другого контракта и явное сохранение
  await rows(page).filter({ hasText: 'Issue token' }).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(byTestId(page, 'contract-editor'), 'Title').fill('Issue token v2');
  await blurField(page);
  await byTestId(page, 'btn-save').click();
  const contractsFile = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.title === 'Issue token v2',
  );

  expect(contractsFile.edges.e_web_auth![1]).toEqual(GRAPHQL);
  expect(Object.keys(contractsFile.edges.e_web_auth![1]!)).toEqual(Object.keys(GRAPHQL));
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await rows(page).filter({ hasText: 'Viewer query' }).locator('[data-row-key]').click();
  await expect(page.getByRole('article')).toBeVisible();
  await expect(page.getByRole('article')).toContainText('unknown form');
  await expect(page.getByRole('article').getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  // контроль того же запроса: у знакомой формы кнопка правки есть
  await page.getByRole('button', { name: 'Back to list' }).click();
  await rows(page).filter({ hasText: 'Issue token v2' }).locator('[data-row-key]').click();
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(1);
});

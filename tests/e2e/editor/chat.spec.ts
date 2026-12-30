import { expect, test } from '@playwright/test';
import {
  EDGE_LABEL,
  NODE_LABEL,
  NODE_TYPES,
  blank,
  canvasOf,
  connect,
  counts,
  edges,
  expectNodesApart,
  nodeByName,
  nodes,
  numberIn,
  openEmptySheet,
  place,
  selectEdgeVia,
  setType,
  byTestId,
  type EdgeType,
  type NodeType,
} from './support';

// Пример из спецификации §6 (эталон tests/fixtures/format/good/chat-full.schema.json).
// Координаты — центр узла относительно листа (900×828 в окне 1440×900); узел 184×64, заметка 184×88.
// Лист не перецентровывается: узлы стоят там, куда брошены, поэтому они целиком в пределах листа
// и не перекрываются; линия «клиент — чат-сервис» идёт ниже шлюза, а не через него.
const CHAT_NODES: { type: NodeType; name: string; x: number; y: number }[] = [
  { type: 'client', name: 'Web Client', x: 120, y: 330 },
  { type: 'gateway', name: 'API Gateway', x: 400, y: 230 },
  { type: 'service', name: 'Chat Service', x: 680, y: 330 },
  { type: 'cache', name: 'Presence Cache', x: 120, y: 110 },
  { type: 'database', name: 'Message Store', x: 680, y: 130 },
  { type: 'queue', name: 'Delivery Queue', x: 680, y: 540 },
  { type: 'external', name: 'Push Provider', x: 400, y: 540 },
  { type: 'note', name: 'Шардирование по chat_id', x: 120, y: 540 },
];

const CHAT_EDGES: {
  from: string;
  fromSide: 'top' | 'right' | 'bottom' | 'left';
  to: string;
  toSide: 'top' | 'right' | 'bottom' | 'left';
  type: EdgeType;
}[] = [
  { from: 'Web Client', fromSide: 'right', to: 'API Gateway', toSide: 'left', type: 'http' },
  { from: 'API Gateway', fromSide: 'right', to: 'Chat Service', toSide: 'left', type: 'grpc' },
  { from: 'Chat Service', fromSide: 'top', to: 'Message Store', toSide: 'bottom', type: 'data' },
  { from: 'Chat Service', fromSide: 'bottom', to: 'Delivery Queue', toSide: 'top', type: 'async' },
  {
    from: 'Delivery Queue',
    fromSide: 'left',
    to: 'Push Provider',
    toSide: 'right',
    type: 'generic',
  },
  // клиент -> чат-сервис: от верхней точки к верхней
  { from: 'Web Client', fromSide: 'top', to: 'Chat Service', toSide: 'top', type: 'websocket' },
];

test.describe('Редактор: сценарий «чат»', () => {
  test('E1: новая схема — пустой лист, палитра из 8 типов реестра', async ({ page }) => {
    await openEmptySheet(page);
    await expect(byTestId(page, 'node-count')).toContainText('0');
    await expect(byTestId(page, 'edge-count')).toContainText('0');
    await expect(nodes(page)).toHaveCount(0);
    const palette = page.locator('[data-testid=palette-item]');

    await expect(palette).toHaveCount(NODE_TYPES.length);
    const types = await palette.evaluateAll((elements) =>
      elements.map((element) => (element as HTMLElement).dataset.nodeType),
    );

    expect(types.sort()).toEqual([...NODE_TYPES].sort());

    // контроль: имя типа — из реестра, на экране
    for (const nodeType of NODE_TYPES) {
      await expect(
        page.locator(`[data-testid=palette-item][data-node-type=${nodeType}]`),
      ).toContainText(NODE_LABEL[nodeType]);
    }
  });

  test('E2, E3, П1: от пустого листа собрать «чат» — 7 узлов, заметка, 6 связей', async ({
    page,
  }) => {
    await openEmptySheet(page, 'Chat');

    for (const chatNode of CHAT_NODES) {
      await place(page, chatNode.type, chatNode.x, chatNode.y, chatNode.name);
    }

    await expect(nodes(page)).toHaveCount(8);
    await expectNodesApart(page);

    for (const chatEdge of CHAT_EDGES) {
      const before = await edges(page).count();

      await connect(
        page,
        nodeByName(page, chatEdge.from),
        chatEdge.fromSide,
        nodeByName(page, chatEdge.to),
        chatEdge.toSide,
      );
      await expect(edges(page), `связь ${chatEdge.from} -> ${chatEdge.to}`).toHaveCount(before + 1);
    }

    // типы связей: по умолчанию их назначает приложение, спецификация требует типы из §7
    for (const chatEdge of CHAT_EDGES) {
      await selectEdgeVia(page, nodeByName(page, chatEdge.from), chatEdge.to);
      await setType(page, EDGE_LABEL[chatEdge.type]);
      await expect(byTestId(page, 'inspector-type')).toContainText(EDGE_LABEL[chatEdge.type]);
    }

    await blank(page);

    // типы узлов
    const gotNodes = await nodes(page).evaluateAll((elements) =>
      elements.map((element) => ({
        type: (element as HTMLElement).dataset.nodeType,
        text: element.textContent ?? '',
      })),
    );

    for (const chatNode of CHAT_NODES) {
      const found = gotNodes.filter((gotNode) => gotNode.text.includes(chatNode.name));

      expect(found, chatNode.name).toHaveLength(1);
      expect(found[0]?.type, chatNode.name).toBe(chatNode.type);
    }

    expect(gotNodes.filter((gotNode) => gotNode.type === 'note')).toHaveLength(1);
    expect(gotNodes).toHaveLength(8);

    // типы связей: ровно 6, мультимножество равно эталону
    const gotEdges = await edges(page).evaluateAll((elements) =>
      elements.map((element) => (element as HTMLElement).dataset.edgeType),
    );

    expect(gotEdges.sort()).toEqual(CHAT_EDGES.map((chatEdge) => chatEdge.type).sort());

    // концы связей: у каждого узла в панели свойств столько строк связей, сколько у него связей в эталоне
    for (const chatNode of CHAT_NODES) {
      const expected = CHAT_EDGES.filter(
        (chatEdge) => chatEdge.from === chatNode.name || chatEdge.to === chatNode.name,
      );

      await nodeByName(page, chatNode.name).click();
      await expect(byTestId(page, 'inspector-edge-row'), chatNode.name).toHaveCount(
        expected.length,
      );

      for (const edge of expected) {
        const other = edge.from === chatNode.name ? edge.to : edge.from;
        const row = byTestId(page, 'inspector-edge-row').filter({ hasText: other });

        await expect(row, `${chatNode.name} <-> ${other}`).toHaveCount(1);
        // направление: у начала связи она исходящая, у конца входящая; двусторонняя видна с обеих сторон
        const direction = await row.getAttribute('data-direction');
        const outgoing = edge.from === chatNode.name;

        expect(
          ['both', outgoing ? 'outgoing' : 'incoming'],
          `${chatNode.name} -> ${other}`,
        ).toContain(direction);
      }
    }

    await blank(page);

    // счётчики и штамп
    expect(await numberIn(byTestId(page, 'node-count'))).toBe(8);
    expect(await numberIn(byTestId(page, 'edge-count'))).toBe(6);
    const stamp = byTestId(page, 'title-block');

    await expect(stamp).toContainText('Chat');
    expect(await counts(page)).toEqual({ nodes: 8, edges: 6 });
    await expect(canvasOf(page)).toBeVisible();
  });
});

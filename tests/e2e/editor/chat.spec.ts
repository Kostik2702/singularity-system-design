import { expect, test, type Page } from '@playwright/test';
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

// The reference chat of tests/fixtures/format/good/chat-full.schema.json. Coordinates are node centres from the sheet
// corner, chosen so that nodes neither overlap nor leave the sheet and no line runs through the gateway.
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
  // Client to chat service: from the top point to the top one, under the gateway
  { from: 'Web Client', fromSide: 'top', to: 'Chat Service', toSide: 'top', type: 'websocket' },
];

async function buildChat(page: Page): Promise<void> {
  await openEmptySheet(page, { project: 'Chat' });

  for (const chatNode of CHAT_NODES) {
    await place(page, chatNode);
  }

  await expect(nodes(page)).toHaveCount(8);
  await expectNodesApart(page);

  for (const chatEdge of CHAT_EDGES) {
    const before = await edges(page).count();

    await connect(
      page,
      { node: nodeByName(page, chatEdge.from), side: chatEdge.fromSide },
      { node: nodeByName(page, chatEdge.to), side: chatEdge.toSide },
    );
    await expect(edges(page), `edge ${chatEdge.from} → ${chatEdge.to}`).toHaveCount(before + 1);
  }

  // The app gives every new link a default type, and the reference chat needs its own types
  for (const chatEdge of CHAT_EDGES) {
    await selectEdgeVia(page, nodeByName(page, chatEdge.from), chatEdge.to);
    await setType(page, EDGE_LABEL[chatEdge.type]);
    await expect(byTestId(page, 'inspector-type')).toContainText(EDGE_LABEL[chatEdge.type]);
  }

  await blank(page);
}

test.describe('Editor: the "chat" scenario', () => {
  test('a new schema has an empty sheet and a palette of the 8 registry types', async ({
    page,
  }) => {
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

    // Control: the type name from the registry is on screen
    for (const nodeType of NODE_TYPES) {
      await expect(
        page.locator(`[data-testid=palette-item][data-node-type=${nodeType}]`),
      ).toContainText(NODE_LABEL[nodeType]);
    }
  });

  test('building the "chat" from an empty sheet: 7 nodes, a note, 6 edges', async ({ page }) => {
    await buildChat(page);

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

    const gotEdges = await edges(page).evaluateAll((elements) =>
      elements.map((element) => (element as HTMLElement).dataset.edgeType),
    );

    expect(gotEdges.sort()).toEqual(CHAT_EDGES.map((chatEdge) => chatEdge.type).sort());
  });

  test('the built "chat" has correct edge ends, counters and title block', async ({ page }) => {
    await buildChat(page);

    // Every node lists as many link rows in the properties panel as it has links in the reference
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
        // The start of a link sees it as outgoing and the end as incoming; a two-way link reads so from both sides
        const direction = await row.getAttribute('data-direction');
        const isOutgoing = edge.from === chatNode.name;

        expect(
          ['both', isOutgoing ? 'outgoing' : 'incoming'],
          `${chatNode.name} -> ${other}`,
        ).toContain(direction);
      }
    }

    await blank(page);

    expect(await numberIn(byTestId(page, 'node-count'))).toBe(8);
    expect(await numberIn(byTestId(page, 'edge-count'))).toBe(6);
    const stamp = byTestId(page, 'title-block');

    await expect(stamp).toContainText('Chat');
    expect(await counts(page)).toEqual({ nodes: 8, edges: 6 });
    await expect(canvasOf(page)).toBeVisible();
  });
});

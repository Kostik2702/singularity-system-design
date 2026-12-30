import { beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n } from '@/i18n';
import { NODE_TYPE_KEYS } from '@/model/registry';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { layoutPosition } from '@/canvas/geometry';
import { nodeData, nodeHeight, canTakeEdges } from '@/canvas/node/node-look';
import { FLOW_NODE_TYPE, createFlowNodes, toFlowNodes } from './flow-nodes';

const none = new Set<string>();

beforeAll(() => {
  initI18n('en');
});

describe('toFlowNodes', () => {
  it('maps every schema node, in order, to a node of the sheet with its layout position', () => {
    const nodes = toFlowNodes(sampleSchema(), none);

    expect(nodes.map((node) => node.id)).toEqual(['n_ui', 'n_ext', 'n_note', 'n_odd']);
    expect(nodes.map((node) => node.position)).toEqual([
      { x: 0, y: 0 },
      { x: 240, y: 0 },
      { x: 0, y: 120 },
      { x: 240, y: 120 },
    ]);

    for (const node of nodes) {
      expect(node.type).toBe(FLOW_NODE_TYPE);
      // Numbers of the mockup, written out: a note is 184x88, every other node 184x64
      const height = node.id === 'n_note' ? 88 : 64;

      expect(node.width).toBe(184);
      expect(node.height).toBe(height);
      // React Flow refuses to drag a node it has no measured size for
      expect(node.measured).toEqual({ width: 184, height });
    }
  });

  it('lets every node but the note take part in a connection', () => {
    const nodes = toFlowNodes(sampleSchema(), none);

    expect(nodes.map((node) => [node.id, node.connectable])).toEqual([
      ['n_ui', true],
      ['n_ext', true],
      ['n_note', false],
      ['n_odd', true],
    ]);
  });

  it('carries the stored type key, name, and the icon and colour of the type', () => {
    const [client] = toFlowNodes(sampleSchema(), none);

    expect(client?.data).toEqual({
      name: 'Chat UI',
      typeKey: 'client',
      look: 'standard',
      icon: 'client',
      colorToken: 'node-client',
    });
  });

  it('marks exactly the selected ids as selected', () => {
    const nodes = toFlowNodes(sampleSchema(), new Set(['n_ext', 'n_odd']));

    expect(nodes.map((node) => [node.id, node.selected])).toEqual([
      ['n_ui', false],
      ['n_ext', true],
      ['n_note', false],
      ['n_odd', true],
    ]);
  });

  it('ignores selected ids that are not in the schema', () => {
    const nodes = toFlowNodes(sampleSchema(), new Set(['ghost']));

    expect(nodes).toHaveLength(4);
    expect(nodes.some((node) => node.selected)).toBe(false);
  });

  it('draws a type the registry does not know with the generic look and keeps its key', () => {
    const odd = toFlowNodes(sampleSchema(), none).find((node) => node.id === 'n_odd');

    expect(odd?.data.look).toBe('unknown');
    expect(odd?.data.typeKey).toBe('teleporter');
    expect(odd?.data.icon).toBe('external');
    expect(odd?.data.colorToken).toBe('node-external');
  });

  it('gives external and note their own look, and every other known type the standard one', () => {
    const looks = (type: string) => nodeData({ id: 'x', type, name: 'X' }).look;

    expect(looks('external')).toBe('external');
    expect(looks('note')).toBe('note');

    for (const type of ['client', 'service', 'database', 'cache', 'queue', 'gateway']) {
      expect(looks(type)).toBe('standard');
    }
  });

  it.each(['constructor', 'toString', '__proto__', ''])(
    'treats the type key "%s" as unknown, not as something inherited',
    (type) => {
      expect(nodeData({ id: 'x', type, name: 'X' }).look).toBe('unknown');
    },
  );

  it('prefers a position held during a drag over the layout, for that node only', () => {
    const dragged = new Map([['n_ui', { x: 36, y: 48 }]]);
    const nodes = toFlowNodes(sampleSchema(), none, { dragged });

    expect(nodes[0]?.position).toEqual({ x: 36, y: 48 });
    expect(nodes[1]?.position).toEqual({ x: 240, y: 0 });
  });

  it('puts a node without a layout entry at the origin instead of failing', () => {
    const schema = sampleSchema();

    delete schema.layout.nodes['n_ext'];
    expect(toFlowNodes(schema, none)[1]?.position).toEqual({ x: 0, y: 0 });
  });

  it('does not read an inherited property as the layout of a node called "constructor"', () => {
    const schema = sampleSchema();

    schema.nodes.push({ id: 'constructor', type: 'service', name: 'Odd id' });
    expect(layoutPosition(schema, 'constructor')).toEqual({ x: 0, y: 0 });
  });

  it('does not draw edges and does not fail when the schema has some', () => {
    const schema = sampleSchema();

    expect(schema.edges).toHaveLength(1);
    expect(toFlowNodes(schema, none)).toHaveLength(4);
  });

  it('returns an empty list for an empty schema', () => {
    const schema = sampleSchema();

    schema.nodes = [];
    schema.edges = [];
    schema.layout = { nodes: {}, edges: {} };
    expect(toFlowNodes(schema, none)).toEqual([]);
  });
});

describe('takesEdges', () => {
  it('is false only for the note', () => {
    expect(
      ['client', 'external', 'database', 'teleporter', 'constructor'].map(canTakeEdges),
    ).toEqual([true, true, true, true, true]);
    expect(canTakeEdges('note')).toBe(false);
  });
});

describe('nodeHeight', () => {
  // Numbers of the mockup, written out: a note is 88 px tall, every other node 64 px
  const expected: Record<string, number> = {
    client: 64,
    service: 64,
    database: 64,
    cache: 64,
    queue: 64,
    gateway: 64,
    external: 64,
    note: 88,
  };

  it('lists every type of the registry, so a new type has to be given a height here', () => {
    expect(Object.keys(expected).sort()).toEqual([...NODE_TYPE_KEYS].sort());
  });

  it.each(Object.entries(expected))('is %s -> %i px', (typeKey, height) => {
    expect(nodeHeight(typeKey)).toBe(height);
  });

  // A type the registry does not know is drawn as an ordinary node, never as a note
  it.each(['teleporter', '', 'Note', 'constructor', '__proto__', 'toString'])(
    'is 64 px for the unknown type %j',
    (typeKey) => {
      expect(nodeHeight(typeKey)).toBe(64);
    },
  );
});

describe('the spoken name of a node', () => {
  it('names the kind of object and the node', () => {
    expect(toFlowNodes(sampleSchema(), none).map((node) => node.ariaLabel)).toEqual([
      'Node Chat UI',
      'Node Payments',
      'Node Remember the retries',
      'Node Mystery',
    ]);
  });

  it('is in the language it is made in', () => {
    const t = i18n.getFixedT('ru');
    const nodes = createFlowNodes({
      node: (name) => t('editor.canvas.node', { name }),
      edge: () => '',
    })(sampleSchema(), none);

    expect(nodes[0]?.ariaLabel).toBe('Узел Chat UI');
    const uk = i18n.getFixedT('uk');

    expect(
      createFlowNodes({ node: (name) => uk('editor.canvas.node', { name }), edge: () => '' })(
        sampleSchema(),
        none,
      )[0]?.ariaLabel,
    ).toBe('Вузол Chat UI');
  });
});

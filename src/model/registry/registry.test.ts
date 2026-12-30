import { describe, expect, it } from 'vitest';
import {
  COLOR_TOKEN_NAMES,
  EDGE_TYPES,
  EDGE_TYPE_KEYS,
  ICON_NAMES,
  NODE_TYPES,
  NODE_TYPE_KEYS,
  edgeArrow,
  getEdgeType,
  getNodeType,
  isEdgeTypeKey,
  isNodeTypeKey,
} from './index';

const TECH = [{ key: 'tech', labelKey: 'registry.field.tech', kind: 'text' }];

const EXPECTED_NODES = [
  {
    key: 'client',
    label: 'Client',
    icon: 'client',
    colorToken: 'node-client',
    isSemantic: true,
    canTakeEdges: true,
    fields: TECH,
  },
  {
    key: 'service',
    label: 'Service',
    icon: 'service',
    colorToken: 'node-service',
    isSemantic: true,
    canTakeEdges: true,
    fields: TECH,
  },
  {
    key: 'database',
    label: 'Database',
    icon: 'database',
    colorToken: 'node-database',
    isSemantic: true,
    canTakeEdges: true,
    fields: TECH,
  },
  {
    key: 'cache',
    label: 'Cache',
    icon: 'cache',
    colorToken: 'node-cache',
    isSemantic: true,
    canTakeEdges: true,
    fields: TECH,
  },
  {
    key: 'queue',
    label: 'Queue',
    icon: 'queue',
    colorToken: 'node-queue',
    isSemantic: true,
    canTakeEdges: true,
    fields: TECH,
  },
  {
    key: 'gateway',
    label: 'Gateway',
    icon: 'gateway',
    colorToken: 'node-gateway',
    isSemantic: true,
    canTakeEdges: true,
    fields: TECH,
  },
  {
    key: 'external',
    label: 'External',
    icon: 'external',
    colorToken: 'node-external',
    isSemantic: true,
    canTakeEdges: true,
    fields: [],
  },
  {
    key: 'note',
    label: 'Note',
    icon: 'note',
    colorToken: 'note-border',
    isSemantic: false,
    canTakeEdges: false,
    fields: [],
  },
];

const EXPECTED_EDGES = [
  { key: 'http', label: 'HTTP', line: 'solid', arrows: 'end', fields: [] },
  { key: 'websocket', label: 'WebSocket', line: 'solid', arrows: 'both', fields: [] },
  { key: 'grpc', label: 'gRPC', line: 'solid', arrows: 'end', fields: [] },
  { key: 'async', label: 'Async', line: 'dashed', arrows: 'end', fields: [] },
  { key: 'data', label: 'Data', line: 'solid', arrows: 'end', fields: [] },
  { key: 'generic', label: 'Generic', line: 'solid', arrows: 'end', fields: [] },
];

const UNKNOWN = [
  'mystery',
  '',
  'Service',
  'constructor',
  'toString',
  '__proto__',
  'hasOwnProperty',
  'valueOf',
];

describe('registry lists', () => {
  it('node keys are in palette order', () => {
    expect([...NODE_TYPE_KEYS]).toEqual(EXPECTED_NODES.map((expectedNode) => expectedNode.key));
    expect(NODE_TYPES.map((nodeType) => nodeType.key)).toEqual(
      EXPECTED_NODES.map((expectedNode) => expectedNode.key),
    );
  });

  it('edge keys are in list order', () => {
    expect([...EDGE_TYPE_KEYS]).toEqual(EXPECTED_EDGES.map((expectedEdge) => expectedEdge.key));
    expect(EDGE_TYPES.map((edgeType) => edgeType.key)).toEqual(
      EXPECTED_EDGES.map((expectedEdge) => expectedEdge.key),
    );
  });

  it('every node type matches the contract', () => {
    expect(NODE_TYPES).toEqual(EXPECTED_NODES);

    for (const expected of EXPECTED_NODES) {
      expect(getNodeType(expected.key)).toEqual(expected);
    }
  });

  it('every edge type matches the contract', () => {
    expect(EDGE_TYPES).toEqual(EXPECTED_EDGES);

    for (const expected of EXPECTED_EDGES) {
      expect(getEdgeType(expected.key)).toEqual(expected);
    }
  });

  it('only note is non-semantic', () => {
    expect(
      NODE_TYPES.filter((nodeType) => !nodeType.isSemantic).map((nodeType) => nodeType.key),
    ).toEqual(['note']);
  });

  it('only note takes no edges, each type says so', () => {
    expect(
      NODE_TYPES.filter((nodeType) => !nodeType.canTakeEdges).map((nodeType) => nodeType.key),
    ).toEqual(['note']);

    for (const key of NODE_TYPE_KEYS) {
      expect(getNodeType(key).canTakeEdges).toBe(key !== 'note');
    }
  });

  it('known keys are recognised by the guards', () => {
    expect(NODE_TYPE_KEYS.every(isNodeTypeKey)).toBe(true);
    expect(EDGE_TYPE_KEYS.every(isEdgeTypeKey)).toBe(true);
    expect(isNodeTypeKey('http')).toBe(false);
    expect(isEdgeTypeKey('client')).toBe(false);
  });
});

describe('unknown keys', () => {
  it.each(UNKNOWN)('node %j gives the generic description', (key) => {
    expect(isNodeTypeKey(key)).toBe(false);
    expect(getNodeType(key)).toEqual({
      key,
      label: key,
      icon: 'external',
      colorToken: 'node-external',
      isSemantic: true,
      canTakeEdges: true,
      fields: [],
    });
  });

  it.each(UNKNOWN)('edge %j gives the generic look', (key) => {
    expect(isEdgeTypeKey(key)).toBe(false);
    expect(getEdgeType(key)).toEqual({ key, label: key, line: 'solid', arrows: 'end', fields: [] });
  });
});

describe('icon and color token names', () => {
  it('lists are written out by hand', () => {
    expect([...ICON_NAMES]).toEqual([
      'client',
      'service',
      'database',
      'cache',
      'queue',
      'gateway',
      'external',
      'note',
    ]);
    expect([...COLOR_TOKEN_NAMES]).toEqual([
      'node-client',
      'node-service',
      'node-database',
      'node-cache',
      'node-queue',
      'node-gateway',
      'node-external',
      'note-border',
    ]);
  });

  it('every icon and colorToken, also of the generic type, is in the lists', () => {
    const icons: readonly string[] = ICON_NAMES;
    const tokens: readonly string[] = COLOR_TOKEN_NAMES;

    for (const nodeType of [...NODE_TYPES, getNodeType('mystery')]) {
      expect(icons).toContain(nodeType.icon);
      expect(tokens).toContain(nodeType.colorToken);
    }
  });
});

describe('immutability', () => {
  it('descriptions and lists are frozen at runtime', () => {
    expect(Object.isFrozen(NODE_TYPES)).toBe(true);
    expect(Object.isFrozen(EDGE_TYPES)).toBe(true);

    for (const nodeType of NODE_TYPES) {
      expect(Object.isFrozen(nodeType)).toBe(true);
      expect(Object.isFrozen(nodeType.fields)).toBe(true);
    }

    for (const edgeType of EDGE_TYPES) {
      expect(Object.isFrozen(edgeType)).toBe(true);
    }

    expect(Object.isFrozen(getNodeType('mystery'))).toBe(true);
    expect(Object.isFrozen(getEdgeType('mystery'))).toBe(true);
  });

  it('a mutation does not compile', () => {
    const nodeType = getNodeType('client');

    expect(() => {
      // @ts-expect-error readonly property
      nodeType.label = 'x';
    }).toThrow();

    // @ts-expect-error readonly array has no push
    expect(() => nodeType.fields.push(nodeType.fields[0])).toThrow();
  });
});

describe('edgeArrow', () => {
  it('picks the arrow by the type registry for every type', () => {
    for (const edgeType of EDGE_TYPES) {
      expect(edgeArrow(edgeType.key)).toBe(edgeType.arrows === 'both' ? '↔' : '→');
    }

    expect(edgeArrow('websocket')).toBe('↔');
    expect(edgeArrow('http')).toBe('→');
  });

  it('gives the generic arrow for an unknown key', () => {
    expect(edgeArrow('no-such-type')).toBe('→');
  });
});

// @vitest-environment node
// the registry of node and link types of the PoC, see docs/concept-and-poc-plan.md
import { describe, expect, it } from 'vitest';
import {
  EDGE_TYPES,
  EDGE_TYPE_KEYS,
  NODE_TYPES,
  NODE_TYPE_KEYS,
  getEdgeType,
  getNodeType,
  isEdgeTypeKey,
  isNodeTypeKey,
} from '@/model/registry';
import { at, mustParseSchema, readFixture } from './support';

// The node types as the specification lists them
const SPEC_NODES: [string, string][] = [
  ['client', 'Client'],
  ['service', 'Service'],
  ['database', 'Database'],
  ['cache', 'Cache'],
  ['queue', 'Queue'],
  ['gateway', 'Gateway'],
  ['external', 'External'],
  ['note', 'Note'],
];
// The link types as the specification lists them
const SPEC_EDGES: [string, string][] = [
  ['http', 'HTTP'],
  ['websocket', 'WebSocket'],
  ['grpc', 'gRPC'],
  ['async', 'Async'],
  ['data', 'Data'],
  ['generic', 'Generic'],
];

describe('registry: its contents', () => {
  it('8 node types and 6 edge types, exactly those listed in the specification', () => {
    expect([...NODE_TYPE_KEYS].sort()).toEqual(SPEC_NODES.map(([nodeType]) => nodeType).sort());
    expect([...EDGE_TYPE_KEYS].sort()).toEqual(SPEC_EDGES.map(([edgeType]) => edgeType).sort());
    expect(NODE_TYPES).toHaveLength(8);
    expect(EDGE_TYPES).toHaveLength(6);
  });

  it.each(SPEC_NODES)('node %s: the key is known, the label "%s" is in English', (key, label) => {
    expect(isNodeTypeKey(key)).toBe(true);
    expect(getNodeType(key).key).toBe(key);
    expect(getNodeType(key).label).toBe(label);
  });

  it.each(SPEC_EDGES)('edge %s: the key is known, the label "%s" is in English', (key, label) => {
    expect(isEdgeTypeKey(key)).toBe(true);
    expect(getEdgeType(key).key).toBe(key);
    expect(getEdgeType(key).label).toBe(label);
  });

  it('Note is a note, the other nodes are semantic ones (it "does not go into the spec as an entity")', () => {
    expect(getNodeType('note').isSemantic).toBe(false);

    for (const [key] of SPEC_NODES.filter(([nodeType]) => nodeType !== 'note')) {
      expect(getNodeType(key).isSemantic).toBe(true);
    }
  });

  it('line kind: Async is dashed (an asynchronous message), HTTP is solid (request and response)', () => {
    expect(getEdgeType('async').line).toBe('dashed');
    expect(getEdgeType('http').line).toBe('solid');
  });

  it('there is an edge with arrows on both sides (a two-way connection)', () => {
    expect(EDGE_TYPES.some((edgeType) => edgeType.arrows === 'both')).toBe(true);
    expect(EDGE_TYPES.some((edgeType) => edgeType.arrows === 'end')).toBe(true);
  });

  it('keys are unique and lowercase: that is how they sit in the file ("type": "websocket")', () => {
    const keys = [
      ...NODE_TYPES.map((nodeType) => nodeType.key),
      ...EDGE_TYPES.map((edgeType) => edgeType.key),
    ];

    expect(new Set(NODE_TYPES.map((nodeType) => nodeType.key)).size).toBe(NODE_TYPES.length);
    expect(new Set(EDGE_TYPES.map((edgeType) => edgeType.key)).size).toBe(EDGE_TYPES.length);

    for (const key of keys) {
      expect(key).toBe(key.toLowerCase());
    }
  });
});

describe('the registry and the reference files agree', () => {
  it('chat-full uses all 8 node types and all 6 edge types, and the registry knows them all', () => {
    const model = mustParseSchema(readFixture('good', 'chat-full.schema.json'));

    expect(new Set(model.nodes.map((node) => node.type))).toEqual(new Set(NODE_TYPE_KEYS));
    expect(new Set(model.edges.map((edge) => edge.type))).toEqual(new Set(EDGE_TYPE_KEYS));

    for (const node of model.nodes) {
      expect(isNodeTypeKey(node.type)).toBe(true);
    }

    for (const edge of model.edges) {
      expect(isEdgeTypeKey(edge.type)).toBe(true);
    }
  });

  it('in the reference with unknown types the registry recognises only the known ones', () => {
    const model = mustParseSchema(readFixture('good', 'unknown-types.schema.json'));

    expect(model.nodes.filter((node) => isNodeTypeKey(node.type)).map((node) => node.id)).toEqual([
      'n_ok',
    ]);
    expect(model.edges.filter((edge) => isEdgeTypeKey(edge.type))).toEqual([]);
    expect(at(model, 'nodes.0.type')).toBe('quantum-bus');
  });
});

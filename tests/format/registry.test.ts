// @vitest-environment node
// Реестр типов PoC по спецификации §7 (опора для П3: что считается «известным», а что нет).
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
} from '../../src/model/registry';
import { at, mustParseSchema, readFixture } from './support';

// §7: «Узлы: Client, Service, Database, Cache, Queue, Gateway, External, Note.»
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
// §7: «Связи: HTTP, WebSocket, gRPC, Async, Data, Generic.»
const SPEC_EDGES: [string, string][] = [
  ['http', 'HTTP'],
  ['websocket', 'WebSocket'],
  ['grpc', 'gRPC'],
  ['async', 'Async'],
  ['data', 'Data'],
  ['generic', 'Generic'],
];

describe('Реестр: состав по §7', () => {
  it('8 типов узлов и 6 типов связей, ровно перечисленные в спецификации', () => {
    expect([...NODE_TYPE_KEYS].sort()).toEqual(SPEC_NODES.map(([k]) => k).sort());
    expect([...EDGE_TYPE_KEYS].sort()).toEqual(SPEC_EDGES.map(([k]) => k).sort());
    expect(NODE_TYPES).toHaveLength(8);
    expect(EDGE_TYPES).toHaveLength(6);
  });

  it.each(SPEC_NODES)('узел %s: ключ известен, название «%s» английское', (key, label) => {
    expect(isNodeTypeKey(key)).toBe(true);
    expect(getNodeType(key).key).toBe(key);
    expect(getNodeType(key).label).toBe(label);
  });

  it.each(SPEC_EDGES)('связь %s: ключ известен, название «%s» английское', (key, label) => {
    expect(isEdgeTypeKey(key)).toBe(true);
    expect(getEdgeType(key).key).toBe(key);
    expect(getEdgeType(key).label).toBe(label);
  });

  it('Note — заметка, остальные узлы — смысловые (§7: «в спеку как сущность не попадает»)', () => {
    expect(getNodeType('note').semantic).toBe(false);

    for (const [key] of SPEC_NODES.filter(([k]) => k !== 'note')) {
      expect(getNodeType(key).semantic).toBe(true);
    }
  });

  it('вид линии: Async — пунктир (асинхронное сообщение), HTTP — сплошная (запрос и ответ)', () => {
    expect(getEdgeType('async').line).toBe('dashed');
    expect(getEdgeType('http').line).toBe('solid');
  });

  it('есть связь со стрелками с двух сторон (двустороннее соединение)', () => {
    expect(EDGE_TYPES.some((e) => e.arrows === 'both')).toBe(true);
    expect(EDGE_TYPES.some((e) => e.arrows === 'end')).toBe(true);
  });

  it('ключи уникальны, регистр ключа строчный: так они лежат в файле (§6: "type": "websocket")', () => {
    const keys = [...NODE_TYPES.map((t) => t.key), ...EDGE_TYPES.map((t) => t.key)];

    expect(new Set(NODE_TYPES.map((t) => t.key)).size).toBe(NODE_TYPES.length);
    expect(new Set(EDGE_TYPES.map((t) => t.key)).size).toBe(EDGE_TYPES.length);

    for (const k of keys) {
      expect(k).toBe(k.toLowerCase());
    }
  });
});

describe('Реестр и эталоны согласованы', () => {
  it('chat-full использует все 8 типов узлов и все 6 типов связей, и все они известны реестру', () => {
    const model = mustParseSchema(readFixture('good', 'chat-full.schema.json'));

    expect(new Set(model.nodes.map((n) => n.type))).toEqual(new Set(NODE_TYPE_KEYS));
    expect(new Set(model.edges.map((e) => e.type))).toEqual(new Set(EDGE_TYPE_KEYS));

    for (const n of model.nodes) {
      expect(isNodeTypeKey(n.type)).toBe(true);
    }

    for (const e of model.edges) {
      expect(isEdgeTypeKey(e.type)).toBe(true);
    }
  });

  it('в эталоне с незнакомыми типами реестр узнаёт только известные', () => {
    const model = mustParseSchema(readFixture('good', 'unknown-types.schema.json'));

    expect(model.nodes.filter((n) => isNodeTypeKey(n.type)).map((n) => n.id)).toEqual(['n_ok']);
    expect(model.edges.filter((e) => isEdgeTypeKey(e.type))).toEqual([]);
    expect(at(model, 'nodes.0.type')).toBe('quantum-bus');
  });
});

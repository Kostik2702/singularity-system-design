import type {
  EdgeTypeDef,
  EdgeTypeKey,
  EdgeTypeLook,
  FieldDef,
  NodeIconName,
  NodeTypeDef,
  NodeTypeKey,
  NodeTypeTraits,
} from '../../common/types/model/registry';
import { FIELD_KIND } from '../../common/constants/model/field-kind';
import { EDGE_LINE } from '../../common/constants/model/edge-line';
import { EDGE_ARROWS } from '../../common/constants/model/edge-arrows';
import { NODE_TYPE } from '../../common/constants/model/node-type';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { EDGE_TYPE_KEYS, NODE_TYPE_KEYS } from './types';

const TECH_FIELD: FieldDef = Object.freeze({
  key: 'tech',
  labelKey: 'registry.field.tech',
  kind: FIELD_KIND.text,
});

function node(key: NodeTypeKey, label: string, traits: NodeTypeTraits): NodeTypeDef {
  return Object.freeze({
    key,
    label,
    icon: key satisfies NodeIconName,
    colorToken: traits.colorToken,
    semantic: traits.semantic ?? true,
    takesEdges: traits.takesEdges ?? true,
    fields: Object.freeze(traits.tech === false ? [] : [TECH_FIELD]),
  });
}

function edge(key: EdgeTypeKey, label: string, look: EdgeTypeLook = {}): EdgeTypeDef {
  const { line = EDGE_LINE.solid, arrows = EDGE_ARROWS.end } = look;

  return Object.freeze({ key, label, line, arrows, fields: Object.freeze([]) });
}

const NODE_DEFS: Readonly<Record<NodeTypeKey, NodeTypeDef>> = Object.freeze({
  client: node(NODE_TYPE.client, 'Client', { colorToken: 'node-client' }),
  service: node(NODE_TYPE.service, 'Service', { colorToken: 'node-service' }),
  database: node(NODE_TYPE.database, 'Database', { colorToken: 'node-database' }),
  cache: node(NODE_TYPE.cache, 'Cache', { colorToken: 'node-cache' }),
  queue: node(NODE_TYPE.queue, 'Queue', { colorToken: 'node-queue' }),
  gateway: node(NODE_TYPE.gateway, 'Gateway', { colorToken: 'node-gateway' }),
  external: node(NODE_TYPE.external, 'External', { colorToken: 'node-external', tech: false }),
  note: node(NODE_TYPE.note, 'Note', {
    colorToken: 'note-border',
    semantic: false,
    takesEdges: false,
    tech: false,
  }),
});

const EDGE_DEFS: Readonly<Record<EdgeTypeKey, EdgeTypeDef>> = Object.freeze({
  http: edge(EDGE_TYPE.http, 'HTTP'),
  websocket: edge(EDGE_TYPE.websocket, 'WebSocket', { arrows: EDGE_ARROWS.both }),
  grpc: edge(EDGE_TYPE.grpc, 'gRPC'),
  async: edge(EDGE_TYPE.async, 'Async', { line: EDGE_LINE.dashed }),
  data: edge(EDGE_TYPE.data, 'Data'),
  generic: edge(EDGE_TYPE.generic, 'Generic'),
});

/** Описания узлов в порядке палитры. */
export const NODE_TYPES: readonly NodeTypeDef[] = Object.freeze(
  NODE_TYPE_KEYS.map((k) => NODE_DEFS[k]),
);

/** Описания связей в порядке списка. */
export const EDGE_TYPES: readonly EdgeTypeDef[] = Object.freeze(
  EDGE_TYPE_KEYS.map((k) => EDGE_DEFS[k]),
);

// Собственные ключи, а не `key in obj`: constructor, toString, __proto__ - незнакомые.
export function isNodeTypeKey(key: string): key is NodeTypeKey {
  return Object.hasOwn(NODE_DEFS, key);
}

export function isEdgeTypeKey(key: string): key is EdgeTypeKey {
  return Object.hasOwn(EDGE_DEFS, key);
}

/** Описание типа узла; незнакомый ключ даёт обобщённое описание, не ошибку. */
export function getNodeType(key: string): NodeTypeDef {
  if (isNodeTypeKey(key)) {
    return NODE_DEFS[key];
  }

  const { icon, colorToken } = NODE_DEFS.external;

  return Object.freeze({
    key,
    label: key,
    icon,
    colorToken,
    semantic: true,
    takesEdges: true,
    fields: Object.freeze([]),
  });
}

/** Стрелка связи в тексте: «↔» для двусторонних типов, «→» для остальных. */
export function edgeArrow(key: string): '↔' | '→' {
  return getEdgeType(key).arrows === EDGE_ARROWS.both ? '↔' : '→';
}

/** Описание типа связи; незнакомый ключ даёт вид generic с label, равным ключу. */
export function getEdgeType(key: string): EdgeTypeDef {
  if (isEdgeTypeKey(key)) {
    return EDGE_DEFS[key];
  }

  const { line, arrows } = EDGE_DEFS.generic;

  return Object.freeze({ key, label: key, line, arrows, fields: Object.freeze([]) });
}

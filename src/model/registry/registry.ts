import type {
  ColorTokenName,
  EdgeTypeDef,
  EdgeTypeKey,
  FieldDef,
  NodeIconName,
  NodeTypeDef,
  NodeTypeKey,
} from '../../common/types/model/registry';
import { EDGE_TYPE_KEYS, NODE_TYPE_KEYS } from './types';

const TECH_FIELD: FieldDef = Object.freeze({
  key: 'tech',
  labelKey: 'registry.field.tech',
  kind: 'text',
});

const node = (
  key: NodeTypeKey,
  label: string,
  colorToken: ColorTokenName,
  opts: { semantic?: boolean; takesEdges?: boolean; tech?: boolean } = {},
): NodeTypeDef =>
  Object.freeze({
    key,
    label,
    icon: key satisfies NodeIconName,
    colorToken,
    semantic: opts.semantic ?? true,
    takesEdges: opts.takesEdges ?? true,
    fields: Object.freeze(opts.tech === false ? [] : [TECH_FIELD]),
  });

const edge = (
  key: EdgeTypeKey,
  label: string,
  line: EdgeTypeDef['line'] = 'solid',
  arrows: EdgeTypeDef['arrows'] = 'end',
): EdgeTypeDef => Object.freeze({ key, label, line, arrows, fields: Object.freeze([]) });

const NODE_DEFS: Readonly<Record<NodeTypeKey, NodeTypeDef>> = Object.freeze({
  client: node('client', 'Client', 'node-client'),
  service: node('service', 'Service', 'node-service'),
  database: node('database', 'Database', 'node-database'),
  cache: node('cache', 'Cache', 'node-cache'),
  queue: node('queue', 'Queue', 'node-queue'),
  gateway: node('gateway', 'Gateway', 'node-gateway'),
  external: node('external', 'External', 'node-external', { tech: false }),
  note: node('note', 'Note', 'note-border', { semantic: false, takesEdges: false, tech: false }),
});

const EDGE_DEFS: Readonly<Record<EdgeTypeKey, EdgeTypeDef>> = Object.freeze({
  http: edge('http', 'HTTP'),
  websocket: edge('websocket', 'WebSocket', 'solid', 'both'),
  grpc: edge('grpc', 'gRPC'),
  async: edge('async', 'Async', 'dashed'),
  data: edge('data', 'Data'),
  generic: edge('generic', 'Generic'),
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
  return getEdgeType(key).arrows === 'both' ? '↔' : '→';
}

/** Описание типа связи; незнакомый ключ даёт вид generic с label, равным ключу. */
export function getEdgeType(key: string): EdgeTypeDef {
  if (isEdgeTypeKey(key)) {
    return EDGE_DEFS[key];
  }

  const { line, arrows } = EDGE_DEFS.generic;

  return Object.freeze({ key, label: key, line, arrows, fields: Object.freeze([]) });
}

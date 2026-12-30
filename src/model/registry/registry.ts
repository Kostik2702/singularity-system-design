import type {
  EdgeTypeDefinition,
  EdgeTypeKey,
  EdgeTypeLook,
  FieldDefinition,
  NodeIconName,
  NodeTypeDefinition,
  NodeTypeKey,
  NodeTypeTraits,
} from '@/common/types/model/registry';
import { FIELD_KIND } from '@/common/constants/model/field-kind';
import { EDGE_LINE } from '@/common/constants/model/edge-line';
import { EDGE_ARROWS } from '@/common/constants/model/edge-arrows';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { EDGE_TYPE_KEYS, NODE_TYPE_KEYS } from './types';

const TECH_FIELD: FieldDefinition = Object.freeze({
  key: 'tech',
  labelKey: 'registry.field.tech',
  kind: FIELD_KIND.text,
});

function node(key: NodeTypeKey, label: string, traits: NodeTypeTraits): NodeTypeDefinition {
  return Object.freeze({
    key,
    label,
    icon: key satisfies NodeIconName,
    colorToken: traits.colorToken,
    isSemantic: traits.isSemantic ?? true,
    canTakeEdges: traits.canTakeEdges ?? true,
    fields: Object.freeze(traits.hasTech === false ? [] : [TECH_FIELD]),
  });
}

function edge(key: EdgeTypeKey, label: string, look: EdgeTypeLook = {}): EdgeTypeDefinition {
  const { line = EDGE_LINE.solid, arrows = EDGE_ARROWS.end } = look;

  return Object.freeze({ key, label, line, arrows, fields: Object.freeze([]) });
}

const NODE_DEFINITIONS: Readonly<Record<NodeTypeKey, NodeTypeDefinition>> = Object.freeze({
  client: node(NODE_TYPE.client, 'Client', { colorToken: 'node-client' }),
  service: node(NODE_TYPE.service, 'Service', { colorToken: 'node-service' }),
  database: node(NODE_TYPE.database, 'Database', { colorToken: 'node-database' }),
  cache: node(NODE_TYPE.cache, 'Cache', { colorToken: 'node-cache' }),
  queue: node(NODE_TYPE.queue, 'Queue', { colorToken: 'node-queue' }),
  gateway: node(NODE_TYPE.gateway, 'Gateway', { colorToken: 'node-gateway' }),
  external: node(NODE_TYPE.external, 'External', { colorToken: 'node-external', hasTech: false }),
  note: node(NODE_TYPE.note, 'Note', {
    colorToken: 'note-border',
    isSemantic: false,
    canTakeEdges: false,
    hasTech: false,
  }),
});

const EDGE_DEFINITIONS: Readonly<Record<EdgeTypeKey, EdgeTypeDefinition>> = Object.freeze({
  http: edge(EDGE_TYPE.http, 'HTTP'),
  websocket: edge(EDGE_TYPE.websocket, 'WebSocket', { arrows: EDGE_ARROWS.both }),
  grpc: edge(EDGE_TYPE.grpc, 'gRPC'),
  async: edge(EDGE_TYPE.async, 'Async', { line: EDGE_LINE.dashed }),
  data: edge(EDGE_TYPE.data, 'Data'),
  generic: edge(EDGE_TYPE.generic, 'Generic'),
});

/** In the order of the palette. */
export const NODE_TYPES: readonly NodeTypeDefinition[] = Object.freeze(
  NODE_TYPE_KEYS.map((key) => NODE_DEFINITIONS[key]),
);

/** In the order of the list. */
export const EDGE_TYPES: readonly EdgeTypeDefinition[] = Object.freeze(
  EDGE_TYPE_KEYS.map((key) => EDGE_DEFINITIONS[key]),
);

// Own keys, not `key in obj`: "constructor", "toString" and "__proto__" are unknown types.
export function isNodeTypeKey(key: string): key is NodeTypeKey {
  return Object.hasOwn(NODE_DEFINITIONS, key);
}

export function isEdgeTypeKey(key: string): key is EdgeTypeKey {
  return Object.hasOwn(EDGE_DEFINITIONS, key);
}

/** An unknown key gives the generic description, not an error. */
export function getNodeType(key: string): NodeTypeDefinition {
  if (isNodeTypeKey(key)) {
    return NODE_DEFINITIONS[key];
  }

  const { icon, colorToken } = NODE_DEFINITIONS.external;

  return Object.freeze({
    key,
    label: key,
    icon,
    colorToken,
    isSemantic: true,
    canTakeEdges: true,
    fields: Object.freeze([]),
  });
}

export function edgeArrow(key: string): '↔' | '→' {
  return getEdgeType(key).arrows === EDGE_ARROWS.both ? '↔' : '→';
}

/** An unknown key gives the look of `generic` with the key as its label. */
export function getEdgeType(key: string): EdgeTypeDefinition {
  if (isEdgeTypeKey(key)) {
    return EDGE_DEFINITIONS[key];
  }

  const { line, arrows } = EDGE_DEFINITIONS.generic;

  return Object.freeze({ key, label: key, line, arrows, fields: Object.freeze([]) });
}

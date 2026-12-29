import { NODE_TYPE } from '../../common/constants/model/node-type';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';

export const NODE_TYPE_KEYS = [
  NODE_TYPE.client,
  NODE_TYPE.service,
  NODE_TYPE.database,
  NODE_TYPE.cache,
  NODE_TYPE.queue,
  NODE_TYPE.gateway,
  NODE_TYPE.external,
  NODE_TYPE.note,
] as const;

export const EDGE_TYPE_KEYS = [
  EDGE_TYPE.http,
  EDGE_TYPE.websocket,
  EDGE_TYPE.grpc,
  EDGE_TYPE.async,
  EDGE_TYPE.data,
  EDGE_TYPE.generic,
] as const;

/** Имена значков; сами значки рисует слой ui. Имя равно ключу типа узла. */
export const ICON_NAMES = NODE_TYPE_KEYS;

/** Имена цветовых токенов дизайн-системы без префикса `--color-`. */
export const COLOR_TOKEN_NAMES = [
  'node-client',
  'node-service',
  'node-database',
  'node-cache',
  'node-queue',
  'node-gateway',
  'node-external',
  'note-border',
] as const;

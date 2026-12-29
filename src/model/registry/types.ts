export const NODE_TYPE_KEYS = [
  'client',
  'service',
  'database',
  'cache',
  'queue',
  'gateway',
  'external',
  'note',
] as const;

export const EDGE_TYPE_KEYS = ['http', 'websocket', 'grpc', 'async', 'data', 'generic'] as const;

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

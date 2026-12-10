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
export type NodeTypeKey = (typeof NODE_TYPE_KEYS)[number];

export const EDGE_TYPE_KEYS = ['http', 'websocket', 'grpc', 'async', 'data', 'generic'] as const;
export type EdgeTypeKey = (typeof EDGE_TYPE_KEYS)[number];

/** Имена значков; сами значки рисует слой ui. Имя равно ключу типа узла. */
export const ICON_NAMES = NODE_TYPE_KEYS;
export type IconName = (typeof ICON_NAMES)[number];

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
export type ColorTokenName = (typeof COLOR_TOKEN_NAMES)[number];

export interface FieldDef {
  readonly key: string;
  /** Ключ перевода подписи поля. */
  readonly labelKey: string;
  readonly kind: 'text';
}

export interface NodeTypeDef {
  readonly key: string;
  /** Английское название, не переводится. */
  readonly label: string;
  readonly icon: IconName;
  readonly colorToken: ColorTokenName;
  /** false только у заметки: в спеку она не попадает. */
  readonly semantic: boolean;
  /** false только у заметки: связь не может начинаться или кончаться в таком узле. */
  readonly takesEdges: boolean;
  readonly fields: readonly FieldDef[];
}

export interface EdgeTypeDef {
  readonly key: string;
  readonly label: string;
  readonly line: 'solid' | 'dashed';
  readonly arrows: 'end' | 'both';
  readonly fields: readonly FieldDef[];
}

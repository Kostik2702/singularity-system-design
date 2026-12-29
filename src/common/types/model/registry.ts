import type {
  NODE_TYPE_KEYS,
  EDGE_TYPE_KEYS,
  ICON_NAMES,
  COLOR_TOKEN_NAMES,
} from '../../../model/registry/types';

export type NodeTypeKey = (typeof NODE_TYPE_KEYS)[number];

export type EdgeTypeKey = (typeof EDGE_TYPE_KEYS)[number];

export type NodeIconName = (typeof ICON_NAMES)[number];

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
  readonly icon: NodeIconName;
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

/** What a node type of the registry says about itself where it differs from most: all three are true by default. */
export interface NodeTypeOptions {
  semantic?: boolean;
  takesEdges?: boolean;
  tech?: boolean;
}

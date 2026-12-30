import type { FIELD_KIND } from '@/common/constants/model/field-kind';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { EDGE_LINE } from '@/common/constants/model/edge-line';
import type { EDGE_ARROWS } from '@/common/constants/model/edge-arrows';
import type {
  NODE_TYPE_KEYS,
  EDGE_TYPE_KEYS,
  ICON_NAMES,
  COLOR_TOKEN_NAMES,
} from '@/model/registry/types';

export type NodeTypeKey = (typeof NODE_TYPE_KEYS)[number];

export type EdgeTypeKey = (typeof EDGE_TYPE_KEYS)[number];

export type NodeIconName = (typeof ICON_NAMES)[number];

export type ColorTokenName = (typeof COLOR_TOKEN_NAMES)[number];

export interface FieldDefinition {
  readonly key: string;
  readonly labelKey: string;
  readonly kind: typeof FIELD_KIND.text;
}

export interface NodeTypeDefinition {
  readonly key: string;
  /** English, not translated. */
  readonly label: string;
  readonly icon: NodeIconName;
  readonly colorToken: ColorTokenName;
  /** False only for a note: a note does not go into the spec. */
  readonly isSemantic: boolean;
  /** False only for a note: no edge may start or end at it. */
  readonly canTakeEdges: boolean;
  readonly fields: readonly FieldDefinition[];
}

export interface EdgeTypeDefinition {
  readonly key: string;
  readonly label: string;
  readonly line: ValueOf<typeof EDGE_LINE>;
  readonly arrows: ValueOf<typeof EDGE_ARROWS>;
  readonly fields: readonly FieldDefinition[];
}

/** What a node type of the registry says about itself where it differs from most: all three are true by default. */
export interface NodeTypeOptions {
  isSemantic?: boolean;
  canTakeEdges?: boolean;
  hasTech?: boolean;
}

export interface NodeTypeTraits extends NodeTypeOptions {
  colorToken: ColorTokenName;
}

export type EdgeTypeLook = Partial<Pick<EdgeTypeDefinition, 'line' | 'arrows'>>;

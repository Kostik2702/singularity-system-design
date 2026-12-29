import type { NodeIconName, ColorTokenName } from '@/common/types/model/registry';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { NODE_LOOK } from '@/common/constants/canvas/node-look';

/**
 * How the node is drawn. `unknown` is a type key the registry does not know: it is drawn with the
 * registry's generic description and a solid border, so only `external` has the dashed one.
 */
export type NodeLook = ValueOf<typeof NODE_LOOK>;

export interface SchemaNodeData extends Record<string, unknown> {
  name: string;
  /** The type key exactly as stored in the file. */
  typeKey: string;
  look: NodeLook;
  icon: NodeIconName;
  colorToken: ColorTokenName;
}

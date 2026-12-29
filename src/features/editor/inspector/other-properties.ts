import type { OtherProperty } from '../../../common/types/features/editor/other-properties';
import { PROPERTY_ORIGIN } from '../../../common/constants/features/property-origin';
import { EDGE_KEYS, NODE_KEYS, unmarkExactNumbers } from '../../../model';

const KNOWN_NODE_KEYS: ReadonlySet<string> = new Set(NODE_KEYS);
const KNOWN_EDGE_KEYS: ReadonlySet<string> = new Set(EDGE_KEYS);

function textOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  return unmarkExactNumbers(JSON.stringify(value, null, 2) ?? String(value));
}

/**
 * What the inspector has no field for: keys of the node or edge that the model does not know, and
 * keys of `props` that the type does not declare, in the order of the file. The known keys come
 * from the model's key tuples, so a new known field there leaves this list on its own.
 */
function otherProperties(
  item: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
  fieldKeys: readonly string[],
): OtherProperty[] {
  const out: OtherProperty[] = [];

  for (const [key, value] of Object.entries(item)) {
    if (key === 'props') {
      addUndeclaredProps(out, value, fieldKeys);
    } else if (!knownKeys.has(key)) {
      out.push({ origin: PROPERTY_ORIGIN.item, key, text: textOf(value) });
    }
  }

  return out;
}

function addUndeclaredProps(out: OtherProperty[], props: unknown, fieldKeys: readonly string[]) {
  if (props === null || typeof props !== 'object' || Array.isArray(props)) {
    return;
  }

  for (const [key, value] of Object.entries(props)) {
    if (!fieldKeys.includes(key)) {
      out.push({ origin: PROPERTY_ORIGIN.props, key, text: textOf(value) });
    }
  }
}

export const otherNodeProperties = (node: Record<string, unknown>, fieldKeys: readonly string[]) =>
  otherProperties(node, KNOWN_NODE_KEYS, fieldKeys);

export const otherEdgeProperties = (edge: Record<string, unknown>, fieldKeys: readonly string[]) =>
  otherProperties(edge, KNOWN_EDGE_KEYS, fieldKeys);

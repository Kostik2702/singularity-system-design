import type { OtherProperty } from '@/common/types/features/editor/inspector/other-properties';
import { PROPERTY_ORIGIN } from '@/common/constants/features/editor/property-origin';
import { EDGE_KEYS, NODE_KEYS, unmarkExactNumbers } from '@/model';

const KNOWN_NODE_KEYS: ReadonlySet<string> = new Set(NODE_KEYS);
const KNOWN_EDGE_KEYS: ReadonlySet<string> = new Set(EDGE_KEYS);

function textOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  return unmarkExactNumbers(JSON.stringify(value, null, 2) ?? String(value));
}

/**
 * The known keys come from the key tuples of the model, so a new known field there leaves this list
 * on its own.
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

export function otherNodeProperties(node: Record<string, unknown>, fieldKeys: readonly string[]) {
  return otherProperties(node, KNOWN_NODE_KEYS, fieldKeys);
}

export function otherEdgeProperties(edge: Record<string, unknown>, fieldKeys: readonly string[]) {
  return otherProperties(edge, KNOWN_EDGE_KEYS, fieldKeys);
}

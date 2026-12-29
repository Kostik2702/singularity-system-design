import { EDGE_KEYS, NODE_KEYS, unmarkExactNumbers } from '../../../model';

export interface OtherProperty {
  /** Where the entry lives, so two entries with the same key stay distinct. */
  origin: 'item' | 'props';
  key: string;
  /** Strings verbatim, everything else as pretty-printed JSON. */
  text: string;
}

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
      const props = value;

      if (props === null || typeof props !== 'object' || Array.isArray(props)) {
        continue;
      }

      for (const [k, v] of Object.entries(props)) {
        if (!fieldKeys.includes(k)) {
          out.push({ origin: 'props', key: k, text: textOf(v) });
        }
      }
    } else if (!knownKeys.has(key)) {
      out.push({ origin: 'item', key, text: textOf(value) });
    }
  }

  return out;
}

export const otherNodeProperties = (node: Record<string, unknown>, fieldKeys: readonly string[]) =>
  otherProperties(node, KNOWN_NODE_KEYS, fieldKeys);

export const otherEdgeProperties = (edge: Record<string, unknown>, fieldKeys: readonly string[]) =>
  otherProperties(edge, KNOWN_EDGE_KEYS, fieldKeys);

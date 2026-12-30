import type { EmittedMembers, JsonEmitter } from '@/common/types/storage/serialization/serialize';
import { isKeyedObject } from '@/storage/serialization/keyed-object';

// Own emitter instead of JSON.stringify over a rebuilt object: a JS object lists integer-like
// keys ("9", "10") first in ascending order, so layout entries could not follow the `nodes` array.
// Leaves go to JSON.stringify (escaping, numbers); structure and key order are decided here.

export const INDENT = '  ';

/** Own keys with a defined value, the same ones JSON.stringify would write. */
export function definedKeys(source: object): string[] {
  return Object.keys(source).filter(
    (key) => (source as Record<string, unknown>)[key] !== undefined,
  );
}

// Default sort compares UTF-16 code units, locale-free.
export function byCodeUnits(keys: string[]): string[] {
  return keys.sort();
}

export function emitMembers({ keys, source, emitterOf }: EmittedMembers, depth: number): string {
  if (keys.length === 0) {
    return '{}';
  }

  const pad = INDENT.repeat(depth + 1);
  const members = keys.map(
    (key) => `${pad}${JSON.stringify(key)}: ${emitterOf(key)(source[key], depth + 1)}`,
  );

  return `{\n${members.join(',\n')}\n${INDENT.repeat(depth)}}`;
}

/** Any JSON value; object keys by code units. Used where the format has no known keys (props, unknown fields). */
export function emitAny(value: unknown, depth: number): string {
  if (Array.isArray(value)) {
    return emitArray(value, depth, emitAny);
  }

  if (isKeyedObject(value)) {
    const keys = byCodeUnits(definedKeys(value));

    return emitMembers({ keys, source: value, emitterOf: () => emitAny }, depth);
  }

  // `undefined` / functions inside arrays become `null`, as in `JSON.stringify`.
  return JSON.stringify(value) ?? 'null';
}

function emitArray(items: readonly unknown[], depth: number, emitItem: JsonEmitter): string {
  if (items.length === 0) {
    return '[]';
  }

  const pad = INDENT.repeat(depth + 1);
  // Index loop, as JSON.stringify: a hole is read as undefined (-> null), and an own Symbol.iterator is not consulted.
  const lines: string[] = [];

  for (let i = 0; i < items.length; i++) {
    lines.push(`${pad}${emitItem(items[i], depth + 1)}`);
  }

  return `[\n${lines.join(',\n')}\n${INDENT.repeat(depth)}]`;
}

/**
 * Object with a fixed key order: `known` first (as listed), then unknown keys by code units.
 * `children` overrides the emitter for specific keys; the rest use `emitAny`.
 */
export function record(
  known: readonly string[],
  children: Record<string, JsonEmitter> = {},
): JsonEmitter {
  return (value, depth) => {
    // An array here is a damaged file kept as it came (contracts are checked lazily); keys "0", "1" would rewrite it.
    if (!isKeyedObject(value)) {
      return emitAny(value, depth);
    }

    const present = new Set(definedKeys(value));
    const keys = [
      ...known.filter((key) => present.has(key)),
      ...byCodeUnits([...present].filter((key) => !known.includes(key))),
    ];
    const emitterOf = (key: string): JsonEmitter =>
      (Object.hasOwn(children, key) ? children[key] : undefined) ?? emitAny;

    return emitMembers({ keys, source: value, emitterOf }, depth);
  };
}

export function arrayOf(emitItem: JsonEmitter): JsonEmitter {
  return (value, depth) =>
    Array.isArray(value) ? emitArray(value, depth, emitItem) : emitAny(value, depth);
}

/**
 * Object keyed by element id, written in the order of `ids` (the element array). Entries whose
 * id is not in the array cannot come from a parsed file (the model drops them); they are kept,
 * after the ordered ones by code units, so nothing is lost silently.
 */
export function keyedBy(ids: readonly string[], emitEntry: JsonEmitter): JsonEmitter {
  return (value, depth) => {
    if (typeof value !== 'object' || value === null) {
      return emitAny(value, depth);
    }

    const source = value as Record<string, unknown>;
    const present = new Set(definedKeys(source));
    const listed = new Set<string>();
    const ordered: string[] = [];

    for (const id of ids) {
      if (present.has(id) && !listed.has(id)) {
        listed.add(id);
        ordered.push(id);
      }
    }

    const keys = [...ordered, ...byCodeUnits([...present].filter((key) => !listed.has(key)))];

    return emitMembers({ keys, source, emitterOf: () => emitEntry }, depth);
  };
}

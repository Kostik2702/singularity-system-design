// Helper of ops.prototype-keys.test.ts. Oracle for "no prototype pollution": the own keys of every builtin an
// inherited lookup by id can reach. The key list comes from the runtime, not from the code under test.

/** Ids the model rejects (parser: reserved_id, addNode/addEdge: invalid_id). */
export const RESERVED_IDS: readonly string[] = ['__proto__', 'constructor', 'prototype'];

/** Every key of Object.prototype that is a legal id: all but the reserved ones. */
export const PROTO_KEYS: readonly string[] = Object.getOwnPropertyNames(Object.prototype).filter(
  (key) => !RESERVED_IDS.includes(key),
);

function targets(): object[] {
  const list: object[] = [Object, Object.prototype, Function.prototype, Array.prototype];

  for (const key of PROTO_KEYS) {
    const value = Object.getOwnPropertyDescriptor(Object.prototype, key)?.value;

    if (typeof value === 'function') {
      list.push(value as object);
    }
  }

  return list;
}

const TARGETS = targets();
const INITIAL = TARGETS.map((target) => ({ target, keys: new Set(Reflect.ownKeys(target)) }));

/** One string per target: its own keys, sorted. */
export function globalsSnapshot(): string[] {
  return TARGETS.map((target) => Reflect.ownKeys(target).map(String).sort().join(','));
}

/** Removes every key a red run added, so one failure does not infect the next test. */
export function cleanGlobals(): void {
  for (const { target, keys } of INITIAL) {
    for (const key of Reflect.ownKeys(target)) {
      if (!keys.has(key)) {
        delete (target as Record<PropertyKey, unknown>)[key];
      }
    }
  }
}

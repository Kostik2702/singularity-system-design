import type { JsonPlace, JsonWalk } from '@/common/types/editor/json-walk';
import { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';
import { ModelError } from '@/model/ops';

/** The deepest nesting a command takes: the copy of the model and the writer of the file are recursive. */
const MAX_DEPTH = 200;

/**
 * The whole of `value` is data of JSON, so the document can be copied, written and read back. `undefined` itself
 * passes: it clears a key. A text, a number or a flag is judged without a walk. Throws `invalid_path`.
 */
export function assertJson(value: unknown, key: string, top: string | null = key): void {
  if (value === undefined) {
    return;
  }

  const place: JsonPlace = { key, top, depth: 1 };

  try {
    const walk: JsonWalk = { open: new Set(), heights: new Map() };

    // a proxy passes the walk and is not copied
    if (jsonHeight(walk, value, place) > 0) {
      structuredClone(value);
    }
  } catch (error) {
    throw error instanceof ModelError ? error : notJson(place);
  }
}

/** The verdict of a check of a value from outside: a revoked or a throwing proxy makes it throw, which is a "no". */
export function holds(check: () => boolean): boolean {
  try {
    return check();
  } catch {
    return false;
  }
}

/** A plain object: its prototype is `Object.prototype` or none, and it inherits no enumerable key (the file keeps only own keys). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return holds(() => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }

    const proto: unknown = Object.getPrototypeOf(value);

    if (proto !== Object.prototype && proto !== null) {
      return false;
    }

    for (const key in value) {
      if (!Object.hasOwn(value, key)) {
        return false;
      }
    }

    return true;
  });
}

/** The key a refusal stopped at, and the key of the contract or of the command it is under. */
function named(key: string, top: string | null): string {
  return top === null || top === key ? `The key "${key}"` : `The key "${key}" in "${top}"`;
}

function notJson({ key, top }: JsonPlace): ModelError {
  return new ModelError(
    MODEL_OP_ERROR.invalidPath,
    `${named(key, top)} takes only data that JSON holds`,
  );
}

function tooDeep({ key, top }: JsonPlace): ModelError {
  return new ModelError(
    MODEL_OP_ERROR.invalidPath,
    `${named(key, top)} takes data nested no deeper than ${MAX_DEPTH} levels`,
  );
}

/**
 * The levels of objects and lists in `value`, which stands at `place`. A getter is refused by its descriptor and
 * never called.
 */
function jsonHeight(walk: JsonWalk, value: unknown, place: JsonPlace): number {
  if (typeof value !== 'object' || value === null) {
    return scalarHeight(value, place);
  }

  const height = walk.heights.get(value) ?? walkMembers(walk, value, place);

  if (place.depth + height - 1 > MAX_DEPTH) {
    throw tooDeep(place);
  }

  return height;
}

/** A value with nothing inside has no levels; one that JSON does not hold is refused. */
function scalarHeight(value: unknown, place: JsonPlace): number {
  const isWord = value === null || typeof value === 'string' || typeof value === 'boolean';

  if (isWord || Number.isFinite(value)) {
    return 0;
  }

  throw notJson(place);
}

/** The height of an object or a list met for the first time: one level above the highest of its members. */
function walkMembers(walk: JsonWalk, value: object, place: JsonPlace): number {
  assertCanEnter(walk, value, place);
  const names = memberNames(value, place);
  const isList = Array.isArray(value);

  walk.open.add(value);
  let below = 0;

  for (const [index, name] of names.entries()) {
    if (isList && name !== String(index)) {
      throw notJson(place);
    }

    const member = memberPlace(place, isList ? place.key : name);
    const content = dataOf(value, name, member);

    // left out of an object, as the writing of JSON does; in a list it would become null
    if (content === undefined && !isList) {
      continue;
    }

    below = Math.max(below, jsonHeight(walk, content, member));
  }

  walk.open.delete(value);
  const height = below + 1;

  walk.heights.set(value, height);

  return height;
}

/** Refuses a cycle, a level past the limit and the key `__proto__`, before anything of the object is read. */
function assertCanEnter(walk: JsonWalk, value: object, place: JsonPlace): void {
  if (walk.open.has(value)) {
    throw notJson(place);
  }

  if (place.depth > MAX_DEPTH) {
    throw tooDeep(place);
  }

  if (Object.hasOwn(value, '__proto__')) {
    throw new ModelError(MODEL_OP_ERROR.invalidPath, 'The key "__proto__" is not allowed');
  }
}

/** The own keys of a plain object or of a list; anything else is refused. */
function memberNames(value: object, place: JsonPlace): string[] {
  const isList = Array.isArray(value);

  if (isList ? Object.getPrototypeOf(value) !== Array.prototype : !isPlainObject(value)) {
    throw notJson(place);
  }

  const names = Object.keys(value);

  // a hole or a named property of a list
  if (isList && names.length !== value.length) {
    throw notJson(place);
  }

  return names;
}

function memberPlace({ top, depth }: JsonPlace, key: string): JsonPlace {
  return { key, top: top ?? key, depth: depth + 1 };
}

/** The value of an own key, read by its descriptor. */
function dataOf(holder: object, name: string, place: JsonPlace): unknown {
  const property = Object.getOwnPropertyDescriptor(holder, name);

  // a proxy that lists a key it does not hold: `assertJson` words the throw as data that JSON does not hold
  if (property === undefined) {
    throw new Error(`No own key "${name}"`);
  }

  if (property.get !== undefined || property.set !== undefined) {
    throw notJson(place);
  }

  return property.value;
}

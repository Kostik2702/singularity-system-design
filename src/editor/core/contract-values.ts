import type {
  ContractValueKind,
  ContractValueCheck,
} from '../../common/types/editor/contract-values';
import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import { CONTRACT_VALUE_KIND } from '../../common/constants/editor/contract-value-kind';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { ModelError } from '../../model/ops';
import { CONTRACT_FORM_WRITE_KEYS } from '../../model/contracts/light';

/** The blocks of fields: a list of `{ id, name, type, required?, description? }`. */
const FIELD_BLOCKS = [
  'pathParams',
  'query',
  'headers',
  'body',
  'responses.headers',
  'responses.body',
  'metadata',
  'request.fields',
  'response.fields',
  'message.fields',
  'replies.fields',
  'payload',
  'condition',
  'data',
  'result',
  'input',
  'output',
] as const;

const TEXT_KEYS = [
  'title',
  'description',
  'method',
  'path',
  'contentType',
  'example',
  'service',
  'call',
  'name',
  'channel',
  'operation',
  'object',
  'conditionText',
  'consistency',
  'inputExample',
  'outputExample',
  'responsibility.from',
  'responsibility.to',
  'responses.description',
  'responses.example',
  'request.message',
  'request.example',
  'response.message',
  'response.example',
  'message.name',
  'message.example',
  'replies.name',
  'replies.when',
  'replies.example',
  'errors.code',
  'errors.status',
  'errors.description',
] as const;

/** Keys by their path without the steps of a list (an index or a part id); a key outside the table is not constrained. */
const KINDS: ReadonlyMap<string, ContractValueKind> = new Map<string, ContractValueKind>([
  ...TEXT_KEYS.map((key): [string, ContractValueKind] => [key, CONTRACT_VALUE_KIND.text]),
  ...FIELD_BLOCKS.flatMap((block): [string, ContractValueKind][] => [
    [block, CONTRACT_VALUE_KIND.list],
    [`${block}.name`, CONTRACT_VALUE_KIND.text],
    [`${block}.type`, CONTRACT_VALUE_KIND.text],
    [`${block}.description`, CONTRACT_VALUE_KIND.text],
    [`${block}.required`, CONTRACT_VALUE_KIND.boolean],
  ]),
  ['responses.status', CONTRACT_VALUE_KIND.number],
  ['direction', CONTRACT_VALUE_KIND.direction],
  ['message.direction', CONTRACT_VALUE_KIND.direction],
  ['replies.direction', CONTRACT_VALUE_KIND.direction],
  ['responses', CONTRACT_VALUE_KIND.list],
  ['replies', CONTRACT_VALUE_KIND.list],
  ['errors', CONTRACT_VALUE_KIND.list],
  ['responsibility', CONTRACT_VALUE_KIND.object],
  ['message', CONTRACT_VALUE_KIND.object],
  ['request', CONTRACT_VALUE_KIND.object],
  ['response', CONTRACT_VALUE_KIND.object],
]);

/**
 * The key of the table at the path (without the steps of a list), or null for a path that is no key. A name with a
 * dot is a key outside the table: no key of a step holds one, and joined it would read as two keys of the table.
 */
function keyOf(path: ContractPath): string | null {
  if (typeof path[path.length - 1] !== 'string') {
    return null;
  }

  const keys = path.filter((step): step is string => typeof step === 'string');

  return keys.some((key) => key.includes('.')) ? null : keys.join('.');
}

/** The kind of the value the key at the path holds, or null for a key the table does not know (or a path that is no key). */
export function valueKindOf(path: ContractPath): ContractValueKind | null {
  const key = keyOf(path);

  return key === null ? null : (KINDS.get(key) ?? null);
}

/** The verdict of a check of a value from outside: a revoked or a throwing proxy makes it throw, which is a "no". */
const holds = (check: () => boolean): boolean => {
  try {
    return check();
  } catch {
    return false;
  }
};

/** A plain object: its prototype is `Object.prototype` or none, and it inherits no enumerable key (the file keeps only own keys). */
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  holds(() => {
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

function fits(kind: ContractValueKind, value: unknown): boolean {
  switch (kind) {
    case CONTRACT_VALUE_KIND.text:
      return typeof value === 'string';
    case CONTRACT_VALUE_KIND.boolean:
      return typeof value === 'boolean';
    case CONTRACT_VALUE_KIND.number:
      return typeof value === 'number' && Number.isFinite(value);
    case CONTRACT_VALUE_KIND.direction:
      return value === MESSAGE_DIRECTION.forward || value === MESSAGE_DIRECTION.backward;
    case CONTRACT_VALUE_KIND.list:
      return holds(() => Array.isArray(value));
    case CONTRACT_VALUE_KIND.object:
      return isPlainObject(value);
  }
}

/** The deepest nesting a command takes: the copy of the model and the writer of the file are recursive. */
const MAX_DEPTH = 200;

/** The key a refusal stopped at, and the key of the contract or of the command it is under. */
const named = (key: string, top: string | null): string =>
  top === null || top === key ? `The key "${key}"` : `The key "${key}" in "${top}"`;

const notJson = (key: string, top: string | null): ModelError =>
  new ModelError(MODEL_OP_ERROR.invalidPath, `${named(key, top)} takes only data that JSON holds`);

const tooDeep = (key: string, top: string | null): ModelError =>
  new ModelError(
    MODEL_OP_ERROR.invalidPath,
    `${named(key, top)} takes data nested no deeper than ${MAX_DEPTH} levels`,
  );

/**
 * The levels of objects and lists in `value`, which stands at the level `depth` under the key `key` of `top` (null
 * for a whole contract, which is under no key). `open` holds
 * the objects on the way to it (one met again is a cycle), `heights` those already walked: a shared object is
 * walked once. A getter is refused by its descriptor and never called.
 */
function jsonHeight(
  value: unknown,
  key: string,
  top: string | null,
  depth: number,
  open: Set<object>,
  heights: Map<object, number>,
): number {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return 0;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return 0;
  }

  if (typeof value !== 'object') {
    throw notJson(key, top);
  }

  let height = heights.get(value);

  if (height === undefined) {
    if (open.has(value)) {
      throw notJson(key, top);
    }

    if (depth > MAX_DEPTH) {
      throw tooDeep(key, top);
    }

    if (Object.hasOwn(value, '__proto__')) {
      throw new ModelError(MODEL_OP_ERROR.invalidPath, 'The key "__proto__" is not allowed');
    }

    const isList = Array.isArray(value);

    if (isList ? Object.getPrototypeOf(value) !== Array.prototype : !isPlainObject(value)) {
      throw notJson(key, top);
    }

    const names = Object.keys(value);

    // a hole or a named property of a list
    if (isList && names.length !== value.length) {
      throw notJson(key, top);
    }

    open.add(value);
    let below = 0;

    for (let i = 0; i < names.length; i += 1) {
      const name = names[i]!;

      if (isList && name !== String(i)) {
        throw notJson(key, top);
      }

      const at = isList ? key : name;
      const property = Object.getOwnPropertyDescriptor(value, name)!;

      if (property.get !== undefined || property.set !== undefined) {
        throw notJson(at, top ?? at);
      }

      // left out of an object, as the writing of JSON does; in a list it would become null
      if (property.value === undefined && !isList) {
        continue;
      }

      below = Math.max(below, jsonHeight(property.value, at, top ?? at, depth + 1, open, heights));
    }

    open.delete(value);
    height = below + 1;
    heights.set(value, height);
  }

  if (depth + height - 1 > MAX_DEPTH) {
    throw tooDeep(key, top);
  }

  return height;
}

/**
 * The whole of `value` is data of JSON, so the document can be copied, written and read back. `undefined` itself
 * passes: it clears a key. A text, a number or a flag is judged without a walk. Throws `invalid_path`.
 */
function assertJson(value: unknown, key: string, top: string | null = key): void {
  if (value === undefined) {
    return;
  }

  try {
    // a proxy passes the walk and is not copied
    if (jsonHeight(value, key, top, 1, new Set(), new Map()) > 0) {
      structuredClone(value);
    }
  } catch (error) {
    throw error instanceof ModelError ? error : notJson(key, top);
  }
}

const isText: ContractValueCheck = (value) => fits(CONTRACT_VALUE_KIND.text, value);
const isFlag: ContractValueCheck = (value) => fits(CONTRACT_VALUE_KIND.boolean, value);
const isNumber: ContractValueCheck = (value) => fits(CONTRACT_VALUE_KIND.number, value);
const isDirection: ContractValueCheck = (value) => fits(CONTRACT_VALUE_KIND.direction, value);
const isId: ContractValueCheck = (value) => typeof value === 'string' && value !== '';
/** Every index is visited, a hole too: the form reads a hole as `undefined`, which no item is. */
const listOf =
  (item: ContractValueCheck): ContractValueCheck =>
  (value) => {
    if (!Array.isArray(value)) {
      return false;
    }

    for (let i = 0; i < value.length; i += 1) {
      if (!item(value[i])) {
        return false;
      }
    }

    return true;
  };

/**
 * An object of the forms: the keys it names are checked, a key it does not name is let through (the objects of the
 * format are loose: the keys of a newer version survive). A key that is not in `optional` must be there.
 */
function shape(
  keys: Record<string, ContractValueCheck>,
  optional: readonly string[] = [],
): ContractValueCheck {
  return (value) =>
    isPlainObject(value) &&
    Object.entries(keys).every(([key, check]) =>
      value[key] === undefined ? optional.includes(key) : check(value[key]),
    );
}

const FIELD = shape(
  { id: isId, name: isText, type: isText, required: isFlag, description: isText },
  ['required', 'description'],
);
const FIELDS = listOf(FIELD);
const GRPC_PART = (keys: Record<string, ContractValueCheck>) =>
  shape({ ...keys, fields: FIELDS, example: isText }, [...Object.keys(keys), 'fields', 'example']);
const GRPC_ERRORS = listOf(
  shape({ id: isId, status: isText, description: isText }, ['description']),
);
const CODE_ITEM = shape({ id: isId, code: isText, description: isText }, ['code', 'description']);

/**
 * The shape of the items of a list or of the fields of an object, by the key of the table. `errors` is a list of
 * code items in four forms and of gRPC errors, which also need a status, in one: the path does not say which, so
 * the form of the contract is passed (`GRPC_ERRORS`); without it an item without a status passes.
 */
const CONTENT: ReadonlyMap<string, ContractValueCheck> = new Map<string, ContractValueCheck>([
  ...FIELD_BLOCKS.map((block): [string, ContractValueCheck] => [block, FIELDS]),
  [
    'responses',
    listOf(
      shape(
        {
          id: isId,
          status: isNumber,
          description: isText,
          headers: FIELDS,
          body: FIELDS,
          example: isText,
        },
        ['status', 'description', 'headers', 'body', 'example'],
      ),
    ),
  ],
  [
    'replies',
    listOf(
      shape(
        {
          id: isId,
          name: isText,
          direction: isDirection,
          when: isText,
          fields: FIELDS,
          example: isText,
        },
        ['when', 'fields', 'example'],
      ),
    ),
  ],
  ['errors', listOf(CODE_ITEM)],
  ['responsibility', shape({ from: isText, to: isText }, ['from', 'to'])],
  [
    'message',
    shape({ name: isText, direction: isDirection, fields: FIELDS, example: isText }, [
      'fields',
      'example',
    ]),
  ],
  ['request', GRPC_PART({ message: isText })],
  ['response', GRPC_PART({ message: isText })],
]);

/** The check of the contents of the key at the path in a contract of the form, or undefined for a key that has none. */
function contentAt(path: ContractPath, form?: string): ContractValueCheck | undefined {
  const key = keyOf(path);

  if (key === null) {
    return undefined;
  }

  return key === 'errors' && form === EDGE_TYPE.grpc ? GRPC_ERRORS : CONTENT.get(key);
}

/**
 * A key is not stepped to from a key that holds a list or a single value: when that key is not there yet, the
 * model would create an object in its place. Throws `invalid_path`.
 */
function assertKeySteps(path: ContractPath): void {
  for (let i = 1; i < path.length; i += 1) {
    if (typeof path[i] !== 'string' || typeof path[i - 1] !== 'string') {
      continue;
    }

    const kind = valueKindOf(path.slice(0, i));

    if (kind !== null && kind !== CONTRACT_VALUE_KIND.object) {
      throw new ModelError(
        MODEL_OP_ERROR.invalidPath,
        `The key "${String(path[i - 1])}" holds no key "${String(path[i])}": its kind is "${kind}"`,
      );
    }
  }
}

/**
 * `addContractPart` takes only a path to a list among the keys of the table (a key outside it is not judged): the
 * model would create a list at a missing key of any kind. The part is a plain object in any list, and an item the
 * form reads in a list of the table: the rule is that of `assertContractValue`. The id of the part itself is the
 * model's to judge (`invalid_id`, `duplicate_id`), so a right one stands in for it here. Throws `invalid_path`.
 */
export function assertContractPart(path: ContractPath, part: unknown, form?: string): void {
  assertKeySteps(path);
  const kind = valueKindOf(path);

  if (kind !== null && kind !== CONTRACT_VALUE_KIND.list) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPath,
      `The key "${String(path[path.length - 1])}" holds no parts: its kind is "${kind}"`,
    );
  }

  const key = String(path[path.length - 1]);
  const refused = () =>
    new ModelError(MODEL_OP_ERROR.invalidPath, `The key "${key}" takes a part that the form reads`);

  if (!isPlainObject(part)) {
    throw refused();
  }

  // before the contents are read: a getter is not to be called
  assertJson(part, key);

  if (contentAt(path, form)?.([{ ...part, id: 'part' }]) === false) {
    throw refused();
  }
}

/**
 * `addContract` takes a whole contract: every required key of its form is there, and every key of the form that it
 * has holds a value of its kind, with contents the form reads. Nothing is cleared here, so `''` is no list, object
 * or direction. A key the form does not know is not judged (the forms are loose), nor is a contract of a newer
 * form (a text that names none of the forms); the id is the model's to judge. Every contract holds data of JSON
 * only, whatever its form. `required` are the required keys by
 * form, passed in: this file is not to import them (NFR-07). Throws `invalid_path`, the message names the key.
 */
export function assertContract(
  contract: unknown,
  required: Readonly<Record<ContractFormKey, readonly string[]>>,
): void {
  if (!isPlainObject(contract)) {
    throw new ModelError(MODEL_OP_ERROR.invalidPath, 'A contract is a plain object');
  }

  // a contract of a newer form too, and before any of its values is read
  assertJson(contract, 'contract', null);
  const form = contract['form'];

  if (typeof form !== 'string') {
    throw new ModelError(MODEL_OP_ERROR.invalidPath, 'The key "form" of a contract takes a text');
  }

  if (!Object.hasOwn(CONTRACT_FORM_WRITE_KEYS, form)) {
    return;
  }

  const known = form as ContractFormKey;

  for (const key of CONTRACT_FORM_WRITE_KEYS[known]) {
    if (key === 'id' || key === 'form') {
      continue;
    }

    const value = contract[key];

    if (value === undefined) {
      if (!required[known].includes(key)) {
        continue;
      }

      throw new ModelError(
        MODEL_OP_ERROR.invalidPath,
        `A contract of the form "${form}" needs the key "${key}"`,
      );
    }

    const kind = valueKindOf([key]);

    if (kind !== null && (!fits(kind, value) || contentAt([key], form)?.(value) === false)) {
      throw new ModelError(
        MODEL_OP_ERROR.invalidPath,
        `The key "${key}" takes a value of the kind "${kind}" that the form reads`,
      );
    }
  }
}

/**
 * `setContractValue` takes only a value of the type of its key (7.4): a text, a flag, a number, a direction, a
 * list or an object by the key; the items of a list and the fields of an object must be what the form reads (a
 * field block of fields, and so on), as the strict schema of the form reads them. `''` and `undefined` clear a
 * key and are the model's to judge. Throws `invalid_path`, as the model does for a path it cannot follow, so the
 * command is refused before anything is written. `form` is the form of the contract the path points into, when
 * it is known: the same key of two forms may hold different items. A path the keys cannot follow is refused too,
 * a blank value or not.
 */
export function assertContractValue(path: ContractPath, value: unknown, form?: string): void {
  assertKeySteps(path);
  // before the value is read by the checks of its key
  assertJson(value, String(path[path.length - 1]));
  assertContractValueType(path, value);
  const kind = valueKindOf(path);

  if (
    value === undefined ||
    value === '' ||
    (kind !== CONTRACT_VALUE_KIND.list && kind !== CONTRACT_VALUE_KIND.object)
  ) {
    return;
  }

  if (contentAt(path, form)?.(value) === false) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPath,
      `The key "${String(path[path.length - 1])}" takes ${kind === CONTRACT_VALUE_KIND.list ? 'items' : 'fields'} that the form reads`,
    );
  }
}

/** Only the type of the value by its key, for a contract that is not found: the contents are the form's to judge. */
export function assertContractValueType(path: ContractPath, value: unknown): void {
  if (value === undefined || value === '') {
    return;
  }

  const kind = valueKindOf(path);

  if (kind !== null && !fits(kind, value)) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPath,
      `The key "${String(path[path.length - 1])}" takes a value of the kind "${kind}"`,
    );
  }
}

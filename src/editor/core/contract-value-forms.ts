import type { ContractValueCheck, ContractValueKind } from '@/common/types/editor/contract-values';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { CONTRACT_VALUE_KIND } from '@/common/constants/editor/contract-value-kind';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '@/common/constants/model/message-direction';
import { holds, isPlainObject } from './contract-value-json';
import { FIELD_BLOCKS, keyOf } from './contract-value-kinds';

export function fits(kind: ContractValueKind, value: unknown): boolean {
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

/** The check of the contents of the key at the path in a contract of the form, or undefined for a key that has none. */
export function contentAt(path: ContractPath, form?: string): ContractValueCheck | undefined {
  const key = keyOf(path);

  if (key === null) {
    return undefined;
  }

  return key === 'errors' && form === EDGE_TYPE.grpc ? GRPC_ERRORS : CONTENT.get(key);
}

function isText(value: unknown): boolean {
  return fits(CONTRACT_VALUE_KIND.text, value);
}

function isFlag(value: unknown): boolean {
  return fits(CONTRACT_VALUE_KIND.boolean, value);
}

function isNumber(value: unknown): boolean {
  return fits(CONTRACT_VALUE_KIND.number, value);
}

function isDirection(value: unknown): boolean {
  return fits(CONTRACT_VALUE_KIND.direction, value);
}

function isId(value: unknown): boolean {
  return typeof value === 'string' && value !== '';
}

/** Every index is visited, a hole too: the form reads a hole as `undefined`, which no item is. */
function listOf(item: ContractValueCheck): ContractValueCheck {
  return (value) => {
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
}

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

function GRPC_PART(keys: Record<string, ContractValueCheck>) {
  return shape({ ...keys, fields: FIELDS, example: isText }, [
    ...Object.keys(keys),
    'fields',
    'example',
  ]);
}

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

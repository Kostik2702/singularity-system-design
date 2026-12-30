import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type { ContractPartKind, ContractPathStep } from '@/common/types/model/contracts/required';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import type { ValueOf } from '@/common/types/shared/value-of';
import { REQUIREMENT } from '@/common/constants/model/contracts/requirement';
import { CONTRACT_FORM_KEYS } from './keys';

// A contract without a required key is read as "unknown", so `setContractValue` writes `''` there instead of
// deleting. The sets equal the Zod schemas of `forms/**` (required.test.ts), not imported to stay light.

export const REQUIRED_CONTRACT_KEYS = {
  http: ['method', 'path'],
  websocket: ['message'],
  grpc: ['service', 'method', 'call'],
  async: ['name', 'direction'],
  data: ['operation', 'object'],
  generic: ['operation'],
} as const satisfies Record<ContractFormKey, readonly string[]>;

/** A part is an item of a block or an object inside a contract. */
export const REQUIRED_PART_KEYS = {
  field: ['name', 'type'],
  code: [],
  httpResponse: [],
  grpcPart: [],
  grpcError: ['status'],
  wsMessage: ['name', 'direction'],
  wsReply: ['name', 'direction'],
  responsibility: [],
} as const satisfies Record<string, readonly string[]>;

/** `required.test.ts` checks them against the Zod types. */
export const REQUIRED_NON_TEXT_CONTRACT_KEYS: Partial<Record<ContractFormKey, readonly string[]>> =
  {
    websocket: ['message'],
    async: ['direction'],
  };

export const REQUIRED_NON_TEXT_PART_KEYS: Partial<
  Record<keyof typeof REQUIRED_PART_KEYS, readonly string[]>
> = {
  wsMessage: ['direction'],
  wsReply: ['direction'],
};

const FIELD_BLOCKS: Record<ContractFormKey, readonly string[]> = {
  http: ['pathParams', 'query', 'headers', 'body'],
  websocket: ['fields'],
  grpc: ['metadata', 'fields'],
  async: ['headers', 'payload'],
  data: ['condition', 'data', 'result'],
  generic: ['input', 'output'],
};

/** The key of a list names the kind of its items. */
function itemKind(form: ContractFormKey, key: string): ContractPartKind | null {
  if (FIELD_BLOCKS[form].includes(key)) {
    return 'field';
  }

  if (key === 'responses' && form === EDGE_TYPE.http) {
    return 'httpResponse';
  }

  if (key === 'replies' && form === EDGE_TYPE.websocket) {
    return 'wsReply';
  }

  if (key === 'errors') {
    return form === EDGE_TYPE.grpc ? 'grpcError' : 'code';
  }

  return null;
}

/** For an object that is a value of a key, not an item of a list. */
function objectKind(form: ContractFormKey, key: string): ContractPartKind | null {
  if (key === 'responsibility') {
    return 'responsibility';
  }

  if (key === 'message' && form === EDGE_TYPE.websocket) {
    return 'wsMessage';
  }

  if ((key === 'request' || key === 'response') && form === EDGE_TYPE.grpc) {
    return 'grpcPart';
  }

  return null;
}

function isForm(form: unknown): form is ContractFormKey {
  return typeof form === 'string' && (CONTRACT_FORM_KEYS as readonly string[]).includes(form);
}

/**
 * `'text'`: required, `''` is its empty value. `'other'`: required and cannot be cleared. `null`: not required.
 * `parent` is the path to the object that holds the key.
 */
export function requirementOf(
  form: unknown,
  parent: readonly ContractPathStep[],
  key: string,
): ValueOf<typeof REQUIREMENT> | null {
  if (!isForm(form)) {
    return null;
  }

  const last = parent.at(-1);
  let required: readonly string[];
  let notText: readonly string[];

  if (last === undefined) {
    required = REQUIRED_CONTRACT_KEYS[form];
    notText = REQUIRED_NON_TEXT_CONTRACT_KEYS[form] ?? [];
  } else {
    let kind: ContractPartKind | null = null;

    if (typeof last === 'string') {
      kind = objectKind(form, last);
    } else {
      const holder = parent[parent.length - 2];

      if (typeof holder === 'string') {
        kind = itemKind(form, holder);
      }
    }

    if (kind === null) {
      return null;
    }

    required = REQUIRED_PART_KEYS[kind];
    notText = REQUIRED_NON_TEXT_PART_KEYS[kind] ?? [];
  }

  if (!required.includes(key)) {
    return null;
  }

  return notText.includes(key) ? REQUIREMENT.other : REQUIREMENT.text;
}

export function isRequiredKey(
  form: unknown,
  parent: readonly ContractPathStep[],
  key: string,
): boolean {
  return requirementOf(form, parent, key) !== null;
}

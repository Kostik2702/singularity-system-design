import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import type {
  ContractPartKind,
  ContractPathStep,
} from '../../common/types/model/contracts/required';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import type { ValueOf } from '../../common/types/shared/value-of';
import { REQUIREMENT } from '../../common/constants/model/requirement';
import { CONTRACT_FORM_KEYS } from './keys';

// The keys that a form (or one of its parts) cannot do without: a contract without one of them is read as
// «unknown» (3.1). `setContractValue` writes `''` into such a key instead of deleting it (7.4, А-06), so the
// contract stays readable and `describe` says «не заполнен». `id` and `form` are left out: they are never
// written through `setContractValue`. The sets equal the Zod schemas of `forms/**` (`required.test.ts`); this
// file does not import them, so the light entry point stays light (FR-124).

/** Required keys of the contract itself, by form. */
export const REQUIRED_CONTRACT_KEYS = {
  http: ['method', 'path'],
  websocket: ['message'],
  grpc: ['service', 'method', 'call'],
  async: ['name', 'direction'],
  data: ['operation', 'object'],
  generic: ['operation'],
} as const satisfies Record<ContractFormKey, readonly string[]>;

/** Required keys of a part (an item of a block, or an object inside a contract), by kind of the part. */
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

/** Of the required keys, those whose type takes no `''` (`required.test.ts` checks them against the Zod types). */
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

/** Blocks of fields by form: the items of the block at this key are fields. */
const FIELD_BLOCKS: Record<ContractFormKey, readonly string[]> = {
  http: ['pathParams', 'query', 'headers', 'body'],
  websocket: ['fields'],
  grpc: ['metadata', 'fields'],
  async: ['headers', 'payload'],
  data: ['condition', 'data', 'result'],
  generic: ['input', 'output'],
};

/** The kind of an item of a list, by the key of the list (a block of fields is `field`). */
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

/** The kind of an object that is a value of a key (not an item of a list). */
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

const isForm = (form: unknown): form is ContractFormKey =>
  typeof form === 'string' && (CONTRACT_FORM_KEYS as readonly string[]).includes(form);

/**
 * `'text'`: the key is required and its type takes a text, so `''` is its empty value. `'other'`: required, but
 * of a type that takes no `''` (an enumeration or an object): it cannot be cleared. `null`: not required.
 * `parent` is the path from the contract to the object that holds the key (empty for the contract itself). A
 * contract of an unknown form, an object that is no part of the form and an unknown key are not required.
 */
export function requirementOf(
  form: unknown,
  parent: readonly ContractPathStep[],
  key: string,
): ValueOf<typeof REQUIREMENT> | null {
  if (!isForm(form)) {
    return null;
  }

  let required: readonly string[];
  let notText: readonly string[];

  if (parent.length === 0) {
    required = REQUIRED_CONTRACT_KEYS[form];
    notText = REQUIRED_NON_TEXT_CONTRACT_KEYS[form] ?? [];
  } else {
    const last = parent[parent.length - 1]!;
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

export const isRequiredKey = (
  form: unknown,
  parent: readonly ContractPathStep[],
  key: string,
): boolean => requirementOf(form, parent, key) !== null;

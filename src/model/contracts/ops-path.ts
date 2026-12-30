import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type {
  FoundPart,
  MissingPathWalk,
  ParentLink,
  PathWalk,
} from '@/common/types/model/contracts/operations';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { isRawRecord } from '@/model/raw-record';
import { RESERVED_ID } from '@/common/constants/model/reserved-id';
import { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';
import { ModelError } from '@/model/ops/errors';

export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  RESERVED_ID.proto,
  RESERVED_ID.constructor,
  RESERVED_ID.prototype,
]);

export function invalidPath(why: string): ModelError {
  return new ModelError(MODEL_OP_ERROR.invalidPath, why);
}

export function partNotFound(partId: string): ModelError {
  return new ModelError(MODEL_OP_ERROR.partNotFound, `Part "${partId}" is not there`);
}

export function partIndex(list: readonly unknown[], partId: string): number {
  return list.findIndex((part) => isRawRecord(part) && part['id'] === partId);
}

export function isPlaceIn(index: number, length: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < length;
}

export function assertRootPath(path: ContractPath): string {
  const first = path[0];

  if (typeof first !== 'string') {
    throw invalidPath('A path starts with a key of the contract');
  }

  return first;
}

/** A missing key ends the walk with the keys to create, so all the steps after it must be keys too. */
export function walk(root: RawRecord, rootLink: ParentLink, steps: ContractPath): PathWalk {
  let node: unknown = root;
  let link = rootLink;

  for (const [i, step] of steps.entries()) {
    if (typeof step === 'string') {
      const holder = assertKeyHolder(node, step);

      if (!Object.hasOwn(holder, step)) {
        return stopAtMissingKey(holder, step, steps.slice(i + 1));
      }

      link = { container: holder, key: step };
      node = holder[step];
    } else if (typeof step === 'number') {
      const list = assertItemList(node, step);

      link = { container: list, key: step };
      node = list[step];
    } else {
      const list = assertPartList(node);
      const at = findPartPlace(list, step.id);

      link = { container: list, key: at };
      node = list[at];
    }
  }

  return { isFound: true, node, link };
}

/** The copies of a group have equal lists apart from the ids, so the indexes lead to the same part in each. */
export function indexPath(own: FoundPart, path: ContractPath): (string | number)[] {
  const places: (string | number)[] = [];

  for (const step of path) {
    places.push(typeof step === 'object' ? findOwnPlace(own, places, step.id) : step);
  }

  return places;
}

function findOwnPlace(own: FoundPart, before: ContractPath, partId: string): number {
  const walked = walk(own.raw, own.link, before);

  if (!walked.isFound) {
    throw partNotFound(partId);
  }

  return findPartPlace(assertPartList(walked.node), partId);
}

function assertKeyHolder(node: unknown, key: string): RawRecord {
  if (!isRawRecord(node)) {
    throw invalidPath(`"${key}" is not a key of a list or a text`);
  }

  if (FORBIDDEN_KEYS.has(key)) {
    throw invalidPath(`The key "${key}" is not allowed`);
  }

  return node;
}

function stopAtMissingKey(holder: RawRecord, key: string, rest: ContractPath): MissingPathWalk {
  for (const step of rest) {
    if (typeof step !== 'string' || FORBIDDEN_KEYS.has(step)) {
      throw typeof step === 'object'
        ? partNotFound(step.id)
        : invalidPath('A missing block has no items to step into');
    }
  }

  return { isFound: false, holder, creates: [key, ...(rest as string[])] };
}

function assertItemList(node: unknown, index: number): unknown[] {
  if (!Array.isArray(node) || !isPlaceIn(index, node.length)) {
    throw invalidPath(`Index ${index} is not an item of the list`);
  }

  return node;
}

function assertPartList(node: unknown): unknown[] {
  if (!Array.isArray(node)) {
    throw invalidPath('A part id is looked up in a list');
  }

  return node;
}

function findPartPlace(list: readonly unknown[], partId: string): number {
  const at = partIndex(list, partId);

  if (at < 0) {
    throw partNotFound(partId);
  }

  return at;
}

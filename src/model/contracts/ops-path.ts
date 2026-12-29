import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import type {
  FoundPart,
  MissingPathWalk,
  ParentLink,
  PathWalk,
} from '../../common/types/model/contracts/operations';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { RESERVED_ID } from '../../common/constants/model/reserved-id';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { ModelError } from '../ops/errors';
import { isRecord } from './queue';

// The paths of the operations of ops.ts: how a path leads from a contract to a value, and what stops it.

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
  return list.findIndex((part) => isRecord(part) && part['id'] === partId);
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

/**
 * Follows `steps` from a contract. A key that does not exist yet ends the walk with the keys to create (all
 * the steps after it must be keys too). Anything that cannot be followed is `invalid_path`; a part id that is
 * not there is `part_not_found`.
 */
export function walk(root: RawRecord, rootLink: ParentLink, steps: ContractPath): PathWalk {
  let node: unknown = root;
  let link = rootLink;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;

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

  return { found: true, node, link };
}

/**
 * The path with every part id turned into the index of the part in `own`, the copy that is edited. The copies of
 * a group have equal lists apart from the ids, so the indexes lead to the same part in each of them. Errors are
 * the ones of `walk`: an id that is not there is `part_not_found`, an id step outside a list is `invalid_path`.
 */
export function indexPath(own: FoundPart, path: ContractPath): (string | number)[] {
  const places: (string | number)[] = [];

  for (const step of path) {
    places.push(typeof step === 'object' ? findOwnPlace(own, places, step.id) : step);
  }

  return places;
}

/** The place of the part `partId` in the list that `before` leads to. */
function findOwnPlace(own: FoundPart, before: ContractPath, partId: string): number {
  const walked = walk(own.raw, own.link, before);

  if (!walked.found) {
    throw partNotFound(partId);
  }

  return findPartPlace(assertPartList(walked.node), partId);
}

function assertKeyHolder(node: unknown, key: string): RawRecord {
  if (!isRecord(node)) {
    throw invalidPath(`"${key}" is not a key of a list or a text`);
  }

  if (FORBIDDEN_KEYS.has(key)) {
    throw invalidPath(`The key "${key}" is not allowed`);
  }

  return node;
}

/** The walk ends at a key that is not there: it and the steps after it are to be created. */
function stopAtMissingKey(holder: RawRecord, key: string, rest: ContractPath): MissingPathWalk {
  for (const step of rest) {
    if (typeof step !== 'string' || FORBIDDEN_KEYS.has(step)) {
      throw typeof step === 'object'
        ? partNotFound(step.id)
        : invalidPath('A missing block has no items to step into');
    }
  }

  return { found: false, holder, creates: [key, ...(rest as string[])] };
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

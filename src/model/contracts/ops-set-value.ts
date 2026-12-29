import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  ContractsDraft,
  FoundPart,
  FoundPathWalk,
  MissingPathWalk,
  SetContractValueArgs,
} from '../../common/types/model/contracts/operations';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type {
  ContractKeyPlace,
  ContractValueChange,
} from '../../common/types/model/contracts/value-change';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { isRawRecord } from '../raw-record';
import { REQUIREMENT } from '../../common/constants/model/requirement';
import { affectedRoots, assertEdge, clone, findContract, plain, write } from './ops-lookup';
import { assertRootPath, FORBIDDEN_KEYS, indexPath, invalidPath, walk } from './ops-path';
import { requirementOf } from './required';

/**
 * Sets the value at a path inside a contract. `''` or `undefined` removes an optional key (А-06: the text is not
 * trimmed); a required key of the form or of a part (`required.ts`) keeps `''`, so the contract stays readable;
 * a required key that takes no text (a direction, the first message of a WebSocket) cannot be cleared: `invalid_path`.
 * The last step is a key, and not `id`; `form` of the contract is never written. A block or an object on the way
 * that does not exist yet is created. Shared content, name and channel of a queue message go to the whole group.
 */
export function setContractValue(
  file: ContractsFile,
  graph: SchemaGraph,
  args: SetContractValueArgs,
): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, args.edgeId);
  const top = assertRootPath(args.path);
  const key = assertSettableKey(args.path);
  const form = findContract(draft, args.edgeId, args.contractId).raw['form'];
  const parent = args.path.slice(0, -1);
  const change = planValueChange({ form, parent, key }, args.value);
  const at = indexPath(findContract(draft, args.edgeId, args.contractId), parent);
  const writes = affectedRoots(draft, graph, {
    edgeId: args.edgeId,
    contractId: args.contractId,
    topKey: top,
  }).map((root) => planWrite(root, at, change));

  for (const apply of writes) {
    apply();
  }
}

function assertSettableKey(path: ContractPath): string {
  const key = path[path.length - 1];

  if (typeof key !== 'string' || key === 'id' || FORBIDDEN_KEYS.has(key)) {
    throw invalidPath('The last step of the path is a key other than "id"');
  }

  if (path.length === 1 && key === 'form') {
    throw invalidPath('The form of a contract is not set');
  }

  return key;
}

/** What the value does to the key: an empty one removes it, unless the form or the part requires the key. */
function planValueChange(
  { form, parent, key }: ContractKeyPlace,
  value: unknown,
): ContractValueChange {
  const isEmpty = value === undefined || value === '';
  const requirement = isEmpty ? requirementOf(form, parent, key) : null;

  if (requirement === REQUIREMENT.other) {
    throw invalidPath(`The required key "${key}" cannot be cleared`);
  }

  const isRequired = requirement === REQUIREMENT.text;

  return { key, isRemoval: isEmpty && !isRequired, value: isRequired ? '' : value };
}

/** Checks one copy and returns its write: nothing is written before every copy has passed. */
function planWrite(root: FoundPart, at: ContractPath, change: ContractValueChange): () => void {
  const walked = walk(root.raw, root.link, at);

  if (walked.found) {
    return planWriteInObject(walked, change);
  }

  if (change.isRemoval) {
    return () => {};
  }

  return () => createAndSet(walked, change);
}

function planWriteInObject(
  { node, link }: FoundPathWalk,
  { key, isRemoval, value }: ContractValueChange,
): () => void {
  if (!isRawRecord(node)) {
    throw invalidPath('The value is set inside an object');
  }

  if (!isRemoval) {
    return () => {
      node[key] = clone(value);
    };
  }

  if (!Object.hasOwn(node, key)) {
    return () => {};
  }

  // The object is replaced by a copy without the key: the reverse patch then restores the order of the keys.
  return () => {
    write(link, Object.fromEntries(Object.entries(plain(node)).filter(([name]) => name !== key)));
  };
}

function createAndSet(missing: MissingPathWalk, { key, value }: ContractValueChange): void {
  let holder = missing.holder;

  for (const created of missing.creates) {
    holder[created] = {};
    holder = holder[created] as RawRecord;
  }

  holder[key] = clone(value);
}

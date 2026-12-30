import type {
  ContractPartAddress,
  ContractPath,
} from '@/common/types/model/contracts/contract-path';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  AddContractPartArgs,
  AddedContractPart,
  ContractPartListArgs,
  ContractsDraft,
  FoundPart,
  MoveContractPartArgs,
  PartListTarget,
  PartListTargets,
  RemoveContractPartArgs,
} from '@/common/types/model/contracts/operations';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { RawRecord } from '@/common/types/shared/raw-record';
import {
  affectedRoots,
  assertEdge,
  assertIndex,
  assertNewId,
  clone,
  findContract,
} from './ops-lookup';
import {
  assertRootPath,
  indexPath,
  invalidPath,
  isPlaceIn,
  partIndex,
  partNotFound,
  walk,
} from './ops-path';

/** A missing list is created. */
export function addContractPart(
  file: ContractsFile,
  graph: SchemaGraph,
  args: AddContractPartArgs,
): void {
  const draft = file as ContractsDraft;
  const { targets } = partRoots(draft, graph, args);
  const writes = targets.map((target) => {
    assertNewId('list' in target ? target.list : [], args.part.id, 'part');

    return () => appendPart(target, args.part);
  });

  for (const apply of writes) {
    apply();
  }
}

function appendPart(target: PartListTarget, part: AddedContractPart): void {
  if ('list' in target) {
    target.list.push(clone(part));

    return;
  }

  const [first, ...rest] = target.creates;
  let holder = target.holder;
  let key = first;

  for (const next of rest) {
    holder[key] = {};
    holder = holder[key] as RawRecord;
    key = next;
  }

  holder[key] = [clone(part)];
}

/** `partId` is its id, or its place for a repeat of an id. */
export function removeContractPart(
  file: ContractsFile,
  graph: SchemaGraph,
  args: RemoveContractPartArgs,
): void {
  const draft = file as ContractsDraft;
  const { own, targets } = partRoots(draft, graph, args);
  const at = ownPartAt(own, args.partId);
  const writes = targets.map((target) => {
    const list = listAt(target, at);

    return () => {
      list.splice(at, 1);
    };
  });

  for (const apply of writes) {
    apply();
  }
}

/** The part is named as for removal. */
export function moveContractPart(
  file: ContractsFile,
  graph: SchemaGraph,
  args: MoveContractPartArgs,
): void {
  const draft = file as ContractsDraft;
  const { own, targets } = partRoots(draft, graph, args);
  const at = ownPartAt(own, args.partId);
  const writes = targets.map((target) => {
    const list = listAt(target, at);

    assertIndex(args.to, list.length);

    return () => {
      if (args.to === at) {
        return;
      }

      const [part] = list.splice(at, 1);

      list.splice(args.to, 0, part);
    };
  });

  for (const apply of writes) {
    apply();
  }
}

/** `own` is the list of the copy that is edited; `targets` include it. */
function partRoots(
  draft: ContractsDraft,
  graph: SchemaGraph,
  args: ContractPartListArgs,
): PartListTargets {
  assertEdge(graph, args.edgeId);
  const top = assertRootPath(args.path);
  const roots = affectedRoots(draft, graph, {
    edgeId: args.edgeId,
    contractId: args.contractId,
    topKey: top,
  });
  const mine = findContract(draft, args.edgeId, args.contractId);
  const at = indexPath(mine, args.path);

  return { own: listTarget(mine, at), targets: roots.map((root) => listTarget(root, at)) };
}

function listTarget(root: FoundPart, path: ContractPath): PartListTarget {
  const walked = walk(root.raw, root.link, path);

  if (!walked.isFound) {
    return { holder: walked.holder, creates: walked.creates };
  }

  if (!Array.isArray(walked.node)) {
    throw invalidPath('The path does not lead to a list of parts');
  }

  return { list: walked.node };
}

/**
 * The other copies of the group get the same position. A string is always an id; anything else is the place
 * of the part and has to be an item of the list.
 */
function ownPartAt(own: PartListTarget, part: ContractPartAddress): number {
  if (typeof part !== 'string') {
    if (!('list' in own) || !isPlaceIn(part, own.list.length)) {
      throw invalidPath(`Index ${String(part)} is not an item of the list`);
    }

    return part;
  }

  const at = 'list' in own ? partIndex(own.list, part) : -1;

  if (at < 0) {
    throw partNotFound(part);
  }

  return at;
}

function listAt(target: PartListTarget, at: number): unknown[] {
  if (!('list' in target) || at >= target.list.length) {
    throw invalidPath(`Index ${at} is not an item of the list`);
  }

  return target.list;
}

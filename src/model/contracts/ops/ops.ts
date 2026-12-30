import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  ContractsDraft,
  AddContractArgs,
  DuplicateContractArgs,
  MoveContractArgs,
} from '@/common/types/model/contracts/operations';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { isRawRecord } from '@/model/raw-record';
import { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';
import { ModelError } from '@/model/ops/errors';
import { isNamed, memberOf, queueEndOf, queueMembers } from '@/model/contracts/queue';
import { queueNodeOf } from '@/model/contracts/queue-member';
import { assertEdge, assertIndex, assertNewId, clone, findContract, listOf, plain } from './lookup';

export { setContractValue } from './set-value';
export { addContractPart, removeContractPart, moveContractPart } from './parts';
export { joinQueueMessage, attachQueueMessage } from './queue-ops';
export { reverseEdgeContracts } from './reverse';

// Immer recipe bodies over the contracts document: all checks run before the first write, so a `ModelError`
// leaves the draft untouched. A change of a queue message's shared content goes to all its copies.
// The operations on whole contracts are here, the others beside this file. See docs/code/model.md.

/** Adds at the end, or right after `after` (a contract id). */
export function addContract(file: ContractsFile, graph: SchemaGraph, args: AddContractArgs): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, args.edgeId);
  const list = listOf(draft, args.edgeId);

  assertNewId(list ?? [], args.contract.id, 'contract');
  let at = list?.length ?? 0;

  if (args.after !== undefined) {
    const after =
      list?.findIndex((entry) => isRawRecord(entry) && entry['id'] === args.after) ?? -1;

    if (after < 0) {
      throw new ModelError(
        MODEL_OP_ERROR.contractNotFound,
        `Contract "${args.after}" not found on the edge`,
      );
    }

    at = after + 1;
  }

  const added = clone(args.contract);

  if (list === undefined) {
    draft.edges[args.edgeId] = [added];
  } else {
    list.splice(at, 0, added);
  }
}

/** The key of the edge goes with the last contract. A message of a queue loses only this copy. */
export function removeContract(
  file: ContractsFile,
  graph: SchemaGraph,
  args: EdgeContractRef,
): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, args.edgeId);
  const { list, index } = findContract(draft, args.edgeId, args.contractId);

  if (list.length === 1) {
    delete draft.edges[args.edgeId];
  } else {
    list.splice(index, 1);
  }
}

/**
 * The title gets `titleSuffix`, a queue message name `queueNameSuffix`, as it becomes a new message; when
 * the queue already has that name in the channel, a number follows: 2, 3, …
 */
export function duplicateContract(
  file: ContractsFile,
  graph: SchemaGraph,
  args: DuplicateContractArgs,
): void {
  const draft = file as ContractsDraft;
  const edge = assertEdge(graph, args.edgeId);
  const { list, index, raw } = findContract(draft, args.edgeId, args.contractId);

  assertNewId(list, args.newId, 'copy');
  const copy = structuredClone(plain(raw));

  copy['id'] = args.newId;
  const title = copy['title'];

  if (typeof title === 'string' && title !== '') {
    copy['title'] = `${title} ${args.titleSuffix}`;
  }

  const member = memberOf(edge, queueEndOf(graph, edge), copy);

  // A message without a name is in no group: the copy needs no suffix to stay out of the group of the source.
  if (member !== null && isNamed(member.name)) {
    const queueId = queueNodeOf(edge, member.queueEnd);
    const taken = new Set(
      queueMembers(graph, plain(draft) as ContractsFile, queueId)
        .filter((queued) => queued.channel === member.channel)
        .map((queued) => queued.name),
    );
    const base = `${member.name}${args.queueNameSuffix}`;
    let name = base;

    for (let suffix = 2; taken.has(name); suffix++) {
      name = `${base}${suffix}`;
    }

    copy['name'] = name;
  }

  list.splice(index + 1, 0, copy);
}

export function moveContract(
  file: ContractsFile,
  graph: SchemaGraph,
  args: MoveContractArgs,
): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, args.edgeId);
  const { list, index } = findContract(draft, args.edgeId, args.contractId);

  assertIndex(args.to, list.length);

  if (args.to === index) {
    return;
  }

  const [item] = list.splice(index, 1);

  list.splice(args.to, 0, item);
}

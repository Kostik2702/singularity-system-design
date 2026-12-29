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
import {
  assertEdge,
  assertIndex,
  assertNewId,
  clone,
  findContract,
  listOf,
  plain,
} from './ops-lookup';
import { isNamed, memberOf, queueEndOf, queueMembers } from './queue';
import { queueNodeOf } from './queue-member';

export { setContractValue } from './ops-set-value';
export { addContractPart, removeContractPart, moveContractPart } from './ops-parts';
export { joinQueueMessage, attachQueueMessage } from './ops-queue';
export { reverseEdgeContracts } from './ops-reverse';

// Immer recipe bodies over the contracts document: all checks run before the first write, so a `ModelError`
// leaves the draft untouched. A change of a queue message's shared content goes to all its copies.
// The operations on whole contracts are here, the others in ops-*.ts. See docs/code/model.md.

/** Adds at the end, or right after `after` (a contract id). */
export function addContract(file: ContractsFile, graph: SchemaGraph, a: AddContractArgs): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, a.edgeId);
  const list = listOf(draft, a.edgeId);

  assertNewId(list ?? [], a.contract.id, 'contract');
  let at = list?.length ?? 0;

  if (a.after !== undefined) {
    const after = list?.findIndex((c) => isRawRecord(c) && c['id'] === a.after) ?? -1;

    if (after < 0) {
      throw new ModelError(
        MODEL_OP_ERROR.contractNotFound,
        `Contract "${a.after}" not found on the edge`,
      );
    }

    at = after + 1;
  }

  const added = clone(a.contract);

  if (list === undefined) {
    draft.edges[a.edgeId] = [added];
  } else {
    list.splice(at, 0, added);
  }
}

/** The key of the edge goes with the last contract. A message of a queue loses only this copy. */
export function removeContract(file: ContractsFile, graph: SchemaGraph, a: EdgeContractRef): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, a.edgeId);
  const { list, index } = findContract(draft, a.edgeId, a.contractId);

  if (list.length === 1) {
    delete draft.edges[a.edgeId];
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
  a: DuplicateContractArgs,
): void {
  const draft = file as ContractsDraft;
  const edge = assertEdge(graph, a.edgeId);
  const { list, index, raw } = findContract(draft, a.edgeId, a.contractId);

  assertNewId(list, a.newId, 'copy');
  const copy = structuredClone(plain(raw));

  copy['id'] = a.newId;
  const title = copy['title'];

  if (typeof title === 'string' && title !== '') {
    copy['title'] = `${title} ${a.titleSuffix}`;
  }

  const member = memberOf(edge, queueEndOf(graph, edge), copy);

  // A message without a name is in no group: the copy needs no suffix to stay out of the group of the source.
  if (member !== null && isNamed(member.name)) {
    const queueId = queueNodeOf(edge, member.queueEnd);
    const taken = new Set(
      queueMembers(graph, plain(draft) as ContractsFile, queueId)
        .filter((m) => m.channel === member.channel)
        .map((m) => m.name),
    );
    const base = `${member.name}${a.queueNameSuffix}`;
    let name = base;

    for (let n = 2; taken.has(name); n++) {
      name = `${base}${n}`;
    }

    copy['name'] = name;
  }

  list.splice(index + 1, 0, copy);
}

export function moveContract(file: ContractsFile, graph: SchemaGraph, a: MoveContractArgs): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, a.edgeId);
  const { list, index } = findContract(draft, a.edgeId, a.contractId);

  assertIndex(a.to, list.length);

  if (a.to === index) {
    return;
  }

  const [item] = list.splice(index, 1);

  list.splice(a.to, 0, item);
}

import { CONTRACT_COMMAND } from '@/common/constants/editor/contract-command';
import type {
  EditActionsContext,
  SliceContractRef,
} from '@/common/types/features/contracts/edit/edit-actions';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { ID_PREFIX, formOfEdgeType, newId } from '@/model';
import { contractsOf, queueMessages, queueRole } from '@/model/contracts';
import { CONTRACT_FORMS, readEdgeContracts } from '@/model/contracts/forms';
import { isDuplicateIdRead } from '@/features/contracts/rows';
import { dispatchOrAnnounce, runCounting, undoAction } from './run-command';

export function addContract(context: EditActionsContext, edge: SliceEdge): string | null {
  const graphEdge = context.slice.graph.edges.find((candidate) => candidate.id === edge.id);

  if (graphEdge === undefined) {
    return null;
  }

  const form = formOfEdgeType(edge.type);
  const contract = CONTRACT_FORMS[form].create({
    edge: graphEdge,
    queueEnd: edge.queueEnd,
    newId: () => newId(ID_PREFIX.contract),
  });

  const isAdded = dispatchOrAnnounce(context, {
    type: CONTRACT_COMMAND.addContract,
    edgeId: edge.id,
    contract,
  });

  return isAdded ? contract.id : null;
}

/** With a `null` source the message is new, otherwise another connection already describes it. */
export function addMessage(
  context: EditActionsContext,
  edge: SliceEdge,
  source: EdgeContractRef | null,
): string | null {
  if (source === null) {
    return addContract(context, edge);
  }

  if (edge.queueEnd === null) {
    return null;
  }

  const id = newId(ID_PREFIX.contract);
  const role = queueRole(MESSAGE_DIRECTION.forward, edge.queueEnd);

  const isAttached = dispatchOrAnnounce(context, {
    type: CONTRACT_COMMAND.attachQueueMessage,
    edgeId: edge.id,
    newId: id,
    source,
    role,
  });

  return isAttached ? id : null;
}

export function duplicateContract(
  context: EditActionsContext,
  edge: SliceEdge,
  contractId: string,
): string | null {
  const id = newId(ID_PREFIX.contract);
  const ok = runCounting(
    context,
    {
      type: CONTRACT_COMMAND.duplicateContract,
      edgeId: edge.id,
      contractId,
      newId: id,
      titleSuffix: context.t('copySuffix', { title: '' }).trim(),
      queueNameSuffix: context.t('queue.nameSuffix'),
    },
    { edge, contractId },
  );

  return ok ? id : null;
}

export function removeContract(
  context: EditActionsContext,
  edge: SliceEdge,
  contractId: string,
): boolean {
  if (
    !dispatchOrAnnounce(context, {
      type: CONTRACT_COMMAND.removeContract,
      edgeId: edge.id,
      contractId,
    })
  ) {
    return false;
  }

  context.announce(
    context.t('announce.deleted'),
    undoAction(context, { edgeId: edge.id, contractId }),
  );

  return true;
}

export function moveContract(
  context: EditActionsContext,
  { edge, contractId }: SliceContractRef,
  to: number,
): void {
  dispatchOrAnnounce(context, {
    type: CONTRACT_COMMAND.moveContract,
    edgeId: edge.id,
    contractId,
    to,
  });
}

export function pickableMessages(
  { store, slice }: EditActionsContext,
  edge: SliceEdge,
): readonly QueueMessageGroup[] {
  const { schema, contracts } = store.getState();
  // "Add message" copies by `edgeId` and `contractId`, so it takes the first record with that id.
  // Repeats are dropped first, or the dialog would show one record and copy another.
  const groups =
    slice.queue === null || contracts.kind !== CONTRACTS_PHASE.ready
      ? []
      : queueMessages(schema, withoutRepeatedIds(contracts.doc), slice.queue.id);

  return groups.filter(
    (group) => group.key.name.trim() !== '' && group.copies.some((copy) => copy.edgeId !== edge.id),
  );
}

function withoutRepeatedIds(doc: ContractsFile): ContractsFile {
  const edges = Object.keys(doc.edges).map((edgeId) => {
    const repeats = readEdgeContracts(doc, edgeId).map(isDuplicateIdRead);

    return [edgeId, contractsOf(doc, edgeId).filter((_, i) => !repeats[i])];
  });

  return { ...doc, edges: Object.fromEntries(edges) };
}

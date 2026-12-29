import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import type { EditActionsContext } from '../../common/types/features/contracts/edit-actions';
import type { SliceEdge } from '../../common/types/features/contracts/slice';
import type { EdgeContractRef } from '../../common/types/model/contracts/contract';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { QueueMessageGroup } from '../../common/types/model/contracts/queue';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { ID_PREFIX, formOfEdgeType, newId } from '../../model';
import { contractsOf, queueMessages, queueRole } from '../../model/contracts';
import { CONTRACT_FORMS, readEdgeContracts } from '../../model/contracts/forms';
import { isDuplicateIdRead } from './rows';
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

/** Без источника - новое сообщение, с ним - уже описанное на другой связи. */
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
  edge: SliceEdge,
  contractId: string,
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
  // Группы строятся по файлу без повторов id: «Добавить сообщение» копирует запись по `edgeId`+`contractId`,
  // то есть первую с этим id, поэтому повтор в окне показал бы одно, а скопировал другое (SSD-680).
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

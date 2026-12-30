import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { EditorStore } from '@/common/types/editor/store';
import type {
  ContractEditActions,
  EditActionsContext,
  EditAnnounce,
  JoinedContract,
} from '@/common/types/features/contracts/edit-actions';
import type { ContractEditData, QueueInfo } from '@/common/types/features/contracts/edit-context';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import type { ContractsSlice, SliceEdge } from '@/common/types/features/contracts/slice';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { EDGE_END } from '@/common/constants/model/edge-end';
import { duplicateMessageIds, groupOfRecord } from '@/model/contracts';
import {
  addContract,
  addMessage,
  duplicateContract,
  moveContract,
  pickableMessages,
  removeContract,
} from './contract-actions';
import { firstControlKey } from './contract-editor';
import { createEditCommands } from './edit-commands';
import { linksOf, readyDoc } from './run-command';

/**
 * A refused command gets only a generic message: the fields send values of the right type,
 * so `invalid_path` coming from this view is a bug.
 */
export function useEditActions(
  store: EditorStore,
  slice: ContractsSlice,
  t: Translate,
  announce: EditAnnounce,
  isHistoryHeld?: () => boolean,
): ContractEditActions {
  // `rev` is the document revision right after joining: below it the join is undone, so is the notice.
  const [joined, setJoined] = useState<JoinedContract | null>(null);

  if (joined !== null && store.getState().contractsRev < joined.rev) {
    setJoined(null);
  }

  const context: EditActionsContext = {
    store,
    slice,
    t,
    announce,
    isHistoryHeld,
    isHistoryHeldNow: () => latest.current.isHistoryHeld?.(),
    joined,
    setJoined,
    sliceDoc: readyDoc(store),
    sliceSchema: store.getState().schema,
  };
  const latest = useRef(context);

  useLayoutEffect(() => {
    latest.current = context;
  });
  const commandsFor = useCallback(
    (edgeId: string, contractId: string) => createEditCommands(latest, edgeId, contractId),
    [],
  );

  return {
    commandsFor,
    dataFor: (row, edge) => editDataFor(context, row, edge),
    addContract: (edge) => addContract(context, edge),
    addMessage: (edge, source) => addMessage(context, edge, source),
    duplicate: (edge, contractId) => duplicateContract(context, edge, contractId),
    remove: (edge, contractId) => removeContract(context, edge, contractId),
    move: (edge, contractId, to) => moveContract(context, edge, contractId, to),
    pickable: (edge) => pickableMessages(context, edge),
    clearJoined: () => setJoined(null),
  };
}

function editDataFor(
  context: EditActionsContext,
  row: ContractListRow,
  edge: SliceEdge,
): ContractEditData | null {
  if (!row.read.isKnown || row.hasDuplicateId) {
    return null;
  }

  const raw = row.read.contract as unknown as RawRecord;
  const contractId = row.contractId;
  const isMessage = raw['form'] === EDGE_TYPE.async;

  return {
    edge,
    contractId,
    raw,
    warnings: row.description.warnings,
    firstKey: firstControlKey(row.read.contract.form, raw),
    isDuplicateMessage: isMessage && hasDuplicateMessage(context, edge.id, row.index),
    queue: isMessage ? queueInfo(context, edge, contractId) : null,
  };
}

function hasDuplicateMessage(
  { store }: EditActionsContext,
  edgeId: string,
  index: number,
): boolean {
  const doc = readyDoc(store);

  return doc !== null && duplicateMessageIds(doc, edgeId).has(index);
}

function queueInfo(
  context: EditActionsContext,
  edge: SliceEdge,
  contractId: string,
): QueueInfo | null {
  const end = edge.queueEnd;

  if (end === null) {
    return null;
  }

  const group = groupOfRecord(context.slice.queue?.groups ?? [], edge.id, contractId) ?? null;
  const participant = end === EDGE_END.from ? edge.to : edge.from;

  return {
    end,
    groupSize: groupSizeOf(context, group, { edgeId: edge.id, contractId }),
    hasConflict: group?.hasConflict === true,
    participant: participant.name,
    isJoined: context.joined?.id === contractId,
  };
}

/** One record is one connection: only a larger group needs a count over the whole document. */
function groupSizeOf(
  context: EditActionsContext,
  group: QueueMessageGroup | null,
  { edgeId, contractId }: EdgeContractRef,
): number {
  return (group?.copies.length ?? 0) > 1 ? linksOf(context, edgeId, contractId) : 1;
}

import type { ContractCommand } from '@/common/types/editor/contract-commands';
import type { EditorStore } from '@/common/types/editor/store';
import type { AnnouncementAction } from '@/common/types/features/contracts/announcer';
import type {
  CountedMessage,
  EditActionsContext,
  QueueCopies,
  QueueCopiesChange,
} from '@/common/types/features/contracts/edit/edit-actions';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { contractsOf, groupOfRecord, queueMessages, usageCount } from '@/model/contracts';

export function readyDoc(store: EditorStore): ContractsFile | null {
  const phase = store.getState().contracts;

  return phase.kind === CONTRACTS_PHASE.ready ? phase.doc : null;
}

export function dispatchOrAnnounce(
  { store, t, announce }: EditActionsContext,
  command: ContractCommand,
): boolean {
  const result = store.getState().dispatch(command);

  if (!result.ok) {
    announce(t('editFailed'));
  }

  return result.ok;
}

/** More records in the message group after the command means that messages merged. */
export function runCounting(
  context: EditActionsContext,
  command: ContractCommand,
  { edge, contractId }: CountedMessage,
): boolean {
  const isCounting = edge.queueEnd !== null;
  const before = isCounting ? copiesBefore(context, edge.id, contractId) : [];

  if (!dispatchOrAnnounce(context, command)) {
    return false;
  }

  if (isCounting) {
    announceMerged(context, { before, after: copiesNow(context, edge.id, contractId) }, edge.id);
  }

  return true;
}

function copiesIn(
  groups: readonly QueueMessageGroup[] | null | undefined,
  edgeId: string,
  contractId: string,
): QueueCopies {
  return groupOfRecord(groups ?? [], edgeId, contractId)?.copies ?? [];
}

export function copiesNow(
  { store, slice }: EditActionsContext,
  edgeId: string,
  contractId: string,
): QueueCopies {
  const doc = readyDoc(store);

  if (slice.queue === null || doc === null) {
    return [];
  }

  return copiesIn(queueMessages(store.getState().schema, doc, slice.queue.id), edgeId, contractId);
}

// The slice groups match this render's document and schema, so "before" needs no extra `queueMessages`.
// A second command of the same render (a draft, then Delete) has to read the store.
export function copiesBefore(
  context: EditActionsContext,
  edgeId: string,
  contractId: string,
): QueueCopies {
  const { store, slice, sliceDoc, sliceSchema } = context;

  return readyDoc(store) === sliceDoc && store.getState().schema === sliceSchema
    ? copiesIn(slice.queue?.groups, edgeId, contractId)
    : copiesNow(context, edgeId, contractId);
}

/** Ids can repeat within a connection, so the index tells records apart. */
function recordKey(copy: QueueCopies[number]) {
  return JSON.stringify([copy.edgeId, copy.contractId, copy.index]);
}

// The count names the other connections of the joined records and is never below 1:
// a merge within one connection is announced too.
export function announceMerged(
  context: EditActionsContext,
  { before, after }: QueueCopiesChange,
  edgeId: string,
): void {
  if (before.length === 0 || after.length <= before.length) {
    return;
  }

  const was = new Set(before.map(recordKey));
  const links = new Set(
    after.filter((copy) => !was.has(recordKey(copy))).map((copy) => copy.edgeId),
  );

  links.delete(edgeId);
  context.announce(
    context.t('queue.merged', { count: Math.max(1, links.size) }),
    undoAction(context),
  );
}

export function announceJoined(
  { store, t, announce, setJoined }: EditActionsContext,
  id: string,
): void {
  setJoined({ id, revision: store.getState().contractsRevision });
  announce(t('queue.joined'));
}

// The announced step is still the last one while both document revisions stay as they were.
// `isHistoryHeld` is asked of the latest commit, not of the render that made the action.
export function undoAction(
  { store, t, isHistoryHeldNow }: EditActionsContext,
  restores?: AnnouncementAction['restores'],
): AnnouncementAction {
  const { contractsRevision, schemaRevision } = store.getState();
  const isStillValid = () =>
    store.getState().contractsRevision === contractsRevision &&
    store.getState().schemaRevision === schemaRevision;

  const action: AnnouncementAction = {
    label: t('undo'),
    isStillValid,
    run: () => {
      if (!isStillValid() || isHistoryHeldNow()) {
        return false;
      }

      store.getState().undo();

      return true;
    },
  };

  if (restores !== undefined) {
    action.restores = restores;
  }

  return action;
}

// Name and channel are left out: a rename keeps the rest, only a filled-in description changes it.
export function contentOf(
  { store }: EditActionsContext,
  edgeId: string,
  contractId: string,
): string {
  const doc = readyDoc(store);
  const list = (doc === null ? [] : contractsOf(doc, edgeId)) as readonly (RawRecord | null)[];
  const entries = Object.entries(list.find((record) => record?.['id'] === contractId) ?? {});

  return JSON.stringify(entries.filter(([key]) => key !== 'name' && key !== 'channel'));
}

export function linksOf({ store }: EditActionsContext, edgeId: string, contractId: string): number {
  const doc = readyDoc(store);

  return doc === null ? 1 : usageCount(store.getState().schema, doc, { edgeId, contractId });
}

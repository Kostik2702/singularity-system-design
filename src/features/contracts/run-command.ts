import type { ContractCommand } from '../../common/types/editor/contract-commands';
import type { EditorStore } from '../../common/types/editor/store';
import type { AnnouncementAction } from '../../common/types/features/contracts/announcer';
import type {
  CountedMessage,
  EditActionsContext,
  QueueCopies,
  QueueCopiesChange,
} from '../../common/types/features/contracts/edit-actions';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { QueueMessageGroup } from '../../common/types/model/contracts/queue';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { contractsOf, groupOfRecord, queueMessages, usageCount } from '../../model/contracts';

/** Документ контрактов стора; `null`, пока он не в фазе ready. */
export function readyDoc(store: EditorStore): ContractsFile | null {
  const phase = store.getState().contracts;

  return phase.kind === CONTRACTS_PHASE.ready ? phase.doc : null;
}

/** Команда стора; отказ объявляется общим текстом ошибки. */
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

/** Команда над сообщением очереди; рост числа записей группы - слияние (SSD-532). */
export function runCounting(
  context: EditActionsContext,
  command: ContractCommand,
  { edge, contractId }: CountedMessage,
): boolean {
  const counting = edge.queueEnd !== null;
  const before = counting ? copiesBefore(context, edge.id, contractId) : [];

  if (!dispatchOrAnnounce(context, command)) {
    return false;
  }

  if (counting) {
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

// Группы среза посчитаны по документу и схеме этой отрисовки. Пока оба те же, копии «до» берутся из них: один
// `queueMessages` на команду. Между двумя командами одной отрисовки (черновик, затем «Удалить») - из стора (G-15).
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

/** Одна запись связи: повтор id различается местом. */
const recordKey = (copy: QueueCopies[number]) =>
  JSON.stringify([copy.edgeId, copy.contractId, copy.index]);

// Слияние - записей группы стало больше; в тексте - другие связи присоединившихся записей, но не меньше 1:
// слияние внутри одной связи тоже объявляется (SSD-815, G-9).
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
  setJoined({ id, rev: store.getState().contractsRev });
  announce(t('queue.joined'));
}

// Названный объявлением шаг - последний, пока обе отметки документа те же, что сразу после действия (SSD-808, G-8).
// `historyHeld` спрашивается у последней фиксации, а не у отрисовки, где было само действие.
export function undoAction(
  { store, t, isHistoryHeldNow }: EditActionsContext,
  restores?: AnnouncementAction['restores'],
): AnnouncementAction {
  const { contractsRev, schemaRev } = store.getState();
  const stands = () =>
    store.getState().contractsRev === contractsRev && store.getState().schemaRev === schemaRev;

  const action: AnnouncementAction = {
    label: t('undo'),
    stands,
    run: () => {
      if (!stands() || isHistoryHeldNow()) {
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

// Запись без имени и канала текстом: переименование её не меняет, меняет только подстановка описания.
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

  return doc === null ? 1 : usageCount(store.getState().schema, doc, edgeId, contractId);
}

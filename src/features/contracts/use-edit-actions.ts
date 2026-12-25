import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ContractCommand, EditorStore } from '../../editor';
import { ID_PREFIX, formOfEdgeType, newId } from '../../model';
import {
  contractsOf,
  duplicateMessageIds,
  groupOfRecord,
  queueMessages,
  queueRole,
  type EdgeEndKey,
  type QueueMessageGroup,
} from '../../model/contracts';
import { CONTRACT_FORMS, readEdgeContracts } from '../../model/contracts/forms';
import type { EditCommands, EditData } from './edit-context';
import { firstControlKey } from './contract-editor';
import type { Raw } from './edit-support';
import { isDuplicateIdRead, type ListRow } from './rows';
import type { ContractsSlice, SliceEdge } from './slice';
import type { AnnouncementAction } from './use-announcer';
import type { T } from './use-t';

export interface EditActions {
  /** Данные полей правки для строки; `null`, если контракт читается не по своей форме. */
  dataFor(row: ListRow, edge: SliceEdge): EditData | null;
  /** Команды правки контракта; ссылка стабильна, пока тот же контракт, и читает самые свежие замыкания экрана. */
  commandsFor(edgeId: string, contractId: string): EditCommands;
  addContract(edge: SliceEdge): string | null;
  addMessage(edge: SliceEdge, source: { edgeId: string; contractId: string } | null): string | null;
  duplicate(edge: SliceEdge, contractId: string): string | null;
  remove(edge: SliceEdge, contractId: string): boolean;
  move(edge: SliceEdge, contractId: string, to: number): void;
  /** Другие сообщения очереди, описанные на других связях: для диалога выбора (FR-72), без имён участников. */
  pickable(edge: SliceEdge): readonly QueueMessageGroup[];
  clearJoined(): void;
}

/**
 * Команды правки вида: каждое действие - команда стора; отказ команды - общий текст ошибки (поля дают значения
 * нужного типа сами, `invalid_path` из вида - ошибка программы). Слияние сообщений очереди (SSD-532) видно по
 * размеру группы до и после команды.
 */
export function useEditActions(
  store: EditorStore,
  slice: ContractsSlice,
  t: T,
  announce: (text: string, action?: AnnouncementAction) => void,
  historyHeld?: () => boolean,
): EditActions {
  // `rev` - отметка документа после присоединения: ниже неё шаг отменён и уведомления нет (SSD-813, G-9).
  const [joined, setJoined] = useState<{ id: string; rev: number } | null>(null);
  const state = () => store.getState();
  if (joined !== null && state().contractsRev < joined.rev) setJoined(null);

  const run = (command: ContractCommand): boolean => {
    const result = state().dispatch(command);
    if (!result.ok) announce(t('editFailed'));
    return result.ok;
  };
  const sizeIn = (
    groups: readonly QueueMessageGroup[] | null | undefined,
    edgeId: string,
    contractId: string,
  ): number => groupOfRecord(groups ?? [], edgeId, contractId)?.copies.length ?? 0;
  const docOf = () => {
    const phase = state().contracts;
    return phase.kind === 'ready' ? phase.doc : null;
  };
  const sizeNow = (edgeId: string, contractId: string): number => {
    const doc = docOf();
    if (slice.queue === null || doc === null) return 0;
    return sizeIn(queueMessages(state().schema, doc, slice.queue.id), edgeId, contractId);
  };
  // Группы среза посчитаны по документу этой отрисовки. Пока он тот же, размер «до» берётся из них: один
  // `queueMessages` на команду. Между двумя командами одной отрисовки (черновик, затем «Удалить») - из стора (G-15).
  const sliceDoc = docOf();
  const sizeBefore = (edgeId: string, contractId: string): number =>
    docOf() === sliceDoc
      ? sizeIn(slice.queue?.groups, edgeId, contractId)
      : sizeNow(edgeId, contractId);
  // Названный объявлением шаг - последний, пока обе отметки документа те же, что сразу после действия (SSD-808, G-8).
  // `historyHeld` спрашивается у последней фиксации, а не у отрисовки, где было само действие.
  const undo = (restores?: AnnouncementAction['restores']): AnnouncementAction => {
    const { contractsRev, schemaRev } = state();
    const stands = () => state().contractsRev === contractsRev && state().schemaRev === schemaRev;
    return {
      label: t('undo'),
      stands,
      ...(restores === undefined ? {} : { restores }),
      run: () => {
        if (!stands() || latest.current.historyHeld?.()) return false;
        state().undo();
        return true;
      },
    };
  };
  const announceMerged = (grew: number) => announce(t('queue.merged', { count: grew }), undo());
  const announceJoined = (id: string) => {
    setJoined({ id, rev: state().contractsRev });
    announce(t('queue.joined'));
  };

  /** Команда над сообщением очереди; рост группы - слияние (SSD-532). */
  const runCounting = (
    command: ContractCommand,
    edge: { id: string; queueEnd: EdgeEndKey | null },
    contractId: string,
  ): boolean => {
    const counting = edge.queueEnd !== null;
    const before = counting ? sizeBefore(edge.id, contractId) : 0;
    if (!run(command)) return false;
    if (counting) {
      const after = sizeNow(edge.id, contractId);
      if (after > before && before > 0) announceMerged(after - before);
    }
    return true;
  };

  // Запись без имени и канала текстом: переименование её не меняет, меняет только подстановка описания.
  const contentOf = (edgeId: string, contractId: string): string => {
    const doc = docOf();
    const list = (doc === null ? [] : contractsOf(doc, edgeId)) as readonly (Raw | null)[];
    const entries = Object.entries(list.find((c) => c?.['id'] === contractId) ?? {});
    return JSON.stringify(entries.filter(([key]) => key !== 'name' && key !== 'channel'));
  };

  const duplicateIds = (edgeId: string) => {
    const doc = docOf();
    return doc === null ? null : duplicateMessageIds(doc, edgeId);
  };

  // Команды живут дольше одной отрисовки (поля держат их в ячейках под `memo` и в сбрасывателях черновиков),
  // поэтому берут замыкания последней фиксации, а не той отрисовки, в которой созданы.
  const api = {
    run,
    runCounting,
    sizeBefore,
    sizeNow,
    contentOf,
    announceMerged,
    announceJoined,
    setJoined,
    slice,
    historyHeld,
  };
  const latest = useRef(api);
  useLayoutEffect(() => {
    latest.current = api;
  });
  const commandsFor = useCallback((edgeId: string, contractId: string): EditCommands => {
    const ids = { edgeId, contractId };
    const edgeNow = () => ({
      id: edgeId,
      queueEnd: latest.current.slice.edges.find((e) => e.id === edgeId)?.queueEnd ?? null,
    });
    return {
      set: (path, value) => {
        latest.current.runCounting(
          { type: 'setContractValue', ...ids, path, value },
          edgeNow(),
          contractId,
        );
      },
      addPart: (path, part) => {
        latest.current.runCounting(
          { type: 'addContractPart', ...ids, path, part },
          edgeNow(),
          contractId,
        );
      },
      removePart: (path, partId) => {
        latest.current.runCounting(
          { type: 'removeContractPart', ...ids, path, partId },
          edgeNow(),
          contractId,
        );
      },
      movePart: (path, partId, to) => {
        latest.current.runCounting(
          { type: 'moveContractPart', ...ids, path, partId, to },
          edgeNow(),
          contractId,
        );
      },
      // Переименование и подстановка описания - одна команда и один шаг истории (SSD-813, FR-1).
      fixMessage: (path, value) => {
        const now = latest.current;
        now.setJoined(null);
        const before = now.sizeBefore(edgeId, contractId);
        const content = now.contentOf(edgeId, contractId);
        if (!now.run({ type: 'joinQueueMessage', ...ids, path, value })) return;
        if (now.contentOf(edgeId, contractId) !== content) {
          now.announceJoined(contractId);
          return;
        }
        const after = now.sizeNow(edgeId, contractId);
        if (after > before && before > 0) now.announceMerged(after - before);
      },
    };
  }, []);

  return {
    commandsFor,
    dataFor(row, edge) {
      if (!row.read.known || row.duplicateId) return null;
      const raw = row.read.contract as unknown as Raw;
      const contractId = row.contractId;
      const group =
        edge.queueEnd === null || raw['form'] !== 'async'
          ? null
          : (groupOfRecord(slice.queue?.groups ?? [], edge.id, contractId) ?? null);
      const end = edge.queueEnd;
      const participant = end === 'from' ? edge.to : edge.from;
      return {
        edge,
        contractId,
        raw,
        warnings: row.description.warnings,
        firstKey: firstControlKey(row.read.contract.form, raw),
        duplicateMessage:
          raw['form'] === 'async' && (duplicateIds(edge.id)?.has(contractId) ?? false),
        queue:
          end === null || raw['form'] !== 'async'
            ? null
            : {
                end,
                groupSize: group?.copies.length ?? 1,
                conflict: group?.conflict === true,
                participant: participant.name,
                joined: joined?.id === contractId,
              },
      };
    },
    addContract(edge) {
      const graphEdge = slice.graph.edges.find((e) => e.id === edge.id);
      if (graphEdge === undefined) return null;
      const form = formOfEdgeType(edge.type);
      const contract = CONTRACT_FORMS[form].create({
        edge: graphEdge,
        queueEnd: edge.queueEnd,
        newId: () => newId(ID_PREFIX.contract),
      });
      return run({ type: 'addContract', edgeId: edge.id, contract }) ? contract.id : null;
    },
    addMessage(edge, source) {
      if (source === null) return this.addContract(edge);
      if (edge.queueEnd === null) return null;
      const id = newId(ID_PREFIX.contract);
      const role = queueRole('forward', edge.queueEnd);
      return run({ type: 'attachQueueMessage', edgeId: edge.id, newId: id, source, role })
        ? id
        : null;
    },
    duplicate(edge, contractId) {
      const id = newId(ID_PREFIX.contract);
      const ok = runCounting(
        {
          type: 'duplicateContract',
          edgeId: edge.id,
          contractId,
          newId: id,
          titleSuffix: t('copySuffix', { title: '' }).trim(),
          queueNameSuffix: t('queue.nameSuffix'),
        },
        edge,
        contractId,
      );
      return ok ? id : null;
    },
    remove(edge, contractId) {
      if (!run({ type: 'removeContract', edgeId: edge.id, contractId })) return false;
      announce(t('announce.deleted'), undo({ edgeId: edge.id, contractId }));
      return true;
    },
    move(edge, contractId, to) {
      run({ type: 'moveContract', edgeId: edge.id, contractId, to });
    },
    pickable(edge) {
      const { schema, contracts } = state();
      // Группы строятся по файлу без повторов id: «Добавить сообщение» копирует запись по `edgeId`+`contractId`,
      // то есть первую с этим id, поэтому повтор в окне показал бы одно, а скопировал другое (SSD-680).
      const groups =
        slice.queue === null || contracts.kind !== 'ready'
          ? []
          : queueMessages(
              schema,
              {
                ...contracts.doc,
                edges: Object.fromEntries(
                  Object.keys(contracts.doc.edges).map((edgeId) => {
                    const reads = readEdgeContracts(contracts.doc, edgeId);
                    return [
                      edgeId,
                      contractsOf(contracts.doc, edgeId).filter(
                        (_, i) => !isDuplicateIdRead(reads[i]!),
                      ),
                    ];
                  }),
                ),
              },
              slice.queue.id,
            );
      return groups.filter(
        (g) => g.key.name.trim() !== '' && g.copies.some((c) => c.edgeId !== edge.id),
      );
    },
    clearJoined: () => setJoined(null),
  };
}

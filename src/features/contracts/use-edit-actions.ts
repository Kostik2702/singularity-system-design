import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import type { ContractCommand } from '../../common/types/editor/contract-commands';
import type { EditorStore } from '../../common/types/editor/store';
import type { AnnouncementAction } from '../../common/types/features/contracts/announcer';
import type {
  QueueCopies,
  ContractEditActions,
  JoinedContract,
} from '../../common/types/features/contracts/edit-actions';
import type { ContractEditCommands } from '../../common/types/features/contracts/edit-context';
import type { ContractsSlice, SliceEdge } from '../../common/types/features/contracts/slice';
import type { Translate } from '../../common/types/features/contracts/translate';
import type { QueueMessageGroup } from '../../common/types/model/contracts/queue';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { ID_PREFIX, formOfEdgeType, newId } from '../../model';
import {
  contractsOf,
  duplicateMessageIds,
  groupOfRecord,
  queueMessages,
  queueRole,
  usageCount,
} from '../../model/contracts';
import { CONTRACT_FORMS, readEdgeContracts } from '../../model/contracts/forms';
import { firstControlKey } from './contract-editor';
import { isDuplicateIdRead } from './rows';

/** Одна запись связи: повтор id различается местом. */
const recordKey = (c: QueueCopies[number]) => JSON.stringify([c.edgeId, c.contractId, c.index]);

/**
 * Команды правки вида: каждое действие - команда стора; отказ команды - общий текст ошибки (поля дают значения
 * нужного типа сами, `invalid_path` из вида - ошибка программы). Слияние сообщений очереди (SSD-532) видно по
 * числу записей группы до и после команды.
 */
export function useEditActions(
  store: EditorStore,
  slice: ContractsSlice,
  t: Translate,
  announce: (text: string, action?: AnnouncementAction) => void,
  historyHeld?: () => boolean,
): ContractEditActions {
  // `rev` - отметка документа после присоединения: ниже неё шаг отменён и уведомления нет (SSD-813, G-9).
  const [joined, setJoined] = useState<JoinedContract | null>(null);
  const state = () => store.getState();

  if (joined !== null && state().contractsRev < joined.rev) {
    setJoined(null);
  }

  const run = (command: ContractCommand): boolean => {
    const result = state().dispatch(command);

    if (!result.ok) {
      announce(t('editFailed'));
    }

    return result.ok;
  };

  const copiesIn = (
    groups: readonly QueueMessageGroup[] | null | undefined,
    edgeId: string,
    contractId: string,
  ): QueueCopies => groupOfRecord(groups ?? [], edgeId, contractId)?.copies ?? [];
  const docOf = () => {
    const phase = state().contracts;

    return phase.kind === CONTRACTS_PHASE.ready ? phase.doc : null;
  };

  const copiesNow = (edgeId: string, contractId: string): QueueCopies => {
    const doc = docOf();

    if (slice.queue === null || doc === null) {
      return [];
    }

    return copiesIn(queueMessages(state().schema, doc, slice.queue.id), edgeId, contractId);
  };

  const linksOf = (edgeId: string, contractId: string): number => {
    const doc = docOf();

    return doc === null ? 1 : usageCount(state().schema, doc, edgeId, contractId);
  };

  // Группы среза посчитаны по документу и схеме этой отрисовки. Пока оба те же, копии «до» берутся из них: один
  // `queueMessages` на команду. Между двумя командами одной отрисовки (черновик, затем «Удалить») - из стора (G-15).
  const sliceDoc = docOf();
  const sliceSchema = state().schema;
  const copiesBefore = (edgeId: string, contractId: string): QueueCopies =>
    docOf() === sliceDoc && state().schema === sliceSchema
      ? copiesIn(slice.queue?.groups, edgeId, contractId)
      : copiesNow(edgeId, contractId);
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
        if (!stands() || latest.current.historyHeld?.()) {
          return false;
        }

        state().undo();

        return true;
      },
    };
  };

  // Слияние - записей группы стало больше; в тексте - другие связи присоединившихся записей, но не меньше 1:
  // слияние внутри одной связи тоже объявляется (SSD-815, G-9).
  const announceMerged = (before: QueueCopies, after: QueueCopies, edgeId: string) => {
    if (before.length === 0 || after.length <= before.length) {
      return;
    }

    const was = new Set(before.map(recordKey));
    const links = new Set(after.filter((c) => !was.has(recordKey(c))).map((c) => c.edgeId));

    links.delete(edgeId);
    announce(t('queue.merged', { count: Math.max(1, links.size) }), undo());
  };

  const announceJoined = (id: string) => {
    setJoined({ id, rev: state().contractsRev });
    announce(t('queue.joined'));
  };

  /** Команда над сообщением очереди; рост числа записей группы - слияние (SSD-532). */
  const runCounting = (
    command: ContractCommand,
    edge: Pick<SliceEdge, 'id' | 'queueEnd'>,
    contractId: string,
  ): boolean => {
    const counting = edge.queueEnd !== null;
    const before = counting ? copiesBefore(edge.id, contractId) : [];

    if (!run(command)) {
      return false;
    }

    if (counting) {
      announceMerged(before, copiesNow(edge.id, contractId), edge.id);
    }

    return true;
  };

  // Запись без имени и канала текстом: переименование её не меняет, меняет только подстановка описания.
  const contentOf = (edgeId: string, contractId: string): string => {
    const doc = docOf();
    const list = (doc === null ? [] : contractsOf(doc, edgeId)) as readonly (RawRecord | null)[];
    const entries = Object.entries(list.find((c) => c?.['id'] === contractId) ?? {});

    return JSON.stringify(entries.filter(([key]) => key !== 'name' && key !== 'channel'));
  };

  const duplicatePlaces = (edgeId: string) => {
    const doc = docOf();

    return doc === null ? null : duplicateMessageIds(doc, edgeId);
  };

  // Команды живут дольше одной отрисовки (поля держат их в ячейках под `memo` и в сбрасывателях черновиков),
  // поэтому берут замыкания последней фиксации, а не той отрисовки, в которой созданы.
  const api = {
    run,
    runCounting,
    copiesBefore,
    copiesNow,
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
  const commandsFor = useCallback((edgeId: string, contractId: string): ContractEditCommands => {
    const ids = { edgeId, contractId };
    const edgeNow = () => ({
      id: edgeId,
      queueEnd: latest.current.slice.edges.find((e) => e.id === edgeId)?.queueEnd ?? null,
    });

    return {
      set: (path, value) => {
        latest.current.runCounting(
          { type: CONTRACT_COMMAND.setContractValue, ...ids, path, value },
          edgeNow(),
          contractId,
        );
      },
      addPart: (path, part) => {
        latest.current.runCounting(
          { type: CONTRACT_COMMAND.addContractPart, ...ids, path, part },
          edgeNow(),
          contractId,
        );
      },
      removePart: (path, partId) => {
        latest.current.runCounting(
          { type: CONTRACT_COMMAND.removeContractPart, ...ids, path, partId },
          edgeNow(),
          contractId,
        );
      },
      movePart: (path, partId, to) => {
        latest.current.runCounting(
          { type: CONTRACT_COMMAND.moveContractPart, ...ids, path, partId, to },
          edgeNow(),
          contractId,
        );
      },
      // Переименование и подстановка описания - одна команда и один шаг истории (SSD-813, FR-1).
      fixMessage: (path, value) => {
        const now = latest.current;

        now.setJoined(null);
        const before = now.copiesBefore(edgeId, contractId);
        const content = now.contentOf(edgeId, contractId);

        if (!now.run({ type: CONTRACT_COMMAND.joinQueueMessage, ...ids, path, value })) {
          return;
        }

        if (now.contentOf(edgeId, contractId) !== content) {
          now.announceJoined(contractId);

          return;
        }

        now.announceMerged(before, now.copiesNow(edgeId, contractId), edgeId);
      },
    };
  }, []);

  return {
    commandsFor,
    dataFor(row, edge) {
      if (!row.read.known || row.duplicateId) {
        return null;
      }

      const raw = row.read.contract as unknown as RawRecord;
      const contractId = row.contractId;
      const group =
        edge.queueEnd === null || raw['form'] !== EDGE_TYPE.async
          ? null
          : (groupOfRecord(slice.queue?.groups ?? [], edge.id, contractId) ?? null);
      const end = edge.queueEnd;
      const participant = end === EDGE_END.from ? edge.to : edge.from;

      return {
        edge,
        contractId,
        raw,
        warnings: row.description.warnings,
        firstKey: firstControlKey(row.read.contract.form, raw),
        duplicateMessage:
          raw['form'] === EDGE_TYPE.async && (duplicatePlaces(edge.id)?.has(row.index) ?? false),
        queue:
          end === null || raw['form'] !== EDGE_TYPE.async
            ? null
            : {
                end,
                // Одна запись - одна связь: счёт по документу нужен только группе из нескольких записей.
                groupSize: (group?.copies.length ?? 0) > 1 ? linksOf(edge.id, contractId) : 1,
                conflict: group?.conflict === true,
                participant: participant.name,
                joined: joined?.id === contractId,
              },
      };
    },
    addContract(edge) {
      const graphEdge = slice.graph.edges.find((e) => e.id === edge.id);

      if (graphEdge === undefined) {
        return null;
      }

      const form = formOfEdgeType(edge.type);
      const contract = CONTRACT_FORMS[form].create({
        edge: graphEdge,
        queueEnd: edge.queueEnd,
        newId: () => newId(ID_PREFIX.contract),
      });

      return run({ type: CONTRACT_COMMAND.addContract, edgeId: edge.id, contract })
        ? contract.id
        : null;
    },
    addMessage(edge, source) {
      if (source === null) {
        return this.addContract(edge);
      }

      if (edge.queueEnd === null) {
        return null;
      }

      const id = newId(ID_PREFIX.contract);
      const role = queueRole(MESSAGE_DIRECTION.forward, edge.queueEnd);

      return run({
        type: CONTRACT_COMMAND.attachQueueMessage,
        edgeId: edge.id,
        newId: id,
        source,
        role,
      })
        ? id
        : null;
    },
    duplicate(edge, contractId) {
      const id = newId(ID_PREFIX.contract);
      const ok = runCounting(
        {
          type: CONTRACT_COMMAND.duplicateContract,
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
      if (!run({ type: CONTRACT_COMMAND.removeContract, edgeId: edge.id, contractId })) {
        return false;
      }

      announce(t('announce.deleted'), undo({ edgeId: edge.id, contractId }));

      return true;
    },
    move(edge, contractId, to) {
      run({ type: CONTRACT_COMMAND.moveContract, edgeId: edge.id, contractId, to });
    },
    pickable(edge) {
      const { schema, contracts } = state();
      // Группы строятся по файлу без повторов id: «Добавить сообщение» копирует запись по `edgeId`+`contractId`,
      // то есть первую с этим id, поэтому повтор в окне показал бы одно, а скопировал другое (SSD-680).
      const groups =
        slice.queue === null || contracts.kind !== CONTRACTS_PHASE.ready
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

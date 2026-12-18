import { useState } from 'react';
import type { ContractCommand, EditorStore } from '../../editor';
import { ID_PREFIX, formOfEdgeType, newId } from '../../model';
import {
  duplicateMessageIds,
  queueRole,
  usageCount,
  type ContractPath,
  type QueueMessageGroup,
} from '../../model/contracts';
import { CONTRACT_FORMS } from '../../model/contracts/forms';
import type { EditCtx } from './edit-context';
import { firstControlKey } from './contract-editor';
import type { Raw } from './edit-support';
import type { ListRow } from './rows';
import type { ContractsSlice, SliceEdge } from './slice';
import type { AnnouncementAction } from './use-announcer';
import type { T } from './use-t';

export interface EditActions {
  /** Контекст полей правки для строки; `null`, если контракт читается не по своей форме. */
  ctxFor(row: ListRow, edge: SliceEdge): EditCtx | null;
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
): EditActions {
  const [joinedId, setJoinedId] = useState<string | null>(null);
  const state = () => store.getState();

  const run = (command: ContractCommand): boolean => {
    const result = state().dispatch(command);
    if (!result.ok) announce(t('editFailed'));
    return result.ok;
  };
  const sizeOf = (edgeId: string, contractId: string): number => {
    const { schema, contracts } = state();
    return contracts.kind === 'ready' ? usageCount(schema, contracts.doc, edgeId, contractId) : 0;
  };
  const undo = (): AnnouncementAction => ({ label: t('undo'), run: () => state().undo() });
  const announceMerged = (grew: number) => announce(t('queue.merged', { count: grew }), undo());

  /** Команда над сообщением очереди; рост группы - слияние (SSD-532). */
  const runCounting = (command: ContractCommand, edge: SliceEdge, contractId: string): boolean => {
    const counting = edge.queueEnd !== null;
    const before = counting ? sizeOf(edge.id, contractId) : 0;
    if (!run(command)) return false;
    if (counting) {
      const after = sizeOf(edge.id, contractId);
      if (after > before && before > 0) announceMerged(after - before);
    }
    return true;
  };

  const docOf = () => {
    const phase = state().contracts;
    return phase.kind === 'ready' ? phase.doc : null;
  };

  const duplicateIds = (edgeId: string) => {
    const doc = docOf();
    return doc === null ? null : duplicateMessageIds(doc, edgeId);
  };

  return {
    ctxFor(row, edge) {
      if (!row.read.known || row.duplicateId) return null;
      const raw = row.read.contract as unknown as Raw;
      const contractId = row.contractId;
      const group =
        edge.queueEnd === null || raw['form'] !== 'async'
          ? null
          : (slice.queue?.groups?.find((g) =>
              g.copies.some((c) => c.edgeId === edge.id && c.contractId === contractId),
            ) ?? null);
      const end = edge.queueEnd;
      const participant = end === 'from' ? edge.to : edge.from;
      const ids = { edgeId: edge.id, contractId };
      return {
        t,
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
                joined: joinedId === contractId,
              },
        set: (path: ContractPath, value: unknown) => {
          runCounting({ type: 'setContractValue', ...ids, path, value }, edge, contractId);
        },
        addPart: (path, part) => {
          run({ type: 'addContractPart', ...ids, path, part });
        },
        removePart: (path, partId) => {
          run({ type: 'removeContractPart', ...ids, path, partId });
        },
        movePart: (path, partId, to) => {
          run({ type: 'moveContractPart', ...ids, path, partId, to });
        },
        fixMessage: (path, value) => {
          setJoinedId(null);
          const before = sizeOf(edge.id, contractId);
          if (!run({ type: 'setContractValue', ...ids, path, value })) return;
          const afterSet = docOf();
          if (!run({ type: 'joinQueueMessage', ...ids })) return;
          if (docOf() !== afterSet) {
            setJoinedId(contractId);
            announce(t('queue.joined'));
            return;
          }
          const after = sizeOf(edge.id, contractId);
          if (after > before && before > 0) announceMerged(after - before);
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
      announce(t('announce.deleted'), undo());
      return true;
    },
    move(edge, contractId, to) {
      run({ type: 'moveContract', edgeId: edge.id, contractId, to });
    },
    pickable(edge) {
      return (slice.queue?.groups ?? []).filter(
        (g) => g.key.name.trim() !== '' && g.copies.some((c) => c.edgeId !== edge.id),
      );
    },
    clearJoined: () => setJoinedId(null),
  };
}

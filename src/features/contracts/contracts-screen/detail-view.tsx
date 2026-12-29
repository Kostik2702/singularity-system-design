import type { ReactNode } from 'react';
import type {
  ChainRow,
  ContractsScreenContext,
} from '@/common/types/features/contracts/contracts-screen';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import { CONTRACT_LIST_KIND } from '@/common/constants/features/contract-list-kind';
import { CONTRACT_ROLE } from '@/common/constants/features/contract-role';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts-level';
import { ContractDetail } from '@/features/contracts/contract-detail';
import { EditorHost } from '@/features/contracts/contract-editor';
import { rolesOf } from '@/features/contracts/roles';
import { participantOf } from '@/features/contracts/rows';
import { selectionKey } from '@/features/contracts/slice';
import { openContract } from './navigation';
import { edgeOfRow } from './row-actions';

/** Ключ строки на той связи, как у `rowKeyOf`: повтор id различается местом. */
function rowKeyOnEdge(row: ContractListRow, edgeId: string): string {
  if (edgeId === row.edgeId) {
    return row.key;
  }

  const peer = row.peer;

  if (peer?.index === undefined) {
    return `${edgeId}/${peer?.contractId ?? ''}`;
  }

  return `${edgeId}#${peer.index}`;
}

function lanesOf(screen: ContractsScreenContext, row: ContractListRow, edge: SliceEdge) {
  const roles =
    screen.view.kind === CONTRACT_LIST_KIND.chain
      ? [CONTRACT_ROLE.participant, CONTRACT_ROLE.queue, CONTRACT_ROLE.participant]
      : [...rolesOf(edge)];

  return row.lanes.map((end, i) => ({ end, role: roles[i] ?? CONTRACT_ROLE.participant }));
}

/** "Open on connection" of one connection of a chain. */
function chainOpenActionOf(
  screen: ContractsScreenContext,
  { row, queue }: ChainRow,
  edge: SliceEdge,
) {
  const { t, onSelectionChange } = screen;
  const other = participantOf(edge, queue.id);
  const rowKey = rowKeyOnEdge(row, edge.id);

  return {
    key: edge.id,
    label: t('openOnEdge', {
      from: edge.from.id === queue.id ? queue.name : other.name,
      to: edge.to.id === queue.id ? queue.name : other.name,
    }),
    open: () => {
      openContract(screen, {
        key: selectionKey({ kind: CONTRACT_LIST_KIND.edge, edgeId: edge.id }),
        level: CONTRACTS_LEVEL.detail,
        rowKey,
        editing: false,
      });
      onSelectionChange({ kind: CONTRACT_LIST_KIND.edge, edgeId: edge.id });
    },
  };
}

function chainOpenActionsOf(screen: ContractsScreenContext, row: ContractListRow) {
  const { edges, queue } = screen.slice;

  if (screen.view.kind !== CONTRACT_LIST_KIND.chain || queue === null) {
    return undefined;
  }

  return edges.map((edge) => chainOpenActionOf(screen, { row, queue }, edge));
}

/** The fields of the open contract in edit mode; `undefined` - the detail is read. */
function editorOf(
  { t, edit, view, canEdit }: ContractsScreenContext,
  row: ContractListRow,
  edge: SliceEdge,
): ReactNode {
  const data = view.current.editing && canEdit ? edit.dataFor(row, edge) : null;

  if (data === null) {
    return undefined;
  }

  return (
    <EditorHost
      data={data}
      commandsFor={edit.commandsFor}
      t={t}
      form={data.raw['form'] as ContractFormKey}
      missing={row.description.missing}
    />
  );
}

export function detailViewOf(screen: ContractsScreenContext, row: ContractListRow): ReactNode {
  const edge = edgeOfRow(screen.slice.edges, row);

  return (
    <ContractDetail
      row={row}
      edge={edge}
      lanes={lanesOf(screen, row, edge)}
      onOpenOnEdge={chainOpenActionsOf(screen, row)}
      editor={editorOf(screen, row, edge)}
      t={screen.t}
    />
  );
}

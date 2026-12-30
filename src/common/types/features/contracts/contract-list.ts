import type { ReactNode } from 'react';
import type { ContractRowActions } from './contract-row';
import type { ContractListGroup, ContractListModel, ContractListRow } from './rows';
import type { SliceEdge } from './slice';
import type { Translate } from './translate';

export interface ContractListEmptyProps {
  title: string;
  text: string;
  /**
   * On entry the focus goes to the title; in edit mode the "Add" button from `children` takes it.
   */
  shouldFocusTitle?: boolean;
  children?: ReactNode;
}

export interface EdgeButtonsProps {
  model: ContractListModel;
  edges: readonly SliceEdge[];
  t: Translate;
  onOpenEdge: (edgeId: string) => void;
  /** `openOnEdge` under the warning of a chain. */
  labelKey?: 'openEdge' | 'openOnEdge';
}

export interface ChainConflictsProps extends EdgeButtonsProps {
  count: number;
}

export interface ContractGroupProps {
  group: ContractListGroup;
  label: string | null;
  edge: SliceEdge;
  t: Translate;
  onOpen: (row: ContractListRow) => void;
  actionsOf?: (row: ContractListRow, group: ContractListGroup) => ContractRowActions | undefined;
}

export interface ContractListProps {
  model: ContractListModel;
  edges: readonly SliceEdge[];
  /** Gives the texts of an empty list and the fallback of a group. */
  first: SliceEdge;
  queueName: string;
  t: Translate;
  onOpen: (row: ContractListRow) => void;
  onOpenEdge: (edgeId: string) => void;
  /** Row actions, "Add" in the empty state, the filter and Delete on a row. A chain never gets it. */
  edit?: ContractListEditing;
}

export interface ContractListEditing {
  actionsOf: (row: ContractListRow, group: ContractListGroup) => ContractRowActions | undefined;
  onAdd: () => void;
  addLabel: string;
  onDeleteRow: (row: ContractListRow) => void;
  /** `null`: no filter field, as there are fewer than two contracts. */
  filter: string | null;
  onFilter: (text: string) => void;
  /** Rows before the filter. */
  total: number;
}

export interface LaneNamesProps {
  lanes: ContractListModel['lanes'];
}

export interface FilterFieldProps {
  edit: ContractListEditing | undefined;
  t: Translate;
}

export type ListConflictsProps = Pick<ContractListProps, 'model' | 'edges' | 't' | 'onOpenEdge'>;

export interface AddFirstButtonProps {
  edit: ContractListEditing | undefined;
}

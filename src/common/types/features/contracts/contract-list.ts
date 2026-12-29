import type { ReactNode } from 'react';
import type { ContractRowActions } from './contract-row';
import type { ContractListGroup, ContractListModel, ContractListRow } from './rows';
import type { SliceEdge } from './slice';
import type { Translate } from './translate';

export interface ContractListEmptyProps {
  title: string;
  text: string;
  /** Фокус при входе - на заголовок; в режиме правки его берёт кнопка «Добавить» из `children`. */
  focusOnTitle?: boolean;
  children?: ReactNode;
}

export interface EdgeButtonsProps {
  model: ContractListModel;
  edges: readonly SliceEdge[];
  t: Translate;
  onOpenEdge: (edgeId: string) => void;
  /** Под предупреждением цепочки - «Открыть на связи …» (FR-81). */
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
  queueName: string;
  t: Translate;
  onOpen: (row: ContractListRow) => void;
  onOpenEdge: (edgeId: string) => void;
  /** Правка списка (не цепочка): действия строк, «Добавить» в пустом состоянии, фильтр, Delete на строке. */
  edit?: ContractListEditing;
}

export interface ContractListEditing {
  actionsOf: (row: ContractListRow, group: ContractListGroup) => ContractRowActions | undefined;
  onAdd: () => void;
  addLabel: string;
  onDeleteRow: (row: ContractListRow) => void;
  /** `null` - поля фильтра нет: контрактов меньше двух (FR-129). */
  filter: string | null;
  onFilter: (text: string) => void;
  /** Строк до фильтра. */
  total: number;
}

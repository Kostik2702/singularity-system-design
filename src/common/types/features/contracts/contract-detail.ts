import type { ReactNode } from 'react';
import type { DetailFieldsItem, DetailItem, DetailSection } from './detail-model';
import type { ContractListRow } from './rows';
import type { EdgeEndInfo, SliceEdge } from './slice';
import type { Translate } from './translate';

export type DetailCopyNames = ReadonlyMap<DetailItem, string>;

/** Names of the ends of the edge for the sides of a message. */
export interface EdgeEndNames {
  from: string;
  to: string;
}

export interface FieldsTableProps {
  item: DetailFieldsItem;
  t: Translate;
}

/** Подписи кнопок копирования: по примерам карточки и для сырого JSON. */
export interface DetailCopyLabels {
  names: DetailCopyNames;
  raw: string | null;
}

/** `key: null` - сырой JSON. */
export interface DetailCopyEntry {
  key: DetailItem | null;
  label: string;
}

export interface DetailItemViewProps {
  item: DetailItem;
  t: Translate;
  names: DetailCopyNames;
  ends: EdgeEndNames;
}

export interface DetailSectionViewProps extends Omit<DetailItemViewProps, 'item'> {
  section: DetailSection;
}

/** Дорожка схемы детали: конец связи и ключ его роли. */
export interface ContractDetailLane {
  end: EdgeEndInfo;
  role: string;
}

export interface LaneProps extends ContractDetailLane {
  t: Translate;
}

export interface OpenOnEdgeAction {
  key: string;
  label: string;
  open: () => void;
}

export interface ContractDetailProps {
  row: ContractListRow;
  edge: SliceEdge;
  /** Дорожки схемы: стороны связи или участник - очередь - участник. */
  lanes: readonly ContractDetailLane[];
  /** Цепочка: переходы «Открыть на связи …» (FR-79). */
  onOpenOnEdge?: readonly OpenOnEdgeAction[];
  /** Режим правки (ux.md §2.3): форма вместо ответственности и разделов чтения. */
  editor?: ReactNode;
  t: Translate;
}

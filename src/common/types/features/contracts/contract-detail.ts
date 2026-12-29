import type { ReactNode } from 'react';
import type { Contract } from '@/common/types/model/contracts/contract';
import type {
  DetailCodesItem,
  DetailExampleItem,
  DetailFieldsItem,
  DetailItem,
  DetailOutcomeItem,
  DetailSection,
  DetailTextItem,
  StepCaptions,
} from './detail-model';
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

/** What the arrows of the scheme are drawn from. */
export interface DetailArrows {
  lanes: readonly ContractDetailLane[];
  /** `null` - a record with no readable contract has no captions. */
  captions: StepCaptions | null;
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

/** Занятые итоговые подписи и следующий номер для каждой повторяющейся. */
export interface DetailCopyNumbering {
  taken: Set<string>;
  next: Map<string, number>;
}

export interface DetailExampleViewProps {
  item: DetailExampleItem;
  t: Translate;
  names: DetailCopyNames;
}

export interface DetailTextViewProps {
  item: DetailTextItem;
  t: Translate;
}

export interface DetailCodesViewProps {
  item: DetailCodesItem;
  t: Translate;
}

export interface DetailOutcomeViewProps extends Pick<DetailItemViewProps, 'ends'> {
  item: DetailOutcomeItem;
  /** The blocks of the outcome, drawn by the block view that holds it. */
  children: ReactNode;
}

export interface DetailHeaderProps {
  row: ContractListRow;
  edge: SliceEdge;
  title: string;
  contract: Contract | null;
  editing: boolean;
  t: Translate;
}

export interface DetailSchemeProps {
  row: ContractListRow;
  lanes: readonly ContractDetailLane[];
  contract: Contract | null;
  /** Заголовок блока JSON, у контракта без схемы. */
  rawCaption: string;
  /** Имя кнопки копирования этого блока; `null` - по заголовку. */
  rawCopyName: string | null;
  t: Translate;
}

export interface DetailWarningsProps {
  row: ContractListRow;
  editing: boolean;
  t: Translate;
}

export interface DetailResponsibilityProps {
  edge: SliceEdge;
  contract: Contract | null;
  editing: boolean;
  t: Translate;
}

export interface ChainOpenProps {
  actions: readonly OpenOnEdgeAction[] | undefined;
  t: Translate;
}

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

export interface EdgeEndNames {
  from: string;
  to: string;
}

export interface FieldsTableProps {
  item: DetailFieldsItem;
  t: Translate;
}

export interface DetailCopyLabels {
  names: DetailCopyNames;
  raw: string | null;
}

/** `key: null` is the raw JSON. */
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

export interface ContractDetailLane {
  end: EdgeEndInfo;
  role: string;
}

export interface LaneProps extends ContractDetailLane {
  t: Translate;
}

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
  /** The two sides of the edge, or participant, queue, participant. */
  lanes: readonly ContractDetailLane[];
  /** A chain only: the "Open on connection" buttons. */
  onOpenOnEdge?: readonly OpenOnEdgeAction[];
  /** In edit mode this form replaces the responsibility and the read sections. */
  editor?: ReactNode;
  t: Translate;
}

/** `taken` holds the final labels in use, `next` the next number of each repeated label. */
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
  isEditing: boolean;
  t: Translate;
}

export interface DetailSchemeProps {
  row: ContractListRow;
  lanes: readonly ContractDetailLane[];
  contract: Contract | null;
  /** The title of the JSON block of a contract without a schema. */
  rawCaption: string;
  /** `null`: the copy button of this block is named by the title. */
  rawCopyName: string | null;
  t: Translate;
}

export interface DetailWarningsProps {
  row: ContractListRow;
  isEditing: boolean;
  t: Translate;
}

export interface DetailResponsibilityProps {
  edge: SliceEdge;
  contract: Contract | null;
  isEditing: boolean;
  t: Translate;
}

export interface ChainOpenProps {
  actions: readonly OpenOnEdgeAction[] | undefined;
  t: Translate;
}

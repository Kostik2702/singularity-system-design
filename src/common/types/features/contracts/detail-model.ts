import type {
  ContractField,
  MessageDirection,
  ContractFormKey,
  ContractErrorEntry,
} from '@/common/types/model/contracts/contract';
import type {
  ContractFlowTone,
  ContractOfForm,
} from '@/common/types/model/contracts/contract-form';
import type { DETAIL_ITEM_KIND } from '@/common/constants/features/contracts/detail-item-kind';

/**
 * A part of the detail as data. The `BUILDERS` table, not a `switch`, gives each form its sections.
 */
export type DetailItem =
  DetailFieldsItem | DetailExampleItem | DetailTextItem | DetailCodesItem | DetailOutcomeItem;

export interface DetailFieldsItem {
  kind: typeof DETAIL_ITEM_KIND.fields;
  label: string;
  fields: readonly ContractField[];
}

export interface DetailExampleItem {
  kind: typeof DETAIL_ITEM_KIND.example;
  caption: string;
  text: string;
}

export interface DetailTextItem {
  kind: typeof DETAIL_ITEM_KIND.text;
  label: string;
  text: string;
  isMonospace?: boolean;
  shouldWrap?: boolean;
}

export interface DetailCodesItem {
  kind: typeof DETAIL_ITEM_KIND.codes;
  rows: readonly DetailCodeRow[];
}

export interface DetailOutcomeItem {
  kind: typeof DETAIL_ITEM_KIND.outcome;
  key: string;
  code: string;
  tone: ContractFlowTone;
  /** A WebSocket message: which side of the edge sends it. */
  direction?: MessageDirection;
  description: string;
  items: readonly DetailItem[];
}

export interface DetailCodeRow {
  key: string;
  code: string;
  description: string;
}

export interface DetailSection {
  key: string;
  /** A key of the `contracts` namespace, not a text. */
  title: string;
  items: readonly DetailItem[];
}

/** `key` wraps the text in a translation; null shows the text as it is. */
export interface StepCaption {
  key: string | null;
  text: string;
}

export interface StepCaptions {
  request: StepCaption | null;
  /** `forward` and `backward` are relative to the arrow of the edge. */
  forward: StepCaption | null;
  backward: StepCaption | null;
}

/** `gRPC` has `status` where the others have `code`. */
export interface ContractErrorEntryWithStatus extends ContractErrorEntry {
  status?: string;
}

export type DetailBuilders = {
  [Form in ContractFormKey]: (contract: ContractOfForm<Form>) => DetailSection[];
};

export type StepCaptionBuilders = {
  [Form in ContractFormKey]: (contract: ContractOfForm<Form>) => StepCaptions;
};

export interface FieldNameParts {
  depth: number;
  parent: string;
  leaf: string;
}

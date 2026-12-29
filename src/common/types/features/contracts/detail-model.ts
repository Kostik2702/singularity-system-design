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
import type { DETAIL_ITEM_KIND } from '@/common/constants/features/detail-item-kind';

/** Часть детали как данные: порядок и состав разделов формы; без `switch` по форме - таблица `BUILDERS`. */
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
  mono?: boolean;
  wrap?: boolean;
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
  /** Ключ заголовка в пространстве `contracts`. */
  title: string;
  items: readonly DetailItem[];
}

/** Подпись под стрелкой схемы (ux.md §2.2): `key` - обёртка текста в переводе, `null` - текст как есть. */
export interface StepCaption {
  key: string | null;
  text: string;
}

export interface StepCaptions {
  request: StepCaption | null;
  /** Подписи стрелок исходов по направлению относительно стрелки связи. */
  forward: StepCaption | null;
  backward: StepCaption | null;
}

/** Ошибка любой формы: у gRPC вместо `code` стоит `status`. */
export interface AnyContractErrorEntry extends ContractErrorEntry {
  status?: string;
}

/** Разделы детали по форме контракта. */
export type DetailBuilders = { [K in ContractFormKey]: (c: ContractOfForm<K>) => DetailSection[] };

/** Подписи под стрелками по форме контракта. */
export type StepCaptionBuilders = {
  [K in ContractFormKey]: (c: ContractOfForm<K>) => StepCaptions;
};

export interface FieldNameParts {
  depth: number;
  parent: string;
  leaf: string;
}

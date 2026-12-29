import type {
  ContractField,
  MessageDirection,
  ContractFormKey,
  Contract,
} from '../../model/contracts/contract';
import type { ContractFlowTone } from '../../model/contracts/contract-form';

/** Часть детали как данные: порядок и состав разделов формы; без `switch` по форме - таблица `BUILDERS`. */
export type DetailItem =
  | { kind: 'fields'; label: string; fields: readonly ContractField[] }
  | { kind: 'example'; caption: string; text: string }
  | { kind: 'text'; label: string; text: string; mono?: boolean; wrap?: boolean }
  | { kind: 'codes'; rows: readonly { key: string; code: string; description: string }[] }
  | {
      kind: 'outcome';
      key: string;
      code: string;
      tone: ContractFlowTone;
      /** A WebSocket message: which side of the edge sends it. */
      direction?: MessageDirection;
      description: string;
      items: readonly DetailItem[];
    };

export interface DetailSection {
  key: string;
  /** Ключ заголовка в пространстве `contracts`. */
  title: string;
  items: readonly DetailItem[];
}

export type ContractOf<K extends ContractFormKey> = Extract<Contract, { form: K }>;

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

import type { FOCUS_TARGET } from '../../../constants/features/focus-target';

/** Куда положить фокус вида контрактов (FR-119): запрос выполняется один раз, по тому, что есть на экране. */
export type FocusTarget = (
  ContractRowFocusTarget | ContractRowPlaceFocusTarget | ContractViewFocusTarget
) &
  ContractFocusReturn;

export interface ContractRowFocusTarget {
  k: typeof FOCUS_TARGET.row;
  key: string;
}

export interface ContractRowPlaceFocusTarget {
  k: typeof FOCUS_TARGET.rowAt;
  at: number;
  key: string;
}

export interface ContractViewFocusTarget {
  k:
    | typeof FOCUS_TARGET.first
    | typeof FOCUS_TARGET.detail
    | typeof FOCUS_TARGET.panel
    | typeof FOCUS_TARGET.retry
    | typeof FOCUS_TARGET.startOver
    | typeof FOCUS_TARGET.back
    | typeof FOCUS_TARGET.field;
}

export interface ContractFocusReturn {
  /** Возврат из детали: список встаёт на прежнее место (FR-24). */
  returns?: boolean;
}

/** Места строк списка перед уходом в деталь: верх строки относительно области прокрутки (FR-24, SSD-873). */
export interface ContractListPlaces {
  /** Строка, с которой ушли. */
  left: string | undefined;
  /** Первой - она, дальше строки, видимые целиком, по порядку; `order` - номер среди строк на экране. */
  rows: readonly (readonly [key: string, top: number, order: number])[];
}

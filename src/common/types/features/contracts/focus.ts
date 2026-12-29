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
  rows: readonly ContractListPlace[];
}

export type ContractListPlace = readonly [key: string, top: number, order: number];

/** A row the list is held by: the element and where its top stood. */
export interface HeldListRow {
  readonly element: HTMLElement;
  readonly top: number;
}

/** The rows of the list the reader came back to, and the request that brought them. */
export interface ReturnedRows {
  readonly rows: readonly HTMLElement[];
  readonly shown: ReadonlyMap<string | undefined, HTMLElement>;
  readonly target: FocusTarget;
}

/** The correction of the scroll on return: what is held, and how many frames it has taken. */
export interface ReturnScroll {
  readonly root: HTMLElement;
  /** The element with the focus; it has to stay in sight. */
  readonly focused: HTMLElement | null;
  readonly held: HeldListRow | undefined;
  readonly isPartEnough: boolean;
  frame: number;
  frames: number;
  /** Frames in a row that moved nothing. */
  still: number;
}

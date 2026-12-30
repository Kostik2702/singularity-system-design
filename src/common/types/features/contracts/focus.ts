import type { FOCUS_TARGET } from '@/common/constants/features/contracts/focus-target';

/** A request for the focus: it runs once, against what is on the screen then. */
export type FocusTarget = (
  ContractRowFocusTarget | ContractRowPlaceFocusTarget | ContractViewFocusTarget
) &
  ContractFocusReturn;

export interface ContractRowFocusTarget {
  kind: typeof FOCUS_TARGET.row;
  key: string;
}

export interface ContractRowPlaceFocusTarget {
  kind: typeof FOCUS_TARGET.rowAt;
  at: number;
  key: string;
}

export interface ContractViewFocusTarget {
  kind:
    | typeof FOCUS_TARGET.first
    | typeof FOCUS_TARGET.detail
    | typeof FOCUS_TARGET.panel
    | typeof FOCUS_TARGET.retry
    | typeof FOCUS_TARGET.startOver
    | typeof FOCUS_TARGET.back
    | typeof FOCUS_TARGET.field;
}

export interface ContractFocusReturn {
  /** A return from the detail: the list comes back to its former place. */
  isReturn?: boolean;
}

/** Row tops relative to the scroll area, taken before the detail opens. */
export interface ContractListPlaces {
  /** The row that was left. */
  left: string | undefined;
  /**
   * The left row first, then the fully visible ones in order; `order` is the place among the rows
   * on screen.
   */
  rows: readonly ContractListPlace[];
}

export type ContractListPlace = readonly [key: string, top: number, order: number];

export interface HeldListRow {
  readonly element: HTMLElement;
  readonly top: number;
}

export interface ReturnedRows {
  readonly rows: readonly HTMLElement[];
  readonly shown: ReadonlyMap<string | undefined, HTMLElement>;
  readonly target: FocusTarget;
}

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

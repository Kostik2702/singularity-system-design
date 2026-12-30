import type { ContractListRow, ContractRowStep } from './rows';
import type { SliceEdge } from './slice';
import type { Translate } from './translate';

/** Shown on hover and focus within the row, in edit mode. */
export interface ContractRowActions {
  /**
   * `undefined` when the row has no id in the file (null, not an object): the command would find
   * nothing, so there is no button.
   */
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** `undefined` when there is nowhere to move. */
  onUp?: () => void;
  onDown?: () => void;
}

export interface OutcomeTagsProps {
  step: ContractRowStep;
  shouldShowAll?: boolean;
  t: Translate;
}

export interface ContractRowProps {
  row: ContractListRow;
  edge: SliceEdge;
  t: Translate;
  onOpen: () => void;
  actions?: ContractRowActions;
}

export interface RowActionButtonsProps {
  actions: ContractRowActions;
  /** The buttons are described by it: it says which contract they act on. */
  titleId: string;
  t: Translate;
}

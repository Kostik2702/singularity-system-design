import type { ContractListRow, ContractRowStep } from './rows';
import type { SliceEdge } from './slice';
import type { Translate } from './translate';

/** Действия строки списка в режиме правки: видны при наведении и фокусе внутри строки (ux.md §2.1). */
export interface ContractRowActions {
  /** `undefined` - у строки нет id в файле (null, не-объект), команда ничего бы не нашла: кнопок нет (SSD-649). */
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** `undefined` - двигать некуда. */
  onUp?: () => void;
  onDown?: () => void;
}

export interface OutcomeTagsProps {
  step: ContractRowStep;
  all?: boolean;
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
  /** The title of the row: it says which contract a button is about. */
  titleId: string;
  t: Translate;
}

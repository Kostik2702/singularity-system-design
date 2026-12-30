import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { COMMIT_REFOCUS } from '@/common/constants/features/contracts/commit-refocus';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { ContractEditCommands, ContractEditContext } from './edit-context';

/**
 * What to do with the field once the answered question returns the focus: select the value or put
 * the caret at the end.
 */
export type CommitRefocus = ValueOf<typeof COMMIT_REFOCUS>;

export interface CommitFieldContext {
  readonly context: ContractEditContext;
  readonly path: ContractPath;
  /** The value in the model. */
  readonly current: string;
  readonly draft: string;
  /** The rename question is open. */
  readonly isAsking: boolean;
  readonly groupSize: number;
  readonly setDraft: Dispatch<SetStateAction<string>>;
  readonly setAsking: Dispatch<SetStateAction<boolean>>;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  /** The last press came from the keyboard (Tab, Enter). */
  readonly isByKeyboardRef: RefObject<boolean>;
  readonly isInQuestionRef: RefObject<boolean>;
  readonly refocusRef: RefObject<CommitRefocus | null>;
}

/** Typed and not yet given to the model: what is needed when the field goes without blur. */
export interface PendingCommit {
  path: ContractPath;
  draft: string;
  current: string;
  groupSize: number;
  isAsking: boolean;
  fix: ContractEditCommands['fixMessage'];
  setAsking: Dispatch<SetStateAction<boolean>>;
}

export interface RenameQuestionProps {
  field: CommitFieldContext;
  renameRef: RefObject<HTMLButtonElement | null>;
}

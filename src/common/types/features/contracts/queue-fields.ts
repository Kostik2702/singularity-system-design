import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { COMMIT_REFOCUS } from '@/common/constants/features/commit-refocus';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { ContractEditCommands, ContractEditContext } from './edit-context';

/** Что сделать с полем, вернув в него фокус после ответа на вопрос: выделить значение или встать в конец. */
export type CommitRefocus = ValueOf<typeof COMMIT_REFOCUS>;

/** Поле имени или канала сообщения очереди: значения одной отрисовки и то, что живёт между ними. */
export interface CommitFieldContext {
  readonly ctx: ContractEditContext;
  readonly path: ContractPath;
  /** Значение в модели. */
  readonly current: string;
  readonly draft: string;
  /** Открыт вопрос о переименовании. */
  readonly asking: boolean;
  readonly groupSize: number;
  readonly setDraft: Dispatch<SetStateAction<string>>;
  readonly setAsking: Dispatch<SetStateAction<boolean>>;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  /** Последнее нажатие было с клавиатуры (Tab, Enter). */
  readonly byKeyboardRef: RefObject<boolean>;
  readonly inQuestionRef: RefObject<boolean>;
  readonly refocusRef: RefObject<CommitRefocus | null>;
}

/** Набранное и не отданное модели: что нужно, когда поле уходит без blur. */
export interface PendingCommit {
  path: ContractPath;
  draft: string;
  current: string;
  groupSize: number;
  asking: boolean;
  fix: ContractEditCommands['fixMessage'];
  setAsking: Dispatch<SetStateAction<boolean>>;
}

export interface RenameQuestionProps {
  field: CommitFieldContext;
  renameRef: RefObject<HTMLButtonElement | null>;
}

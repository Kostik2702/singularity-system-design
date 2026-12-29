import type { RefObject } from 'react';
import type { SchemaNameEditorProps } from './schema-list';

/** The start and the end of the selection in the name field. */
export type NameFieldSelection = [number | null, number | null];

export interface NameFieldFocus {
  readonly ref: RefObject<HTMLInputElement | null>;
  readonly isMounted: RefObject<boolean>;
  /** The latest press since the field appeared was outside it. */
  readonly hasPressedPast: RefObject<boolean>;
  /** The selection to give back once the window over the field is closed. */
  setUnder(selection: NameFieldSelection): void;
}

/** Values of the render that made the handlers, not the latest ones. */
export interface NameEditorContext
  extends
    Pick<SchemaNameEditorProps, 'unchanged' | 'otherNames' | 'onSubmit' | 'onCancel' | 'onLeaving'>,
    NameFieldFocus {
  readonly value: string;
  readonly isDuplicate: boolean;
  readonly isRunning: RefObject<boolean>;
  readonly isClosed: RefObject<boolean>;
  setInvalid(isInvalid: boolean): void;
  setSentNames(names: readonly string[] | null): void;
}

export interface NameEditorState {
  readonly ref: RefObject<HTMLInputElement | null>;
  readonly context: NameEditorContext;
  readonly value: string;
  readonly isInvalid: boolean;
  readonly isDuplicate: boolean;
  readonly isPending: boolean;
  readonly errorId: string;
  readonly duplicateId: string;
  changeValue(value: string): void;
}

export type NameNoteProps = Pick<
  NameEditorState,
  'isInvalid' | 'isDuplicate' | 'errorId' | 'duplicateId'
>;

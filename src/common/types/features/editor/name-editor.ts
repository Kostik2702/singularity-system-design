import type { RefObject } from 'react';
import type { SchemaNameEditorProps } from './schema-list';

/** The start and the end of the selection in the name field. */
export type NameFieldSelection = [number | null, number | null];

/** The field and what its effects know about it. */
export interface NameFieldFocus {
  readonly ref: RefObject<HTMLInputElement | null>;
  readonly isMounted: RefObject<boolean>;
  /** The latest press since the field is there was past it. */
  readonly hasPressedPast: RefObject<boolean>;
  /** The selection to give back once the window over the field is closed. */
  setUnder(selection: NameFieldSelection): void;
}

/** What the handlers of the name field read, as of the render that made them. */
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

/** What the name field draws, and what its handlers get. */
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

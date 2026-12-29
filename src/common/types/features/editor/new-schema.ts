import type { RefObject } from 'react';
import type { SchemaListProps, SchemaNameEditorProps } from './schema-list';

/** The "+" pressed while a schema is being created. */
export interface NextSchemaAsk {
  readonly isNextWanted: RefObject<boolean>;
  askNext(isWanted: boolean): void;
}

export interface SchemaHoldsOptions extends Pick<SchemaListProps, 'holdFirst' | 'holdOpen'> {
  readonly isCreating: boolean;
  /** A name field or the delete question holds a row. */
  readonly hasHeldRow: boolean;
}

export interface NewSchemaOptions
  extends
    Pick<SchemaHoldsOptions, 'hasHeldRow' | 'holdFirst' | 'holdOpen'>,
    Pick<SchemaListProps, 'schemas' | 'onCreate'> {
  /** A "+" closes the name field of a row. */
  stopRenaming(): void;
}

/** What the "+" and the field of a new schema read, as of the render that made them. */
export interface NewSchemaContext extends Pick<SchemaListProps, 'schemas' | 'onCreate'> {
  stopRenaming(): void;
  readonly sentOver: ReadonlySet<string> | null;
  readonly isLeaving: RefObject<boolean>;
  readonly nextAsk: NextSchemaAsk;
  setCreating(isCreating: boolean): void;
  setSentOver(ids: ReadonlySet<string> | null): void;
  setRound(toNext: (round: number) => number): void;
}

export type NewSchemaFieldActions = Pick<
  SchemaNameEditorProps,
  'onSubmit' | 'onCancel' | 'onLeaving'
>;

export interface NewSchema {
  readonly isCreating: boolean;
  /** The number of the field: a new one opens in place of the one that is leaving. */
  readonly round: number;
  readonly fieldActions: NewSchemaFieldActions;
  askNext(isWanted: boolean): void;
  pressPlus(clickCount: number): void;
  close(): void;
  isRowHidden(id: string): boolean;
}

export interface NewSchemaEditorProps extends NewSchemaFieldActions {
  names: readonly string[];
}

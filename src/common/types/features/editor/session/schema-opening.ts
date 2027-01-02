import type { KnownSheet } from '@/common/types/storage/projects/schema/sheet';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Session } from './project-session';

export interface SchemaOpening {
  id: string;
  /** The read of the first schema by `start`, which yields to what the user did meanwhile. */
  isFirst?: boolean;
  /** A schema found removed from the project is skipped without a notice. */
  isQuiet?: boolean;
  /** Asked once the schema is read, right before it replaces the open one; false keeps that one. */
  canReplace?: () => Promise<boolean>;
}

export interface FirstTurn {
  running: Promise<unknown>;
  /** Null: nobody held the opening back, or the read failed. */
  freed: Promise<void> | null;
}

/** A read schema without what an old file may not hold, and how much was left out. */
export interface CleanedSchema {
  schema: SchemaFile;
  opened: NonNullable<Session['opened']>;
  sheet?: KnownSheet;
}

/** Where the schema of a new session came from; both are absent for a schema made by hand. */
export type SessionOrigin = Partial<Pick<CleanedSchema, 'opened' | 'sheet'>>;

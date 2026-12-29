import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Session } from './project-session';

/** One opening of a schema of the project. */
export interface SchemaOpening {
  id: string;
  /** The read of the first schema by `start`, which yields to what the user did meanwhile. */
  isFirst?: boolean;
  /** A schema found to be removed from the project is passed over without a notice (FR-14). */
  isQuiet?: boolean;
  /** Asked once the schema is read, right before it replaces the open one; false keeps that one. */
  canReplace?: () => Promise<boolean>;
}

/** What the read of the first schema waited for last. */
export interface FirstTurn {
  running: Promise<unknown>;
  /** Null: nobody held the opening back, or the read failed. */
  freed: Promise<void> | null;
}

/** A read schema without what an old file may not hold, and how much was left out. */
export interface CleanedSchema {
  schema: SchemaFile;
  opened: NonNullable<Session['opened']>;
}

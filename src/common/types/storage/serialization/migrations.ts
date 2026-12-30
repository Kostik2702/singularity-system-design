import type { ValueOf } from '@/common/types/shared/value-of';
import type { MIGRATION_ERROR } from '@/common/constants/storage/migration-error';

export type RawFile = Record<string, unknown>;

/** One step "version N -> N+1" over the raw parsed object. Must not depend on anything but its input. */
export type Migration = (raw: RawFile) => RawFile;

/** Key N holds the step that turns a file of version N into a file of version N+1. */
export type MigrationTable = Readonly<Record<number, Migration>>;

/** The steps of one kind of file and the version they are to reach. */
export interface MigrationPlan {
  table: MigrationTable;
  target: number;
}

export type MigrateResult = MigrateSuccess | MigrateFailure;

export interface MigrateSuccess {
  ok: true;
  data: RawFile;
}

export interface MigrateFailure {
  ok: false;
  code: ValueOf<typeof MIGRATION_ERROR>;
  message: string;
}

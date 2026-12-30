import type {
  MigrationTable,
  MigrationPlan,
  RawFile,
  MigrateResult,
} from '@/common/types/storage/serialization/migrations';
import { MIGRATION_ERROR } from '@/common/constants/storage/migration-error';
import { CONTRACTS_FORMAT_VERSION, PROJECT_FORMAT_VERSION, SCHEMA_FORMAT_VERSION } from '@/model';

// The versions are declared in the model (it accepts exactly these); the readers take their targets from here.
export { CONTRACTS_FORMAT_VERSION, PROJECT_FORMAT_VERSION, SCHEMA_FORMAT_VERSION };

// Empty until format version 2. Schema, project and contracts files are versioned independently.
// A step may move a value, so a schema or project file of an older version keeps no exact numbers
// (see `readFile` in serialization/parse/read-file.ts).
export const SCHEMA_MIGRATIONS: MigrationTable = {};
export const PROJECT_MIGRATIONS: MigrationTable = {};
export const CONTRACTS_MIGRATIONS: MigrationTable = {};

/**
 * Applies the steps `version -> version + 1 -> ... -> target`.
 * Pure for the caller: a step receives a deep copy, so nothing reachable from the input is changed.
 * `formatVersion` is stamped by the runner after each step, not trusted to the step.
 */
export function migrateToCurrent(
  raw: RawFile,
  version: number,
  { table, target }: MigrationPlan,
): MigrateResult {
  if (version > target) {
    return {
      ok: false,
      code: MIGRATION_ERROR.newerVersion,
      message: `File format version ${version} is newer than the supported version ${target}`,
    };
  }

  let data = raw;

  for (let from = version; from < target; from += 1) {
    const step = Object.hasOwn(table, from) ? table[from] : undefined;

    if (step === undefined) {
      return {
        ok: false,
        code: MIGRATION_ERROR.missingStep,
        message: `No migration from format version ${from} to ${from + 1}`,
      };
    }

    data = { ...step(structuredClone(data)), formatVersion: from + 1 };
  }

  return { ok: true, data };
}

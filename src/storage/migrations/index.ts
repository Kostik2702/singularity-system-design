import {
  CONTRACTS_FORMAT_VERSION,
  PROJECT_FORMAT_VERSION,
  SCHEMA_FORMAT_VERSION,
} from '../../model';

// The versions are declared in the model (it accepts exactly these); the readers take their targets from here.
export { CONTRACTS_FORMAT_VERSION, PROJECT_FORMAT_VERSION, SCHEMA_FORMAT_VERSION };

export type RawFile = Record<string, unknown>;

/** One step "version N -> N+1" over the raw parsed object. Must not depend on anything but its input. */
type Migration = (raw: RawFile) => RawFile;

/** Key N holds the step that turns a file of version N into a file of version N+1. */
export type MigrationTable = Readonly<Record<number, Migration>>;

// Real tables: empty until format version 2 exists. Schema files, project files and contracts files
// are versioned independently: each has its own table and its own target version
// (SCHEMA_FORMAT_VERSION, PROJECT_FORMAT_VERSION, CONTRACTS_FORMAT_VERSION), which the reader passes explicitly.
// A schema or project file of an older version keeps no exact numbers (SSD-844): a step may move a value, so the
// places of its text are not the places of the model any more; see `readFile` in serialization/parse.ts.
export const SCHEMA_MIGRATIONS: MigrationTable = {};
export const PROJECT_MIGRATIONS: MigrationTable = {};
export const CONTRACTS_MIGRATIONS: MigrationTable = {};

type MigrateResult =
  | { ok: true; data: RawFile }
  | { ok: false; code: 'newer_version' | 'missing_step'; message: string };

/**
 * Applies the steps `version -> version + 1 -> ... -> target`.
 * Pure for the caller: a step receives a deep copy, so nothing reachable from the input is changed.
 * `formatVersion` is stamped by the runner after each step, not trusted to the step.
 */
export function migrateToCurrent(
  raw: RawFile,
  version: number,
  table: MigrationTable,
  target: number,
): MigrateResult {
  if (version > target) {
    return {
      ok: false,
      code: 'newer_version',
      message: `File format version ${version} is newer than the supported version ${target}`,
    };
  }

  let data = raw;

  for (let v = version; v < target; v += 1) {
    const step = Object.hasOwn(table, v) ? table[v] : undefined;

    if (step === undefined) {
      return {
        ok: false,
        code: 'missing_step',
        message: `No migration from format version ${v} to ${v + 1}`,
      };
    }

    data = { ...step(structuredClone(data)), formatVersion: v + 1 };
  }

  return { ok: true, data };
}

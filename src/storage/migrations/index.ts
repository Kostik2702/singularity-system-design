/** The only format version the model accepts (`formatVersion: z.literal(1)` in src/model/schema/format.ts). */
export const CURRENT_FORMAT_VERSION = 1;

export type RawFile = Record<string, unknown>;

/** One step "version N -> N+1" over the raw parsed object. Must not depend on anything but its input. */
export type Migration = (raw: RawFile) => RawFile;

/** Key N holds the step that turns a file of version N into a file of version N+1. */
export type MigrationTable = Readonly<Record<number, Migration>>;

// Real tables: empty until format version 2 exists. Schema files and project files
// are versioned independently, so each has its own table.
export const SCHEMA_MIGRATIONS: MigrationTable = {};
export const PROJECT_MIGRATIONS: MigrationTable = {};

export type MigrateResult =
  | { ok: true; data: RawFile }
  | { ok: false; code: 'newer_version' | 'missing_step'; message: string };

/**
 * Applies the steps `version -> version + 1 -> ... -> CURRENT_FORMAT_VERSION`.
 * Pure for the caller: a step receives a shallow copy, so the input object is never changed.
 * `formatVersion` is stamped by the runner after each step, not trusted to the step.
 */
export function migrateToCurrent(
  raw: RawFile,
  version: number,
  table: MigrationTable,
  target: number = CURRENT_FORMAT_VERSION,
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
    data = { ...step({ ...data }), formatVersion: v + 1 };
  }
  return { ok: true, data };
}

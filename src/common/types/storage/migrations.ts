export type RawFile = Record<string, unknown>;

/** One step "version N -> N+1" over the raw parsed object. Must not depend on anything but its input. */
export type Migration = (raw: RawFile) => RawFile;

/** Key N holds the step that turns a file of version N into a file of version N+1. */
export type MigrationTable = Readonly<Record<number, Migration>>;

export type MigrateResult =
  | { ok: true; data: RawFile }
  | { ok: false; code: 'newer_version' | 'missing_step'; message: string };

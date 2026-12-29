import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  ContractsWriteFailure,
  DiskFile,
  MoveTrail,
  SetAsideOptions,
  SetAsideResult,
} from '../../common/types/storage/contracts';
import type {
  ContractsRun,
  ContractsStartOver,
  CopyBeforeWrite,
  StartOverRun,
} from '../../common/types/storage/contracts-write';
import type { MovedFileRefusal } from '../../common/types/storage/manifest';
import type { Project, ProjectError } from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { emptyContractsFile, holdsOrphans } from '../../model';
import { parseContractsFile, serializeContracts } from '../serialization';
import { holdsBytes, otherFile, writeAside } from './contracts-aside';
import { placeOf, placeWithDiskEntries } from './contracts-place';
import { newerVersion, readFileIfPresent } from './contracts-read';
import { isOtherSchema, notWritten, stampSchema, writeContracts } from './contracts-write';
import { attempt } from './result';

/**
 * "Start over": a copy of the present contracts file next to it (if there is one; name per 3.2.2, never over an
 * existing file), then an empty one. When the copy fails nothing on disk changes. A file of a newer version is
 * refused (`newer_version`): it is never replaced (С-09), not even after a copy. A `project.json` that cannot be read is
 * refused before the copy and the empty file (`manifest_unreadable`, `written: false`, `aside: null`). When only the stamp in
 * `project.json` fails, the result is a failure with `written: true` and the `aside`: the empty file and the copy
 * lie on disk, so "the disk is as it was" does not hold. A repeat after a failed empty file may pass the `aside`
 * back as `options.reuseAside`: the copy is not made twice (see `ContractsWriteOptions`).
 * The same refusals of the schema file as in `saveContracts` come before the copy. When `options.file` is not the file
 * the call is about to write, it is refused too: `schema_mismatch` when the one there is of another schema of the
 * project, `contracts_path_conflict` (without an owner) otherwise. Nothing is written. A file that moves while the
 * call runs is followed (the repeat of FR-19), not refused. The repeat, after a move or after the empty file was gone
 * before its entry came back (FR-22), refuses the file of another schema of the project wherever it lies, and takes the
 * copy of the first run for the same bytes instead of making a second (FR-24, G-40).
 */
export function setAsideContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  options?: SetAsideOptions,
): Promise<SetAsideResult> {
  // the repeat of FR-19 follows a file moved under the call: only the first run answers for what the user was told
  const start: ContractsStartOver = {
    adapter,
    project,
    schemaId,
    options,
    told: options?.file,
    ran: false,
    reuseAside: options?.reuseAside,
  };

  return writeContracts(adapter, project.dir, schemaId, holdsText, (onMoved, trail) =>
    runStartOver(start, onMoved, trail),
  );
}

async function runStartOver(
  start: ContractsStartOver,
  onMoved: MovedFileRefusal,
  trail: MoveTrail,
): Promise<SetAsideResult> {
  const { adapter, project, schemaId } = start;
  const expected = start.told;

  start.told = undefined;
  const again = start.ran;

  start.ran = true;
  const inMemory = placeOf(adapter, project, schemaId);

  if (!inMemory.ok) {
    return notWritten(inMemory.error);
  }

  const place = await placeWithDiskEntries(adapter, project, schemaId, inMemory.value);

  if (!place.ok) {
    return notWritten(unread(place.error));
  }

  const { file } = place.value;
  const elsewhere = expected !== undefined && expected !== file;
  const doubted = file !== inMemory.value.file || elsewhere || again;

  return startOverAt(start, { place: place.value, onMoved, trail, elsewhere, doubted });
}

/** Reads what lies at the path, refuses what may not be replaced, copies the rest. */
async function startOverAt(start: ContractsStartOver, run: StartOverRun): Promise<SetAsideResult> {
  const { path } = run.place;
  const current = await readFileIfPresent(start.adapter, path);

  if (!current.ok) {
    return notWritten(unread(current.error));
  }

  const onDisk = current.value;
  const refused = onDisk !== null ? refusalOfStartOver(start, run, onDisk) : null;

  if (refused !== null) {
    return refused;
  }

  if (run.elsewhere) {
    return notWritten({ code: PROJECT_ERROR.contractsPathConflict, path });
  }

  return onDisk === null
    ? writeEmpty(start, run, { aside: null })
    : copyThenEmpty(start, run, onDisk);
}

function refusalOfStartOver(
  { schemaId, options }: ContractsStartOver,
  { place, doubted }: StartOverRun,
  onDisk: DiskFile,
): ContractsWriteFailure | null {
  const { path } = place;
  const parsed = parseContractsFile(onDisk.text);
  const newer = newerVersion(parsed, path);

  if (newer !== null) {
    return notWritten(newer);
  }

  // the path of the disk is not the one the user sees as this schema's: another's contracts stay
  if (doubted && parsed.ok && isOtherSchema(place, parsed.data.schemaId, schemaId)) {
    return notWritten({ code: PROJECT_ERROR.schemaMismatch, path, schemaId: parsed.data.schemaId });
  }

  // remembered for the writes that follow; this start says nothing of it, it erases every contract
  if (parsed.ok && parsed.data.schemaId === schemaId && options?.known) {
    options.onFile?.(onDisk.text, holdsOrphans(parsed.data, options.known));
  }

  return null;
}

async function copyThenEmpty(
  start: ContractsStartOver,
  run: ContractsRun,
  onDisk: DiskFile,
): Promise<SetAsideResult> {
  const { adapter, project, schemaId, options } = start;
  const copied = await writeAside(adapter, project, run.place.file, onDisk.bytes, {
    ...options,
    reuseAside: start.reuseAside,
  });

  if (!copied.ok) {
    return notWritten(copied.error);
  }

  start.reuseAside = copied.value;
  const why = otherFile(run.place, schemaId, onDisk.bytes);

  return writeEmpty(start, run, { aside: copied.value, why });
}

/** The empty file, then `updatedAt` in `project.json`. */
async function writeEmpty(
  { adapter, project, schemaId, options }: ContractsStartOver,
  run: ContractsRun,
  { aside, why }: CopyBeforeWrite,
): Promise<SetAsideResult> {
  const { path } = run.place;
  const doc = emptyContractsFile(schemaId);
  const text = serializeContracts(doc);
  const written = await attempt(path, () => adapter.writeText(path, text));

  if (!written.ok) {
    return notWritten(written.error, aside, why);
  }

  const stamp = await stampSchema(
    adapter,
    project,
    schemaId,
    run.place,
    text,
    options,
    run.onMoved,
    run.trail,
  );

  return stamp.stamped.ok
    ? { ...stamp.stamped, value: { project: stamp.stamped.value, aside, doc, ...why } }
    : { ok: false, error: stamp.stamped.error, written: stamp.written, aside, ...why };
}

/** An `io` of a step that only reads is marked so: "check the folder is writable" is not said of it (FR-25). */
function unread(error: ProjectError): ProjectError {
  return error.code === PROJECT_ERROR.io ? { ...error, reading: true } : error;
}

function holdsText(adapter: StorageAdapter, path: string, text: string): Promise<boolean> {
  return holdsBytes(adapter, path, new TextEncoder().encode(text));
}

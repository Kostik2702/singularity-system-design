import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  ContractsWriteFailure,
  DiskFile,
  MoveTrail,
  SetAsideOptions,
  SetAsideResult,
} from '@/common/types/storage/projects/contracts/contracts';
import type {
  ContractsRun,
  ContractsStartOver,
  CopyBeforeWrite,
  StartOverRun,
} from '@/common/types/storage/projects/contracts/write';
import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type { ProjectError } from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { emptyContractsFile, hasOrphans } from '@/model';
import { parseContractsFile, serializeContracts } from '@/storage/serialization';
import { attempt } from '@/storage/projects/result';
import { holdsBytes, otherFile, writeAside } from './aside';
import { placeOf, placeWithDiskEntries } from './place';
import { newerVersion, readFileIfPresent } from './read';
import { isOtherSchema, notWritten, stampSchema, writeContracts } from './write';

/**
 * "Start over": a copy of the contracts file, never over an existing one, then an empty file. A
 * failed copy changes nothing; a file of a newer version is never replaced, not even after a copy.
 * See docs/code/storage.md
 */
export function setAsideContracts(
  { adapter, project }: ProjectInStorage,
  schemaId: string,
  options?: SetAsideOptions,
): Promise<SetAsideResult> {
  // The repeat follows a file moved under the call: only the first run answers for what the user
  // was told
  const start: ContractsStartOver = {
    adapter,
    project,
    schemaId,
    options,
    told: options?.file,
    hasRun: false,
    reuseAside: options?.reuseAside,
  };

  return writeContracts(start, holdsText, (onMoved, trail) => runStartOver(start, onMoved, trail));
}

async function runStartOver(
  start: ContractsStartOver,
  onMoved: MovedFileRefusal,
  trail: MoveTrail,
): Promise<SetAsideResult> {
  const { adapter, project, schemaId } = start;
  const expected = start.told;

  start.told = undefined;
  const isRepeatRun = start.hasRun;

  start.hasRun = true;
  const inMemory = placeOf(adapter, project, schemaId);

  if (!inMemory.ok) {
    return notWritten(inMemory.error);
  }

  const query = { adapter, project, schemaId, isBesideOwn: false };
  const place = await placeWithDiskEntries(query, inMemory.value);

  if (!place.ok) {
    return notWritten(unread(place.error));
  }

  const { file } = place.value;
  const isElsewhere = expected !== undefined && expected !== file;
  const isInDoubt = file !== inMemory.value.file || isElsewhere || isRepeatRun;

  return startOverAt(start, { place: place.value, onMoved, trail, isElsewhere, isInDoubt });
}

/** Reads what lies at the path, refuses what may not be replaced, copies the rest. */
async function startOverAt(start: ContractsStartOver, run: StartOverRun): Promise<SetAsideResult> {
  const { path } = run.place;
  const current = await readFileIfPresent(start.adapter, path);

  if (!current.ok) {
    return notWritten(unread(current.error));
  }

  const onDisk = current.value;
  const refused = onDisk === null ? null : refusalOfStartOver(start, run, onDisk);

  if (refused !== null) {
    return refused;
  }

  if (run.isElsewhere) {
    return notWritten({ code: PROJECT_ERROR.contractsPathConflict, path });
  }

  return onDisk === null
    ? writeEmpty(start, run, { aside: null })
    : copyThenEmpty(start, run, onDisk);
}

function refusalOfStartOver(
  { schemaId, options }: ContractsStartOver,
  { place, isInDoubt }: StartOverRun,
  onDisk: DiskFile,
): ContractsWriteFailure | null {
  const { path } = place;
  const parsed = parseContractsFile(onDisk.text);
  const newer = newerVersion(parsed, path);

  if (newer !== null) {
    return notWritten(newer);
  }

  // The path of the disk is not the one the user sees as this schema's: another's contracts stay
  if (isInDoubt && parsed.ok && isOtherSchema(place, parsed.data.schemaId, schemaId)) {
    return notWritten({ code: PROJECT_ERROR.schemaMismatch, path, schemaId: parsed.data.schemaId });
  }

  // Remembered for the writes that follow; this start says nothing of it, it erases every contract
  if (parsed.ok && parsed.data.schemaId === schemaId && options?.known) {
    options.onFile?.(onDisk.text, hasOrphans(parsed.data, options.known));
  }

  return null;
}

async function copyThenEmpty(
  start: ContractsStartOver,
  run: ContractsRun,
  onDisk: DiskFile,
): Promise<SetAsideResult> {
  const { schemaId, options } = start;
  const copied = await writeAside(
    start,
    { file: run.place.file, bytes: onDisk.bytes },
    { ...options, reuseAside: start.reuseAside },
  );

  if (!copied.ok) {
    return notWritten(copied.error);
  }

  start.reuseAside = copied.value;
  const why = otherFile(run.place, schemaId, onDisk.bytes);

  return writeEmpty(start, run, { aside: copied.value, why });
}

/** The empty file, then `updatedAt` in `project.json`. */
async function writeEmpty(
  start: ContractsStartOver,
  run: ContractsRun,
  { aside, why }: CopyBeforeWrite,
): Promise<SetAsideResult> {
  const { adapter, schemaId } = start;
  const { path } = run.place;
  const doc = emptyContractsFile(schemaId);
  const text = serializeContracts(doc);
  const written = await attempt(path, () => adapter.writeText(path, text));

  if (!written.ok) {
    return notWritten(written.error, aside, why);
  }

  const stamp = await stampSchema(start, run, text);

  return stamp.stamped.ok
    ? { ...stamp.stamped, value: { project: stamp.stamped.value, aside, doc, ...why } }
    : { ok: false, error: stamp.stamped.error, isWritten: stamp.isWritten, aside, ...why };
}

/**
 * An `io` of a step that only reads is marked so: "check the folder is writable" is not said of it.
 */
function unread(error: ProjectError): ProjectError {
  return error.code === PROJECT_ERROR.io ? { ...error, isReading: true } : error;
}

function holdsText(adapter: StorageAdapter, path: string, text: string): Promise<boolean> {
  return holdsBytes(adapter, path, new TextEncoder().encode(text));
}

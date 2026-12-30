import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  ContractsBase,
  ContractsSaveResult,
  DiskFile,
  UnrecordedWritePlace,
  UnsureContractsBase,
} from '@/common/types/storage/projects/contracts/contracts';
import type {
  ContractsSaveRun,
  ContractsSaving,
  CopyBeforeWrite,
  LyingComparison,
  LyingVerdict,
} from '@/common/types/storage/projects/contracts/write';
import type { Project } from '@/common/types/storage/projects/project';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { hasOrphans } from '@/model';
import { parseContractsFile, serializeContractsSliced } from '@/storage/serialization';
import { attempt } from '@/storage/projects/result';
import { otherFile, writeAside } from './aside';
import { newerVersion, readFileIfPresent } from './read';
import { isOtherSchema, notWritten, stampSchema } from './write';

/** The size of one step of `sameText`, in UTF-16 units. */
const COMPARED_AT_ONCE_UNITS = 1_048_576;

/** What lies at the path is read first: none or a file of this schema is written over, else refused or copied. */
export async function writeOverLying(
  saving: ContractsSaving,
  run: ContractsSaveRun,
): Promise<ContractsSaveResult> {
  const { adapter, base } = saving;
  const current = await readFileIfPresent(adapter, run.place.path);

  if (!current.ok) {
    return notWritten(current.error);
  }

  const onDisk = current.value;

  if (onDisk === null) {
    return writeDoc(saving, run, { aside: null });
  }

  const seen =
    base.kind === CONTRACTS_OWNERSHIP.unsure && !specialBase(base) ? base.seen : undefined;

  if (seen) {
    const isSeenText = await sameText(seen.text, onDisk.text);

    if (isSeenText) {
      // The very text the window judged before, a file of this schema: not parsed again
      return copyThenWrite(saving, run, { onDisk, isReplaced: true, hasDropped: seen.hasDropped });
    }
  }

  return judgeLying(saving, run, onDisk);
}

/** Writes the document, then `updatedAt` in `project.json`; `copy` is told with the answer. */
export async function writeDoc(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { aside, why }: CopyBeforeWrite,
): Promise<ContractsSaveResult> {
  const { adapter, project, doc, options } = saving;
  const { path, isUnrecorded } = run.place;
  // In slices: a large file is not one task of the page
  let text = '';
  const written = await attempt(path, async () => {
    text = await serializeContractsSliced(doc);
    await adapter.writeText(path, text);
  });

  if (!written.ok) {
    return notWritten(written.error, aside, why);
  }

  // The text just written holds no contracts of edges the session never had
  const hasDroppedEdges = false;

  options?.onFile?.(text, hasDroppedEdges);

  if (isUnrecorded) {
    return { ok: true, value: { project, aside, ...why }, isLost: true };
  }

  const stamp = await stampSchema(saving, run, text);

  return stamp.stamped.ok
    ? { ...stamp.stamped, value: { project: stamp.stamped.value, aside, ...why } }
    : { ok: false, error: stamp.stamped.error, isWritten: stamp.isWritten, aside, ...why };
}

async function judgeLying(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  onDisk: DiskFile,
): Promise<ContractsSaveResult> {
  const { schemaId, base } = saving;
  const parsed = parseContractsFile(onDisk.text);
  const refused = refusalOfLying(saving, run, parsed);

  if (refused !== null) {
    return refused;
  }

  const own = parsed.ok && parsed.data.schemaId === schemaId ? parsed.data : null;
  const isReplaced =
    own !== null &&
    (base.kind === CONTRACTS_OWNERSHIP.ours || base.kind === CONTRACTS_OWNERSHIP.unsure);
  const hasDropped = own !== null && tellOwnFile(saving, onDisk.text, own);
  const special = specialBase(base);

  if (isReplaced && special) {
    return compareLying(saving, run, {
      onDisk,
      found: own,
      shouldKeep: special.shouldKeep,
      hasDropped,
    });
  }

  return copyThenWrite(saving, run, { onDisk, isReplaced, hasDropped });
}

/** A file of a newer version, and in doubt one of another schema of the project, is neither written nor copied. */
function refusalOfLying(
  { schemaId }: ContractsSaving,
  { place, isInDoubt }: ContractsSaveRun,
  parsed: ReturnType<typeof parseContractsFile>,
): ContractsSaveResult | null {
  const newer = newerVersion(parsed, place.path);

  if (newer !== null) {
    return notWritten(newer);
  }

  if (isInDoubt && parsed.ok && isOtherSchema(place, parsed.data.schemaId, schemaId)) {
    return notWritten({
      code: PROJECT_ERROR.schemaMismatch,
      path: place.path,
      schemaId: parsed.data.schemaId,
    });
  }

  return null;
}

// The window is told of the file, and whether it holds contracts of edges the session never had
function tellOwnFile({ options }: ContractsSaving, text: string, own: ContractsFile): boolean {
  if (!options?.known) {
    return false;
  }

  const hasDropped = hasOrphans(own, options.known);

  options.onFile?.(text, hasDropped);

  return hasDropped;
}

// The base of a window with no edits of its own
function specialBase(base: ContractsBase): UnsureContractsBase | undefined {
  return base.kind === CONTRACTS_OWNERSHIP.unsure && (base.isUntouched || base.shouldKeep)
    ? base
    : undefined;
}

/** A file that says the same as the document, or any own file with `shouldKeep`, is not written again. */
async function compareLying(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { onDisk, found, shouldKeep, hasDropped }: LyingComparison,
): Promise<ContractsSaveResult> {
  let isReplaced = shouldKeep === true;

  if (!isReplaced) {
    const lying = await serializeContractsSliced(found);
    const wanted = await serializeContractsSliced(saving.doc);

    isReplaced = lying === wanted;
  }

  // Nothing is written when the entry is there, or when making it is not this write's business
  const shouldStay = shouldKeep || run.place.hasSeenEntry || run.place.isUnrecorded;

  if (isReplaced && shouldStay) {
    return leftAsItIs(saving.project, run.place);
  }

  return copyThenWrite(saving, run, { onDisk, isReplaced, hasDropped });
}

function leftAsItIs(project: Project, place: UnrecordedWritePlace): ContractsSaveResult {
  const value = { project, aside: null };

  return place.isUnrecorded || !place.hasSeenEntry
    ? { ok: true, value, isLost: true }
    : { ok: true, value };
}

async function copyThenWrite(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { onDisk, isReplaced, hasDropped }: LyingVerdict,
): Promise<ContractsSaveResult> {
  if (isReplaced && !hasDropped) {
    return writeDoc(saving, run, { aside: null });
  }

  const { schemaId, options } = saving;
  const copied = await writeAside(
    saving,
    { file: run.place.file, bytes: onDisk.bytes },
    { ...options, reuseAside: saving.reuseAside },
  );

  if (!copied.ok) {
    return notWritten(copied.error);
  }

  saving.reuseAside = copied.value;
  const why = hasDropped
    ? { hasDropped: true as const }
    : otherFile(run.place, schemaId, onDisk.bytes);

  return writeDoc(saving, run, { aside: copied.value, why });
}

/** `left === right`, a task per step: comparing two texts of a large file at once is a long task. */
async function sameText(left: string | undefined, right: string): Promise<boolean> {
  if (left?.length !== right.length) {
    return false;
  }

  for (let at = 0; at < right.length; at += COMPARED_AT_ONCE_UNITS) {
    // A text of one step is compared at once: nothing of its write changes, its timers included
    if (right.length > COMPARED_AT_ONCE_UNITS) {
      await new Promise<void>((resolve) => setTimeout(resolve));
    }

    if (
      left.slice(at, at + COMPARED_AT_ONCE_UNITS) !== right.slice(at, at + COMPARED_AT_ONCE_UNITS)
    ) {
      return false;
    }
  }

  return true;
}

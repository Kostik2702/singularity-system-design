import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  ContractsBase,
  ContractsSaveResult,
  DiskFile,
  UnrecordedWritePlace,
  UnsureContractsBase,
} from '../../common/types/storage/contracts';
import type {
  ContractsSaveRun,
  ContractsSaving,
  CopyBeforeWrite,
  LyingComparison,
  LyingVerdict,
} from '../../common/types/storage/contracts-write';
import type { Project } from '../../common/types/storage/project';
import { CONTRACTS_OWNERSHIP } from '../../common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { holdsOrphans } from '../../model';
import { parseContractsFile, serializeContractsSliced } from '../serialization';
import { otherFile, writeAside } from './contracts-aside';
import { newerVersion, readFileIfPresent } from './contracts-read';
import { isOtherSchema, notWritten, stampSchema } from './contracts-write';
import { attempt } from './result';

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
      // the very text the window judged before, a file of this schema: not parsed again (NFR-21б)
      return copyThenWrite(saving, run, { onDisk, replaced: true, dropped: seen.dropped });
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
  const { path, unrecorded } = run.place;
  // in slices: a large file is not one task of the page (NFR-21б)
  let text = '';
  const written = await attempt(path, async () => {
    text = await serializeContractsSliced(doc);
    await adapter.writeText(path, text);
  });

  if (!written.ok) {
    return notWritten(written.error, aside, why);
  }

  // the text just written holds no contracts of edges the session never had
  const hasDroppedEdges = false;

  options?.onFile?.(text, hasDroppedEdges);

  if (unrecorded) {
    return { ok: true, value: { project, aside, ...why }, lost: true };
  }

  const stamp = await stampSchema(saving, run, text);

  return stamp.stamped.ok
    ? { ...stamp.stamped, value: { project: stamp.stamped.value, aside, ...why } }
    : { ok: false, error: stamp.stamped.error, written: stamp.written, aside, ...why };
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
  const replaced =
    own !== null &&
    (base.kind === CONTRACTS_OWNERSHIP.ours || base.kind === CONTRACTS_OWNERSHIP.unsure);
  const dropped = own !== null && tellOwnFile(saving, onDisk.text, own);
  const special = specialBase(base);

  if (replaced && special) {
    return compareLying(saving, run, { onDisk, found: own, keep: special.keep, dropped });
  }

  return copyThenWrite(saving, run, { onDisk, replaced, dropped });
}

/** A file of a newer version, and in doubt one of another schema of the project, is neither written nor copied. */
function refusalOfLying(
  { schemaId }: ContractsSaving,
  { place, doubted }: ContractsSaveRun,
  parsed: ReturnType<typeof parseContractsFile>,
): ContractsSaveResult | null {
  const newer = newerVersion(parsed, place.path);

  if (newer !== null) {
    return notWritten(newer);
  }

  if (doubted && parsed.ok && isOtherSchema(place, parsed.data.schemaId, schemaId)) {
    return notWritten({
      code: PROJECT_ERROR.schemaMismatch,
      path: place.path,
      schemaId: parsed.data.schemaId,
    });
  }

  return null;
}

// the window is told of the file, and whether it holds contracts of edges the session never had (SSD-893)
function tellOwnFile({ options }: ContractsSaving, text: string, own: ContractsFile): boolean {
  if (!options?.known) {
    return false;
  }

  const dropped = holdsOrphans(own, options.known);

  options.onFile?.(text, dropped);

  return dropped;
}

// a base of a window without edits of its own (FR-3, G-53)
function specialBase(base: ContractsBase): UnsureContractsBase | undefined {
  return base.kind === CONTRACTS_OWNERSHIP.unsure && (base.untouched || base.keep)
    ? base
    : undefined;
}

/** A file that says the same as the document, or any own file with `keep`, is not written again. */
async function compareLying(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { onDisk, found, keep, dropped }: LyingComparison,
): Promise<ContractsSaveResult> {
  let replaced = keep === true;

  if (!replaced) {
    const lying = await serializeContractsSliced(found);
    const wanted = await serializeContractsSliced(saving.doc);

    replaced = lying === wanted;
  }

  // it stays as it is, and the record is where it was looked for or is not the business of this write
  const stays = keep || run.place.seen || run.place.unrecorded;

  if (replaced && stays) {
    return leftAsItIs(saving.project, run.place);
  }

  return copyThenWrite(saving, run, { onDisk, replaced, dropped });
}

function leftAsItIs(project: Project, place: UnrecordedWritePlace): ContractsSaveResult {
  const value = { project, aside: null };

  return place.unrecorded || !place.seen ? { ok: true, value, lost: true } : { ok: true, value };
}

async function copyThenWrite(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { onDisk, replaced, dropped }: LyingVerdict,
): Promise<ContractsSaveResult> {
  if (replaced && !dropped) {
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
  const why = dropped ? { dropped: true as const } : otherFile(run.place, schemaId, onDisk.bytes);

  return writeDoc(saving, run, { aside: copied.value, why });
}

/** `a === b`, a task per step: two texts of a large file compared at once are a long task of the page (NFR-21б). */
async function sameText(a: string | undefined, b: string): Promise<boolean> {
  if (a?.length !== b.length) {
    return false;
  }

  for (let at = 0; at < b.length; at += COMPARED_AT_ONCE_UNITS) {
    // a text of one step is compared at once: nothing of its write changes, its timers included
    if (b.length > COMPARED_AT_ONCE_UNITS) {
      await new Promise<void>((resolve) => setTimeout(resolve));
    }

    if (a.slice(at, at + COMPARED_AT_ONCE_UNITS) !== b.slice(at, at + COMPARED_AT_ONCE_UNITS)) {
      return false;
    }
  }

  return true;
}

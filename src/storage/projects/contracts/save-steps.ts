import type { ContractsSaveResult } from '@/common/types/storage/projects/contracts/contracts';
import type {
  ContractsSaveRun,
  ContractsSaving,
  MadeContractsCopy,
  ReadRound,
} from '@/common/types/storage/projects/contracts/write';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { parseContractsFile } from '@/storage/serialization';
import { attempt } from '@/storage/projects/result';
import { writeAside } from './aside';
import { isSameBytes } from './sweep/aside-copy';
import { judgeLying, refusalOfLying } from './judge';
import { askMark, readFileIfPresent, unread } from './read';
import { notWritten, stampSchema } from './write';

/** What lies at the path is read and judged: written over, after a copy when the window does not know it. */
export async function readThenWrite(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  round: ReadRound,
): Promise<ContractsSaveResult> {
  const current = await readFileIfPresent(saving.adapter, run.place.path);

  if (!current.ok) {
    return notWritten(unread(current.error));
  }

  const onDisk = current.value;

  if (onDisk === null) {
    return confirmThenWrite(saving, run, round);
  }

  const { isKnown, end, copyWhy, found } = await judgeLying(saving, run, onDisk);

  // Before the copy: when the copy fails, the next write has to read too
  if (!isKnown) {
    forgetMark(saving);
  }

  if (end) {
    return end;
  }

  if (copyWhy) {
    const failure = await copyOnce(saving, run, { bytes: onDisk.bytes, why: copyWhy });

    if (failure) {
      return failure;
    }
  }

  if (found) {
    const { file } = run.place;

    saving.recognized = { kind: CONTRACTS_OWNERSHIP.ours, file, mark: round.mark, doc: found };
  }

  return confirmThenWrite(saving, run, round);
}

/**
 * The window saw contracts of other edges in this very file: it is copied without being parsed.
 * Only a mark that is gone by the second ask has it parsed, for what is never replaced.
 */
export async function copyDroppedThenWrite(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  round: ReadRound,
): Promise<ContractsSaveResult> {
  const current = await readFileIfPresent(saving.adapter, run.place.path);

  if (!current.ok) {
    return notWritten(unread(current.error));
  }

  const onDisk = current.value;

  if (onDisk === null) {
    return confirmThenWrite(saving, run, round);
  }

  const why = { hasDropped: true as const };
  const failure = await copyOnce(saving, run, { bytes: onDisk.bytes, why });

  if (failure) {
    return failure;
  }

  const now = await askMark(saving.adapter, run.place.path);

  if (now === round.mark) {
    return writeDoc(saving, run);
  }

  if (now !== null) {
    return readThenWrite(saving, run, { mark: now, isLast: true });
  }

  const refusal = refusalOfLying(saving, run, parseContractsFile(onDisk.text));

  if (refusal) {
    forgetMark(saving);

    return refusal;
  }

  return writeDoc(saving, run);
}

// A mark is kept only with a content the window knows: without it the next write reads the file
function forgetMark(saving: ContractsSaving): void {
  const known = saving.recognized ?? saving.base;

  if (known.kind === CONTRACTS_OWNERSHIP.ours) {
    saving.recognized = { ...known, mark: null };
  }
}

// Asked again right before the write: a file changed while it was read is looked at once more
async function confirmThenWrite(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { mark, isLast }: ReadRound,
): Promise<ContractsSaveResult> {
  if (isLast || mark === null) {
    return writeDoc(saving, run);
  }

  const now = await askMark(saving.adapter, run.place.path);

  if (now === null || now === mark) {
    return writeDoc(saving, run);
  }

  return readThenWrite(saving, run, { mark: now, isLast: true });
}

// One copy of the same bytes per call; a copy of an earlier failed call is tried for the first only
async function copyOnce(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { bytes, why }: Pick<MadeContractsCopy, 'bytes' | 'why'>,
): Promise<ContractsSaveResult | null> {
  const { copies, options } = saving;

  if (copies.some((copy) => isSameBytes(copy.bytes, bytes))) {
    return null;
  }

  const reuseAside = copies.length === 0 ? options?.reuseAside : null;
  const copied = await writeAside(
    saving,
    { file: run.place.file, bytes },
    { ...options, reuseAside: reuseAside ?? null },
  );

  if (!copied.ok) {
    return notWritten(copied.error);
  }

  copies.push({ path: copied.value, bytes, why });

  return null;
}

/** Writes the document, asks the mark of the file, then `updatedAt` in `project.json`. */
export async function writeDoc(
  saving: ContractsSaving,
  run: ContractsSaveRun,
): Promise<ContractsSaveResult> {
  const { adapter, project, doc } = saving;
  const { path, file, isUnrecorded } = run.place;

  saving.hasCalledWrite = true;
  const written = await attempt(path, () => adapter.writeText(path, run.text));

  if (!written.ok) {
    return notWritten(written.error);
  }

  const mark = await askMark(adapter, path);

  saving.written = { kind: CONTRACTS_OWNERSHIP.ours, file, mark, doc };

  if (isUnrecorded) {
    return { ok: true, value: { project, aside: null }, isLost: true };
  }

  const stamp = await stampSchema(saving, run, run.text);

  return stamp.stamped.ok
    ? { ...stamp.stamped, value: { project: stamp.stamped.value, aside: null } }
    : { ok: false, error: stamp.stamped.error, isWritten: stamp.isWritten, aside: null };
}

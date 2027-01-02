import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { FormatSuccess } from '@/common/types/storage/serialization/format-error';
import type {
  AsideMarks,
  ContractsSaveResult,
  DiskFile,
  UnrecordedWritePlace,
} from '@/common/types/storage/projects/contracts/contracts';
import type {
  ContractsSaveRun,
  ContractsSaving,
  KnownText,
  LyingVerdict,
} from '@/common/types/storage/projects/contracts/write';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { dropOrphans, hasOrphans } from '@/model';
import { parseContractsFile, serializeContractsSliced } from '@/storage/serialization';
import { otherFile } from './aside';
import { newerVersion } from './read';
import { isOtherSchema, notWritten } from './write';

/** The size of one step of `sameText`, in UTF-16 units. */
const COMPARED_AT_ONCE_UNITS = 1_048_576;

/** The text of a document: in slices, as a large one is not one task of the page. */
export async function textOf(saving: ContractsSaving, doc: ContractsFile): Promise<string> {
  const made = saving.texts.get(doc);

  if (made !== undefined) {
    return made;
  }

  const text = await serializeContractsSliced(doc);

  saving.texts.set(doc, text);

  return text;
}

/** The very text of a document the window knows is not parsed; any other is parsed and compared. */
export async function judgeLying(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  onDisk: DiskFile,
): Promise<LyingVerdict> {
  const asItLies = await knownText(saving, onDisk.text, run.text);

  if (asItLies) {
    return knownVerdict(saving, run, asItLies);
  }

  const parsed = parseContractsFile(onDisk.text);
  const refusal = refusalOfLying(saving, run, parsed);

  if (refusal) {
    return { end: refusal };
  }

  if (!parsed.ok || parsed.data.schemaId !== saving.schemaId) {
    return { copyWhy: foreignWhy(saving, run.place, onDisk.bytes) };
  }

  return judgeOwn(saving, run, parsed);
}

/** A file of a newer version, and in doubt one of another schema of the project, is neither written nor copied. */
export function refusalOfLying(
  { schemaId }: ContractsSaving,
  { place, isInDoubt }: ContractsSaveRun,
  parsed: ReturnType<typeof parseContractsFile>,
): ContractsSaveResult | null {
  const newer = newerVersion(parsed, place.path);

  if (newer !== null) {
    return notWritten({ ...newer, foreignAt: DOC_PART.contracts });
  }

  if (isInDoubt && parsed.ok && isOtherSchema(place, parsed.data.schemaId, schemaId)) {
    return notWritten({
      code: PROJECT_ERROR.schemaMismatch,
      path: place.path,
      schemaId: parsed.data.schemaId,
      foreignAt: DOC_PART.contracts,
    });
  }

  return null;
}

async function judgeOwn(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { data: own, hasRepeatedKey }: FormatSuccess<ContractsFile>,
): Promise<LyingVerdict> {
  const known = saving.options?.known;

  if (saving.shouldKeep) {
    return { end: leftAsItIs(saving, run.place) };
  }

  if (hasRepeatedKey) {
    return judgeRepeated(saving, run, own);
  }

  if (known && hasOrphans(own, known)) {
    return { copyWhy: { hasDropped: true } };
  }

  // Empty lists of other edges are nothing to lose: the document does not hold them either
  const kept = known ? dropOrphans(own, known) : own;
  const text = await serializeContractsSliced(kept);
  const same = await knownText(saving, text, run.text);

  return same ? knownVerdict(saving, run, same) : { copyWhy: changedWhy(saving) };
}

// Left only when the window has nothing to say, and not taken for known: the next edit reads it again
async function judgeRepeated(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  own: ContractsFile,
): Promise<LyingVerdict> {
  const copy: LyingVerdict = { copyWhy: { hasRepeatedKey: true } };
  const known = saving.options?.known;

  // The second text is not made for a window with edits: the answer is clear without it
  if (!saving.isUntouched || (known && hasOrphans(own, known))) {
    return copy;
  }

  const text = await serializeContractsSliced(known ? dropOrphans(own, known) : own);
  const isWanted = await sameText(text, run.text);

  return isNothingToSay(saving, run.place, isWanted)
    ? { end: leftAsItIs(saving, run.place) }
    : copy;
}

// A window with no edits of its own has nothing to say to a file of the same content, when the entry is there
function isNothingToSay(
  { isUntouched }: ContractsSaving,
  { hasSeenEntry, isUnrecorded }: UnrecordedWritePlace,
  isWanted: boolean,
): boolean {
  const isEntrySettled = hasSeenEntry || isUnrecorded === true;

  return isWanted && isUntouched === true && isEntrySettled;
}

// The text to write, else that of the last write without an answer, else the last confirmed one
async function knownText(
  saving: ContractsSaving,
  text: string,
  wanted: string,
): Promise<KnownText | null> {
  const isWanted = await sameText(text, wanted);

  if (isWanted) {
    return { isWanted };
  }

  const { base } = saving;
  const confirmed = base.kind === CONTRACTS_OWNERSHIP.ours ? base.doc : undefined;

  for (const doc of [base.attempted, confirmed]) {
    if (doc === undefined) {
      continue;
    }

    const docText = await textOf(saving, doc);
    const isSame = await sameText(docText, text);

    if (isSame) {
      return { isWanted, found: doc };
    }
  }

  return null;
}

function knownVerdict(
  saving: ContractsSaving,
  run: ContractsSaveRun,
  { isWanted, found }: KnownText,
): LyingVerdict {
  const { place } = run;

  if (saving.shouldKeep || isNothingToSay(saving, place, isWanted)) {
    return { isKnown: true, end: leftAsItIs(saving, place) };
  }

  return found ? { isKnown: true, found } : { isKnown: true };
}

// A file of this schema that cannot be read is named as changed, when the window had worked with it
function foreignWhy(
  saving: ContractsSaving,
  place: UnrecordedWritePlace,
  bytes: Uint8Array,
): AsideMarks {
  const marks = otherFile(place, saving.schemaId, bytes);

  return marks.other === undefined ? changedWhy(saving) : marks;
}

function changedWhy({ base }: ContractsSaving): AsideMarks {
  return base.kind === CONTRACTS_OWNERSHIP.ours ? { isChanged: true } : {};
}

function leftAsItIs(
  { project }: ContractsSaving,
  place: UnrecordedWritePlace,
): ContractsSaveResult {
  const value = { project, aside: null };

  return place.isUnrecorded || !place.hasSeenEntry
    ? { ok: true, value, isLost: true }
    : { ok: true, value };
}

/** `left === right`, a task per step: comparing two texts of a large file at once is a long task. */
async function sameText(left: string, right: string): Promise<boolean> {
  if (left.length !== right.length) {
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

import type { ProjectResult } from '@/common/types/storage/projects/project';
import type { SchemaSave } from '@/common/types/storage/projects/schema/save-schema';
import type {
  CopiedSheet,
  MadeSheetCopy,
  SheetToCopy,
  SheetWatch,
  UnknownSheet,
} from '@/common/types/storage/projects/schema/sheet';
import { readCandidate } from '@/storage/projects/contracts/sweep';
import { isSameBytes, writeCopy } from '@/storage/projects/contracts/sweep/aside-copy';
import { timestamp } from '@/storage/projects/manifest/manifest';
import { fail, ok } from '@/storage/projects/result';
import { judgeSheet } from './known-sheet';
import { markNewerSheet, refusalOfSheetFile } from './sheet-refusal';

/** The copy of a sheet the window does not know. Behind `import()`: a save rarely needs it. */
export async function copyAside(
  save: SchemaSave,
  watch: SheetWatch,
  { found, familiar, hasRepeatedKey }: UnknownSheet,
): Promise<ProjectResult<void>> {
  if (isCopied(watch, found.bytes)) {
    return ok(undefined);
  }

  const { file, bytes } = found;
  const copied = await keepSheetCopy(save, watch, { file, bytes, hasRepeatedKey });

  return copied.ok ? askAgain(save, watch, { found, familiar }) : copied;
}

/** Read once more after the copy: what came meanwhile is judged too, and there is no third round. */
async function askAgain(
  save: SchemaSave,
  watch: SheetWatch,
  { found, familiar }: CopiedSheet,
): Promise<ProjectResult<void>> {
  const { adapter, project, schema } = save;
  const { file } = found;
  const now = await readCandidate({ adapter, dir: project.dir }, file, schema.id);

  if (!now.ok) {
    return markNewerSheet(now);
  }

  const { owner, bytes } = now.value;
  const refusal = refusalOfSheetFile(owner, adapter.join(project.dir, file));

  if (refusal !== null) {
    return fail(refusal);
  }

  if (bytes === null || isSameBytes(bytes, found.bytes)) {
    return ok(undefined);
  }

  const { seen, hasRepeatedKey } = judgeSheet(bytes, familiar);

  if (seen !== undefined) {
    watch.seen = seen;

    return ok(undefined);
  }

  return keepSheetCopy(save, watch, { file, bytes, hasRepeatedKey });
}

function isCopied({ copies }: SheetWatch, bytes: Uint8Array): boolean {
  return copies.some((copy) => isSameBytes(copy.bytes, bytes));
}

// One copy of the same bytes per call; the copy of an earlier failed save is tried for the first only
async function keepSheetCopy(
  save: SchemaSave,
  watch: SheetWatch,
  { file, bytes, hasRepeatedKey }: SheetToCopy,
): Promise<ProjectResult<void>> {
  if (isCopied(watch, bytes)) {
    return ok(undefined);
  }

  const reuse = watch.copies.length === 0 ? watch.known.aside?.path : undefined;
  const copied = await writeCopy(
    save,
    { file, bytes },
    { madeAt: timestamp(save.options), reuse: reuse ?? null },
  );

  if (!copied.ok) {
    return copied;
  }

  const made: MadeSheetCopy = { path: copied.value, bytes };

  if (hasRepeatedKey) {
    made.hasRepeatedKey = true;
  }

  watch.copies.push(made);

  return ok(undefined);
}

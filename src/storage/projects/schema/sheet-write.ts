import type { ProjectResult } from '@/common/types/storage/projects/project';
import type { SchemaSave } from '@/common/types/storage/projects/schema/save-schema';
import type {
  FoundSheet,
  KnownSheet,
  SheetCopy,
  SheetOutcome,
  SheetPlace,
  SheetWatch,
} from '@/common/types/storage/projects/schema/sheet';
import { attempt, ok } from '@/storage/projects/result';
import { serializeSchema } from '@/storage/serialization';
import { judgeSheet } from './known-sheet';
import { writeSchema } from './schema-file';

/** The one way a save lays the sheet: with `known`, what the window does not know is copied first. */
export async function writeSheet(
  save: SchemaSave,
  { file, bytes }: SheetPlace,
): Promise<ProjectResult<void>> {
  const { adapter, project, schema, watch } = save;
  const path = adapter.join(project.dir, file);

  if (watch === null) {
    return writeSchema(adapter, path, schema);
  }

  watch.isLaid = false;
  const text = serializeSchema(schema);

  if (bytes !== null) {
    const cleared = await copyUnknown(save, watch, { file, bytes, text });

    if (!cleared.ok) {
      return cleared;
    }
  }

  watch.sent = text;
  const written = await attempt(path, () => adapter.writeText(path, text));

  watch.isLaid = written.ok;

  if (written.ok) {
    watch.seen = undefined;
  }

  return written;
}

// The code of the copy is a chunk of its own, loaded inside the place the save holds in the write queue
async function copyUnknown(
  save: SchemaSave,
  watch: SheetWatch,
  found: FoundSheet,
): Promise<ProjectResult<void>> {
  const { confirmed, attempted } = watch.known;
  const familiar = { texts: [found.text, confirmed, attempted], name: save.schema.name };
  const { seen, hasRepeatedKey } = judgeSheet(found.bytes, familiar);

  if (seen !== undefined) {
    watch.seen = seen;

    return ok(undefined);
  }

  const path = save.adapter.join(save.project.dir, found.file);
  const loaded = await attempt(path, () => import('./sheet-aside'));

  if (!loaded.ok) {
    return loaded;
  }

  return loaded.value.copyAside(save, watch, { found, familiar, hasRepeatedKey });
}

function namedCopy({ known, copies }: SheetWatch): SheetCopy | undefined {
  const last = copies.at(-1);

  if (last === undefined) {
    return known.aside;
  }

  const copy: SheetCopy = { path: last.path };

  if (last.hasRepeatedKey) {
    copy.hasRepeatedKey = true;
  }

  return copy;
}

/**
 * What the window knows after the call. When the sheet has not landed, or the call failed and the file it wrote is
 * not the one the project names (`isMovedAway`), the text sent is only an attempt beside what lay before.
 */
export function sheetOutcome(watch: SheetWatch, isMovedAway: boolean): SheetOutcome {
  const { known, sent, seen, isLaid } = watch;
  const copy = namedCopy(watch);

  if (isLaid && !isMovedAway) {
    const landed: SheetOutcome = { known: { confirmed: sent, attempted: null } };

    if (copy) {
      landed.copy = copy;
    }

    return landed;
  }

  const next: KnownSheet = {
    confirmed: seen ?? known.confirmed,
    attempted: sent ?? known.attempted,
  };

  if (copy) {
    next.aside = copy;
  }

  return { known: next };
}

import type { ProjectSchemaEntry, ProjectFile } from '../../common/types/model/schema/project-file';
import type { ManifestChange, ManifestMerge } from '../../common/types/storage/manifest';
import type {
  EntryMerge,
  MergedCopies,
  MissingEntryState,
} from '../../common/types/storage/manifest-merge';
import type { ProjectResult } from '../../common/types/storage/project';
import type { ProjectPlace } from '../../common/types/storage/project-place';
import { MANIFEST_ENTRY_STATE } from '../../common/constants/storage/manifest-entry-state';
import { contractsFileOf, fileByOwnId, heldBySchema, nextFreeFile } from './contracts-sweep';
import { missingEntry } from './manifest-lost';
import { ok } from './result';

/**
 * The entries of `manifest`, the copy of the caller, and of `disk`, `project.json` as it lies now, as one list. The
 * order and the content are those of the disk; the fields `own` names are taken from the copy for that entry. After
 * them come the entries the disk does not have, in the order of `manifest`. `removedId` is the entry the caller
 * deletes, so it is not brought back. Every other key of the root is that of the disk, unknown ones included: the
 * operation owns `updatedAt` alone, taken from `manifest`. The root of a `disk` with another `id` is not taken: it is
 * another project. Without `disk` (no file) `manifest` itself is returned.
 */
export function mergeDiskEntries(
  manifest: ProjectFile,
  disk: ProjectFile | null,
  removedId?: string,
  own?: ManifestChange['own'],
): ProjectFile {
  if (disk === null) {
    return manifest;
  }

  const mine = manifest.schemas.find((entry) => entry.id === own?.id);
  const fromDisk = disk.schemas
    .filter((entry) => entry.id !== removedId)
    .map((entry) => {
      if (mine === undefined || entry.id !== mine.id) {
        return entry;
      }

      return { ...entry, ...Object.fromEntries((own?.sets ?? []).map((key) => [key, mine[key]])) };
    });
  const known = new Set(fromDisk.map((entry) => entry.id));
  const missing = manifest.schemas.filter(
    (entry) => !known.has(entry.id) && entry.id !== removedId,
  );
  const root = disk.id === manifest.id ? { ...disk, updatedAt: manifest.updatedAt } : manifest;

  return { ...root, schemas: [...fromDisk, ...missing] };
}

/**
 * `written` (what goes to `project.json`) and `kept` (the manifest the caller goes on with): the list of
 * `mergeDiskEntries`, where each entry the disk does not have is judged by its own file (`missingEntry`), and one
 * whose path the disk gives to another schema is not written. An entry that is not written stays in `kept`; when its
 * file is another's, under a free name, so it never shares a file with another entry. The own entry is judged before
 * all that. Another `file` on the disk is `own.moved` (FR-19). Gone from the disk: with its path given to another it
 * is `onTaken` (FR-16); else, when the first read saw it and its file is gone or another's by now, `own.moved` again;
 * else it is written, unless `own.stillThere` says no: `own.moved`. Both have the root `mergeDiskEntries` gives, so the
 * caller goes on with the root that is written. `restored`: the ids of the entries written that the disk did not have;
 * `gone`: of those that stay in `kept` alone, the lost ones.
 */
export async function merge(
  { adapter, dir }: ProjectPlace,
  { manifest, disk }: MergedCopies,
  change: ManifestChange,
): Promise<ProjectResult<ManifestMerge>> {
  const { removedId, own } = change;
  const others = disk.schemas.filter((entry) => entry.id !== removedId);
  const copy = manifest.schemas.find((entry) => entry.id === own?.id);
  const theirs = others.find((entry) => entry.id === own?.id);
  const isRenamedOnDisk = copy !== undefined && theirs !== undefined && theirs.file !== copy.file;

  if (own?.moved && isRenamedOnDisk) {
    return own.moved(copy.file, theirs.file);
  }

  const merged = mergeDiskEntries(manifest, disk, removedId, own);
  const all = merged.schemas;
  const fromDisk = all.slice(0, others.length);
  const run: EntryMerge = {
    adapter,
    dir,
    disk,
    merged,
    fromDisk,
    missing: all.slice(others.length),
    isHeld: heldBySchema(others),
    written: [...fromDisk],
    kept: [...fromDisk],
    gone: [],
    claimed: new Set(),
    named: [...disk.schemas, ...manifest.schemas],
  };
  const mine = run.missing.find((entry) => entry.id === own?.id);

  return mine === undefined ? mergeMissing(run, mine) : settleOwnEntry(run, mine, change);
}

/** The own entry is one the disk does not have: what it is written as is settled before all the others. */
async function settleOwnEntry(
  run: EntryMerge,
  mine: ProjectSchemaEntry,
  { own, onTaken }: ManifestChange,
): Promise<ProjectResult<ManifestMerge>> {
  if (onTaken && isOwnPathTaken(run, mine, own)) {
    const file = await onTaken(run.disk);

    if (!file.ok) {
      return file;
    }

    return mergeMissing(run, { ...mine, file: file.value });
  }

  if (own?.moved) {
    // lost since the first read, and the file the operation wrote with it: no entry comes back without it (G-57)
    let isGone = false;

    if (own.seen) {
      const state = await missingEntry(run.adapter, run.dir, mine);

      isGone = state !== MANIFEST_ENTRY_STATE.back;
    }

    if (!isGone && own.stillThere) {
      const isThere = await own.stillThere();

      isGone = !isThere;
    }

    if (isGone) {
      return own.moved(mine.file);
    }
  }

  return mergeMissing(run, mine);
}

/** The entries the disk does not have, each judged by its own file; `mine`, the own one among them, is settled. */
async function mergeMissing(
  run: EntryMerge,
  mine: ProjectSchemaEntry | undefined,
): Promise<ProjectResult<ManifestMerge>> {
  if (mine !== undefined) {
    run.claimed.add(mine.file);
    run.named.push(mine);
  }

  for (const entry of run.missing) {
    if (mine !== undefined && entry.id === mine.id) {
      run.written.push(mine);
      run.kept.push(mine);
      continue;
    }

    const found = isPathTaken(run, entry.file)
      ? MANIFEST_ENTRY_STATE.foreign
      : await missingEntry(run.adapter, run.dir, entry);
    const state = countContractsPath(run, entry.file, found);

    settleEntry(run, entry, state);

    if (state === MANIFEST_ENTRY_STATE.foreign) {
      // when no name could be looked for on disk, it is one that is the entry's own by its id
      const query = { previous: entry.file, schemas: run.named, schemaId: entry.id };
      const free = await nextFreeFile(run, query);

      keepUnderName(run, entry, free.ok ? free.value : fileByOwnId(entry, run.named));
    }
  }

  return mergeAnswer(run);
}

// for a file that is not there yet, or a write that goes beyond it, the contracts path counts too
function isOwnPathTaken(
  run: EntryMerge,
  mine: ProjectSchemaEntry,
  own: ManifestChange['own'],
): boolean {
  return run.isHeld(mine.file) || (!own?.fileAlone && isContractsHeld(run, mine.file));
}

function isContractsHeld(run: EntryMerge, file: string): boolean {
  return run.isHeld(contractsFileOf(file));
}

/** The disk gives the path to a schema, or an entry already written has it. */
function isPathTaken(run: EntryMerge, file: string): boolean {
  return run.isHeld(file) || run.claimed.has(file);
}

// for a file that is not there yet, the contracts path counts too
function countContractsPath(
  run: EntryMerge,
  file: string,
  found: MissingEntryState,
): MissingEntryState {
  return found === MANIFEST_ENTRY_STATE.gone && isContractsHeld(run, file)
    ? MANIFEST_ENTRY_STATE.foreign
    : found;
}

/** `back` is written and kept; `gone` is kept alone; `foreign` is left to `keepUnderName`. */
function settleEntry(run: EntryMerge, entry: ProjectSchemaEntry, state: MissingEntryState): void {
  if (state === MANIFEST_ENTRY_STATE.back) {
    run.claimed.add(entry.file);
    run.written.push(entry);
  } else {
    run.gone.push(entry.id);
  }

  if (state !== MANIFEST_ENTRY_STATE.foreign) {
    run.kept.push(entry);
  }
}

/** An entry that stays in memory alone, so that it never shares a file with another. */
function keepUnderName(run: EntryMerge, entry: ProjectSchemaEntry, file: string): void {
  const moved = { ...entry, file };

  run.named.push(moved);
  run.kept.push(moved);
}

function mergeAnswer(run: EntryMerge): ProjectResult<ManifestMerge> {
  const { merged, fromDisk, written, kept, gone } = run;

  return ok({
    written: { ...merged, schemas: written },
    kept: { ...merged, schemas: kept },
    restored: written.slice(fromDisk.length).map((entry) => entry.id),
    gone,
  });
}

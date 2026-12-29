import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  ContractsBase,
  ContractsSaveResult,
  ContractsWriteOptions,
  MoveTrail,
  UnrecordedWritePlace,
} from '../../common/types/storage/contracts';
import type { ContractsSaveRun, ContractsSaving } from '../../common/types/storage/contracts-write';
import type { MovedFileRefusal } from '../../common/types/storage/manifest';
import type { Project } from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { CONTRACTS_OWNERSHIP } from '../../common/constants/storage/contracts-ownership';
import { placeOf, placeWithDiskEntries } from './contracts-place';
import { writeDoc, writeOverLying } from './contracts-save-steps';
import { stillHolds } from './contracts-sweep';
import { notWritten, writeContracts } from './contracts-write';

/**
 * Writes the contracts file of the schema, then `updatedAt` of the schema and of the project in `project.json`.
 * All under the project's write queue. The contracts path is checked first (`contracts_path_conflict`), then the
 * document (`schema_mismatch` when `doc.schemaId` is not `schemaId`): no read, no write. Only then `project.json` is
 * read, and the place is that of the file it names for the schema, checked against its other entries
 * (`placeWithDiskEntries`; the project in memory is not changed). A `project.json` that cannot be read is refused there
 * (`manifest_unreadable`, `written: false`, `aside: null`): no copy, no write; so is a schema whose file would not
 * be written by a save of it (`checkSchemaFile`). With base `ours` that names another file than this one, with base
 * `unsure`, on the repeat with base `ours` (FR-24) and for a schema whose file is not there, what lies here is read:
 * none or a file of this schema is written over, a file of another schema of the project is refused (`schema_mismatch`,
 * no copy), anything else is copied first. On the repeat that refusal holds for every base. Whatever the base, a file
 * of this schema that was read and holds contracts of an edge outside `options.known` is copied before it is written
 * over, and the answer says `dropped` next to `aside` (SSD-893); the text `seen` of the base is not parsed again. No
 * file but one of this schema that the window worked with (base `ours` or `unsure`) is replaced without a copy
 * (SSD-804). With `untouched` (FR-3) a file of this schema that differs
 * from `doc` is copied first, and one that says the same as `doc` is left as it is when `project.json` has the entry: nothing is
 * written. With `keep` any file of this schema is left so, without a copy; with no entry the answer is
 * `lost`, so that the schema brings its record back (G-53). A schema whose file is not there is not taken for saved: refused (`schema_not_found`, `schemaLost`), with or
 * without an entry or `project.json`, so that the schema is saved first. When its contracts lie at the path, they get
 * `doc` and `project.json` is left alone: success with `lost` and the project as it was (G-26). The repeat takes the copy
 * of the first run for the same bytes (G-44). With any other base (`absent`, `leftover`) whatever lies there is copied
 * next to the contracts file first (`aside` is the copy's path), the remnant that was read at the load too, and when the
 * copy fails nothing is written and the error is returned (3.2.5 item 3, С-21). A file of a newer version that appeared is
 * not copied over and not replaced: `newer_version` (С-09 outranks С-21). After a successful write the caller's
 * base is `ours`. When only the stamp in `project.json` fails, the result is a failure with `written: true` and
 * the `aside` that was made: the file and the copy lie on disk, the caller's base is `ours` and the copy is told.
 * A path given to another schema by then is the exception: the file is removed again (`stampSchema`). Another file
 * named for this schema by then, its entry lost since the first read together with the schema file, or the file just
 * written gone while the entry is, repeats the whole write, with the same `base` and `options` (FR-19, FR-22,
 * `writeContracts`); a second such answer is `io` on `project.json`.
 * When the file itself fails after the copy (`written: false`, `aside`), the caller passes that `aside` back as
 * `options.reuseAside` on the repeat: the copy is not made twice (see `ContractsWriteOptions`).
 */
export function saveContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  doc: ContractsFile,
  base: ContractsBase,
  options?: ContractsWriteOptions,
): Promise<ContractsSaveResult> {
  const saving: ContractsSaving = {
    adapter,
    project,
    schemaId,
    doc,
    base,
    options,
    ran: false,
    reuseAside: options?.reuseAside,
  };

  // a file that cannot be read counts as written here (a mark too many costs one write), not by "Start over"
  return writeContracts(saving, stillHolds, (onMoved, trail) =>
    runContractsSave(saving, onMoved, trail),
  );
}

async function runContractsSave(
  saving: ContractsSaving,
  onMoved: MovedFileRefusal,
  trail: MoveTrail,
): Promise<ContractsSaveResult> {
  const { adapter, project, schemaId, doc, base } = saving;
  const again = saving.ran;

  saving.ran = true;
  const inMemory = placeOf(adapter, project, schemaId);

  if (!inMemory.ok) {
    return notWritten(inMemory.error);
  }

  // another schema's document under this schema's path would replace its contracts
  if (doc.schemaId !== schemaId) {
    return notWritten({
      code: PROJECT_ERROR.schemaMismatch,
      path: inMemory.value.path,
      schemaId: doc.schemaId,
    });
  }

  const query = { adapter, project, schemaId, besideOwn: true };
  const place = await placeWithDiskEntries(query, inMemory.value);

  if (!place.ok) {
    return notWritten(place.error);
  }

  const doubted = isDoubted(base, place.value, again);
  const run: ContractsSaveRun = { place: place.value, onMoved, trail, doubted };

  return base.kind !== CONTRACTS_OWNERSHIP.ours || doubted
    ? writeOverLying(saving, run)
    : writeDoc(saving, run, { aside: null });
}

// what lies there is not taken for what this window knows: moved, refused before (G-39), a repeat (FR-24), or a
// schema whose file is gone
function isDoubted(base: ContractsBase, place: UnrecordedWritePlace, again: boolean): boolean {
  // the contracts were read from, or written to, another file than the one this write goes to
  const moved =
    base.kind === CONTRACTS_OWNERSHIP.ours && base.file !== undefined && base.file !== place.file;

  if (moved || again) {
    return true;
  }

  return place.unrecorded === true || base.kind === CONTRACTS_OWNERSHIP.unsure;
}

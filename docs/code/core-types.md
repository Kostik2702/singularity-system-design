# Contracts of the core types

The longer notes behind the types in `src/common/types`. The code keeps a short comment at each place; the full contract is here. The design of the contracts feature is in `docs/contracts/architecture.md`.

## `editor/editor-command.ts`: `DispatchOptions.gesture`

A `setEdgeWaypoints` that belongs to one handle drag carries `gesture`.

- The canvas makes up a fresh id when the pointer goes down on a handle and passes the same id with every `setEdgeWaypoints` until the pointer is released. The id is any string that the next drag never reuses: a counter or a nanoid.
- Commands with the same gesture id on the same edge share one history entry. One undo goes back to the waypoints from before the drag, one redo to where it ended.
- A new drag takes a new id and stays a separate entry, also on the same edge.
- Without `gesture` and without `arrowBend` every command is its own entry. Adding or deleting a bend point by a click is one command and needs neither.
- The entry is closed by a new gesture id, another edge, any other command, undo and `replaceSchema`.
- A pause inside the drag does not close it: `MERGE_WINDOW_MS` does not apply to gestures. `markSaved` does not close it either, so an autosave in the middle of a drag leaves it one entry.
- Other commands ignore `gesture`.

## `editor/history.ts`: `History.markLinkedWritten`

The disk of the part holds the reversal steps of `mark` although the part was not marked saved. This happens when the part changed during the write, or the write failed after the file was written. The linked positions of the part move to `mark`. The dirty positions do not move.

With `hasRecordFailed` only the record of the file failed. The part then stays dirty until `markSaved`, whatever an undo or a redo does.

## `editor/persistable-store.ts`: `linkedMark` and `markLinkedWritten`

`linkedMark` gives the reversal steps applied now. `markLinkedWritten` moves the linked positions of a part to such a mark.

The writer takes the mark before a write and gives it back, for the schema as for the contracts, when the file is on disk but the part cannot be marked saved: it changed during the write, or the write failed after the file was written. The store then still knows what the disk holds (`hasHalfSavedLink`).

`hasRecordFailed` is true when only the record of the written file failed: the part stays dirty until `markSaved`. Both members are absent when nothing is linked.

## `editor/persistence-writer.ts`: `Writer.start`

One cycle writes the schema when it is unsaved, then the contracts when they are. A failed part does not stop the other.

- With `hasUnsavedLink` (a reversal that is not saved yet) the contracts go first, and the schema only after they were written.
- Contracts refused for a foreign file that have no edits of their own do not hold the schema back, also beside a half of a reversal: the schema goes first.
- The loss of the schema is the exception. Contracts refused for it go after the schema, once a cycle. A schema refused for it takes the contracts of the cycle with it. A schema whose record came back takes its contracts along.
- `afterWrite` runs when the cycle has ended and its outcome is recorded, before the promise of `inFlight` resolves. It may start the next cycle.
- With `isContractsOnly` the cycle is the contracts alone, to lie beside a schema whose record another action brought back. No schema is written.

## `editor/persistence-writer.ts`: `WriterContext.demanded`

The revisions at the moment of `demand`. While both stand nothing is edited, whatever else holds a part unsaved, for example a refused record in `project.json`. It is dropped when an edit reaches the disk, or when a cycle passes with nothing left unsaved.

`isSheetKept` is what the last write of the schema that said anything about its file said. The contracts stay only beside a file that was kept. Contracts refused for a foreign file, or lagging ones, are written whatever that file did.

## `editor/persistence-writer.ts`: what a refused or outrun write leaves in `WriterContext`

A refused write marks a part only for what it saw on disk (`isForeignSheet`, `hasForeignContracts`) or for a lost schema, whether or not the revision moved meanwhile, and not for a replaced schema or contracts that are not loaded. A refusal after a write of its own file (`isSchemaWritten` for the sheet, `hasWrittenContracts` for the contracts) does not mark that part: it goes the way of such a write.

| Mark                                          | Set by                                                       | While it stands                                                                      | Dropped by                                                                                   |
| --------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `isSheetOwed` with `hasStaleSchema`           | a lost schema, a foreign file in place of the sheet          | the sheet is unsaved; a repeat without edits of it only adds what the disk lacks     | a write that passes (not one that kept the file while the sheet moved on), a replaced schema |
| `isContractsRefused` with `hasStaleContracts` | a foreign file in place of the contracts                     | they are unsaved; with no edits they go as unedited ones, stronger than `shouldKeep` | a write that passes, a replaced schema, a document that is not `ready`                       |
| `hasLaggingSchema`, `hasLaggingContracts`     | a write that passed, put the file and was outrun by a change | repeats of that part are ordinary writes: not add-only, not unedited, not kept       | a write of that part with no change during it, a replaced schema                             |

A lag says that the disk holds what the window has moved from, so adding only what is missing would leave an undone edit there under "saved". "Save schema" of a removed schema (`demand`) stays as it is, lag or not.

### `WriterContext.isSheetOnlyHere`, `isContractsOnlyHere` and `PartsWriter.windowOnlyPart`

`windowOnlyPart` is what a question names before the window is left or closed (SSD-1225), and what the `unsaved` bar and the dialog after a screen has gone name (SSD-1228): `'schema'`, `'contracts'`, `'contracts_with_sheet_edit'` or null (`WindowOnlyPart`). It reads the store and these two marks; no write depends on them, and nothing is asked of the disk.

| Mark                  | Set by                                                                                                                                                                                                                        | Dropped by                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `isSheetOnlyHere`     | what owes the sheet (`isSheetOwed`), `demand`, a passed write of the contracts with `isSchemaLost` unless with `shouldKeep`, a write of the sheet refused with `isSchemaLost` and neither `isSchemaWritten` nor `isSheetKept` | a write of the sheet that passes, or is refused with `isSchemaWritten` or `isSheetKept` (with `hasSchemaMoved` too); a replaced schema |
| `isContractsOnlyHere` | a foreign file in place of the contracts, `holdContracts`, `markContractsUnsaved`                                                                                                                                             | a write of the contracts that passes or is refused with `hasWrittenContracts`; a replaced schema, a document that is not `ready`       |

The answer is null:

- with half of a reversal on disk (`hasHalfSavedLink`);
- for a part that is not unsaved, and after a lag alone;
- for the contracts, when the document is not `ready` or holds no contract.

The sheet outweighs the contracts. An edit does not make the answer null: when only the contracts are here and the sheet has an edit of its own (`hasUnsavedSchemaEdit`: its revision differs from the saved one; the unrecorded mark of the writer is no edit), the answer is `'contracts_with_sheet_edit'`. A lag does not set a mark: the disk holds a write of this window until something foreign or a loss is seen there.

## `editor/persistence.ts`

### `PersistenceOptions.saveSchema` and `saveContracts`

Each writes one part. Neither is called concurrently with the other or with itself. In a cycle the schema goes first, except with `hasUnsavedLink`: then the contracts go first, and the schema only after they were written.

`shouldWriteOnlyMissing` (passed only when true): nothing is edited, so write only what of the schema the disk lacks. `isSheetKept: true` on the answer or on the error says that the schema file was left as it lay.

Either call may reject with `isSchemaWritten: true` / `hasWrittenContracts: true` on the error: the file is on disk, only the stamp of `project.json` failed. With `isSchemaWritten` there may be `hasSchemaMoved: true`: `project.json` names another file for the schema than the one written.

A refusal by something foreign or newer on disk is told as `isForeignSheet: true` (the place of the sheet; either call) or `hasForeignContracts: true` (the place of the contracts; `saveContracts`). Both come from `ProjectError.foreignAt`.

A schema that is gone from the project, or one whose file is not there, is told as `isSchemaLost: true`, on the error of either call or on the value that `saveContracts` resolves with. A schema whose record the write brought back, or whose file it put where there was none, is told as `hasSchemaReturned: true` on the value of `saveSchema`: the contracts follow. `Writer.start` describes the order of a cycle after these signs.

`isUntouched` (passed only when true): the contracts have no edits of their own and are written because the schema came back.

`shouldKeep` (passed only when true, without `isUntouched`): nothing at all is edited and the schema file was left as it lay, so a contracts file of this schema stays as it is even when it says otherwise.

### `PersistenceOptions.isGone`

Every `save()` asks it: was the schema removed from the project outside? The screen offers to save it then. True with nothing edited: the schema is saved all the same. Until an edit, that save, its repeats included, only adds what the disk lacks: the schema file, the loaded contracts and the record in `project.json`.

### `Persistence.bringContracts`

Another action wrote `project.json` and brought the record of the schema back. The loaded contracts go beside it at once, by a cycle of their own that writes no schema. Neither autosave off nor `hold` stops it.

Unsaved edits of the contracts wait for their save and stay unsaved until it, also after an undo.

False means that the contracts are still not written, or that the schema waits for a write. It never rejects.

### `Persistence.close`

The final flush of a session that goes away.

1. It drops the store subscription and the timer at once, so no write starts from them any more.
2. With autosave on it waits for the running write and writes again while the schema is unsaved, until the schema is clean or a write fails. With autosave off it only waits for a running write.
3. It drops the listeners. They hear the whole run.

It never rejects: a failed write is in the result and stays in `status` / `lastError`. It is idempotent.

## `editor/store.ts`: `EditorState`

### `settleContractsLoad`

Moves `loading` to `ready`. The records of the edges that the session has never had are dropped, and the index of the schema is reconciled with the document. Both happen outside the history and do not make anything unsaved.

`absent` while the index promises contracts moves to `blocked` with `missing`; `path` of the result is the contracts file path that the session passes in.

A token that is not the current one, or a phase other than `loading`, is a late result and changes nothing.

### `releaseContracts`

Moves `ready` to `unloaded` when no history step touches the contracts and the part is saved. The index is reconciled once more. False means that the document is held. In the phases without a document there is nothing to hold, so the answer is true.

Call it only after `persistence.hasSettledContracts()`: the store does not see a write that has not finished, so true is possible while the disk still holds a state that was undone since.

### `markLinkedWritten`

The disk of the part holds the reversal steps of `mark` while the part is not marked saved: the part changed during the write, or only the stamp of `project.json` failed after the file was written. `hasUnsavedLink` and `hasHalfSavedLink` move to what the disk holds. The dirty flags do not move.

With `hasRecordFailed` (the file is on disk, only its record failed) the `unrecorded` flag holds the part dirty until `markSaved`, whatever an undo does to the position.

### `replaceSchema`

Replaces the schema and resets the history, the selection and the dirty flags. The contracts document goes with the old schema: the phase becomes `unloaded` and a late result of a load is skipped.

The caller must pass a schema that was just read from disk, so the disk is considered equal to it. Persistence relies on that: when `schemaEpoch` grows it forgets that the disk is stale and does not write the loaded schema back over the disk, even when the very same object is passed again.

## `storage/adapter.ts`: `StorageAdapter`

Every operation is asynchronous except `join`, which is pure string work. Paths are strings built with `join` and use `/` as the separator. Failures are `StorageError`s.

`removeEmptyDir` checks and removes in one step, so another writer cannot put a file in between. `remove` would take such a file with the subtree. A directory with any entry fails and nothing is removed.

`fileId` is optional. It is the id that the file system gives the file at `path`: two paths with one id are one file, whatever their spelling (APFS folds names that the string key of `pathKey` keeps apart). It is null when the file is missing, the platform has no such id or the check failed, and it never throws. Null means "unknown", never "another file": the caller falls back to comparing the paths as strings. An adapter whose paths compare exactly as strings, like the memory one, leaves it out.

`fileMark` is optional. The same mark of `path` at two moments means the file was not written between them; the mark is opaque and only compared for equality. It is null for a folder or a missing file, when the check failed or the platform gives no modification time, and it never throws. Null means "unknown", never "changed": the caller reads the file then. The Tauri adapter builds it from the modification time in milliseconds, the size and, on Unix, the device and the inode; without those (Windows), a write of the same size within the same millisecond is not told apart. The memory adapter gives every write a new mark.

## `storage/errors.ts`: `StorageErrorCode`

This table binds every `StorageAdapter` implementation. `describeStorageContract` checks it.

| situation                                                                     | code              |
| ----------------------------------------------------------------------------- | ----------------- |
| `readText` / `readBytes` / `list` / `remove` / `removeEmptyDir`, missing path | `not_found`       |
| `writeText` / `writeBytes`: parent directory is missing                       | `not_found`       |
| `writeText` / `writeBytes`: parent (or an ancestor) is a file                 | `not_a_directory` |
| `list` / `removeEmptyDir` on a file                                           | `not_a_directory` |
| `removeEmptyDir` on a path below a file                                       | `not_found`       |
| `removeEmptyDir` on a directory with anything inside                          | `not_empty`       |
| `mkdir`: an ancestor is a file                                                | `not_a_directory` |
| `mkdir`: the path itself is a file                                            | `already_exists`  |
| `readText` / `readBytes` on a directory                                       | `io`              |
| `writeText` / `writeBytes` onto a directory                                   | `io`              |
| any failed write (disk error, injected failure)                               | `io`              |

These are not errors: `mkdir` on an existing directory (no-op), `remove` of a non-empty directory (it removes the whole subtree), and `exists` on anything (it never throws for a missing path, including a path below a file).

## `storage/projects/project.ts`

### `ProjectErrorCode` and `ContractsErrorCode`

| code               | situation                                                                 |
| ------------------ | ------------------------------------------------------------------------- |
| `not_found`        | a folder or file that the operation needs is missing (`path` says which)  |
| `corrupt`          | the file is not valid JSON or does not match the format (`formatErrors`)  |
| `newer_version`    | the file has a `formatVersion` newer than this build supports             |
| `io`               | any other storage failure (`storageCode` is the code of the adapter)      |
| `invalid_name`     | the name is empty after trimming                                          |
| `schema_not_found` | no schema with this id in the project (`schemaId`)                        |
| `unsafe_path`      | the manifest names a schema file outside `schemas/` (`..`, absolute, `.`) |

The writers add `manifest_unreadable`: `project.json` is there but cannot be read (`reason`: `corrupt`, `newer_version` or `io`; `path` is the file) and is left as it is. A missing `project.json` is not this error: the write creates it.

The writers, and a failed `loadSchema`, give `project_mismatch`: the `project.json` in the folder has another `id`, so another project lies there (`path` is that file). Nothing in the folder is written, created or removed. Only what an operation wrote before that file appeared stays.

The contracts functions (`src/storage/projects/contracts/contracts.ts`) add two codes. `ContractsErrorCode` keeps them apart from `ProjectErrorCode`.

- `contracts_path_conflict`: the path of the contracts file of the schema is the file of a schema of `project.json` (`path`, `ownerName`; `ownerFile` too for a shared contracts file). No file of the schema is left changed. "Start over" gives this code without `ownerName` when the file it was told about is another one by now.
- `schema_mismatch`, with nothing written. Either `doc.schemaId` is not the schema that the call is for (`path` is the contracts file, `schemaId` the id in the document), or the schema file holds another schema (`path` is that file, `schemaId` the id there), or the contracts file that the write moved to is that of another schema (`path`, `schemaId` its owner).

`saveSchema` and `renameSchema` give `schema_mismatch` too, for the schema file. `saveSchema`, the contracts writes and "Start over" give it also when a contracts file lies in place of the schema file: `path` is the schema file, `schemaId` that of the contracts file, and `holds` is `{ name: '', isListed: false }`, by which the text of the error tells it from another schema.

### `ProjectError.foreignAt`

The call saw, where the file of a part goes, something foreign or newer. It is set only where that was seen on disk or in the `project.json` read for the call.

- `schema`: the sheet of another schema, a contracts file there, or a sheet of this schema in a newer format. Set by `saveSchema` and by the writes of the contracts, also when the error told is `manifest_unreadable` and names `project.json`.
- `contracts`: contracts of another schema of the project, contracts of a newer format, or a path that `project.json` gives to another schema (`contracts_path_conflict`).

Not set for `io`, `project_mismatch`, a `manifest_unreadable` that found nothing foreign, or a document of another schema given to `saveContracts`.

### `ProjectError.isSchemaLost`

The failed call was for a schema that the `project.json` read for it has no entry of, and whose file is not its own: it is gone, it is of another schema, or it does not say whose it is. The sign is also set for a schema whose file alone is not there, with or without an entry or `project.json`.

- `saveSchema` sets it with any code of such a run. For the missing file alone it sets it only once this save has put a file there.
- The writes of the contracts set it only with a refusal that the loss leads to (`schema_not_found`, `contracts_path_conflict`, `schema_mismatch` of the schema file), not with `io`, `newer_version` or a failed write.

### `SaveSchemaOptions.shouldWriteOnlyMissing`

The save of an unedited schema that the window holds as removed. Only what the disk lacks is written.

- Its own file and its entry are there: nothing is written, and the value is the `project` given.
- Its own file without an entry: only the entry is written, the schema is in `restored`, and a refusal carries no `isSchemaWritten`.
- Both answers, passed or failed, carry `isSheetKept`: the file stays as it lay.
- A file that does not say whose it is is not its own: the schema is saved as without `shouldWriteOnlyMissing`.

### `SaveSchemaOptions.known` and `KnownSheet` (`storage/projects/schema/sheet.ts`)

What the window knows of the sheet file: `confirmed`, the text last read or written; `attempted`, the text of the last
refused write; `aside`, a copy made by a save that did not lay the sheet. `loadSchema` and `createSchema` give the
first one as `sheet`, every `saveSchema` with `known` answers with the next one in `sheet.known`, on a refusal too.
`sheet.copy` (`SheetCopy`: `path`, `hasRepeatedKey`) is a copy to name now. A session keeps the knowledge in its own
closure (`SheetMemory`) and takes it when the write reaches its turn in the project queue.

## `storage/projects/contracts/contracts.ts`

### `ContractsBase`

What the window knows of the contracts file. It decides whether a write reads the file first and whether it copies it. Each kind may carry `attempted`: the document of the last write that got no confirmation, which the file may hold.

- `ours`: the window read or wrote the file. `file` is its path relative to the project folder (a write to another path reads first), `mark` its `fileMark` then (null: unknown, or the file read at the entry wrote a key twice; every write reads), `doc` the last confirmed content as the store holds it, `hasDropped` that the file held contracts of edges the session never had when it was last read.
- `absent`: no file was read. It is also the base after the document is released.
- `leftover`: the file of a schema that is not in the project was read; `ownerId` is its schema.

`isUntouched` and `shouldKeep` are not part of the base: `ContractsToSave` carries them for one call.

### `ContractsWriteFailure`

A write of the contracts that did not finish.

- `isWritten`: the contracts file itself already lies on disk and only the stamp in `project.json` failed.
- `base`: what the window knows from now on, on a success too; absent when the call learnt nothing.
- `aside`: the path of the copy made before the failure, null when none was made.
- `hasDropped`: the copied file held contracts of edges that are not in `known`.
- `hasRepeatedKey`: the copied file was this schema's and one of its objects wrote a key twice: only the last entry was
  read. A success of `saveContracts` says `aside`, `hasDropped`, `other`, `isChanged` and `hasRepeatedKey` too.
- `other`: the copied file was not this schema's: the schema of the project it belongs to and the name to give it back, or `unknown`.
- `isChanged`: the copied file was this schema's, changed outside the app since the window read or wrote it.
- `isRepeated`: the call was run once more (`writeContracts`) and failed, so another writer had a hand in the files while it ran.

### `ContractsWriteOptions`

- `reuseAside`: the copy that an earlier write of the contracts made before it failed (`isWritten: false`, `aside`). It is kept instead of making another copy of the same file when it is a copy of the contracts file of this schema (in its folder, named `<stem>.<stamp>[-n].bak.json`, case aside) and its bytes are the bytes of the file that lies there now. A file that changed since, and any other path, gets a copy of its own.
- `known`: the ids of the edges that the session has had. Contracts of another edge in a file that was read are copied before they are written over.

## `storage/settings.ts`: `SettingsLoadNote`

What this build could not use from the settings file. It is kept outside the `Settings` object, per adapter and path, so that it survives every `{ ...settings, ...patch }` copy the callers make and never shows up as a key. A `Symbol`-keyed field does not work here: it copies fine, but test matchers compare own symbols, so the plain settings object would differ from the defaults.

The latest `loadSettings` of a path replaces the note. `owned` holds the keys that the user has taken over; a key never goes back once owned.

## `canvas/edge/edge-label-sizes.ts`: `EdgeLabelHeights`

The measured heights of the names of the edges of one sheet, by edge id. The names of the edges of a pair are put apart by how high each is, and a name of several lines is higher than a name of one line.

The name measures itself (`EdgeLabel`) and the edge reports it here. Only the edges that share their two nodes with others read it, so an edge alone does not subscribe to anything.

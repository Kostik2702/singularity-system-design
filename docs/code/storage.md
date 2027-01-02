# Storage

How `src/storage` writes, reads and removes files. The layout of the files, the format of the contracts file and the
cases of failure are designed in [contracts/architecture.md](../contracts/architecture.md). This file holds the rules
the code relies on and that document does not spell out. Most of them protect data of the user: the order of writes,
whose a file is, and what may never be replaced or removed.

## Paths and adapters

### `joinPath`

A pure path join shared by the implementations of `StorageAdapter`.

- Empty parts are skipped, runs of `/` collapse to one, a trailing `/` is dropped.
- Only the leading slashes of the first non-empty part are kept. One `/` makes the result absolute. Exactly two
  (`//server/share`, a Windows network path with its backslashes already turned into `/`) are kept as two. Three or
  more are a plain POSIX absolute path and give one. A bare `//` is the root `/`.
- Leading slashes of later parts mean nothing. `.` and `..` are not interpreted.
- No parts, or only empty ones, give `''`.

### Order of the changes of one path: `pathKey`, `orderedByKey`, `queueChange`, `afterChanges`

`orderedByKey` runs the tasks of one key one after another, in the order of the calls, whatever the time each takes: a
long write that is still being encoded must not land after a short one begun later. The first task of an idle key
starts at once, in the same turn. A failed task does not stop the next one.

The key is the normalised path (`pathKey` in `adapters/encode-sliced.ts`: the segments between the slashes, so
`//a//b/` and `/a/b` are one key). It is only ever too coarse (two paths with one key wait for each other), never too
fine for the spellings of one path. The memory adapter and the Tauri adapter use the same key.

Read guarantee (`readText`, `readBytes`, `exists`, `list`, `fileId`, `fileMark`): a read called after a change of the same path was
called sees that change, whether or not the caller awaited the change. A read with no change pending may lag by a
microtask, so it is no proof that nothing was called before it. In the memory adapter `afterChanges` awaits nothing
when no change is pending; the read still takes its own microtasks.

A change copies the buffer of the caller at once: the caller may reuse it while the checks before the write, or an
earlier change of the path, are awaited.

In the Tauri adapter one change does not join the chain: it waits for the changes called before it, and its command is
where it races with other writers of the folder. The race tests do their own `remove` / `writeText` of the path from
inside it.

### `encodeTextSliced`, `SLICED_ABOVE_CHARS`

`new TextEncoder().encode(text)`, byte for byte, with the main thread given back between pieces once a slice has run
`sliceMs`. A piece never ends inside a surrogate pair; a lone surrogate encodes to U+FFFD wherever it falls, so the
pieces join to what one call gives.

A text of `SLICED_ABOVE_CHARS` or fewer characters is encoded in one call: about 4 ms on Chromium, a few times that on
WebKit, and nothing to give back in between. A 12 MB contracts file encoded at once took one task of about 50 ms. A
piece of `CHUNK_CHARS` is about 1 ms on Chromium, so the overshoot of a slice stays within a few ms.

### `commitChange` and the snapshot of the memory storage

`commitChange` runs `mutate` and, with a snapshot, writes the snapshot. A snapshot that is not written (over the limit,
or `setItem` threw) takes the change back and rejects with `io`, as a failed write to disk does: the caller never sees
a success the next page load would not show. The old snapshot stays as it is. Without a snapshot it is just `mutate`.

A snapshot estimated above `SNAPSHOT_MAX_CHARS` is not even encoded. No browser keeps more than this in
`sessionStorage` (Chrome and Safari about 5 M characters), so `setItem` would only throw after the whole storage had
been encoded: with a 14 MB file that was a 1.6 s task on every write.

### Tauri commands: `atomicWrite`, `removeEntry`, `removeEmptyEntry`

`atomicWrite` is our own Rust command, not the write of the fs plugin. It writes a hidden temporary file next to the
target, flushes it to the disk, renames it over the target and flushes the folder, so a power loss leaves the old file
or the new one (the write of the plugin never flushes). It checks the path against the fs scope itself and removes its
temporary file on any error. The bytes travel as the raw request body and the path as a header, like `write_file` of
the plugin.

`removeEntry` is our own command too: the window has no `fs:allow-remove`, because a deny entry of that permission can
only name a path, and the folder dialog puts any folder (and everything below it) into the scope, `~/Documents` after
an export included. The command refuses a root of the scope and whatever holds one (the projects folder, the settings
folder, a folder chosen in the dialog and their ancestors, in every spelling and through links). It removes the rest: a
file, a folder with everything in it, a link as a link.

`removeEmptyEntry` is the same command with `emptyOnly`: it takes the folder with one `rmdir` that the system refuses
for a folder with anything in it, so nothing that appears after the checks of the adapter can be lost.

### `nearestAncestorKind`

The window may probe only the default projects folder and the settings folder with their parents (`$DOCUMENT`,
`$CONFIG`); the fs plugin rejects `exists`/`stat` for anything above them, the home folder included. On an account
without `~/Documents` or `~/.config` the climb reaches that edge. The climb only diagnoses (a file in the way), so it
stops there instead of failing: the folder creation that follows is the real test.

## Operations on a project

### Write queue: `enqueueWrite`, `trackProjectWrite`, `writesInProgress`

One chain of writes per project folder, per adapter. Every write of a project goes through it, in the order the calls
were made, so two writers of the same project (the session of the editor that is closing and the one that is opening)
can never interleave. Reads of the project wait for the tail of the chain. Writes of other projects, and other
adapters, have chains of their own and never wait for this one.

`trackProjectWrite` is for a caller that queues its writes itself and so reaches the storage a moment after it decided
to write. Without it, a read called in that moment would not see the write at all. `write` must settle only after the
calls it makes have; a rejection is not reported here.

`writesInProgress` settles when every write that is queued or tracked at the moment of the call is done. Writes that
come later are not waited for, so a reader is never starved by a steady stream of saves. It never rejects. A read takes
it before its first `await`.

### `openProject`

Reads `<dir>/project.json`, then clears leftover temporary files from `<dir>` and `<dir>/schemas`. No contracts file is
touched: one of a schema that is not in `project.json` may be of another branch of the project.

The read waits for every write of this project that is queued, or told of by `trackProjectWrite` (the whole final save
of a screen that has closed), when the call is made, so it never returns what such a write is about to replace. It does
not wait for a write that comes later. The cleanup of the temporary files goes through the write queue of the project:
it waits for the writes queued by then, also for those that came after the call, and never runs together with one.

Accepted risk: a write that does not use this queue (an export into the project folder) or comes from another computer
(a shared or synchronised folder) may lose its temporary file and then fails with an error. Other projects are not
waited for.

### `removeLeftoverTempFiles`

Deletes the temporary files an interrupted write left (only names of our own template, only files). Best effort:
nothing here can fail the caller. The temporary file of a running write looks like a leftover, so the caller runs this
in the write queue of the project. A write outside the queue (an export) or of another process or computer in progress
right now loses its temporary file and fails with an error (no silent loss); accepted for now.

### `loadSchema`

Reads and checks a schema file. It waits for every write of this project that was started before the call, so a session
that opens right after another one closed sees what the closing one wrote. A write started later is not waited for.
Other projects are not waited for. A success also gives `sheet` (`KnownSheet`): the text read, which the next save of
this session takes as known; of a text with a key written twice, what was read from it is known instead.

### `listProjects`

One entry per folder of `root` that has a `project.json`; files and folders without one are skipped. A project that
cannot be read is an entry with `error`, the rest are unaffected. A missing `root` is the first-run state and gives
`[]`; any other failure to list `root` is an error. Projects are ordered by `manifest.updatedAt`, newest first (equal
or unparsable dates by folder name); entries with an `error` come last, by folder name.

### `createProject`

`project.json` is written last: until it exists the folder is not a project and `listProjects` skips it.

Only a folder this call brought into being may be removed on failure, so it asks before `mkdir`. When the refusal is a
`project.json` that was found there (`project_mismatch`, `manifest_unreadable`), the folder is another writer's and
nothing of it is removed.

The cleanup removes `schemas/`, then the folder, each only if empty (`removeEmptyDir` is atomic and refuses with
`not_empty`), never with the recursive `remove`: a `project.json` or a file that another process wrote in the meantime
keeps the folder. `schemas/` may be missing (a failed `mkdir`). Errors are swallowed, so the error of the caller stays
the one returned.

### `createSchema`

Adds an empty schema at the end of the list. The schema file is written first and `project.json` second, so a failure
in between leaves an unreferenced file, never a dangling entry. A `project.json` that cannot be read is refused before
the first write (`manifest_unreadable`): nothing is created, not even `schemas/`. A missing `project.json` means the
folder was deleted or renamed, and `mkdir` would bring a ghost project back.

The name of the file is none that the project in memory or the one on disk gives to a schema, whether that file is
there or not. A new schema also takes no name whose contracts file is held by another schema or lies on disk. When
`project.json` has given the name away by the time of its own write, the file moves to the next free name. A success
gives `sheet` too: the text written.

### `deleteSchema`

Drops the schema from `project.json`, then deletes its file and its contracts file. `project.json` goes first: a file
left behind (the removals are best effort and independent) is harmless, an entry without a file is not. A file left
behind stays in the folder for good.

Whose the two files are is said by the ids inside them, not by the name: a file of a schema that stays is not removed,
nor are contracts or a sheet of another schema under either name, that schema in the project or not, nor a file that
cannot be read (`removeFilesOfDeleted`). When `project.json` has lost the entry already, or the file is named by the id
of the schema (`isNamedByOwnId`), only a file that says it is of this schema goes. When another writer deleted the schema
first, what lies under its names by now may be all there is of another schema.

`onKept` is called at most once, for a sheet of another schema that was left (`KeptFile`); the one under the name of the
schema file goes first. A schema of `project.json`, under the name of the schema file, comes with `file`, the name to give
back. A schema that is not in `project.json` (one held in memory only, of `gone`, too) comes under either name without
`file`, and `owner` is the `name` the file itself gives, `''` without one. A sheet of a schema of the project under the
contracts name, and contracts that stay, are not told of.

All that the deletion does in its place in the write queue is a chunk of its own (`deleteInPlace` in
`contracts/sweep/deletion.ts`), loaded by `import()` inside that place. When it does not load, the deletion is refused
(`io`), nothing is read or written, and the next one tries again.

### `renameSchema`

Changes the name in the schema file and in `project.json`; the file name stays. The write order is that of
`createSchema`.

- The file is the one `project.json` names now. A schema whose entry is gone from it is renamed, and its entry comes
  back, only when its file is still its own and no other schema holds the path (`schema_not_found` otherwise). That
  file is read once more, after the lost schemas were read, and judged by that read alone.
- A file that holds another schema is not written (`schema_mismatch`), after the errors of the file itself and of
  `project.json`.
- A contracts file in place of the schema file is not written either: it is an error of the file itself, `corrupt` with
  `holds`, or `newer_version` for contracts of a newer format.
- A `project.json` that cannot be read is refused before the first write (`manifest_unreadable`). A missing one is not
  refused: the write brings it back.
- When the `project.json` write fails (the file may also break after that check), the schema file is put back to the
  exact bytes it had before (best effort) and the `project.json` error is returned, so the two names still agree. If
  the rollback fails too, the original error is still the one returned. The bytes go back only into a file that holds
  the id of this schema at that moment, in a format this build writes: one of another schema, of a newer format, one
  that does not say, cannot be read or is gone stays as it is.
- When the path is given to another schema between the two reads of `project.json`, the file is removed if it still is
  of this schema and left alone otherwise.
- When the second read names another file for this schema than the one written, or has lost the entry the first read
  had together with its file, the rename is repeated from the start, after the same rollback.

### `saveSchema`

Writes the schema into its file, then sets `updatedAt` (of the project and of the entry) and the name of the schema in
`project.json`. The schema must already be in the project.

- If the `project.json` write fails, the error is returned and nothing is rolled back: the schema file already holds
  the new data (the data of the user wins), while `project.json` keeps the previous name and `updatedAt`. The schema
  file is the source of truth for the name; the next successful save brings `project.json` back in line.
- A `project.json` that cannot be read (`corrupt`, `io`) is that case: it is not overwritten, the schema file is
  written and the error is `manifest_unreadable`.
- A `project.json` of a newer format (`newer_version`) means a project of a newer app: it is refused before the schema
  file and nothing is written. Nor is anything written into a folder that holds another project.
- Every error that comes after this save wrote a file of the schema, in the first run or in the repeat, carries
  `isSchemaWritten`: the disk may hold what was given. It is absent when nothing was written. Which path is named by the
  end does not matter for it: a mark too many costs one more write, while a mark too few leaves an undone edit on the
  disk under "saved". When `project.json` names another file than the one written, or has lost the entry with that
  file, the error carries `hasSchemaMoved` too: what was written is not in the file the project will open.
- The file is the one `project.json` names now. A schema whose entry is gone from it (deleted in another window) is
  saved all the same, under its id and name, and its entry comes back: into its previous file while that is free, else
  under the next free name (`freeFileFor`). So is a schema whose path is given to another between the two reads of
  `project.json`; the file written there is then removed if it still is of this schema.
- When the second read names another file for this schema than the one written, or has lost the entry the first read
  had together with its file, the save is repeated from the start: into that file, or as for a schema gone from
  `project.json`.
- A save of a schema whose entry is gone from `project.json` and whose file is not its own says so, passed or failed:
  `isLost` of the result, `isSchemaLost` of the error. So does one whose path was given to another between the two reads.
  Each run of a repeated save answers for itself.
- A save that put the schema file where there was none answers as when the entry comes back, so that the contracts
  follow, also when `project.json` had the entry all along or is not there: the schema is in `restored`, a failure
  after the file carries `isSchemaLost`. `isLost` of a passed save stays what it was.
- The file is read once before it is written. Under an entry that is there, or without `project.json`: a file that
  holds another schema is refused (`schema_mismatch`; `manifest_unreadable` without `isSchemaWritten` when
  `project.json` cannot be read), one of this schema in a newer format is `newer_version`, a read failure is `io`. None
  of these writes anything. A file that is not there or does not say whose it is gets written.
- A contracts file lying there is refused the same way, whoever its owner is, this schema included: no `id`, and a
  `schemaId` that is a non-empty string without U+FFFD. The error has `schemaId` of that file and
  `holds: { name: '', isListed: false }`. A contracts file whose `schemaId` cannot be read is one that does not say
  whose it is. Looking for a free name does not refuse such a file: a taken name is only skipped.
- A refusal by what lies on disk names the part it lies in place of (`ProjectError.foreignAt`), also behind
  `manifest_unreadable`. The window keeps that part unsaved until a write of it passes, also after an undo.
- With `options.known` (SSD-1212) the sheet that is there is compared before it is written over, in every place the
  sheet goes to (`writeSheet`). Known are the text being written, `known.confirmed` and `known.attempted`, as strings
  or by what is read from them (`judgeSheet`; the name the window writes is no difference). Any other content is first
  copied byte for byte, also one that does not parse or does not say whose it is; a text with a key written twice is
  never known by its parsed form. After the copy the file is read once more, and what came meanwhile is judged too,
  with no third round. A copy that fails, or a sheet that cannot be read, leaves the file as it is. The code of the copy
  is loaded by `import()` (`sheet-aside.ts`).
- The answer then carries `sheet` (`SheetOutcome`), passed or failed: `known` for the next save, and `copy` to name
  once the sheet has landed. Of a refused save the copy waits in `known.aside`, and a repeat reuses it while it holds
  the same bytes. Without `known` the sheet is written as it is.

The write of the entry alone takes no `moved`: its repeat would remove the file of the first run, which this save did
not write.

## `project.json`

### `writeChangedManifest`

Writes `project.json` from the copy of the caller with its change made and the file as it lies on disk (`merge`): no
write leaves two entries with one file.

- A `project.json` that cannot be read or parsed is not overwritten (`manifest_unreadable`, nothing written), nor is
  that of another project (`project_mismatch`).
- The root comes from that same read (`mergeDiskEntries`). A missing file is written from the copy of the caller alone,
  root included: the one the caller opened or last wrote.
- The project returned holds what was written and the entries that stay in memory only. `restored` names the schemas
  whose entries came back with this write, all of them when there was no file. `gone` names the lost ones, also beside
  a failed write of the file.
- Between the re-read and the write another writer can still get in. That window is not closed here.

### `mergeDiskEntries`, `merge`

`mergeDiskEntries` joins the entries of the copy of the caller and of the disk into one list. The order and the content
are those of the disk; the fields `own` names are taken from the copy for that entry. After them come the entries the
disk does not have, in the order of the copy. `removedId` is the entry the caller deletes, so it is not brought back.
Every other key of the root is that of the disk, unknown ones included: the operation owns `updatedAt` alone. The root
of a `disk` with another `id` is not taken: it is another project. Without a file on disk the copy itself is returned.

`merge` gives `written` (what goes to `project.json`) and `kept` (the manifest the caller goes on with). Each entry the
disk does not have is judged by its own file (`missingEntry`), and one whose path the disk gives to another schema is
not written. An entry that is not written stays in `kept`; when its file is another's, under a free name, so it never
shares a file with another entry.

The own entry is settled before all the others:

- another `file` on the disk is `own.moved`;
- gone from the disk with its path given to another, it is `onTaken`;
- else, when the first read saw it and its file is gone or another's by now, `own.moved` again: no entry comes back
  without the file the operation wrote;
- else it is written, unless `own.stillThere` says no: `own.moved`.

Both have the root `mergeDiskEntries` gives. `restored` holds the ids of the entries written that the disk did not
have, `gone` the lost ones of those that stay in `kept` alone.

### `missingEntry`, `lostSchemas`

`missingEntry` says what the file of an entry that is gone from `project.json` tells about it: `back` (it is written
again: its own id inside, or none can be told, or the file cannot be read), `gone` (there is no file), `foreign`
(another's: a sheet with another `id`, or the contracts of another schema, that schema in the project or not). Contracts
of another schema are told as the save of a schema tells them: no `id`, and a `schemaId` that is readable and not the id
of the entry. Nothing outside `schemas/` is read. A name given by the id (`isNamedByOwnId`) proves nothing: such an
entry comes back only with its own file.

`lostSchemas` gives the ids of the entries that are lost by the `project.json` as it lies now. It is for a refusal: a
write that passes is told by `merge`.

### `readManifestOnDisk`, `parseManifest`, `leaveOwners`

`readManifestOnDisk` reads `project.json` for a write that is about to replace it: the parsed file; `null` when there
is none (a new project, or one whose `project.json` was deleted: the write brings it back); or `manifest_unreadable`
(`reason`: `corrupt`, `newer_version` or `io`) when the file is there and cannot be read or parsed. Such a file is
never written over: it may hold what this copy does not, and the user can still repair it. A file with another project
`id`, compared as written, is `project_mismatch`: another project lies in the folder by now, and nothing in it is to be
written, created or removed.

`parseManifest` is the one rule for the read that opens a project and the read before a write of it. The `id` is
compared first, so no schema file of another project is read. Entries with one file are the one damage a `project.json`
is read with: `leaveOwners` keeps the entry whose id lies in that file. When that cannot be told for some file (none
there, no id, that of another schema), the answer is `damaged`; a file that cannot be read is its own error. Every file
is asked anew, and none outside `schemas/` is read.

### `repeatIfMoved`, `onSchemaFile`

Runs an operation on a schema once more from the start when `project.json` names another file for the schema than the
one written, or has lost, with that file, the entry the first read of the run had, or when what was written is gone
before a lost entry comes back. A second such answer is `io` on `project.json`. The file left behind is removed only
after the repeated run succeeds, if it still is of this schema and is not the new one in another case.

## File names and owners

### `pathKey` (in `contracts/sweep/names.ts`)

The key two paths are compared by. One pass of the fold APFS applies to a name is Unicode NFC, then case. It is wider
than `toLowerCase`: `ß` is `ss` (`toUpperCase` gives `SS`) and `ſ` is `s`. The final NFC puts the result back into one
form, because the fold can leave letter and accent apart (`ΐ` U+0390 and `Ϊ́` U+03AA U+0301 are one name on APFS and
differ without it).

The fold is applied twice. Once is not enough: `ẞ` (U+1E9E) is upper case already and lower-cases to `ß`, which only
the second pass turns into `ss`, as APFS does (`ẞ`, `ß` and `ss` are one name). `A.contracts.json` and
`a.contracts.json`, `café` typed as one code point or as two, are one file there too.

The fold also joins what APFS keeps apart (`ı` and `i`), and NTFS and ext4 fold less or not at all. That errs to the
safe side: deletion removes less, a new schema avoids more, and two live entries that fold together show up as a
`contracts_path_conflict` instead of losing a file.

### `asideName`, `isAsideTailKey`

The one rule of the name of a copy, `<stem>.<stamp>[-n].bak.json` (`sweep/aside-copy.ts`). The copy of a contracts
file that "Start over" and the first write of an unseen file leave has the stem `<x>.contracts`. The copy of a sheet
(SSD-1212) is named by the whole name of its file without `.json`, whatever the case of that ending; it is not listed
as a schema and stays when the schema is deleted. `n` = 1 is the first try and has no number; a clash counts from 2. `stamp` is
`YYYYMMDDTHHmmssZ`. `isAsideOf` and `isReservedContractsName` recognise the name without case, as `pathKey` compares
names: a new schema errs to the side of avoiding more.

### `heldBySchema`, `stemsNotHeld`, `freeSchemaStem`, `fileByOwnId`

A path is held by a live schema when it is the file of one of the schemas or the contracts file of one of them (a schema
file without `.json` and a file `X.json` share `X.contracts.json`). The deletion of a schema, the naming of a file and
the write of `project.json` use this one rule.

`freeSchemaStem` names the file of a new schema: free among the files on disk and the files of the entries, and its
contracts file is neither on disk nor held by a live schema, so the new schema never meets the contracts file of
another.

`fileByOwnId` names a file for a schema that exists already without a look at the disk: the stem of its file with the
id of the schema, then `-2`, `-3`, ... while an entry holds the name. No entry holds it, but what lies under it on disk
was not looked at, so such an entry comes back only with its own file (`isNamedByOwnId`). The stem gives way to keep the
whole within 60 characters; its leading hyphens go, and an empty one is `schema`.

### `nextFreeFile`, `freeFileFor`

`nextFreeFile` gives the first free name in `schemas/` after the previous one (`x-2.json`, `x-3.json`, ...) for a
schema that exists already: no entry holds it, and the file is the schema's own, or there is none and no contracts file
of another next to it. A file whose owner is another or cannot be told takes the name. A read failure of a schema file
is the error, and so is a file of this schema in a newer format: no further name is tried.

`freeFileFor` is for a schema whose entry is gone from `project.json`, or whose path was given to another. It keeps the
previous file while that is free, else takes `nextFreeFile`. The previous file is free when none of the other entries
(of disk and of memory) holds that very path and the file is the schema's own, or there is none, no entry holds its
contracts path and no contracts file of another lies next to it.

### `keysOf`, `otherFileIn`, `removeIfOwnedBy`, `stillHolds`

`keysOf` says whose a file is by the keys of the top level of its JSON, whatever else it holds (a newer
`formatVersion`, broken `edges`, a BOM). A schema file names its owner in `id`, a contracts file in `schemaId`. Both
are `''` when the file does not say. It uses plain `JSON.parse`: the parsers of the two formats refuse files whose
owner is plain to see, and that of the contracts file is not part of the first load. An id with U+FFFD stands for bytes
that could not be decoded and does not tell the owner.

`removeIfOwnedBy` removes a file written before only when it still says it is of the schema. It answers `true` when
that file may still lie there (it could not be read or removed). A file that is gone does not lie there.

`stillHolds` is asked before the entry of a schema comes back to `project.json`: no contracts file, or one with other
content, is no. A file that is there and cannot be read is taken for the written one: it was written a moment ago.

### `removeFilesOfDeleted`

Best-effort removal of the schema file and the contracts file of a schema that was just deleted.

- A path held by a schema still in the project (its file or its contracts file), or one the file system takes for such
  a file (`sameFileAsLive`), is neither read nor removed.
- Both files are read before the first removal. The ids inside them, not the name, say whose they are
  (`shouldStayAfterDeletion`): the user may have swapped or renamed the files by hand, or the contracts are of a schema of
  another branch.
- A failure leaves the file.
- With `isOwnOnly` (the entry was gone from `project.json` before this deletion, or the name is from the id) only a
  file with the deleted id inside goes: `id` of the schema file, `schemaId` of the contracts file.
- The value is the sheet of another schema that was left: its path, `id` and `name` in the file; the one under the name
  of the schema file, else the one under the contracts name.

`shouldStayAfterDeletion` takes the first rule that fits. A file that was not read (its path is held by a live schema,
or the read failed) stays and says nothing about the other. Contracts of another schema stay, in the project or not:
under the contracts name their `schemaId` tells them, under the name of the schema file a file with no `id` and that
`schemaId` does (`contractsOwnerOf`). A file of a live schema stays, by either key. A sheet of another schema (its `id`
names an owner that is not the deleted one) stays too, in the project or not: under the name of the schema file `id`
alone decides, under the contracts name `id` is asked only when `schemaId` names no owner. Any other file that names an
owner goes. A file that does not say whose it is goes by the name, unless the other file shows that the name lies (the
two moved together). The id of the deleted schema tells the owner even with U+FFFD in it.

`sameFileAsLive` asks the file system for `fileId`, because the keys of `pathKey` fold names less than APFS does (`ᾷ`
U+1FB7 and `Α` U+0342 U+0345 are one file there), so a file the keys call dead can be a live one. Without `fileId` in
the adapter, or with no id for the path (not there, no such id on this platform, a failed check), the keys stand. The
ids of the live entries are taken at the first path that has an id, so a pass with nothing to remove asks nothing.

## Contracts files

### Lazy code: `contracts/lazy.ts`

Reading and writing a contracts file is behind `import()`: the barrel of the storage must not import `./contracts`
statically, or its code would be part of the first load. All callers of the barrel come here, the editor session
included. Only the calls made before the code is loaded wait for it; they share one promise, so they run in the order
they were made. A failure is not kept. Once the code is loaded this is a plain call: an `import()` of a loaded module is
still a task of its own in the browser, and a frame fits between the click that asks for an export and its result.

The part that the operations on schemas and the writes of `project.json` need (`contracts/sweep/`: the naming of the
files, whose a file is) stays in the first load; the deletion of a schema (`contracts/sweep/deletion.ts`) comes with the
first deletion.

### `loadContracts`

Reads the contracts file of a schema. It waits for the writes of the project started before the call, as `loadSchema`.
Outcomes: `ours`, `absent`, `leftover` (file of a schema that is gone), `foreign` (file of another live schema). With
`shouldAskMark` the answer `ours` carries `mark`, the `fileMark` of the file asked before it was read; it is `null` for
a file in which one object writes a key twice, so that the first write reads the file. Errors:
`corrupt`, `newer_version`, `io`, `schema_not_found`, `unsafe_path`, `contracts_path_conflict`. Nothing is ever written.

### `placeOf`, `placeWithDiskEntries`, `checkSchemaFile`

`placeOf` refuses, before anything is read or written, a path that is the file of a schema of `project.json`, or the
contracts file of another entry (`clash: 'contracts'`): it is never read as contracts and never overwritten.

`placeWithDiskEntries` is the place for a write. `project.json` may say otherwise than the manifest in memory by now,
so it is read and the place is worked out by it: the file of the schema is the one it names, and the paths it gives to
other schemas are refused. A schema that has no entry there keeps the file of memory. The schema file is asked last,
with or without `project.json`. The project in memory is not changed here (`writeChangedManifest` merges it). A
`project.json` that cannot be read or parsed is refused (`manifest_unreadable`), as `writeChangedManifest` does: this
is the place before the contracts file and its copy are written. `isBesideOwn`: a schema whose file is not there, while
its contracts file lies at the path, is not refused but answered with `isUnrecorded`. A schema that is gone is asked of
its file before its path, so that a refused path can say the loss too.

`checkSchemaFile` decides by one read of the schema file whether contracts of the schema may be written, as a save of
the schema would be accepted, so that no half of a linked step lands on disk. Refusals: `io` (not read),
`schema_mismatch` (the file holds another schema, `schemaId`, or is a contracts file, `schemaId` and `holds`, as in
`saveSchema`), `newer_version`, and `schema_not_found` when there is no file, or when the entry is gone from
`project.json` (`isGone`) and the file does not say whose it is or is a contracts file.
`schema_not_found`, and with `isGone` `schema_mismatch` of another schema too, carry `isSchemaLost`: the schema is to
be saved first.
`read` is what the file said, when it was asked already, so that it is read once.

### `saveContracts`

Writes the contracts file of the schema, then `updatedAt` of the schema and of the project in `project.json`. All under
the write queue of the project.

Before any read or write it checks the contracts path (`contracts_path_conflict`), then the document
(`schema_mismatch` when `doc.schemaId` is not `schemaId`: another document would replace the contracts of this schema).
Only then `project.json` is read, and the place is that of the file it names for the schema, checked against its other
entries (`placeWithDiskEntries`). A `project.json` that cannot be read is refused there (`manifest_unreadable`,
`isWritten: false`, `aside: null`): no copy, no write; so is a schema whose file would not be written by a save of it
(`checkSchemaFile`).

The text of the document is made first, then the mark of the path is asked (`fileMark`; no such method, `null` or a
failure is "unknown"). The same mark as that of an `ours` base of this very file, with neither `isUntouched` nor
`shouldKeep`, writes at once: nothing comes between the answer and `writeText`. With `hasDropped` on such a base the
file is read and copied first, unparsed; only when the next mark is unknown is it parsed, for what is never replaced.

In every other case the file is read and judged (`judge.ts`):

- No file: written, no copy.
- The text is that of the document to write, of `base.attempted` or of `base.doc`: known, written without a copy.
- A file of a newer version: `newer_version`. A file of another schema of the project is refused (`schema_mismatch`)
  with base `ours`, on the repeat, for a schema whose file is not there and with `isUntouched` or `shouldKeep`; else it
  is copied. Neither is copied when refused.
- A file of no known schema, or one that does not parse, is copied; `other` says whose it is. One of this schema that
  does not parse says `isChanged` when the base is `ours`.
- A file of this schema: with `shouldKeep` it is left as it is. With a key written twice in one object (`JSON.parse`
  read only the last entry) it is copied and the answer says `hasRepeatedKey`, whatever it says otherwise. With
  contracts of an edge outside `options.known` it is copied and the answer says `hasDropped`. Else it is compared with
  the same three documents, the empty lists of other edges dropped: equal to one of them is known, anything else is
  copied, with `isChanged` when the base is `ours`.
- With `isUntouched` a file that says the same as `doc` is left as it is when `project.json` has the entry: nothing is
  written. With no entry, a file left as it is answers `isLost`, so that the schema brings its record back. A file with
  a repeated key is left under the same condition, compared with `doc` only, and is not taken for known: the next write
  reads it again and copies it.

A file that was read is asked its mark again right before the write, unless the first answer was unknown. Another mark
means one more round of reading and judging, after which the write goes through without asking. The mark is asked once
more right after `writeText`, before the stamp.

One call makes one copy of the same bytes; `options.reuseAside` is tried for its first copy only. Every answer, a
refusal and a file left as it is too, carries the last copy made and what is said of it. When the copy fails nothing is
written and the error is returned. A file that cannot be read is an `io` marked `isReading`.

A schema whose file is not there is not taken for saved: refused (`schema_not_found`, `isSchemaLost`), with or without
an entry or `project.json`, so that the schema is saved first. When its contracts lie at the path, they get `doc` and
`project.json` is left alone: success with `isLost` and the project as it was.

`base` of the answer is what the window knows from now on, and is absent when the call learnt nothing:

- the last run wrote the file and the answer is a success or `isWritten`: `ours` with the file, its mark and `doc`;
- `writeText` was called without that confirmation: the base given in, or the one learnt, with `attempted: doc`;
- a known document was found and nothing was written: `ours` with that document and the mark asked before the read;
- what was read is not known (refused, left as it is, the copy failed): the `ours` base with `mark: null`, the rest of
  it unchanged, so that the next write reads again.

When only the stamp in `project.json` fails, the result is a failure with `isWritten: true` and the `aside` that was
made: the file and the copy lie on disk and the copy is told. A path given to another schema by then is the exception:
the file is removed again (`stampSchema`). Another file named for this schema by then, its entry lost since the first
read together with the schema file, or the file just written gone while the entry is, repeats the whole write, with
the same `base` and `options` (`writeContracts`); a second such answer is `io` on `project.json`.

When the file itself fails after the copy (`isWritten: false`, `aside`), the caller passes that `aside` back as
`options.reuseAside` on the repeat: the copy is not made twice (see `ContractsWriteOptions`).

A file that cannot be read counts as written here (a mark too many costs one write), not in "Start over".

### `writeContracts`, `stampSchema`

`writeContracts` is a write of the contracts in the write queue of the project, run once more when the file
`project.json` names for the schema changes under it, the entry goes with that file, or the contracts written are gone
before their entry comes back (`repeatIfMoved`). The copy told by "Start over" is the first one made; `saveContracts`
names its last one. A repeat that fails says
`isRepeated`; after a move it did not get past, `isWritten` is what `holds` says of the contracts file of the last one
noticed, nothing outside `schemas/` being read.

`stampSchema` sets `updatedAt` of the entry and of the project, as `saveSchema` does. When `project.json` has given the
path of the schema to another by now, the file just written is removed and the call is refused
(`contracts_path_conflict`, `isSchemaLost`). An entry that is gone comes back only while the file just written still lies
there (`stillHolds`); else it is `onMoved`, as for a path that changed. `isWritten` says whether the contracts still lie
on disk after a failure; it is false in both of the latter cases, and the move is noted in `trail` for
`writeContracts`. When another project came between the two reads, the contracts are not taken for saved, whatever
landed.

### `setAsideContracts` ("Start over")

A copy of the present contracts file next to it (if there is one; never over an existing file), then an empty one.

- When the copy fails nothing on disk changes.
- The mark of the empty file is asked right after it is written; `base` of a success, or of `isWritten`, is `ours` with
  it and the empty document.
- A file of a newer version is refused (`newer_version`): it is never replaced, not even after a copy.
- A `project.json` that cannot be read is refused before the copy and the empty file (`manifest_unreadable`,
  `written: false`, `aside: null`).
- When only the stamp in `project.json` fails, the result is a failure with `isWritten: true` and the `aside`: the empty
  file and the copy lie on disk, so "the disk is as it was" does not hold.
- A repeat after a failed empty file may pass the `aside` back as `options.reuseAside`: the copy is not made twice.
- The same refusals of the schema file as in `saveContracts` come before the copy.
- When `options.file` is not the file the call is about to write, it is refused too: `schema_mismatch` when the one
  there is of another schema of the project, `contracts_path_conflict` (without an owner) otherwise. Nothing is
  written.
- A file that moves while the call runs is followed (the repeat), not refused. Only the first run answers for what the
  user was told. The repeat, after a move or after the empty file was gone before its entry came back, refuses the file
  of another schema of the project wherever it lies, and takes the copy of the first run for the same bytes instead of
  making a second.

### `writeAside`, `holdsBytes`, `readFileIfPresent`

`writeAside` is the contracts face of `writeCopy`, which the sheet uses too: it copies the bytes as read, parsed or
not, to a free copy name; the copy is the only thing it does. The path
`reuse` names is returned as it is, and nothing is written, when it is a copy of this file (`isAsideOf`) that already
holds these very bytes; any other path is neither read nor written. A file that cannot be read is not the same
(`holdsBytes`).

`readFileIfPresent` gives the bytes, or `null` when the file is not there. The text is decoded the way `readText` does
it (a leading BOM dropped, bad sequences replaced), so parsing sees what it always saw. A copy is made of the bytes,
never of the text.

## Text of the files

### `readRaw`, `readFile`, migrations

The order is fixed: JSON, root shape, `formatVersion`, migrations; the model runs only after that, because it accepts
version 1 only. Exactly one leading BOM is dropped (Windows Notepad saves UTF-8 with one). Reserved keys are reported
after the version: a file of a newer format is told as such, whatever keys it has.

Numbers that a JS number cannot hold are kept as marks. The contracts file (`isOwnNumber` null) is marked before the
model; the checks are still made on the file as `JSON.parse` reads it, so their outcomes do not change. For the other
files the model checks the file as `JSON.parse` reads it, and only then the places the format does not know take their
marks. A schema or project file of an older version keeps no marks: a migration step may move a value, so the places of
the text are not the places of the model any more.

Schema files, project files and contracts files are versioned independently: each has its own migration table and its
own target version, which the reader passes explicitly. The tables are empty until format version 2 exists.
`migrateToCurrent` gives a step a deep copy, so nothing reachable from the input is changed, and stamps `formatVersion`
itself after each step.

`parseContractsFile` answers `hasRepeatedKey` when one object of the text writes a key twice: the key-value pairs,
counted in the pass that marks exact numbers, outnumber the keys of what `JSON.parse` answered
(`parse/repeated-key.ts`). It is not a refusal. `parseContractsFile` checks only the envelope (JSON, shape, version, migrations, `__proto__`). A contract is checked
later, when it is shown, so one broken contract never blocks the file.

### Serialization

The storage has its own emitter instead of `JSON.stringify` over a rebuilt object: a JS object lists integer-like keys
(`"9"`, `"10"`) first in ascending order, so layout entries could not follow the `nodes` array. Leaves go to
`JSON.stringify`; structure and key order are decided by the emitter.

Nothing is dropped. A contract that is not of a known form, or has a damaged part, is kept as `emitAny` writes it. An
array where an object is expected is a damaged file kept as it came: keys `"0"`, `"1"` would rewrite it. Entries of a
map by element id whose id is not in the element array cannot come from a parsed file (the model drops them); they are
kept, after the ordered ones.

`serializeContractsSliced` gives the text of `serializeContracts`, byte for byte, with the main thread given back
between the entries of `edges` once a slice has run `sliceMs`. The document is immutable, so an edit made while this
waits does not reach the text: the writer compares the revision of the part after the write.

## Settings file

`loadSettings` never writes; any problem yields defaults (per key where possible) plus warnings. A bad value of a known
key is replaced by the default and parked in the load note until the user sets it, and `saveSettings` puts the file
value back. `exportFolders` is judged entry by entry: the good entries act, the others wait in the note; anything that
is not a map waits as a whole. After a failed read `saveSettings` looks at the file again and keeps what the user has
not changed since. It serialises by hand, because an object literal would reorder integer-like unknown keys ahead of
the known ones.

## Fake of the file system for tests

`adapters/tauri/fake-plugin-fs.ts` is an in-memory stand-in for `@tauri-apps/plugin-fs`. What it assumes about the real
plugin is derived from its `index.d.ts` and the Rust `fs` semantics it wraps, and is not verified on a real disk:

- `exists()` resolves `false` for a missing path and for a path below a file; it does not reject.
- `stat()` rejects for a missing path (and below a file); it follows symlinks.
- `readDir`, `readTextFile` and `readFile` reject for a missing path or the wrong kind.
- `writeFile` and `writeTextFile` create the file (`create` defaults to `true`), never the parent. They reject when the
  parent is missing or not a directory, or when the target is a directory.
- `rename` replaces an existing non-directory target and rejects when the source is missing.
- `mkdir` with `recursive` creates the ancestors and accepts an existing directory; it rejects through a file.
- `remove` rejects for a missing path and for a non-empty directory unless `recursive` is set. The adapter does not
  call it any more (the window has no `fs:allow-remove`); it stays for the tests that prove that.

The adapter writes files through our own Rust command `write_file_atomic` and removes through `remove_entry`, not
through the plugin. The real `invoke` of `@tauri-apps/api/core` runs on top of `window.__TAURI_INTERNALS__.invoke`.
Importing the fake installs `ipc.invoke` there, so the fake sits at the native boundary and every test that uses the
fake disk gets the fake commands. They stand in for what the Rust tests of the commands prove:

- `write_file_atomic`: the bytes land in the target as a whole or not at all, the parent is never created, a target
  that is a directory is rejected, and no temporary file is left behind on an error.
- `remove_entry`: removes a file, or a directory with everything in it, and rejects for a missing path. With
  `emptyOnly` a folder is removed only if it is empty, as `fs::remove_dir` does; otherwise it fails with the code
  `not_empty`.

That `remove_entry` refuses the roots of the scope and what holds them is proven by the Rust tests and by the
self-check of the window: the fake has no scope.

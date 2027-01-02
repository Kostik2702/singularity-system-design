# Contracts state

What the contracts part of an open schema keeps and who changes it. The design (phases of the
document, the view state, the session interface) is in
[contracts/architecture.md](../contracts/architecture.md). This file holds what the types rely on and
that document does not spell out.

The types live in `src/common/types/features/editor/session-contracts/session-contracts.ts` and
`session-contracts-context.ts`.

## `SessionContracts.leave`

Back to the schema. While the document is loading, the load is cancelled. When it is ready, it is
released only if `persistence.hasSettledContracts()`: the store does not see a write that has not
finished, and a release over it would leave the disk with a state that was undone since.

A `leave` that finds the part unsettled arms the release for the moment it settles (the write ended
well), unless the user entered again meanwhile. A write that failed leaves the document held and the
arming standing. What the store itself refuses to release (a step of the contracts is left in the
history) stays until the next `leave`.

## `SessionContracts.startOver`

"Start over" for a blocked phase. The copy of the present file and an empty one are written through
the queue of the project, then the phase is `ready` with an empty document, outside the history.

- The result is `{ copy }`: the path of the copy of the file that was there, `null` when there was
  none.
- `null` when it was refused (the session is gone, another start is running, the phase is not
  blocked) or failed before the empty file was written. The phase and the disk are as they were.
- A refusal because `project.json` is unreadable (`manifest_unreadable`) or belongs to another
  project (`project_mismatch`) rejects with a `ProjectOpError` that carries it.
- Every other refusal with words of its own (any but a failed write, `io`) is told to `refused`
  before the `null`.
- When only the stamp in `project.json` failed, the disk is already changed: the empty file and the
  copy lie there. The start counts as done, and the next write of the project makes the stamp.

## `SessionContracts.readForExport`

The document of the store when it is `ready`, with its unsaved edits, as the schema. Else a read
around the store. A file that is not usable is an error with its path:

- `corrupt`, `newer_version`, `io`, `contracts_path_conflict`;
- `schema_mismatch` for a file of another live schema (`schemaId` is its owner);
- `not_found` for a file that is absent while the index promises contracts.

No file and no promise gives `null`.

## `SessionContracts.withContracts`

The loader for a command from the schema view (the reversal of an edge). The load, the synchronous
call of `run` and the release after it are described in the architecture. In addition:

- a `blocked` phase is read again;
- a `leave` while the loader waits does not cancel the load: only the load of the entry is cancelled;
- the result is `null` when the session is gone or the load was dropped, when a "Start over" is
  writing, or when the chunk of this part did not come. It is not an exception.

## The write of the contracts part (`write`)

The persistence writes the contracts through the queue of the project, with the base of the write. `base` of the
session is read when the queue reaches the write and replaced there by the `base` of the answer, so a write sees what
the one ahead of it learnt. A load that entered the view sets it after the store took the document; a cancelled load and
a read for an export leave it. A released document makes it `absent`, so the session holds no reference to it.

- `isUntouched`: the document has no edits of its own. An empty one is then not written at all.
  Another one leaves a file that says the same as it is, and copies one that says otherwise, unless that content
  is one the window knows (`base.doc`, `base.attempted`). A file with a key written twice is left only when it says the
  same as the document, and is not taken for known.
- `shouldKeep`: nothing at all is edited, and the sheet on the disk was left as it lay. Any file of this
  schema is left as it is, and an empty document is not written either.
- The write resolves with `isSchemaLost` when the file was written for a schema that has no record in
  `project.json`. A refusal may carry `isSchemaLost` as well.

## The bar about a copy

The reason stays with its copy (`pendingAside`) until a write or "Start over" that lands tells it. One reason is named,
the first that fits: the copy holds the contracts of another diagram or another file (`other`); an entry written twice
(`hasRepeatedKey`); contracts of edges not in the diagram (`hasDropped`); the file was changed outside the app
(`isChanged`); else it appeared after the read. "Start over" names one of these three for the copy of an earlier failed
write. Its own copy is told as a start over, except for a `missing` file, where a copy that is not of another diagram is
told as a file that appeared.

# Editing session

The order of the steps of an open project: who waits for whom, and why. What the session and the
contracts part of it keep is in [editor-state.md](editor-state.md) and
[contracts-state.md](contracts-state.md). The session lives in `src/features/editor/session` and runs
without React.

## One operation at a time (`attempt`)

Select, create, rename, delete and leave run one at a time. `attempt` takes the `isBusy` flag before its
first wait, so a call in the same task already meets it.

An operation that began with a pointer button down (a creation, a renaming) does not end before the
release. The click of that press then comes while the operation still runs and lands in the waiting
slot. `operations.running` covers this hold and the way out that starts at the end.

When an operation ends, the next thing starts in the same tick, so `operations.running` covers it too:

1. What was confirmed during the operation (a renaming or a deletion, `inTurn`), one after another.
   Each keeps the notice of the one before.
2. Else the answer to the question of the unsaved changes.
3. Else the postponed way out (`select`, `leave`).

Only the last postponed way out waits: it is the latest intent of the user, and a second click on the
same thing must not run twice. It is dropped when a rename or a deletion failed after it was chosen:
the notice or the question of the failure must stay in front of the user, and `select` would clear the
notice. A way out chosen after the failure runs as any click made over the notice. A way out that was
decided meanwhile (the window closes) drops it too. While the question of the unsaved changes is open,
it is kept for the answer.

Delete on the sheet is refused while a way out runs, because React Flow listens on the document and an
inert sheet does not stop it (`freezable`).

## Leaving the open schema (`depart`)

Choosing another schema, creating one and leaving the project all go through `depart`. What it asks
and saves is in [editor-state.md](editor-state.md) (`ProjectSession.leave`). The order:

1. With no reversal and no save under way, autosave off and something unsaved, the question comes at
   once (a creation under a pressed pointer waits first).
2. Else a button held on the sheet is waited for: what is dragged or connected reaches the document
   only at the release (`waitForGesture`). A creation and a renaming wait by `operations.pointerHeld`
   instead.
3. A waiting reversal and a save under way are waited for, without a time limit.
4. Then, by what is unsaved and by the autosave setting of that moment: ask (autosave off and something
   unsaved, no save is started), or save quietly and ask only when that fails. The error goes into the
   question.
5. The way out runs.

Every answer but "Cancel" waits for the held button too.

The question is asked outside the running operation. `flush` of the window waits for the running
operation, so an operation that waits for an answer would hang the close.

The answer starts its operation at once, or at the end of what runs and was confirmed. It goes where
the latest way out chosen meanwhile goes. It goes nowhere when a rename or a deletion failed since that
way out was chosen (since the question, if none).

- "Cancel" drops the postponed way out as well.
- "Don't save" (`discardThen`): from the answer until the way out ends no new save of the schema
  starts, neither by the way out nor by the timer. A save under way is waited for and the disk is
  looked at after it. With half of a linked step on disk the question is asked again instead. When the
  way out does not happen (the other schema was not opened or created), the schema stays, unsaved and
  saved as usual again.

`depart` settles with what the way out returned, or `null` when it did not run (busy, "Cancel",
unsaved changes left). With `again`, a call that meets a running operation is postponed instead of
refused.

A creation (`postpones`) asks only once the pointer is let go, and no way out takes its place. If
something was begun over the open schema meanwhile, nobody leaves it: the new schema is made and the
old one stays open, without a question.

## Choosing another schema (`select`)

The question about leaving and the one about closing name what is nowhere but in the window (`Persistence.windowOnlyPart`, SSD-1225; `docs/code/core-types.md`): the diagram or its contracts, with an edit left in the window or without one (SSD-1233). When only the contracts are missing and the sheet has an edit of its own, they speak of the changes and then of the contracts. The words follow a save that ran under the question; while the window of the close shows "Saving…", and after the question of a long write, they stay as they were answered.

The same mark is read by the `unsaved` bar of a refused "Save" on leaving and by the dialog shown after a screen has gone (SSD-1228). The bar takes its words when it appears and each time a save has ended (`onSaveEnd`, as a refusal after a refusal leaves the status as it was), while something is still unsaved; an edit, Undo and Redo without a save keep them, and an update neither brings back a closed bar nor replaces another message. The dialog reads the mark once, after the last write.

A chosen schema is awaited (`awaited`) until it opens, is deleted or is called off by a failure. A
later choice replaces it.

`open` reads the new schema first. It replaces the open one only after:

- a button pressed on the header is released (the header is built anew, and the click would be lost);
- a save asked for meanwhile has ended and was not refused (`waitForSave`).

Both are checked again after each wait, because the click of that press may ask for a save.

The first schema of a project (`openFirst`) is read at once but installed only after the running
operation, the way out postponed behind it and whoever holds it back (`holdFirst`). The holders are
not in `operations.running`: a way out and `flush` do not wait for a name field. A failed read rebuilds
nothing, so it is told without waiting for the holders.

## Creating a schema (`create`)

1. `depart`, as above.
2. `createSchema` in the project queue.
3. The pointer pressed at the start and the presses made since are waited for.
4. The contracts of the open schema are written if the creation brought its record back
   (`bringContracts`). If they are not written, the open schema stays: they are only in memory.
5. The open schema also stays when the user worked on it, something holds it open or something was
   confirmed. Else a save asked for meanwhile is waited for and the new schema is opened.

The types of the palette kept for the new schema go to whatever is open at the end. They are forgotten
when the creation failed or the contracts were not written.

## Deleting a schema (`removeInTurn`)

A deletion runs in turn after the operation under way. The delete goes through the project queue, then
`bringContracts`. If the deleted schema counted as open (the awaited first one does), the sheet closes
at once, even under a held button, and the next schema of the list is opened, else the nearest previous
one. A lost schema is passed over. Only a refusal for a lost schema leads to the next candidate. With
none left no schema is open.

The notice about a file kept for the deleted schema is told last: the refusal of a neighbour, often the
owner of the file itself, must not take its place.

## Back to the list of projects (`leaveAt`, `dispose`)

"To the projects" is a way out too. It is off when something was begun after the press. Once decided,
the session is frozen: commands change nothing on a screen that is going away.

`dispose` drops the reversal and everything confirmed before the session is closed (see
`ProjectSession.dispose` in [editor-state.md](editor-state.md)): nothing confirmed may start after the
screen, when the project may be open again. The contracts reach the storage queue only after the schema
is written, so the storage is told of the whole final save in the same task (`trackProjectWrite`). A
project opened again right now waits for all of it. That promise is never `operations.running`: the
`loadSchema` inside it waits for the writes told to the storage, and the open would not end.

## Closing the window (`flush`)

A rename is two writes, and the schema file alone would bring the old name back. So the close waits, in
this order:

1. the half-typed names are put into the document (see [editor-state.md](editor-state.md));
2. a question about leaving is cancelled: the guard of the window asks its own;
3. the running operation and the way out postponed behind it (it may still queue writes);
4. a waiting reversal;
5. the project write queue;
6. the writes of the session that is current by then.

A reversal started during a long write runs the loop again.

## The order of writes

Every change of the project goes through one queue (`createProjectWriteQueue`): a task starts after the
one before has ended, whether it passed or not. The queue also tells the storage of the task at once,
because a screen that opens the same project before the task reaches the storage has to wait for it.

One write cycle of the open schema (`startCycle`):

- A linked step (a reversal) changed both parts: the contracts go first, and the schema only after they
  are on disk. A contracts edit made during the write leaves the disk stale, so the next cycle writes
  the contracts again, then the schema.
- Else the schema goes first, then the contracts, also those edited during the schema write. A linked
  step made during that write waits for the next cycle, which starts with the contracts.
- Contracts written beside a schema that has no record in `project.json` ask for the schema in the same
  cycle.

A cycle of the contracts alone leaves the error of a refused schema standing while the schema is
unsaved.

## What the session knows of its sheet

Each session holds one `SheetMemory` in the closure of `makeSession`: not in the context and not in the state, so it
goes with the session. It starts from the text `loadSchema` read or `createSchema` wrote; a read for the export or of an
opening that was called off makes nothing known, and a rename leaves it as it was. `sendSchema` gives it to every save
when the write reaches its turn, and `answerWriter` takes the answer back before it throws a refusal
(`docs/code/storage.md`, `saveSchema`).

A copy of a foreign sheet is told by `ProjectSessionState.sheetAside`, apart from `notice`, as one `git pull` changes
both files of a schema. `closeSheetAside` closes it alone; the next operation clears it by the same rule as `notice`;
installing another schema leaves it, so the write on the way out is still told.

## Why the contracts code and file are read late (`createLazySessionContracts`)

The first load does not carry the contracts code. It comes with the first `enter`, `startOver`,
`readForExport` or contracts write, and nothing of the contracts is read or written before that. Once
the code is loaded, a call is a plain call: two operations started in one task reach the project queue
in the order they started.

At the entry of the contracts view the file is read while the code of the view comes and the sheet
goes. At the way back the document is released before the sheet takes its memory back. For loads that
are joined or cancelled see [contracts-state.md](contracts-state.md).

A reversal of an edge needs the contracts too (`startReversal`). The store does not trust the index of
the edge: a phase that is not `ready` is read first. A file of a newer version is refused at once,
because a second read would give the same answer. The screen is busy while the read runs.

## The order of effects on the screen

A change of schema builds the header anew, and its project button takes the focus when it appears. So
whatever else wants the focus runs after it:

- the chosen row of the list takes the focus when nothing holds it (`useChosenRow`): a click in WebKit
  leaves it nowhere;
- the field or button the focus was moving to gets it back (`useKeptFocus`);
- after a deletion the neighbour row is focused one task later (`deleteSchema`);
- a window of a question gives the focus back after one tick, so `passFocusOn` and `afterTwoTicks` wait
  for two.

A row replaced by its own name field has not left the list: `passFocusOn` looks at the screen after
the two ticks and leaves the focus alone. While any name field of the list is open, the end of a
deletion does not move the focus either: a field loses it for the write and takes it back.

The right column is left out of the tree, not emptied, when there is nothing for it: its effects are
then cleaned up before those of the centre.

The sheet view stays drawn, hidden, for one more task under the contracts view (`SheetPane`).

## Pressed pointer (`pointerReleased`)

A name field that loses focus to a press starts its write at once. If the open schema changed before
the release, the screen would be built anew under the pointer and the browser would never send the
`click`. So what replaces the screen waits for the release.

- A press left from an earlier task (a context menu took its release) does not delay a write started by
  a key.
- A wait ends after `POINTER_WAIT_MS` when the pointer does not move: a release may never come.
- A native drag and a gesture on the sheet have no limit; a move without a button ends them when the
  release got lost.

## Where a new node goes (`addNodeCommand`)

A node is centred on the given point; `cornerAt` keeps it out from under the stamp. When that place is
taken:

- with a `view` (the visible part of the sheet) the places are the cells of a grid of rows that fills
  it: columns one node wide and rows one node high, a grid step apart, aligned so that the first place
  is a cell, `SNAP_STEP` away from the edges of the view and inside the limit of the sheet. They are
  taken left to right, then the next row down, from the cell at the centre on and round to the top, so
  repeated Enter lays out rows and not a diagonal. A cell the stamp pushes the node off counts as
  taken. With no free cell (a small view, a zoomed sheet, full rows) the diagonal below is used.
- without a view, or with no cell in it, `freeCorner` goes diagonally from the centre, kept in view by
  `cornerAt`, then around it. The node goes over another one when the view has no room left, but never
  exactly on one.

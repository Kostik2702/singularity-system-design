# Editor state

What the editor keeps about the open project and who changes it. The types are in
`src/common/types/features/editor/session/project-session.ts` and `session-context.ts`.

## `ProjectSession.leave`

Leaves the project screen. A save under way is waited for first, without a time limit. Then, changes
that would be lost (autosave off, or a write that failed) are asked about (`leaveQuestion`).
Otherwise it saves what is unsaved and calls `onLeave`. `select` and `create` do the same before they
drop the open schema.

## `ProjectSession.holdOpen`

The open schema stays after a creation while this is held: something begun over it would be lost.
`newer` is told that something else was chosen since: another holder, or a way out. `isClosing` means
the close of the window, where what already holds goes on holding. The call returns the release.

## `ProjectSession.dispose`

The screen goes away. The open session is closed without waiting: `close` detaches its timer and
store at once and, with autosave on, writes until the schema is clean (also what was edited while an
earlier write ran) or a write fails. It never rejects. The error stays in `lastError` of the session,
which `unsavedWork` still reads.

## Half-typed names of queue messages (`flushDrafts`)

The contracts view hands over, with `setDraftFlusher`, how to put a half-typed name or channel of a
queue message into the document. The editor cannot import the contracts feature statically, so the
view brings it.

The guard of the window (`beforeunload` on the window, the close request of Tauri) asks before the
draft of the contracts view reacts to the same event. So the draft is put into the document first, by
whichever question comes first:

- a group of one connection is fixed;
- a bigger group is not put in: it goes away with the window, as "Revert" does. It stays in its field
  while the guard asks, so that "Cancel" keeps it.

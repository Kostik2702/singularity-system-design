# Tests

## src/app: a bend drag after the way out is decided

The way out is decided (the window closes, or the screen is left), the screen is still mounted, and one
more move of a bend drag arrives. It must not reach the document: the document and the file stay the same.
The real screen on a project in memory; the "pointer" is the events of the handle. Autosave is off, so
nothing writes by itself after the decision. What happens before the decision is held by
`close-guard-dialog.test.tsx`.

## src/app: a refused close after the decision

The guard decided to close the window and froze the screen, and then `destroy` was refused. The screen
lives on, so it must take edits again, and the next close request must ask again. The whole flow is real:
`loadPlatform` in a Tauri window, the hook, the guard, the dialog and the editor screen. Only the Tauri
window is replaced, by a copy of what `Window.onCloseRequested` does: the handler, then `destroy()` unless
it prevented, with no catch.

## src/app: a bend drag that is not finished

The window is closed, or the screen is left, while a bend handle is being dragged. The real screen (sheet,
store, history, persistence, close guard, dialog) on a project in memory; the "pointer" is the events of
the handle. An unfinished drag is committed, not cancelled: every move is already in the store, so what the
guard flushes or saves is where the pointer was.

## src/app: a window asked to close twice

The window was decided to close, its command (`destroy`) is sent and not refused, and the window is asked
to close again. Three levels: the real platform alone; the platform with the real guard around a hand-made
work; the whole app. Only the Tauri window is replaced, by a copy of what `Window.onCloseRequested` does:
the handler, then `destroy()` unless it prevented, with no catch. The tests answer every command by hand.

## src/app: a drag from outside

Real drops, which the browser answers by opening a file or a link, are in
`tests/e2e/platform/foreign-drop.spec.ts`. The unit suite holds which drag over which element is let
through, both events of it (Chromium never sends `drop` after a refused `dragover`, the app on a Mac does),
and where `main.tsx` installs the guard.

## src/app: the system menu

The real right click, real text rectangles and the built page are in
`tests/e2e/platform/system-menu.spec.ts`. The unit suite holds the rule on elements that need no layout, the
listener next to what may get in its way, and where `main.tsx` installs it. jsdom has no layout:
`elementFromPoint` and the rectangles of a range are set by hand.

## model/ops

`src/model/ops/ops.prototype-keys.test.ts`: every operation of the model with an id that is a key of
`Object.prototype` behaves exactly like the same operation with an ordinary id, on an Immer draft and on a plain
object, and no builtin gains a key. The reserved ids (`__proto__`, `constructor`, `prototype`) are refused instead.
The expected values are written by hand for each case; the run with an ordinary id is a second implementation.

## model/schema

`src/model/schema/drop-note-edges.registry.test.ts` holds the registry contract of `dropNoteEdges`: the decision
table, a single count, and `takesEdges` taken from the registry. The expectations are written by hand.

## tests/e2e/editor: windows over the inspector

`inspector-overlay-undo.spec.ts` holds that the native undo of a text field in a modal window changes neither the
inspector fields behind it nor the model. No window of the product has a text field, so the suite plants one, in four
ways: inside the real settings window (a Radix dialog: `role=dialog`, `aria-modal`, `aria-hidden` on siblings, focus
trap); in a block added to `body` beforehand and turned into a window by attributes (`role=dialog`, `aria-modal`,
`aria-hidden` on `#root`), so that opening and closing insert no nodes; as a layer with no role and `aria-hidden` on
`#root` (how Radix lists and popovers hide the page); and as a layer with `inert` on `#root`.

## tests/storage/stale-project

Suites on a project another window or program changes under the open one. Expectations are written by hand or read from the files past the application.

- `journal.test.ts`: the lists of storage calls were taken on commit 42eb96c, before the storage looked at the schema file, and typed in. Since then one call was added: the schema file is read once, after project.json and before the first write.
- `rename-last-read.test.ts`: the change of the other program comes right after reading number n of x.json ended, and every file is compared byte for byte with what lay there once that program was done.

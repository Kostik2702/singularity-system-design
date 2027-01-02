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

## src/i18n: loading of translation files

`src/i18n/loading.test.ts`: how translation files load. The shared setup (`vitest-setup.ts`) does not reach
here: every test takes a fresh copy of the module, and on import it builds the i18next store anew, with `en` only.

## src/model/ops

`src/model/ops/ops.prototype-keys.test.ts`: every operation of the model with an id that is a key of
`Object.prototype` behaves exactly like the same operation with an ordinary id, on an Immer draft and on a plain
object, and no builtin gains a key. The reserved ids (`__proto__`, `constructor`, `prototype`) are refused instead.
The expected values are written by hand for each case; the run with an ordinary id is a second implementation.

## src/model/schema

`src/model/schema/drop-note-edges.registry.test.ts` holds the registry contract of `dropNoteEdges`: the decision
table, a single count, and `takesEdges` taken from the registry. The expectations are written by hand.

## tests/e2e/editor: windows over the inspector

`inspector/overlay-undo.spec.ts` holds that the native undo of a text field in a modal window changes neither the
inspector fields behind it nor the model. No window of the product has a text field, so the suite plants one, in four
ways: inside the real settings window (a Radix dialog: `role=dialog`, `aria-modal`, `aria-hidden` on siblings, focus
trap); in a block added to `body` beforehand and turned into a window by attributes (`role=dialog`, `aria-modal`,
`aria-hidden` on `#root`), so that opening and closing insert no nodes; as a layer with no role and `aria-hidden` on
`#root` (how Radix lists and popovers hide the page); and as a layer with `inert` on `#root`.

## tests/storage/stale-project

Suites on a project another window or program changes under the open one. Expectations are written by hand or read from the files past the application.

- `journal.test.ts`: the lists of storage calls were taken on commit 42eb96c, before the storage looked at the schema file, and typed in. Since then one call was added: the schema file is read once, after project.json and before the first write.
- `rename-last-read.test.ts`: the change of the other program comes right after reading number n of x.json ended, and every file is compared byte for byte with what lay there once that program was done.

## tests/e2e/design-system

Browser tests of the component gallery and of the screens built from it. Expectations are written by hand.

- `input-frame.spec.ts`: the contrast of 3:1 is computed by WCAG from the computed colours and the real background
  under the element; the old line colours, the sizes and the places of the elements are numbers recorded before the
  frames were made stronger.
- `selected-forced-colors.spec.ts`, `switch-forced-colors.spec.ts`: `forced-colors: active`. An expected colour is
  read from a specimen of the same system colour in the same container, because `Highlight` is translucent and the
  palette follows the colour scheme. Whether a fill, a frame or a knob is really drawn is read from screenshot
  pixels: computed style does not show a window-coloured backplate under letters, and a pseudo-element without
  `content` has computed colours but no frame. The look outside this mode is held by `snapshots.spec.ts`.

## tests/e2e/platform

The tests use the real build of the app with a fake Tauri (`support.ts`); the real window is checked by a person
(`tests/manual/desktop.md`).

- `foreign-drop.spec.ts`: a foreign drop is sent by the protocol command `Input.dispatchDragEvent`. The browser acts
  on it as on a real one, while on a `drop` made by a script it opens nothing with or without the guard. Every test
  also makes the same drop where it has to work: a file and a link open a tab on an empty page, a text is let into
  a field. Chromium never leaves the page for a dropped address, WebKit does, so for a text the cancelled event is read.
- `language-pack.spec.ts`: a file of a translation is found by its strings, not by its name, because the
  translations of the contracts are named `ru` and `uk` too. An observer installed before the app writes down
  everything the page has ever shown; the limit of the wait is counted by the clock of the page, moved by the test.
- `page-restart/`: the test loads the dead page again (in the app Rust does it, `src-tauri/src/page_crash.rs`).
  The disk outlives the page: it is put into the storage of the tab before the page goes away. A page that fell with
  a project open says so once, over the list, and offers to return to the project.
- `system-menu.spec.ts`: a test cannot see the menu, so it reads whether `contextmenu` was refused.

## tests/e2e/projects

Browser tests of the list of projects and of what happens to a project's files.

- `bars-area/`: the numbers are those of the requirements (a third of the window, 220 and 112 px), and what
  is on the screen is asked from the points of the page. "The same pixels as before the change" is not tested here:
  it needs the tree before the change.
- `hold-enter.spec.ts`: headless Chromium makes no auto-repeat of its own. Playwright sends `keydown` with
  `repeat: true` when `keyboard.down` is called for a key that is already down, so a hold is modelled as a `down`
  every 33 ms. The test checks that repeats reached `btn-back` after the 400 ms window.
- `list-focus.spec.ts`: the reading of the projects folder waits for `releaseList`, and every move of the focus is
  recorded, so a focus that went away and came back is seen. The cases with a real crash of the page are in
  `platform/page-restart/`.

## tests/e2e/editor: the measurements on 500 nodes

`performance.spec.ts` measures the main thread time of a series of gestures (CDP `Performance`, `TaskDuration`). It grows
linearly with CPU speed, so after calibration it does not depend on the machine, and it has no cliff: a long task counts
only from 50 ms, and the sum of such tasks jumped on a slow machine (CI: 681-889 ms on typing against 0-84 locally).
The step to paint and the long tasks are only printed: a step is a multiple of the 16.7 ms frame (typing 4 frames
against 11, dragging 3 against 3-12), so no limit with a margin of 1.5 on both sides fits, and the largest step of a
broken build (433-631 ms) was even below the former limit of 1000.

The measurement behind the limits (CPU x4 after calibration, median of five samples over three runs; three runs each
with a simulated machine 2 and 3 times slower gave the same numbers within 6 %), in ms:

| series                 | healthy code | broken (node cache / link cache) | limit | margin down / up |
| ---------------------- | ------------ | -------------------------------- | ----- | ---------------- |
| dragging               | 563-664      | 3753-4140 / 3288-3676            | 1500  | 2.3 / 2.2        |
| selecting              | 169-205      | 602-640 / 595-616                | 350   | 1.7 / 1.7        |
| typing nine characters | 326-365      | 1914-2141 / 1755-1867            | 800   | 2.2 / 2.2        |

A series of five samples is noisier on CI than the margin allows: in 21 CI attempts the healthy median of selecting was
264 ms on slow runners and 301 ms on fast ones, within one machine 186-399 against the limit of 350, with `stretch`
nearly always 1.00; selecting was falsely red in 3 records of 42 and dragging in 1 of 42 (1502 against 1500). So a
median at or above the limit is not yet a verdict: the calibration runs again, a second series with the same warm-up is
taken and the median of all ten samples is compared with the limit stretched by the larger `stretch`. Both series are
printed (`series=1`, `series=2`) with a `verdict` line. "Repeat and pass once" was rejected: a regression of x1.5 would
pass in about a third of the cases. A healthy run takes no second series.

## tests/e2e/contracts: measurements

The `nfr-*.spec.ts` suites of contracts. The thresholds and the method are in docs/contracts/architecture.md (5.1
"thresholds", 5.3 "method") and docs/contracts/requirements.md (6). Their numbers are a verdict in CI only; CI reads
the lines the suites print, so keep their wording. Shared helpers: `support/nfr.ts` and `support/measure.ts`.

- **Time of typing, scrolling, transitions and autosave** (`nfr-time-edge200`, `-entry`, `-prod`). An absolute limit is
  checked on the production build only (project `nfr-prod`), with the CPU slowed to the reference speed. A transition is
  timed in the page (`timeTo`); polling from the test side gives steps of 100 ms. The autosave window runs from "Saving"
  to "Saved" plus two frames, and an undo between runs stays outside it. HEAVY1 has no limit, only numbers.
- **Series and verdict** (`verdict` in `support/nfr.ts`). A first median within the limit times the stretch of its
  calibration passes. Otherwise the calibration is repeated on a clean page and a second series is taken: with slowdowns
  within `POOL_TOLERANCE` of each other the pooled median is judged against the larger stretch, else the second series
  alone against its own limit. In `nfr-prod` a `NFR reference` line is printed from the same clean page.
- **Time of reading a file** (`nfr-time-numbers`). The median of the doubled file against the median of the file. A
  ratio above the limit is measured once more, and all ten samples count then.
- **Bundle size and cold start** (`nfr-bundle-size`). The index chunk plus the bigger translation pack, as in
  check:size. Both builds, of this tree and of the commit before contracts (from `git archive`, the tree of the
  repository is not touched), use the `node_modules` of this tree and are served by request interception.
- **Export** (`nfr-export-markdown`). The builds of this tree and of v0.1.0 run on two pages with the same slowdown,
  their samples in turn. The sheet is placed by the `?storage=session` snapshot, as 0.1.0 has no `putFile`.
- **DOM size** (`nfr-mem-dom`). The whole document is counted. The list of 50 and the detail are EDGE200 with the hot
  edge cut to 50 contracts, its big contract given 20 responses and an example of 1000 lines of at least 100 KB.
- **Heap** (`nfr-mem-heap`). A sample follows two garbage collections. The schema view is compared by the minimum of 16
  or more samples, the view opened anew between them, as different openings give different heap levels
  (docs/measurements/contracts-s0.md). The base PERF500 holds the same bytes of the contracts file as PERF500-C: in the
  web build the file lies in the memory of the page, in the app on disk. The text of the file is an external string
  outside `JSHeapUsedSize`, so `textBytes` counts it apart with the same threshold.
- **Heap after a cancelled read** (S-01.13). "Before" and "after" are one opening of the sheet with the edge selected;
  only the file read differs, 5 contracts or all of them. The stack counter of React is pinned (`openPinned`) and the
  project is opened again after it, or the same point varies by megabytes with the speed of the processor. The first
  reads warm up the JIT; the minimum of two reads and the median of three pages remove a rare jump. Each page is new,
  because a document held in one slot shows at the first read only.

## tests/editor/stale-project: random runs with an acting program

`move-random.test.ts` plays random runs through the session: the person edits, saves, renames, deletes, leaves or closes,
and before any call of the storage another program takes the entry of X out, erases or replaces its files, and any call
may fail. The rules are judged by the events and the disk alone. In part of the tests the user also acts in the middle of
an action, and every run goes once more with contracts of an edge that no sheet has. One save may say "saved" over other
contracts: that of an unedited X that is gone, when it finds the sheet of X on the disk. Each case that a rule lets
through is counted by `note('let: …')`. The last part of the runs begins with `drawRefusal`: a sheet of another schema or
a newer one, or such contracts, lie in the place of those of X when it is saved, and the edit is undone. In half of them
the next save is refused for another reason (the disk fails, or the sheet is not of X either). "Saved" after
such a refusal is a failure, and so is a save that writes over the sheet of X that came back while nothing is edited,
and so is "saved" while the last write of a part has put on the disk an edit undone since;
the last 15 % of the runs begin with `drawForeign`: edits over a sheet of another program, with a call refused before it
lands or answered with an error after it. `copy-rules.ts` keeps its own account of what the window has read and written:
a sheet out of that account is copied byte for byte before it is written over, one in it never is, and the bar names a
copy that lies there.
`move-random-chains.test.ts` keeps two such chains step by step. A failure is cut down to the shortest run. `ACC_RUNS` and `ACC_SEED` ask for more
runs, `ACC_ONLY` for some runs by number, `ACC_COUNTS` prints the counters.

## tests/e2e/canvas: forced colors

The sheet, the bars over it and the sheet picture in the high contrast mode (`forced-colors: active`). The expected
colour is taken from a sample painted with the same system colour inside the same container (`Highlight` is
translucent and differs inside the sheet), not from a number. Each colour is compared twice: as computed and by the
points of a screenshot. Chromium emulates the mode; the look outside the mode is not held by this set.

## tests/e2e/canvas: sheet limit

The yellow bar with the number of nodes and bends beyond the sheet limit of 8000: opening, edits that change the
number, its cross and the neighbouring bars. Texts and numbers are counted by hand.

## tests/e2e/canvas: view of the sheet after contracts

After going back from the contracts view the sheet view matches the former one within 1 px (x, y, zoom), the
sampled link stays selected, and no frame with a fitted view shows between the sheet and the final view.

## tests/e2e/export: links with bends

A link whose bends lie far from the nodes is wholly visible in the real PNG and SVG of the export window; without
bends, or with bends inside the node frame, the picture frame is unchanged. The oracle is counted by hand from the
layout: sheet width W = span_x*1.25 + 96, height above the title block H = span_y*1.25 + 96 (at least 352 by 192),
where span is the node span or twice the reach of the farthest bend from the centre of the node frame. The canvas
fits the nodes at zoom 1 in the middle, so a sheet point (x, y) lies at (W/2 + x - cx, H/2 + y - cy). A node is
184 by 64 and a PNG has pixel ratio 2. Cases: W1 bend above (row y=-600, x 240..424), W2 below (y=700), W3 left
(column x=-600), W4 right (x=800), W5 bends inside the node frame (926 by 192), W6 no bends (926 by 192, no ink
where the far segment would be: the detector control).

## tests/e2e/export: ellipsis of a cut name

A node name cut in the exported picture ends with an ellipsis on its second line, as on the sheet. Checked twice:
the SVG carries the line clamp rule and embedded fonts and, drawn in a page, has no capital tops at the right of the
second line; the PNG shows the same. The first line is the control.

## tests/e2e/export: layout of the export window

The panel is 600 px wide in a 1440 by 900 window; the folder path and the choose button share a row, the button on
the right; a long path does not push the button out of the row or the panel; at a 500 px window the panel is not
wider than the window.

## tests/e2e/export: theme of the PNG

The PNG follows the current application theme: a light theme gives a light sheet, a dark one a dark sheet, with the
grid dots in the grid colour of the theme and the title block. Expected colours are written by hand from tokens.css
(light: --color-canvas #eef0f3, --color-grid #c3c9d2; dark: #1a1d22, #343a44), grid dots within 2 per channel.

## tests/e2e/export: export window

The export window in the web build with `?storage=session`: projects are put into the snapshot before loading and
the written files are read back from it. Case numbers X2 and X8-X19 are those of tests/export/TEST-CASES.md.

## tests/e2e/export: folder of another project

The folder of the open project holds another project: the window "Export" must not offer a folder inside it, nor
write there. The built application with a fake Tauri; the texts are typed by hand.

## tests/e2e/export: one language per export

A whole export is in the language the window had at the press of "Export", including two switches in a row. A person
cannot switch during an export, so `setLanguage` is called in the page, and the moment is held by a delayed file, a
delayed storage read or the appearance of the sheet, not by time. Labels are compared with every string of the
locale files on disk. Cases X20-X26: tests/export/TEST-CASES.md.

## tests/e2e/export: PNG the browser refuses

The browser refuses to decode or load the intermediate picture: the PNG export ends with a failure instead of
waiting for ever. The answers are faked: `HTMLImageElement.prototype.decode`, the `src` setter and
`requestAnimationFrame` are replaced in the page. No hashes here: an export is compared with itself and with a
drawing the page makes from the SVG export of the same schema. The limit on the decode time has unit tests in
src/export/image/export-image.test.ts.

## tests/e2e/contracts: the sheet with contracts

`nfr-time-sheet.spec.ts`: the thresholds are in docs/contracts/architecture.md (5.1, 5.3). PERF500 and PERF500-C lie in
one storage and are opened in turn in one page. The actions of the busy-time check repeat those of
`tests/e2e/editor/performance.spec.ts` (the typed name is shorter), and every sample ends with the autosave done.

A series is a warm-up and the median of the samples. A ratio above the limit gets a new calibration and a second series
in the reverse order, judged by the pooled medians (`ratioVerdict`, `PLANS`, `alternated`). The second series is the
wide one, as it is taken only after a failure. The short and noisy selection and typing take three blocks in the first
series too, so that a slowdown of 1.3 times does not pass it by chance.

## tests/e2e/contracts: the height of a description

`description-height.spec.ts`: the minimum width of a description is a number of the code, not the width of a one-line field
in the browser, which differs by machine (164 px in Chromium on macOS, 184 px on Linux). A substituted one-line field
is the measure of the columns: the table adds no shift to the description beyond the difference of the fields.

The growth allowed to the other columns includes `freed`: a description narrower than a one-line field gives its place
to the neighbours, but no more than the difference of their minimums. Otherwise a description squeezed by a grown
neighbour would itself justify that growth.

## tests/editor/held: random runs

The files of `random/` press, confirm and choose at random over a disk where any call may stop or be refused. A run is
fixed by its seed: the trace in a failure message is what the seed did. Counters say how often the runs met what they are
for; a counter under its threshold means the runs no longer reach that case. The sets of runs hold that:

- creation and queue: everything confirmed is carried out once, in the order of the presses, or its failure is told;
  the new schema is not opened over what is begun or confirmed; the latest way out goes last; one chosen before a
  failure does not go, one chosen after it does.
- unsaved changes (autosave off or cannot write): every change is on the screen or on the disk, or the user has answered
  "Don't save" to the question about it.
- gesture on the sheet: while the button is held X stays open and takes the change; the change is on the screen or on
  the disk, or given up by "Don't save"; nothing is written unasked with autosave off; the last way out is reached. A
  button held beside the sheet keeps nobody. A write started by a key during the wait is waited for, so a question never
  stands over a write under way, nor over a schema with nothing unsaved.
- operations under a gesture (names, deletions and a creation confirmed by keys): while a button is held and the open
  schema is not to be deleted, X is open and takes the mouse; with no button the sheet is closed under an operation that
  X was not changed under; what the gesture has put into X is on the disk at the end; the new schema is open exactly
  when nothing changed X.

## tests/editor/stale-project: scripted losses of a schema

The other suites of the folder script one loss each: another program moves, erases or replaces the files of the open schema X
at a named call of the storage, and what lies on the disk is read past the application. The stages are shared: `stage/index.ts`
(a project in memory), `move.ts` and `whole.ts` (both files of X wherever they lie), `loss.ts` and `undone.ts` (an edit
undone while the loss is found), `orphan/room/index.ts` (a real folder whose contracts file has an edge the sheet lacks).
A helper that only checks is named `expect…`.

## tests/e2e: the page stays still

`contracts/page-still.spec.ts` and `editor/page-still.spec.ts`, with the shared measures of
`contracts/support/page-still.ts`. In the contracts view only its own area scrolls: the page is no taller and no wider
than the window, is not scrolled, and the header stays at the top. A measure is taken after eight still frames, and
each check of the page has a control that the area itself does scroll, or it would prove nothing.

## tests/e2e/contracts: undo

`undo-contracts.spec.ts` and `undo-schema.spec.ts`. The result of an edit is read from the contracts file in the storage
after autosave, and whether undo is available from the button of the top bar and its hint (docs/contracts/ux.md 5).
After undoing the removal of a link or a node, the schema file and the contracts file are byte-equal to the state before
the removal, once saved. Export is held by `export-*.spec.ts`, compatibility by `compat-*.spec.ts`.

## tests/editor/sheet-copy and tests/e2e/save/sheet-copy: the sheet changed by another program

The session runs over a real folder (`orphan/room`), and another program writes the sheet of the open diagram at a named
call of the window. The oracle is the folder, the words typed from the accepted picture and the list of every bar shown.
`released.test.ts` watches what the session gives to the storage and gets back by `WeakRef`, after a forced collection. In
the browser the built application has a fake Tauri; its disk drops a BOM, so the byte check with one is in the session.

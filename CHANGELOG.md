# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- In the English interface, contracts, the undo step and file messages now say “diagram” too; they used to say “schema”.

### Fixed

- A diagram file changed outside the app (git, sync, an edit by hand) while the diagram is open is no longer overwritten without a copy: the changed file is copied next to it before the save, and a yellow bar names the copy.
- A contracts file with an entry written twice (both sides kept in a git merge) no longer loses one of them silently: before the first save the previous file is copied next to it, and a yellow bar names the copy.
- When the diagram or its contracts exist only in the window, the question before leaving or closing now says so, with or without unsaved changes; when only the contracts are missing from disk and the diagram has unsaved changes too, it speaks of both.
- A contracts file changed outside the app (git, sync, an edit by hand) while its diagram is open is no longer overwritten without a copy: the changed file is copied next to it before the save, and a yellow bar names the copy.
- When the contracts file was meanwhile replaced by one from a newer version of the app or by that of another diagram of the project, the save no longer overwrites it: it fails and says why.
- Deleting a diagram no longer erases a contracts file that lies where the file of that diagram should be when it belongs to a diagram that is not in the project (left there by git, for example). The file that stays does not bring the deleted diagram back.
- Deleting a diagram no longer erases a file that lies where the file or the contracts file of that diagram should be when it holds a diagram that is not in the project (one from another git branch, for example): the file stays, and a yellow bar says so.
- A contracts file that lies where the file of a diagram should be is no longer overwritten by the save of that diagram: the save fails and names the file, and the edit stays in the window.
- After a save that failed because a foreign or newer file lies in place of the diagram or its contracts, Undo no longer shows “Saved”: the diagram or the contracts stay unsaved until they are on disk, and leaving or closing asks first.
- When the diagram or its contracts exist only in the window, the red bar after a failed “Save” on leaving and the message after the editor screen crashed now name them instead of speaking of unsaved changes.

## [0.1.1] - 2026-12-29

Second release. **Alpha:** expect rough edges; data formats and features may still change. The main change is contracts on connections.

### Added

#### Contracts on connections

- A selected connection has a “Contracts (N)” button that shows how many contracts it has and opens a contracts view in place of the sheet; “Back to schema” returns to the sheet.
- Each of the six connection types has its own contract form, from an HTTP request with its responses and errors to a gRPC call, a WebSocket exchange, a message, a storage operation or a generic operation.
- Contracts describe fields with types, nesting, required marks and descriptions, examples, errors and who is responsible for what; an “Interaction” diagram shows the exchange between the two sides.
- An unfinished contract can be saved: warnings under the fields point at what is missing or looks wrong.
- A queue message is shared by all connections of that queue that have the same channel and name: its content is edited once, renaming it asks first, and a merge with an existing message is announced with “Undo”.
- Two Async connections through one queue can be selected together to read the chain of messages that one side publishes and the other reads. A message with the same channel and name that is described differently on the two connections is reported there, even when the two share no message.
- Contracts can be filtered, reordered, duplicated and deleted with “Undo”; undo and redo are shared with the sheet.
- A selected connection can be turned around with “⇄ Reverse”, and its contracts turn with it; changing a node to a type without connections says how many contracts will be removed.
- Contracts are kept next to the diagram in `schemas/<name>.contracts.json`; a diagram without contracts gets no such file, and the format is described in `schema/contracts.schema.json`.
- A damaged contracts file or one from a newer version does not stop the diagram from opening and is not changed on its own; “Start over” on a damaged file keeps a `.bak.json` copy, and a contract of an unknown form is shown read-only and kept.
- Switching git branches no longer makes a diagram’s contracts disappear: opening the project leaves contracts files alone. Before a save would overwrite another diagram’s contracts file, that file is copied next to it as `<name>.contracts.<UTC time>.bak.json`; to bring its contracts back, rename the copy without the time and `.bak`. The message about that copy names the other diagram and the file name to use. Contracts of connections that are not in the open diagram (another branch, a file edited outside the app, a connection deleted earlier) are not lost either: the file is copied before the save that would remove them.
- Deleting a diagram keeps a contracts file whose `schemaId` names another diagram.
- The Markdown spec gets a section with the contracts and queue messages.
- The list of messages in “Add message” on a queue connection scrolls on its own, so the title and buttons stay in view.
- Contracts work from the keyboard and with a screen reader, in English, Ukrainian and Russian.

### Changed

- The frames of text fields, lists, segmented controls, choice cards and switches can now be seen in both the dark and the light theme.
- The window that reports unsaved changes after you leave the editor now says that changes were not saved, not that the diagram was not saved.
- Starting the app while it is already open no longer opens a second window: the open window is brought to the front, and nothing in it changes. Two projects can no longer be open side by side in two windows. After updating, close all windows of the app and open it once: next to a still open earlier version the new one opens a window of its own.
- The page inside the app window can no longer be reloaded by accident and lose unsaved work: on Windows F5 and Ctrl+R do nothing, and the right-click menu, which offered “Reload”, now opens only in text fields and on selected text. On Windows the browser’s own page search (Ctrl+F) and printing (Ctrl+P) are gone together with the reload keys.
- A series of arrow presses on a bend handle is undone in one step, like moving a node.
- The sheet now has a limit of 8000 px from its origin in every direction: dragging, arrow keys, new nodes and new bends stop there. A diagram that already goes further opens unchanged, and each node or bend beyond the limit stays where it is until you move it; a yellow bar says how many there are.
- On Windows, a projects folder typed into the settings by hand without a drive letter (for example `\Users\me\Documents`) is no longer accepted: saving and removing there fail.
- `start.command` (macOS) now finds a running copy of the app in any folder before it installs or updates, and stops instead of updating a copy that is not the one you are using.
- Opening a diagram now says in a yellow bar how many saved positions of missing nodes or edges it removed, and the message about edges removed from notes is such a bar too: both stay until you close them or leave the diagram. Opening itself does not rewrite the file.
- Yellow bars above the sheet take at most a third of the window and scroll inside that area, so the sheet and the red error bars below them stay visible.

### Fixed

- When another project takes the place of the open project's folder (sync, an archive, git), the app now writes, creates and deletes nothing in it and says why. Before, the first save replaced that project's `project.json`.
- A node can be dragged from the palette onto the sheet in the app window on Windows. In 0.1.0, judging by the sources, the window kept the drop for itself there, and only a click or Enter added a node. Not checked on real Windows.
- A file or a link dropped into the window from outside opens nothing and changes nothing. Dragged text is inserted only into a text field.
- When the page inside the app window crashed on Windows or Linux, the window could be left showing an error or nothing, with no way to close it. Now the app loads the page again, on the list of projects, and the window closes as usual. Edits that were not saved are lost. If a project was open when the page crashed (on macOS too), a message says so once and offers to open that project again; it does not open on its own. If the page cannot be loaded again, the window closes on the first request, without a question.
- Saving, renaming or deleting a diagram no longer overwrites or removes the file of another diagram, when the files were swapped by hand or the project was changed by another window or program.
- Saving edits to a diagram that was removed from the project outside the window brings it back under the same name, in a new file if its old one is taken, and no longer leaves a project that does not open. The app now says so: a window tells you that your edits were saved as a separate diagram, and with nothing to save a yellow bar offers “Save diagram”.
- A diagram removed from the project outside the window leaves the list the next time the app writes to the project, unless it is the open one, and opening, renaming or “Start over” says that it was removed instead of asking you to check a file or folder.
- A project in which several diagrams in `project.json` point to one file now opens instead of being called damaged: the diagram that is in the file stays, a yellow bar names those removed from the list, and `project.json` is corrected on the next save. If the app cannot tell which diagram is in the file, the project stays closed, as before.
- A `project.json` that cannot be read (damaged, or written by a newer version) is no longer overwritten by the app: the save fails and says why.
- A change made to the top level of `project.json` while the project is open (its name, its creation date, a field the app does not know) is no longer undone by the next save. The app keeps what is in the file and shows the new name after that save.
- When a diagram file was written but `project.json` could not be updated, undoing the edit no longer shows “Saved” while the undone edit is still on disk.
- Large or very precise numbers in fields the app does not know are no longer changed when it rewrites a diagram file or `project.json`.
- With autosave off, going back to the projects or opening another diagram while a save is under way now waits for it, and asks about unsaved changes only if some are left.
- Asking the app to close again while its window is still on the way out no longer repeats the question about unsaved changes, and the screen takes no edits until every attempt to close the window has failed.
- Enter and Esc that finish composed (IME) input no longer create a project, save a diagram name or cancel typing it; holding Enter or Esc in a diagram name, or Enter in a new project name, no longer repeats the command. A held Enter or Space no longer opens and closes a question or a list over and over, or flips a switch back and forth.
- Dragging a bend is no longer cut short by another mouse button, the middle button no longer moves the sheet meanwhile, and a bend removed during the drag does not come back.
- While the screen is busy (a diagram is being opened, created, renamed or deleted, or saved before you leave it), Delete and Backspace no longer remove anything and the palette adds no node.
- A first diagram that is slow to load no longer replaces the one you have opened or created meanwhile, losing its unsaved edits, and no longer closes an open name field or delete question.
- Changes made while a new diagram is being created, such as dragging a node right after “New diagram”, are no longer lost: the diagram you are editing stays open, and the new one is added to the list. A node type taken from the palette meanwhile is no longer lost: it goes into the diagram that is open afterwards. An open name field, delete question or export window is no longer closed by the new diagram.
- “Undo” and “Redo” keep the keyboard focus after the last step.
- Export no longer overwrites one file with another (a diagram called “Index”, or a single diagram exported into the project's export folder), no longer freezes on very long runs of spaces, and a failure while preparing a file now names it.
- When the picture cannot be drawn (not enough memory, or the browser cannot read it), export now reports the failure instead of writing an empty PNG and reporting success or waiting forever; an earlier file stays as it was. PNG export from a minimized window no longer waits for the window to be shown.
- A diagram file that is refused only for using a reserved word (`constructor`, `prototype`, `__proto__`) is no longer called damaged: opening, renaming and export name the section, the word and the file, and ask you to replace the word.
- Renaming a diagram near the bottom of a long list no longer scrolls the whole window and moves the header out of view.
- An automatic route no longer gains an extra crossing with itself when a hairpin turn is straightened.
- A PNG of a large diagram is no longer shrunk by the empty space around it: the picture is framed by what is drawn.
- A new node no longer lands exactly on top of another one.
- The “changes could not be saved” bar now goes away by itself once nothing is left unsaved.
- A project list that finishes loading no longer takes the focus from an open window or a button, so a project name being typed is not lost and Enter does not open another project.
- In Windows high contrast mode switches can be seen.
- In Windows high contrast mode you can now see what is selected: the format in the export window, the open diagram, the selected node, the item in an open list and the node a new connection goes to. The sheet follows the system colours, a red error bar looks different from a yellow warning, and exported pictures keep the colours of the app theme. Not checked on real Windows.
- When a diagram’s file holds another diagram (files moved or copied by hand, with git or by sync), opening, renaming and export now say so and ask you not to delete it, instead of calling the file damaged. Deleting a diagram whose file holds another one of the project keeps the file and tells you which name to give it back.
- When the folder of the open project now holds another project, export no longer offers a folder inside it: you have to choose another one.
- The whole export comes out in one language, the one the export window was in when you pressed “Export”, even if you change the language while it runs.
- A long name without spaces now wraps inside a window and in a red message above the sheet, where it used to make the page scroll sideways, and a window taller than the screen can be scrolled to its buttons.
- Choosing another diagram, or deleting the open one, no longer throws away what you began in the meantime: a name field or delete question in the diagram list stays open, and an export window opens for the new diagram.
- After you choose another diagram, Enter no longer takes you back to the projects: the keyboard focus stays on the chosen diagram.
- While the app is still opening, renaming or deleting a diagram, what you do next is no longer silently ignored: a name or a deletion you confirm, and another diagram or the way back to the projects you choose, are carried out right after it.
- A node you are still dragging, or a connection you are still drawing, is no longer lost when you choose another diagram, go back to the projects, rename or delete another diagram, or create a new one from the keyboard: the sheet stays usable until you release the mouse button.

### Known limitations

- Windows and Linux builds have not been checked by hand.
- The manual checklists for the desktop window are not completed. Contracts have been checked by automated tests in a browser, not accepted by hand in the app window.
- Screen reader support is checked by roles and names in automated tests, not with a real screen reader.
- The builds are not signed: macOS has an ad-hoc signature only (no Developer ID, no notarization) and Windows may show a SmartScreen message. See "First launch of an unsigned build" in the [README](README.md#first-launch-of-an-unsigned-build).
- Data formats may change between versions.

## [0.1.0] - 2026-12-18

First release. **Alpha:** expect rough edges; data formats and features may still change.

### Added

#### Projects and storage

- Projects and diagrams are kept on disk as folders of JSON files; the projects folder defaults to `singularity-system-design` inside Documents and can be changed in the settings.
- Projects screen: recent projects first, a warning for a duplicate name, a new project opens at once, the folder name is shown next to projects with the same name, a damaged project is listed with a readable reason.
- Files are written atomically and through one write queue per project; leftover temporary files are cleaned up when a project is opened.
- The app window may only write through the app's own commands; deleting project roots and settings folders is refused.
- Closing the window, Cmd+Q, Dock "Quit", logout and restart on macOS ask about unsaved work first.

#### Sheet editor

- Typed model of a diagram with undo and redo; one gesture is one history step (dragging, deleting nodes and links together).
- Palette of node types; a node dropped from the palette or added with Enter is selected and placed clear of other nodes.
- Selection with Shift+click and Cmd/Ctrl+A, arrow-key moves, zoom shortcuts (Cmd/Ctrl + `=`, `-`, `0`, Shift+1).
- Dialogs block the sheet shortcuts, so Delete and undo do not change the diagram behind an open window.

#### Nodes and connections

- Eight node types: Client, Service, Database, Queue, Cache, Gateway, External and Note, each with a name, description and technology.
- Connections between nodes with a direction, a label and a description; a connection from a node to itself is allowed, an exact duplicate is refused.
- Six connection types: HTTP, WebSocket, gRPC, Async, Data and Generic.
- Connection labels are drawn above all lines; clicking a label selects the connection; long labels wrap onto several lines, and the full text is also shown in a tooltip.
- Connections between the same pair of nodes (different types, opposite directions) run as parallel lanes one grid step apart, with labels spread by their measured height.

#### Bends and routes

- Manual bends on a connection: double-click the line to add one, drag a handle to move it, double-click or Delete to remove it; hollow placeholders on the segments of a selected connection show where a bend can be added.
- Keyboard control of bends: Tab between handles, arrow keys move by one grid step, Shift makes the step four times larger.
- Orthogonal routes with rounded corners that go around nodes; a hairpin turn is removed by shifting a leg by one grid step.
- Bends are stored in the diagram file in sheet coordinates and survive reading and writing unchanged.
- The ids `__proto__`, `constructor` and `prototype` are reserved; a file that uses one is not opened and is left unchanged.

#### Inspector

- Properties panel for the selected node or connection, with the list of the node's connections.
- "Reset bends" returns a connection to the automatic route in one history step.
- Unknown properties of a node or connection are shown read-only in "Other properties".
- Inspector fields are read-only while a dialog is open, so native undo in a dialog field does not change the diagram.

#### Themes and languages

- Dark and light themes, or follow the system.
- Interface in English, Ukrainian and Russian; the document language follows the interface language.
- Settings window with the theme, the language, the projects folder and the autosave switch.

#### Export

- Markdown spec for an implementer: nodes with types and descriptions, connections with directions; it does not depend on bends.
- PNG and SVG images of a diagram in the colors of the current theme, with bends drawn.
- Export of the whole project: one Markdown file per diagram and an `index.md`; the chosen folder is remembered between launches.

#### Autosave

- Autosave can be switched on or off; Ctrl/Cmd+S saves explicitly.
- The status line shows the real state ("Saving", saved, failed) and write errors are reported with the path in the interface language.
- Leaving a diagram with autosave off asks "Save / Don't save / Cancel"; edits are flushed when the editor screen is closed.

#### Installation and release

- Release builds for macOS (Apple silicon and Intel), Windows 64-bit and Linux 64-bit (AppImage and `.deb`) are built by a workflow on a `v*` tag, together with a `SHA256SUMS` file.
- `start.command` (macOS) and `start.bat` (Windows) download the latest release, verify its checksum, install it into the user folder without administrator rights and start the app; on later runs they offer an update and keep the installed version if an update fails.
- README with the install guide, the first launch of an unsigned build and the location of your data; step-by-step instructions in `docs/install.md`.

### Known limitations

- Windows and Linux builds have not been checked by hand; the Windows launcher's install folder has not been confirmed on a real machine.
- A manual run of the desktop window has been postponed; the desktop checklists are not yet completed.
- The builds are not signed: macOS has an ad-hoc signature only (no Developer ID, no notarization) and Windows may show a SmartScreen message. See "First launch of an unsigned build" in the [README](README.md#first-launch-of-an-unsigned-build).
- Data formats may change between versions.

[0.1.1]: https://github.com/Kostik2702/singularity-system-design/releases/tag/v0.1.1
[0.1.0]: https://github.com/Kostik2702/singularity-system-design/releases/tag/v0.1.0

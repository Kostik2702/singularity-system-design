# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Starting the app while it is already open no longer opens a second window: the open window is brought to the front, and nothing in it changes. Two projects can no longer be open side by side in two windows. After updating, close all windows of the app and open it once: next to a still open earlier version the new one opens a window of its own.
- The page inside the app window can no longer be reloaded by accident and lose unsaved work: on Windows F5 and Ctrl+R do nothing, and the right-click menu, which offered “Reload”, now opens only in text fields and on selected text. On Windows the browser’s own page search (Ctrl+F) and printing (Ctrl+P) are gone together with the reload keys.

### Fixed

- A node can be dragged from the palette onto the sheet in the app window on Windows and macOS. In 0.1.0 the window kept the drop for itself there, and only a click or Enter added a node.
- A file or a link dropped into the window from outside opens nothing and changes nothing. Dragged text is inserted only into a text field.
- When the page inside the app window crashed on Windows or Linux, the window could be left showing an error or nothing, with no way to close it. Now the app loads the page again, on the list of projects, and the window closes as usual. Edits that were not saved are lost. If the page cannot be loaded again, the window closes on the first request, without a question.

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

[0.1.0]: https://github.com/Kostik2702/singularity-system-design/releases/tag/v0.1.0

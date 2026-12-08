# Singularity System Design

A desktop editor where a developer builds a technical specification of a system as diagrams: nodes and the connections between them. Unlike a drawing tool, a diagram here is a model: every node and connection has a type and a meaning, so a plain-text spec can be produced from it without guesswork. The finished spec is meant to be handed to an implementer, such as Claude Code or another agent.

**Status: proof of concept, early version (0.1.0).** Expect rough edges. Data formats and features may still change.

![The editor with a diagram of several nodes and connections](docs/images/editor.png)

## Install

The app is not code-signed (see [First launch](#first-launch-of-an-unsigned-build)). Step-by-step instructions with more detail are in [docs/install.md](docs/install.md).

### 1. One file: `start.command` (macOS) or `start.bat` (Windows)

You need the file from this repository: `start.command` for macOS, `start.bat` for Windows. Each launcher:

- downloads the latest release from GitHub (a few megabytes);
- checks the download against the release checksum list (`SHA256SUMS`);
- installs the app into your user folder, with no administrator rights;
- starts the app.

On later runs it checks for a newer release, asks whether to update, and starts the app.

|         | Installs into                                     | How to run                   |
| ------- | ------------------------------------------------- | ---------------------------- |
| macOS   | `~/Applications/Singularity System Design.app`    | double-click `start.command` |
| Windows | `%LOCALAPPDATA%\Singularity System Design` (note) | double-click `start.bat`     |

Windows note: `start.bat` chooses this folder and passes it to the installer; this has not been confirmed on a real machine yet.

**macOS: if double-clicking `start.command` does nothing.** A repository downloaded as a ZIP from the browser marks `start.command` as downloaded from the Internet, and macOS may then refuse to run it on double-click. Run it from Terminal instead: type `bash ` (with a space), drag `start.command` into the Terminal window, press Enter. A second way, not verified in our check: remove the mark from the unpacked folder with `xattr -dr com.apple.quarantine <folder>` (it switches off the system check for every file in the folder), then double-click again. A `git clone` does not have this problem.

### 2. Download a file by hand

Open the [latest release](https://github.com/Kostik2702/singularity-system-design/releases/latest) and pick the file for your system:

| System                        | File                                                 |
| ----------------------------- | ---------------------------------------------------- |
| macOS, Apple silicon (M1+)    | `Singularity-System-Design-macos-aarch64.dmg`        |
| macOS, Intel                  | `Singularity-System-Design-macos-x86_64.dmg`         |
| Windows 64-bit                | `Singularity-System-Design-windows-x86_64-setup.exe` |
| Linux 64-bit, any distro      | `Singularity-System-Design-linux-x86_64.AppImage`    |
| Linux 64-bit, Debian / Ubuntu | `Singularity-System-Design-linux-x86_64.deb`         |

On Linux the app needs `xdg-user-dirs` to find your Documents folder; on a minimal system install it and run `xdg-user-dirs-update` once. See [Linux in the install guide](docs/install.md#linux).

The macOS `.app.tar.gz` files (`-macos-aarch64.app.tar.gz`, `-macos-x86_64.app.tar.gz`) hold the same app as an archive; the launcher uses these. `SHA256SUMS` lists the checksum of every file. Step-by-step instructions, including how to check a checksum: [docs/install.md](docs/install.md).

### 3. Build from source

Requirements: Node.js 24 and npm, and the Rust toolchain (stable; the crate needs Rust 1.92 or newer). Tauri also needs system libraries; see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```
git clone https://github.com/Kostik2702/singularity-system-design.git
cd singularity-system-design
npm ci
npm run tauri build
```

The installers and the app are written to `src-tauri/target/release/bundle/`. For a development run with the window: `npm run tauri dev`. Checks: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`.

## First launch of an unsigned build

The builds are not signed with a paid developer certificate, so the system may ask you to confirm the first launch.

- **macOS.** The app has an ad-hoc signature only: no Apple Developer ID, no notarization. The launcher downloads with `curl`, which does not add the "downloaded" mark; an app fetched that way started without a prompt in our check. If you download the `.dmg` or `.app.tar.gz` with a browser, macOS marks the app as downloaded and asks for confirmation (the exact dialog has not been checked yet): open System Settings, Privacy & Security, and use "Open Anyway" for Singularity System Design. Alternative: `xattr -dr com.apple.quarantine "/Applications/Singularity System Design.app"` (use the real path of the app). This switches off the system check for that app, so do it only for a file whose checksum you have verified.
- **Windows.** The installer is not code-signed. Windows may show a SmartScreen message ("Windows protected your PC"); choose "More info", then "Run anyway". Installed with `start.bat`, the message may not appear, because the launcher downloads the installer itself. The Windows steps have not been confirmed on a real machine yet.

Details and screenshots: [docs/install.md](docs/install.md).

## Connection bends

A connection can be given manual bends. Select it, then double-click the line to add a bend; drag a handle to move it, double-click it or press Delete / Backspace to remove it. With the keyboard: Tab moves between handles, the arrow keys move a bend by one grid step, Shift makes the step four times larger. "Reset bends" in the properties panel returns the automatic route. Bends are stored in the diagram file in sheet coordinates and do not move with the nodes; PNG and SVG exports draw them, the Markdown spec does not depend on them. The ids `__proto__`, `constructor` and `prototype` are reserved: a file that uses one as an id is not opened and is left unchanged.

## Where your data is

By default the app keeps projects in the `singularity-system-design` folder inside your Documents folder. You can change the folder in the app settings. Each project is a subfolder with JSON files. The app settings are in a separate `settings.json` in the app's per-user config folder. Uninstalling the app does not delete your projects folder; on Windows the uninstaller may offer to delete the app settings.

## License

[MIT](LICENSE).

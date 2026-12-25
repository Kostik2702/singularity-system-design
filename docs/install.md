# Installing Singularity System Design

Singularity System Design is an early proof of concept (version 0.1.0). The builds are not code-signed, so macOS and Windows may ask you to confirm the first launch. This page walks through every way to install the app. For a short version see the [README](../README.md).

Images marked **PLACEHOLDER** are not real screenshots: they only show where a screenshot of a system window will go.

Contents:

- [Which way to choose](#which-way-to-choose)
- [macOS](#macos)
- [Windows](#windows)
- [Linux](#linux)
- [Opening the app while it is already open](#opening-the-app-while-it-is-already-open)
- [Check a downloaded file](#check-a-downloaded-file)
- [Build from source](#build-from-source)
- [If something goes wrong](#if-something-goes-wrong)
- [Uninstall](#uninstall)
- [Where your data is](#where-your-data-is)

## Which way to choose

| Way                                                        | Good for                                     | Systems               |
| ---------------------------------------------------------- | -------------------------------------------- | --------------------- |
| One file: `start.command` / `start.bat`                    | The easiest path; also updates the app later | macOS, Windows        |
| Download a file by hand from the [releases page][releases] | You want to see and control every step       | macOS, Windows, Linux |
| [Build from source](#build-from-source)                    | You are a developer and have the tools       | macOS, Windows, Linux |

[releases]: https://github.com/Kostik2702/singularity-system-design/releases/latest

Release files (all under `https://github.com/Kostik2702/singularity-system-design/releases/latest/download/`):

| File                                                 | For                                             |
| ---------------------------------------------------- | ----------------------------------------------- |
| `Singularity-System-Design-macos-aarch64.dmg`        | macOS, Apple silicon (M1 and newer): disk image |
| `Singularity-System-Design-macos-aarch64.app.tar.gz` | macOS, Apple silicon: the app as an archive     |
| `Singularity-System-Design-macos-x86_64.dmg`         | macOS, Intel: disk image                        |
| `Singularity-System-Design-macos-x86_64.app.tar.gz`  | macOS, Intel: the app as an archive             |
| `Singularity-System-Design-windows-x86_64-setup.exe` | Windows 64-bit: installer                       |
| `Singularity-System-Design-linux-x86_64.AppImage`    | Linux 64-bit: single-file app                   |
| `Singularity-System-Design-linux-x86_64.deb`         | Linux 64-bit, Debian and Ubuntu: package        |
| `SHA256SUMS`                                         | Checksums of all files above                    |

Not sure which Mac you have? Apple menu, "About This Mac": a chip named "Apple M1" (or M2, M3, and so on) means Apple silicon; "Intel" means Intel.

## macOS

### Way 1: `start.command`

What it does, in order: downloads the latest release for your Mac (a few megabytes), checks the download against the checksum list, installs `Singularity System Design.app` into the `Applications` folder inside your home folder (`~/Applications`; it is created if missing), and starts the app. It needs no administrator password.

1. Get `start.command` from the repository. The best way is `git clone https://github.com/Kostik2702/singularity-system-design.git`: the file keeps its "executable" flag and double-clicking works. If you use "Download ZIP" on GitHub instead, unpack the ZIP and continue with step 2.
2. Double-click `start.command`. A Terminal window opens and shows the progress.
3. If macOS refuses to run the file, see [the next section](#startcommand-does-not-open-on-double-click).
4. Wait for "Starting Singularity System Design...". The app window opens.

![Placeholder: Terminal window running start.command](images/placeholder-macos-terminal-start-command.svg)

Next runs: double-click `start.command` again (or open the app from `~/Applications`). The launcher checks for a newer release. If there is one it asks `Update now? [Y/n]`: Enter or `y` updates, `n` just starts the app you have. If a copy of the app is open from any folder, the launcher does not install or update; quit the app first. With `n` the open window is brought to the front (see [Opening the app while it is already open](#opening-the-app-while-it-is-already-open)).

#### `start.command` does not open on double-click

When the repository is downloaded as a ZIP in a browser, macOS marks `start.command` as "downloaded from the Internet" (the quarantine mark). macOS may then show a dialog instead of running the file, and the script does not start. (A `git clone` does not set this mark.) Two ways around it; the first is the simplest.

**Option A: run it from Terminal.** The mark does not matter there.

1. Open Terminal (Applications, Utilities, Terminal).
2. Type `bash ` (with a trailing space).
3. Drag `start.command` from Finder into the Terminal window; its path is typed for you.
4. Press Enter.

**Option B (not verified): remove the mark from the unpacked folder, then double-click.** In our measurement this did not work reliably, so use Option A first.

```
xattr -dr com.apple.quarantine <the unpacked folder>
```

Type `xattr -dr com.apple.quarantine ` and drag the folder into Terminal. The command switches off the system check for every file in that folder. The launcher itself does not remove this mark from its own file, because a script cannot do that for itself.

![Placeholder: macOS dialog about an app that cannot be verified](images/placeholder-macos-blocked-dialog.svg)

### Way 2: download by hand

1. Open the [latest release][releases] and download the `.dmg` for your Mac (`-macos-aarch64.dmg` for Apple silicon, `-macos-x86_64.dmg` for Intel).
2. Optional: [check the file](#check-a-downloaded-file).
3. Open the `.dmg`. A window shows `Singularity System Design.app` and a shortcut to the `Applications` folder. Drag the app onto that shortcut.
4. Eject the disk image, then open the app from `Applications`.
5. First launch: see below.

### First launch of the app on macOS

The app has an ad-hoc signature only: it is not signed with an Apple Developer ID and is not notarized. What macOS does depends on how the file arrived:

- Installed by `start.command` (the launcher downloads with `curl`, which does not add the quarantine mark): in our measurement macOS showed no dialog and the app started at once.
- Downloaded in a browser: the file carries the quarantine mark. In our measurement macOS started to show a system dialog and waited for an answer. The text of the dialog and its buttons have not been checked yet, so what you see may differ from this description.

If macOS blocks the app, confirm it once:

1. Try to open the app, then close the dialog.
2. Open System Settings, "Privacy & Security", scroll down to the Security section, find the line about Singularity System Design and click "Open Anyway". (The position and wording may differ between macOS versions.)
3. Confirm with your password if macOS asks.

![Placeholder: System Settings, Privacy and Security, Open Anyway](images/placeholder-macos-open-anyway.svg)

Alternative in Terminal: remove the mark yourself.

```
xattr -dr com.apple.quarantine "/Applications/Singularity System Design.app"
```

After this command the app started without a prompt in our measurement. It switches off the system check for this one app, so use it only for a file you have [checked](#check-a-downloaded-file) and trust. Use the real location of the app in the command.

## Windows

Requirements for `start.bat`: Windows 10 version 1803 or newer, 64-bit, with `curl.exe` (it is part of Windows 10 1803 and later).

### Way 1: `start.bat`

What it does, in order: downloads the latest installer (a few megabytes), checks it against the checksum list, installs the app for your user account only (no administrator rights, no questions), and starts the app.

1. Get `start.bat` from the repository (`git clone`, or "Download ZIP" on GitHub and unpack it).
2. Double-click `start.bat`. A console window opens and shows the progress.
3. Windows may show a SmartScreen message ("Windows protected your PC") for `start.bat` itself if it came from a browser. If it does, choose "More info", then "Run anyway". We have not seen this message on a real machine yet, so the wording may differ.
4. Wait. The installation is silent and the console shows "Installing for your user account. This can take a minute, please wait...": no installer window appears.
5. When the console says "Starting Singularity System Design...", the app window opens. The app is also in the Start menu.

![Placeholder: start.bat console window while installing](images/placeholder-windows-start-bat-console.svg)

Notes:

- The app goes to `%LOCALAPPDATA%\Singularity System Design`: `start.bat` passes this folder to the installer (`/D=`), unless the app is already registered elsewhere. The launcher also keeps a small file with the checksum of the installed installer in `%LOCALAPPDATA%\Singularity System Design Launcher`.
- On a Windows 10 without WebView2, the installer may need to download it first; this needs the Internet and some time. Windows 11 has WebView2.
- Next runs: double-click `start.bat` again. It asks `Update now? [Y/n]` when a newer release exists: Enter or `y` updates, `n` just starts the app you have.
- Hint: this launcher has not been run on a real Windows machine yet, so the Start menu entry above has not been confirmed either. If it fails, use Way 2 and tell the project owner.

### Way 2: download by hand

1. Open the [latest release][releases] and download `Singularity-System-Design-windows-x86_64-setup.exe`.
2. Optional: [check the file](#check-a-downloaded-file).
3. Run the file. Windows may show a SmartScreen message because the installer is not code-signed: choose "More info", then "Run anyway". This has not been confirmed on a real machine yet.
4. Follow the installer. Then start the app from the Start menu.

![Placeholder: Windows SmartScreen: Windows protected your PC](images/placeholder-windows-smartscreen.svg)

## Linux

There is no one-file launcher for Linux. Download a file from the [latest release][releases]. Both files are for 64-bit x86 and were built on Ubuntu 22.04, so they are meant to run on that and newer distributions.

**AppImage (any distribution):**

```
chmod +x Singularity-System-Design-linux-x86_64.AppImage
./Singularity-System-Design-linux-x86_64.AppImage
```

**deb package (Debian, Ubuntu):**

```
sudo apt install ./Singularity-System-Design-linux-x86_64.deb
```

Then start "Singularity System Design" from the application menu. These two commands are the usual way to run an AppImage and a deb file; they have not been tried on a real Linux machine for this release.

**Documents folder (required):** the app keeps projects in your Documents folder, and Linux tells it where that is through `xdg-user-dirs`. On a desktop environment (GNOME, KDE and others) this is already set up. On a minimal system, install the `xdg-user-dirs` package (on Debian and Ubuntu: `sudo apt install xdg-user-dirs`) and run `xdg-user-dirs-update` once. Without this setup the app does not start and shows "Something went wrong".

## Opening the app while it is already open

The app runs as one copy. Starting it again (the app icon, the Start menu, `start.command`, `start.bat`, or another copy of the program) does not open a second window: the window that is already open comes to the front. Nothing in it changes: the same screen, the same unsaved changes, the same open question. The second start does not open another project, so two projects cannot be open side by side in two windows. On Linux the open window is unfolded; whether it also comes to the front and gets the keyboard is decided by your desktop.

- After an update, close all windows of the app, then open it once. A version from before this rule that is still open does not stop the new one from opening a window of its own.
- Before an update, close every copy of the app, also one started from another folder (for example one in `Applications` and one in `~/Applications`): while an old copy is open, starting the updated one brings up the old window. On macOS `start.command` checks this itself: if you choose to update, or install for the first time, while any copy is open, it stops with code 7 and changes nothing.

## Check a downloaded file

The release has a `SHA256SUMS` file: one line per file, `checksum`, two spaces, `file name`. Download it next to the file you want to check and compare.

- macOS: `shasum -a 256 <file>` and compare the printed value with the line for that file in `SHA256SUMS`.
- Windows (Command Prompt): `certutil -hashfile <file> SHA256`; the checksum is printed on the second line (not confirmed on a real machine yet). Compare it with `SHA256SUMS`.
- Linux: `sha256sum -c --ignore-missing SHA256SUMS` in the folder with the file; it prints `OK` for each file it finds.

The values must be identical. If they are not, delete the file and download it again; if it still differs, do not use it and tell the project owner. The launchers do this check for you.

## Build from source

You need Node.js 24 with npm, and the Rust toolchain (stable; the crate requires Rust 1.92 or newer). Tauri also needs system libraries for your OS: see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). On Debian and Ubuntu the release build installs these packages first:

```
sudo apt-get install -y build-essential curl wget file libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf xdg-utils
```

Then, on any system:

```
git clone https://github.com/Kostik2702/singularity-system-design.git
cd singularity-system-design
npm ci
npm run tauri build
```

The result is in `src-tauri/target/release/bundle/`. To run the app from source with a window, use `npm run tauri dev` instead of the last command. Checks used by the project: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`.

## If something goes wrong

A launcher prints its message in the console window. When something goes wrong and you started it by double-click, the window waits for Enter (macOS) or any key (Windows) so that you can read the message. The "code" column is the exit code, useful if you start the launcher from a terminal.

| Message (start of the text)                                                                                                 | Code | What it means                                                                                                                                                                      | What to do                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| "Could not download the app: there is no Internet connection or GitHub is not answering."                                   | 2    | First install; the download did not work (no network, timeout, or GitHub error).                                                                                                   | Check that the computer is online, run the launcher again.                                                       |
| "There is no published version of the app on GitHub yet"                                                                    | 3    | First install; GitHub has no release to download.                                                                                                                                  | Try again later, or ask the project owner.                                                                       |
| "The downloaded file does not match its checksum" (first install)                                                           | 4    | The file may be damaged or tampered with. It was deleted. Nothing was installed and the app was not started.                                                                       | Wait a few minutes and run again. If it keeps happening, do not use this file and tell the project owner.        |
| "The checksum list of the release does not mention the file for this computer" (first install)                              | 4    | The release is incomplete. Nothing was installed.                                                                                                                                  | Tell the project owner.                                                                                          |
| "The update did not pass the checksum check ... Your version was not changed. Starting the version you have."               | 4    | An update was downloaded but did not match its checksum. It was deleted. Your installed version stays and starts.                                                                  | Wait a few minutes and run again. If it keeps happening, tell the project owner.                                 |
| "The checksum list of the release does not mention the file for this computer, so there is no update to install."           | 4    | An update is not possible because the release is incomplete. Your installed version stays and starts.                                                                              | Tell the project owner if it keeps happening.                                                                    |
| "The downloaded app could not be installed (...)" (macOS, first install)                                                    | 5    | The archive could not be unpacked, the app inside is damaged, the folder is not writable, or the move failed.                                                                      | Run again. Nothing was installed and the app was not started. If it keeps failing, install by hand (Way 2).      |
| "The update could not be installed (...). Your version was not changed. Starting the version you have." (macOS, update)     | 5    | The same causes, during an update. Your installed version stays and starts.                                                                                                        | Run again. If it keeps failing, tell the project owner.                                                          |
| "The update could not be installed, and your previous version could not be put back in its place." (macOS, update)          | 5    | The update failed and the old version could not be restored. It is NOT started; the message names the hidden folder where it is kept.                                              | Follow the message: in Finder move it back to `~/Applications` and rename it, or install by hand (Way 2).        |
| "The installer did not finish successfully, so the app may not be installed." (Windows, first install)                      | 5    | The installer returned an error. The app was not started.                                                                                                                          | Run again. If it keeps failing, run the installer from the releases page by hand.                                |
| "The update could not be installed, so the app may not have been updated. Starting the version you have." (Windows, update) | 5    | The installer returned an error while updating in place, so the app may be only partly updated. The installed version starts if its program file is still there.                   | Run again. If it keeps failing, tell the project owner or run the installer from the releases page by hand.      |
| "This launcher works on macOS only." (`start.command`) / "needs Windows 10 version 1803 or newer, 64-bit" (`start.bat`)     | 6    | The launcher does not fit this computer.                                                                                                                                           | Use the file for your system, or install by hand. On Linux install the file from the releases page.              |
| "This computer has a processor type that this launcher does not know" (macOS)                                               | 6    | Unknown processor.                                                                                                                                                                 | Install by hand from the releases page.                                                                          |
| "This Windows has no curl.exe" (Windows)                                                                                    | 6    | The launcher needs `curl.exe` to download.                                                                                                                                         | Update Windows, or install by hand.                                                                              |
| "Singularity System Design is running right now, so it cannot be updated."                                                  | 7    | You chose to update while a copy of the app is open, from any folder. On macOS a first install stops the same way. Nothing was changed.                                            | Quit the app (macOS: menu "Singularity System Design", Quit; Windows: close the window), run the launcher again. |
| "The app is installed but could not be started."                                                                            | 1    | The install is fine, the start failed.                                                                                                                                             | macOS: open `~/Applications` in Finder and double-click the app. Windows: start it from the Start menu.          |
| "Something unexpected went wrong"                                                                                           | 1    | An internal problem, for example no temporary folder.                                                                                                                              | Run again; if it repeats, tell the project owner.                                                                |
| "The update could not be downloaded. Starting the version you have; nothing was changed." (macOS, `start.command`)          | 2    | You chose to update, but the download failed. Your version starts.                                                                                                                 | Run again later.                                                                                                 |
| "The update could not be downloaded. Starting the version you have, nothing was changed." (Windows, `start.bat`)            | 2    | You chose to update, but the download failed. Your version starts.                                                                                                                 | Run again later.                                                                                                 |
| "Could not check for updates ... Starting the version you have."                                                            | 0    | No connection to GitHub, or no release is published. Your installed version starts.                                                                                                | Nothing is needed; it works offline.                                                                             |
| "You already have the latest version"                                                                                       | 0    | No update available.                                                                                                                                                               | Nothing; the app starts.                                                                                         |
| "This copy was not installed by this launcher, so it cannot tell whether it is the newest one."                             | -    | You installed the app another way, so the launcher cannot compare versions and offers an update anyway. This line is not a result: the exit code is that of the step that follows. | Answer Enter to update, or `n` to just start the app.                                                            |

Notes on failed updates (codes 4 and 5): when an update fails after a checksum mismatch or an install error, the launcher starts the version you already have, together with the warning, so you can keep working. The exit code is still 4 or 5, which marks the problem. On the first install nothing is started. One exception on macOS: if the previous version could not be put back after a failed update, it is not started and the message says where it is kept. On Windows the installer works in place, so after a failed update the app may be only partly updated.

**The launcher does nothing visible for a long time.** The download is a few megabytes, but the first install on Windows is silent and may take about a minute. If nothing is printed at all for several minutes, close the window and run it again.

**The app is frozen, and starting it again shows nothing.** A second start does not open another window while the frozen one is still running. End it first, then start the app again: on macOS use the Apple menu, "Force Quit"; on Windows end the task in Task Manager; on Linux end the process with your system monitor. Changes that were not saved in the frozen window are lost.

**Starting the app showed no window.** A launcher says "Starting..." also when it only calls up the window that is already open. If no window appears, the open app may have been closing at that moment: start it again. If there is still nothing, end the running app as described above, or, on Windows, if it was started "as administrator", close it and start it the usual way.

**macOS blocks `start.command` or the app.** See [`start.command` does not open on double-click](#startcommand-does-not-open-on-double-click) and [First launch of the app on macOS](#first-launch-of-the-app-on-macos).

Optional settings for the launchers (environment variables, all optional): `SSD_INSTALL_DIR` (where to install; on macOS the default is `~/Applications`), `SSD_NO_LAUNCH` (any value: install or update but do not start the app), `SSD_NET_TIMEOUT` (seconds to wait for a connection, default 20), `SSD_RELEASE_BASE_URL` (where to download from). Only `start.bat` also reads `SSD_STATE_DIR` and `SSD_NO_PAUSE`; only `start.command` reads `SSD_ARCH`.

## Uninstall

Your projects are not touched by uninstalling the app: see [Where your data is](#where-your-data-is).

**macOS (installed with `start.command`):**

1. Quit the app.
2. Delete `Singularity System Design.app` from `~/Applications` (or from `Applications`, if you dragged it there from the `.dmg`).
3. Optional: delete the hidden file `~/Applications/.singularity-system-design.sha256`, which the launcher uses to remember what it installed. In Finder press Command + Shift + . to show hidden files.

**Windows:**

1. Quit the app.
2. Open Settings, Apps, find "Singularity System Design" and uninstall it. The installer also puts an `uninstall.exe` in the install folder.
3. Optional: delete the folder `%LOCALAPPDATA%\Singularity System Design Launcher` (the launcher's checksum file).

The Windows steps above (Settings entry, `uninstall.exe`) have not been confirmed on a real machine yet.

**Linux:** delete the AppImage file, or remove the deb package with `sudo apt remove <package name>` (find the name with `dpkg -l | grep -i singularity`).

## Where your data is

- Projects: by default in a folder named `singularity-system-design` inside your Documents folder. You can change the folder in the app settings. Each project is a subfolder with JSON files.
- App settings: a file `settings.json` in the app's per-user configuration folder. On macOS this is usually in `~/Library/Application Support/` under a folder named after the app identifier (`com.singularity.systemdesign`). This location is the system default for such folders; it has not been checked by hand.

Uninstalling the app does not remove your projects. On Windows the uninstaller may offer to delete the app data, which can include `settings.json`; on macOS and Linux settings stay. To remove all traces, delete both yourself.

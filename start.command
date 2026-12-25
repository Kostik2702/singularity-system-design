#!/bin/bash
# Singularity System Design: one-file launcher for macOS.
#
# Double-click this file (or run it in a terminal). First run: downloads the latest
# release from GitHub, checks its checksum, installs the app into ~/Applications and
# starts it. Next runs: checks for a newer release, asks whether to update, starts the app.
#
# Settings (environment variables, all optional; the defaults are the real values):
#   SSD_RELEASE_BASE_URL  Where release files are downloaded from. Must contain the
#                         archive and SHA256SUMS directly under it.
#                         Default: https://github.com/Kostik2702/singularity-system-design/releases/latest/download
#   SSD_INSTALL_DIR       Folder the app is installed into. Default: $HOME/Applications
#   SSD_NO_LAUNCH         Any non-empty value: install/update but do not start the app.
#   SSD_NET_TIMEOUT       Seconds to wait for a connection to be made; the small checksum
#                         list may take at most three times that. Default: 20
#   SSD_ARCH              aarch64 or x86_64: skip processor detection (for tests).
#
# Exit codes: 0 ok | 1 unexpected failure | 2 no connection | 3 no release published
#             4 checksum mismatch | 5 install failed | 6 unsupported computer
#             7 app is running, update not possible.
# Checksum mismatch (or the archive missing from SHA256SUMS): on the first install nothing is
# installed or started. On an update the download is deleted, the installed version is left
# untouched and STARTED with a warning; the exit code is still 4.
# Install failure (the archive is intact but the app could not be put in place): on the first
# install nothing is installed or started, exit code 5. On an update the installed version is left
# in place and STARTED with a warning, the exit code is still 5 (the reason stays visible to a caller).
# The one exception: the installed version could not be put back after a failed swap; then it is
# NOT started, it is kept in a hidden folder inside the install folder, and the text says where.
#
# How "is there a newer version" is decided: the SHA256 of the release archive that was
# installed is saved next to the app; a newer release has a different archive hash in
# the small SHA256SUMS file. No GitHub API (60 requests per hour limit), no version
# number in file names needed.
#
# Written for the system bash 3.2 of macOS: no bash 4+ features.

set -u

# ---------------------------------------------------------------- texts (all in one place)
# English only for now. printf formats: %s is filled in by the code below.
MSG_UNSUPPORTED_OS='This launcher works on macOS only. On Windows use start.bat; on Linux install the file from the release page.'
MSG_UNSUPPORTED_CPU='This computer has a processor type that this launcher does not know (%s). Please install the app manually from the release page.'
MSG_FIRST_RUN='Welcome! Singularity System Design is not installed yet.'
MSG_DOWNLOADING='Downloading the app (a few megabytes), please wait...'
MSG_CHECKING_UPDATES='Checking for a newer version...'
MSG_VERIFYING='Checking that the download is intact...'
MSG_INSTALLING='Installing into %s ...'
MSG_INSTALLED='Installed (version %s).'
MSG_UP_TO_DATE='You already have the latest version (%s).'
MSG_UPDATE_AVAILABLE='A newer version is available (you have %s).'
MSG_UPDATE_QUESTION='Update now? [Y/n] (Enter = yes, n = just start the app): '
MSG_UPDATE_UNKNOWN='This copy was not installed by this launcher, so it cannot tell whether it is the newest one.'
MSG_UPDATED='Updated (now version %s).'
MSG_STARTING='Starting Singularity System Design...'
MSG_NOT_STARTING='Not starting the app (SSD_NO_LAUNCH is set).'
MSG_OFFLINE_FIRST='Could not download the app: there is no Internet connection or GitHub is not answering.
What to do: check that the computer is online, then double-click start.command again.'
MSG_NO_RELEASE_FIRST='There is no published version of the app on GitHub yet, so there is nothing to install.
What to do: try again later, or ask the project owner.'
MSG_OFFLINE_INSTALLED='Could not check for updates (no connection to GitHub). Starting the version you have.'
MSG_NO_RELEASE_INSTALLED='Could not check for updates (no published version found on GitHub). Starting the version you have.'
MSG_UPDATE_DOWNLOAD_FAILED='The update could not be downloaded. Starting the version you have; nothing was changed.'
MSG_CHECKSUM_FAILED='The downloaded file does not match its checksum, so it may be damaged or tampered with.
It was deleted. Nothing was installed and the app was NOT started.
What to do: wait a few minutes and run start.command again. If it keeps happening, do not use this file and tell the project owner.'
MSG_CHECKSUM_NOT_LISTED='The checksum list of the release does not mention the file for this computer.
Nothing was installed and the app was NOT started.
What to do: tell the project owner that the release is incomplete.'
MSG_UPDATE_CHECKSUM_FAILED='The update did not pass the checksum check (it may be damaged or tampered with), so it was deleted.
Your version was not changed. Starting the version you have.
What to do: wait a few minutes and run start.command again. If it keeps happening, tell the project owner.'
MSG_UPDATE_NOT_LISTED='The checksum list of the release does not mention the file for this computer, so there is no update to install.
Your version was not changed. Starting the version you have.
What to do: if it keeps happening, tell the project owner that the release is incomplete.'
MSG_INSTALL_FAILED='The downloaded app could not be installed (%s).
Your previous version, if you had one, was left untouched.
What to do: run start.command again. If it keeps failing, install the app manually from the release page.'
MSG_INSTALL_FAILED_REASON_UNPACK='the archive could not be unpacked'
MSG_INSTALL_FAILED_REASON_BROKEN='the app inside the archive is damaged'
MSG_INSTALL_FAILED_REASON_FOLDER='the folder %s is not writable'
MSG_INSTALL_FAILED_REASON_MOVE='the new version could not be put in place'
MSG_UPDATE_INSTALL_FAILED='The update could not be installed (%s).
Your version was not changed. Starting the version you have.
What to do: run start.command again. If it keeps failing, tell the project owner.'
MSG_UPDATE_RESTORE_FAILED='The update could not be installed, and your previous version could not be put back in its place.
Your previous version was kept as %s
What to do: in Finder move it to %s and rename it to "%s.app", or install the app manually from the release page.'
MSG_APP_RUNNING='Singularity System Design is running right now, so it cannot be updated.
What to do: quit the app (menu "Singularity System Design" > Quit), then run start.command again.'
MSG_LAUNCH_FAILED='The app is installed but could not be started.
What to do: open the folder %s in Finder and double-click the app.'
MSG_UNEXPECTED='Something unexpected went wrong (%s). Nothing else was changed.'
MSG_PRESS_ENTER='Press Enter to close this window.'

# ---------------------------------------------------------------- settings
APP_NAME='Singularity System Design'
# Name of the program inside the .app package: the same for every copy, whatever folder or package name.
APP_PROCESS_NAME='singularity-system-design'
FILE_PREFIX='Singularity-System-Design'
BASE_URL="${SSD_RELEASE_BASE_URL:-https://github.com/Kostik2702/singularity-system-design/releases/latest/download}"
BASE_URL="${BASE_URL%/}"
INSTALL_DIR="${SSD_INSTALL_DIR:-$HOME/Applications}"
NET_TIMEOUT="${SSD_NET_TIMEOUT:-20}"

EXIT_UNEXPECTED=1
EXIT_OFFLINE=2
EXIT_NO_RELEASE=3
EXIT_CHECKSUM=4
EXIT_INSTALL=5
EXIT_UNSUPPORTED=6
EXIT_RUNNING=7

WORK_DIR=''
STAGE_DIR=''
UPDATING=0

# ---------------------------------------------------------------- helpers
# say <format> [args...]: one line of text for the person at the keyboard.
say() {
  local fmt=$1
  shift
  # The format comes from the MSG_* texts above, never from outside.
  # shellcheck disable=SC2059
  printf "$fmt\n" "$@"
}

cleanup_and_pause() {
  local status=$?
  [ -n "$WORK_DIR" ] && rm -rf "$WORK_DIR"
  [ -n "$STAGE_DIR" ] && rm -rf "$STAGE_DIR"
  # Double-clicked from Finder and something went wrong: keep the window readable.
  if [ "$status" -ne 0 ] && [ -t 0 ] && [ -t 1 ]; then
    printf '\n%s ' "$MSG_PRESS_ENTER"
    read -r _ignored
  fi
  return "$status"
}
trap cleanup_and_pause EXIT

die() {
  local code=$1
  shift
  printf '\n'
  say "$@"
  exit "$code"
}

# fetch <url> <output file> <max seconds>
# Sets FETCH_RESULT to ok | notfound | network. Never prints; removes the output on failure.
fetch() {
  local url=$1 out=$2 maxtime=$3 code rc
  code=$(curl --silent --location \
    --connect-timeout "$NET_TIMEOUT" --max-time "$maxtime" \
    --speed-limit 1000 --speed-time 30 \
    --output "$out" --write-out '%{http_code}' "$url" 2>/dev/null)
  rc=$?
  if [ "$rc" -eq 0 ] && [ "$code" = 200 ]; then
    FETCH_RESULT=ok
    return 0
  fi
  rm -f "$out"
  if [ "$rc" -eq 0 ] && [ "$code" = 404 ]; then
    FETCH_RESULT=notfound
  else
    # Timeout, no route, DNS failure, GitHub answering 5xx or 429: all "try again later".
    FETCH_RESULT=network
  fi
  return 1
}

detect_arch() {
  local translated arm machine
  if [ -n "${SSD_ARCH:-}" ]; then
    case "$SSD_ARCH" in
      aarch64 | x86_64) ARCH=$SSD_ARCH ;;
      *) die "$EXIT_UNSUPPORTED" "$MSG_UNSUPPORTED_CPU" "$SSD_ARCH" ;;
    esac
    return 0
  fi
  # Under Rosetta uname -m says x86_64 although the machine is Apple silicon:
  # sysctl.proc_translated is 1 then, and hw.optional.arm64 is 1 on the hardware.
  translated=$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)
  arm=$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)
  if [ "$translated" = 1 ] || [ "$arm" = 1 ]; then
    ARCH=aarch64
    return 0
  fi
  machine=$(uname -m)
  case "$machine" in
    x86_64) ARCH=x86_64 ;;
    arm64) ARCH=aarch64 ;;
    *) die "$EXIT_UNSUPPORTED" "$MSG_UNSUPPORTED_CPU" "$machine" ;;
  esac
}

app_version() {
  local v
  v=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$1/Contents/Info.plist" 2>/dev/null)
  printf '%s' "${v:-unknown}"
}

# listed_sum <SHA256SUMS file> <file name>: prints the hash listed for that exact name.
listed_sum() {
  awk -v n="$2" '$2 == n { print tolower($1); exit }' "$1"
}

file_sum() {
  shasum -a 256 "$1" | awk '{ print tolower($1) }'
}

# app_is_running: true only when pgrep finds this user's program of that exact name. Any other
# exit status counts as "not found", so a failing pgrep never blocks an install or update (FR-5).
app_is_running() {
  pgrep -U "$(id -u)" -x "$APP_PROCESS_NAME" >/dev/null 2>&1
}

launch_app() {
  if [ -n "${SSD_NO_LAUNCH:-}" ]; then
    say "$MSG_NOT_STARTING"
    return 0
  fi
  say "$MSG_STARTING"
  if ! open "$APP_PATH"; then
    die "$EXIT_UNEXPECTED" "$MSG_LAUNCH_FAILED" "$INSTALL_DIR"
  fi
}

# update_dropped <exit code> <message format> [args...]: an update that failed (checksum check or
# install) is dropped, the installed version is started anyway; the exit code names the reason.
update_dropped() {
  local code=$1
  shift
  printf '\n'
  say "$@"
  launch_app
  exit "$code"
}

# install_failed <reason>: the new version could not be put in place. On an update the installed
# version is still there (checked, not assumed): it is started; otherwise (first install) refuse.
install_failed() {
  if [ "$UPDATING" -eq 1 ] && [ -f "$APP_PATH/Contents/Info.plist" ]; then
    update_dropped "$EXIT_INSTALL" "$MSG_UPDATE_INSTALL_FAILED" "$1"
  fi
  die "$EXIT_INSTALL" "$MSG_INSTALL_FAILED" "$1"
}

# download_and_install: needs $SUMS_FILE, $ARCHIVE_NAME, $WORK_DIR. Exits on a running copy, checksum or
# install failure (on an update the installed version is started first, see install_failed).
# Returns 1 (nothing changed) when the archive cannot be downloaded; FETCH_RESULT says why.
download_and_install() {
  local archive_path expected actual reason new_app kept

  # Checked before anything is downloaded or created, for install and update alike.
  if app_is_running; then
    die "$EXIT_RUNNING" "$MSG_APP_RUNNING"
  fi

  say "$MSG_DOWNLOADING"
  archive_path="$WORK_DIR/$ARCHIVE_NAME"
  fetch "$BASE_URL/$ARCHIVE_NAME" "$archive_path" 900 || return 1

  say "$MSG_VERIFYING"
  expected=$(listed_sum "$SUMS_FILE" "$ARCHIVE_NAME")
  if [ -z "$expected" ]; then
    rm -f "$archive_path"
    [ "$UPDATING" -eq 1 ] && update_dropped "$EXIT_CHECKSUM" "$MSG_UPDATE_NOT_LISTED"
    die "$EXIT_CHECKSUM" "$MSG_CHECKSUM_NOT_LISTED"
  fi
  actual=$(file_sum "$archive_path")
  if [ "$actual" != "$expected" ]; then
    rm -f "$archive_path"
    [ "$UPDATING" -eq 1 ] && update_dropped "$EXIT_CHECKSUM" "$MSG_UPDATE_CHECKSUM_FAILED"
    die "$EXIT_CHECKSUM" "$MSG_CHECKSUM_FAILED"
  fi

  say "$MSG_INSTALLING" "$INSTALL_DIR"
  if ! mkdir -p "$INSTALL_DIR" 2>/dev/null; then
    reason=$(say "$MSG_INSTALL_FAILED_REASON_FOLDER" "$INSTALL_DIR")
    install_failed "$reason"
  fi
  # Staging inside the install folder: the final move stays on one disk and is instant.
  if ! STAGE_DIR=$(mktemp -d "$INSTALL_DIR/.ssd-stage.XXXXXX" 2>/dev/null); then
    STAGE_DIR=''
    reason=$(say "$MSG_INSTALL_FAILED_REASON_FOLDER" "$INSTALL_DIR")
    install_failed "$reason"
  fi
  if ! tar -xzf "$archive_path" -C "$STAGE_DIR" 2>/dev/null; then
    install_failed "$MSG_INSTALL_FAILED_REASON_UNPACK"
  fi
  new_app="$STAGE_DIR/$APP_NAME.app"
  if [ ! -f "$new_app/Contents/Info.plist" ] || ! codesign --verify --deep --strict "$new_app" 2>/dev/null; then
    install_failed "$MSG_INSTALL_FAILED_REASON_BROKEN"
  fi

  # The previous version is replaced only now, after the new one is verified and unpacked.
  if [ -d "$APP_PATH" ]; then
    if ! mv "$APP_PATH" "$STAGE_DIR/previous.app"; then
      install_failed "$MSG_INSTALL_FAILED_REASON_MOVE"
    fi
    if ! mv "$new_app" "$APP_PATH"; then
      if ! mv "$STAGE_DIR/previous.app" "$APP_PATH"; then
        # Never start or delete what is not back in place: keep the staging folder, say where it is.
        kept="$STAGE_DIR/previous.app"
        STAGE_DIR=''
        die "$EXIT_INSTALL" "$MSG_UPDATE_RESTORE_FAILED" "$kept" "$INSTALL_DIR" "$APP_NAME"
      fi
      install_failed "$MSG_INSTALL_FAILED_REASON_MOVE"
    fi
  elif ! mv "$new_app" "$APP_PATH"; then
    install_failed "$MSG_INSTALL_FAILED_REASON_MOVE"
  fi
  printf '%s\n' "$expected" >"$RECEIPT" 2>/dev/null
  rm -rf "$STAGE_DIR"
  STAGE_DIR=''
  return 0
}

# ---------------------------------------------------------------- main
main() {
  local installed=0 current_sum new_sum answer version

  if [ "$(uname -s)" != Darwin ]; then
    die "$EXIT_UNSUPPORTED" "$MSG_UNSUPPORTED_OS"
  fi

  detect_arch
  ARCHIVE_NAME="$FILE_PREFIX-macos-$ARCH.app.tar.gz"
  APP_PATH="$INSTALL_DIR/$APP_NAME.app"
  RECEIPT="$INSTALL_DIR/.singularity-system-design.sha256"
  if [ -f "$APP_PATH/Contents/Info.plist" ]; then
    installed=1
  fi

  if ! WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/ssd-launcher.XXXXXX"); then
    WORK_DIR=''
    die "$EXIT_UNEXPECTED" "$MSG_UNEXPECTED" 'no temporary folder'
  fi
  SUMS_FILE="$WORK_DIR/SHA256SUMS"

  if [ "$installed" -eq 0 ]; then
    say "$MSG_FIRST_RUN"
  else
    say "$MSG_CHECKING_UPDATES"
  fi

  if ! fetch "$BASE_URL/SHA256SUMS" "$SUMS_FILE" "$((NET_TIMEOUT * 3))"; then
    if [ "$installed" -eq 1 ]; then
      if [ "$FETCH_RESULT" = notfound ]; then
        say "$MSG_NO_RELEASE_INSTALLED"
      else
        say "$MSG_OFFLINE_INSTALLED"
      fi
      launch_app
      return 0
    fi
    if [ "$FETCH_RESULT" = notfound ]; then
      die "$EXIT_NO_RELEASE" "$MSG_NO_RELEASE_FIRST"
    fi
    die "$EXIT_OFFLINE" "$MSG_OFFLINE_FIRST"
  fi

  if [ "$installed" -eq 0 ]; then
    if ! download_and_install; then
      if [ "$FETCH_RESULT" = notfound ]; then
        die "$EXIT_NO_RELEASE" "$MSG_NO_RELEASE_FIRST"
      fi
      die "$EXIT_OFFLINE" "$MSG_OFFLINE_FIRST"
    fi
    say "$MSG_INSTALLED" "$(app_version "$APP_PATH")"
    launch_app
    return 0
  fi

  # Installed: is the release newer than what the launcher installed last time?
  version=$(app_version "$APP_PATH")
  new_sum=$(listed_sum "$SUMS_FILE" "$ARCHIVE_NAME")
  current_sum=$(cat "$RECEIPT" 2>/dev/null)
  if [ -n "$new_sum" ] && [ "$new_sum" = "$current_sum" ]; then
    say "$MSG_UP_TO_DATE" "$version"
    launch_app
    return 0
  fi
  if [ -z "$new_sum" ]; then
    # The release has no file for this computer: nothing to update to.
    update_dropped "$EXIT_CHECKSUM" "$MSG_UPDATE_NOT_LISTED"
  fi

  if [ -z "$current_sum" ]; then
    say "$MSG_UPDATE_UNKNOWN"
  fi
  say "$MSG_UPDATE_AVAILABLE" "$version"
  printf '%s' "$MSG_UPDATE_QUESTION"
  # End of input (no keyboard attached) counts as "no": nothing is replaced unattended.
  if ! read -r answer; then
    answer=n
    printf '\n'
  fi
  case "$answer" in
    '' | [Yy] | [Yy][Ee][Ss]) ;;
    *)
      launch_app
      return 0
      ;;
  esac

  UPDATING=1
  if ! download_and_install; then
    say "$MSG_UPDATE_DOWNLOAD_FAILED"
    launch_app
    return "$EXIT_OFFLINE"
  fi
  say "$MSG_UPDATED" "$(app_version "$APP_PATH")"
  launch_app
}

main "$@"

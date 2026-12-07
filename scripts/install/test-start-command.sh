#!/bin/bash
# Test stand for start.command (macOS). Runs everything locally: no GitHub, no real home folder.
#
# Run:   scripts/install/test-start-command.sh [--port 1465] [--real-release DIR]
#   --port N            local server port (default 1465, or $SSD_STAND_PORT)
#   --real-release DIR  also check a first install from real release files in DIR
#                       (needs SHA256SUMS and Singularity-System-Design-macos-*.app.tar.gz)
#
# What it does: starts a tiny web server on 127.0.0.1:PORT with a made-up release
# (two versions, both CPU types), gives every scenario its own fake HOME inside a
# temporary folder, runs start.command against it with the app launcher replaced by
# a recording stub, prints one OK/FAIL line per check, removes the server and the
# temporary folder, and exits 0 only if every check passed.
# The real ~/Applications is never written; the stand also checks that it did not change.

set -u

PORT="${SSD_STAND_PORT:-1465}"
REAL_RELEASE=''
while [ $# -gt 0 ]; do
  case "$1" in
    --port)
      PORT=${2:?--port needs a number}
      shift 2
      ;;
    --real-release)
      REAL_RELEASE=${2:?--real-release needs a folder}
      shift 2
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

HERE=$(cd "$(dirname "$0")" && pwd)
# SSD_STAND_START_COMMAND: test another copy of the launcher (used to prove the stand goes red on a broken one).
START_SRC="${SSD_STAND_START_COMMAND:-$HERE/../../start.command}"
START_BAT="$HERE/../../start.bat"
HANG_PORT=$((PORT + 1))
APP_NAME='Singularity System Design'
PREFIX='Singularity-System-Design'

WORK=$(mktemp -d "${TMPDIR:-/tmp}/ssd-stand.XXXXXX") || exit 2
SERVER_PID=''
HANG_PID=''
PASS=0
FAIL=0
SKIP=0

cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  [ -n "$HANG_PID" ] && kill "$HANG_PID" 2>/dev/null
  rm -rf "$WORK"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# ---------------------------------------------------------------- tiny test framework
ok() { PASS=$((PASS + 1)); printf 'OK   %s\n' "$1"; }
bad() {
  FAIL=$((FAIL + 1))
  printf 'FAIL %s\n' "$1"
  if [ -n "${LAST_OUT:-}" ] && [ -f "$LAST_OUT" ]; then
    sed 's/^/       | /' "$LAST_OUT" | head -20
  fi
}
skip() { SKIP=$((SKIP + 1)); printf 'SKIP %s\n' "$1"; }
# check <description> <command...>: OK when the command succeeds.
check() {
  local desc=$1
  shift
  if "$@" >/dev/null 2>&1; then ok "$desc"; else bad "$desc"; fi
}
out_has() { grep -q -- "$1" "$LAST_OUT"; }
out_lacks() { ! grep -q -- "$1" "$LAST_OUT"; }
eq() { [ "$1" = "$2" ]; }

# ---------------------------------------------------------------- the real home must not change
real_apps_snapshot() {
  find "$HOME/Applications" /Applications -maxdepth 1 -iname '*singularity*' -exec ls -ldT {} + 2>/dev/null | sort
}
REAL_BEFORE=$(real_apps_snapshot)

# ---------------------------------------------------------------- static checks
LAST_OUT=''
echo '--- static'
check 'start.command is executable' test -x "$START_SRC"
check 'start.command starts with a shebang' eq "$(head -c 2 "$START_SRC")" '#!'
BASH4_PATTERN='mapfile|readarray|declare -A|[$][{][A-Za-z_]+(,,|\^\^)|[|]&'
bat_is_ascii() { ! LC_ALL=C grep -q '[^[:print:][:space:]]' "$START_BAT"; }
# A line ends with CR when the last byte before the newline is 0x0d; no line may lack it.
bat_is_crlf() { [ "$(LC_ALL=C grep -c -v "$(printf '\r')\$" "$START_BAT")" = 0 ]; }
no_bash4() { ! grep -E "$BASH4_PATTERN" "$START_SRC"; }
check 'start.command: no bash 4+ features (mapfile, declare -A, case conversion, |&)' no_bash4
if [ -f "$START_BAT" ]; then
  check 'start.bat is ASCII only' bat_is_ascii
  check 'start.bat uses CRLF on every line' bat_is_crlf
else
  bad 'start.bat exists'
fi

# ---------------------------------------------------------------- mock release
host_arch() {
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then echo aarch64; else echo x86_64; fi
}
HOST_ARCH=$(host_arch)

# make_release <dir> <version>: two signed mock apps, archives and SHA256SUMS in sha256sum format.
make_release() {
  local dir=$1 ver=$2 arch app
  mkdir -p "$dir"
  for arch in aarch64 x86_64; do
    app="$WORK/build/$ver-$arch/$APP_NAME.app"
    mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
    cp /usr/bin/true "$app/Contents/MacOS/singularity-system-design"
    echo "$arch" >"$app/Contents/Resources/arch.txt"
    cat >"$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>singularity-system-design</string>
<key>CFBundleIdentifier</key><string>com.singularity.systemdesign.stand</string>
<key>CFBundleName</key><string>$APP_NAME</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$ver</string>
<key>CFBundleVersion</key><string>$ver</string>
</dict></plist>
PLIST
    codesign --force --deep --sign - "$app" >/dev/null 2>&1 || { echo "stand: cannot sign mock app" >&2; exit 2; }
    COPYFILE_DISABLE=1 tar -czf "$dir/$PREFIX-macos-$arch.app.tar.gz" -C "$(dirname "$app")" "$APP_NAME.app"
  done
  (cd "$dir" && shasum -a 256 "$PREFIX-macos-aarch64.app.tar.gz" "$PREFIX-macos-x86_64.app.tar.gz" >SHA256SUMS)
}

mkdir -p "$WORK/web" "$WORK/tmp" "$WORK/build" "$WORK/shims"
make_release "$WORK/rel-v1" 0.1.0
make_release "$WORK/rel-v2" 0.2.0
# Tampered: the archive differs from what SHA256SUMS promises.
cp -R "$WORK/rel-v1" "$WORK/rel-bad"
printf 'x' >>"$WORK/rel-bad/$PREFIX-macos-aarch64.app.tar.gz"
printf 'x' >>"$WORK/rel-bad/$PREFIX-macos-x86_64.app.tar.gz"
# Incomplete: SHA256SUMS does not list the archives at all.
cp -R "$WORK/rel-v1" "$WORK/rel-nolist"
echo "0000000000000000000000000000000000000000000000000000000000000000  other-file" >"$WORK/rel-nolist/SHA256SUMS"
# Update whose SHA256SUMS does not list the archives.
cp -R "$WORK/rel-v2" "$WORK/rel-v2nolist"
echo "0000000000000000000000000000000000000000000000000000000000000000  other-file" >"$WORK/rel-v2nolist/SHA256SUMS"
# Update whose archive is tampered.
cp -R "$WORK/rel-v2" "$WORK/rel-v2bad"
printf 'x' >>"$WORK/rel-v2bad/$PREFIX-macos-aarch64.app.tar.gz"
printf 'x' >>"$WORK/rel-v2bad/$PREFIX-macos-x86_64.app.tar.gz"

# damaged_release <from release> <to release> <break signature|noplist>: archives that unpack to a broken app,
# with a CORRECT SHA256SUMS (the checksum passes, only the app inside is bad).
damaged_release() {
  local from=$1 to=$2 how=$3 arch x
  mkdir -p "$WORK/$to"
  for arch in aarch64 x86_64; do
    x="$WORK/build/$to-$arch"
    mkdir -p "$x"
    tar -xzf "$WORK/$from/$PREFIX-macos-$arch.app.tar.gz" -C "$x"
    case "$how" in
      signature) echo tampered >>"$x/$APP_NAME.app/Contents/Resources/arch.txt" ;;
      noplist) rm -f "$x/$APP_NAME.app/Contents/Info.plist" ;;
    esac
    COPYFILE_DISABLE=1 tar -czf "$WORK/$to/$PREFIX-macos-$arch.app.tar.gz" -C "$x" "$APP_NAME.app"
  done
  (cd "$WORK/$to" && shasum -a 256 "$PREFIX-macos-aarch64.app.tar.gz" "$PREFIX-macos-x86_64.app.tar.gz" >SHA256SUMS)
}
damaged_release rel-v1 rel-sigbad signature
damaged_release rel-v2 rel-v2sigbad signature
damaged_release rel-v1 rel-noplist noplist

# garbled_release: the archive is not a valid tar.gz, SHA256SUMS lists its real hash (the checksum passes).
mkdir -p "$WORK/rel-garbled"
for arch in aarch64 x86_64; do
  printf 'this is not a tar archive\n' >"$WORK/rel-garbled/$PREFIX-macos-$arch.app.tar.gz"
done
(cd "$WORK/rel-garbled" && shasum -a 256 "$PREFIX-macos-aarch64.app.tar.gz" "$PREFIX-macos-x86_64.app.tar.gz" >SHA256SUMS)

use_release() { ln -sfn "$WORK/$1" "$WORK/web/rel"; }

# ---------------------------------------------------------------- servers
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1 || lsof -nP -iTCP:"$HANG_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT or $((PORT + 1)) is already in use; pass --port with another number." >&2
  exit 2
fi
SERVER_LOG="$WORK/server.log"
python3 -I -u -m http.server "$PORT" --bind 127.0.0.1 --directory "$WORK/web" >/dev/null 2>"$SERVER_LOG" &
SERVER_PID=$!
# A server that accepts connections and never answers: the "network hangs" case.
python3 -I -u -c '
import socket, sys, time
s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", int(sys.argv[1])))
s.listen(8)
held = []
while True:
    c, _ = s.accept()
    held.append(c)
' "$HANG_PORT" >/dev/null 2>&1 &
HANG_PID=$!
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break
  sleep 0.25
done
if ! curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
  echo "Local server did not start on port $PORT." >&2
  exit 2
fi

BASE="http://127.0.0.1:$PORT/rel"
DEAD_BASE='http://127.0.0.1:1/rel'
HANG_BASE="http://127.0.0.1:$HANG_PORT/rel"
NONE_BASE="http://127.0.0.1:$PORT/none"

# ---------------------------------------------------------------- shims
# Recording replacement for `open`: the stand never opens an app window.
cat >"$WORK/shims/open" <<'SHIM'
#!/bin/bash
printf '%s\n' "$*" >>"$STAND_OPEN_LOG"
SHIM
chmod +x "$WORK/shims/open"
mkdir -p "$WORK/shims-intel" "$WORK/shims-rosetta" "$WORK/shims-running"
for d in shims-intel shims-rosetta; do
  cp "$WORK/shims/open" "$WORK/$d/open"
done
cat >"$WORK/shims-intel/sysctl" <<'SHIM'
#!/bin/bash
echo 0
SHIM
cat >"$WORK/shims-rosetta/sysctl" <<'SHIM'
#!/bin/bash
case "$*" in *proc_translated*) echo 1 ;; *) echo 1 ;; esac
SHIM
for d in shims-intel shims-rosetta; do
  cat >"$WORK/$d/uname" <<'SHIM'
#!/bin/bash
if [ "${1:-}" = -m ]; then echo x86_64; else exec /usr/bin/uname "$@"; fi
SHIM
  chmod +x "$WORK/$d/uname" "$WORK/$d/sysctl"
done
cp "$WORK/shims/open" "$WORK/shims-running/open"
# mv shims: the swap fails at the step "new app into place". restoreok: putting the old app back works;
# restorebad: it fails too (the old app is then stuck in the staging folder).
mkdir -p "$WORK/shims-mv-restoreok" "$WORK/shims-mv-restorebad"
for d in shims-mv-restoreok shims-mv-restorebad; do
  cp "$WORK/shims/open" "$WORK/$d/open"
done
cat >"$WORK/shims-mv-restoreok/mv" <<'SHIM'
#!/bin/bash
case "$1" in */.ssd-stage.*/"Singularity System Design.app") exit 1 ;; esac
exec /bin/mv "$@"
SHIM
cat >"$WORK/shims-mv-restorebad/mv" <<'SHIM'
#!/bin/bash
case "$1" in */.ssd-stage.*/"Singularity System Design.app" | */previous.app) exit 1 ;; esac
exec /bin/mv "$@"
SHIM
chmod +x "$WORK/shims-mv-restoreok/mv" "$WORK/shims-mv-restorebad/mv"
printf '#!/bin/bash\nexit 0\n' >"$WORK/shims-running/pgrep"
chmod +x "$WORK/shims-running/pgrep"

# ---------------------------------------------------------------- running the launcher
# The launcher is copied into a folder with spaces and started from another folder.
SCRIPT_DIR="$WORK/dir with spaces"
mkdir -p "$SCRIPT_DIR" "$WORK/elsewhere"
cp -p "$START_SRC" "$SCRIPT_DIR/start.command"

STEP=0
# new_home: a fresh fake HOME with a folder name containing a space.
new_home() {
  STEP=$((STEP + 1))
  FAKE_HOME="$WORK/home $STEP"
  mkdir -p "$FAKE_HOME"
  INSTALL="$FAKE_HOME/My Apps"
  APP="$INSTALL/$APP_NAME.app"
  RECEIPT="$INSTALL/.singularity-system-design.sha256"
}

# run_launcher <base url> <stdin text> [shim dir] [VAR=value ...]
# Fills RUN_RC, LAST_OUT (output file), OPEN_LOG.
run_launcher() {
  local base=$1 input=$2 shimdir=${3:-$WORK/shims}
  shift 3 2>/dev/null || shift $#
  RUN_N=$((${RUN_N:-0} + 1))
  LAST_OUT="$WORK/out-$RUN_N.txt"
  OPEN_LOG="$WORK/open-$RUN_N.log"
  : >"$OPEN_LOG"
  printf '%s' "$input" >"$WORK/stdin-$RUN_N.txt"
  (
    cd "$WORK/elsewhere" || exit 99
    env HOME="$FAKE_HOME" TMPDIR="$WORK/tmp" PATH="$shimdir:$PATH" \
      SSD_RELEASE_BASE_URL="$base" SSD_INSTALL_DIR="$INSTALL" \
      STAND_OPEN_LOG="$OPEN_LOG" SSD_NET_TIMEOUT=5 "$@" \
      "$SCRIPT_DIR/start.command" <"$WORK/stdin-$RUN_N.txt" >"$LAST_OUT" 2>&1
  )
  RUN_RC=$?
}

hits() { grep -c -- "$1" "$SERVER_LOG"; }
version_of() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist" 2>/dev/null; }
no_leftovers() { [ -z "$(ls -A "$WORK/tmp")" ] && ! compgen -G "$INSTALL/.ssd-stage.*" >/dev/null; }
no_quarantine() { ! xattr -r "$1" 2>/dev/null | grep -q quarantine; }
arch_of() { [ "$(cat "$1/Contents/Resources/arch.txt" 2>/dev/null)" = "$2" ]; }
app_fingerprint() { (cd "$APP" && find . -type f -exec shasum -a 256 {} + | sort | shasum -a 256); }
neither_exists() { [ ! -e "$1" ] && [ ! -e "$2" ]; }
visible_entries() { find "$1" -mindepth 1 -maxdepth 1 ! -name '.*' | wc -l | tr -d ' '; }
opened_once() { [ "$(wc -l <"$OPEN_LOG" | tr -d ' ')" = 1 ] && grep -qxF "$APP" "$OPEN_LOG"; }
not_opened() { [ ! -s "$OPEN_LOG" ]; }
listed() { awk -v n="$2" '$2 == n { print $1 }' "$1/SHA256SUMS"; }

ARCHIVE="$PREFIX-macos-$HOST_ARCH.app.tar.gz"

# install_v1: leaves a fresh fake home with version 0.1.0 installed.
install_v1() {
  new_home
  use_release rel-v1
  run_launcher "$BASE" '' "$WORK/shims" SSD_NO_LAUNCH=1
}

# ================================================================ scenarios
echo '--- first run'
new_home
use_release rel-v1
run_launcher "$BASE" ''
check 'first run: exit code 0' eq "$RUN_RC" 0
check 'first run: app unpacked into the (fake) Applications folder' test -f "$APP/Contents/Info.plist"
check 'first run: installed version is 0.1.0' eq "$(version_of)" 0.1.0
check "first run: payload is for this machine ($HOST_ARCH)" eq "$(cat "$APP/Contents/Resources/arch.txt" 2>/dev/null)" "$HOST_ARCH"
check 'first run: installed app has a valid signature' codesign --verify --deep --strict "$APP"
check 'first run: checksum saved next to the app' eq "$(cat "$RECEIPT" 2>/dev/null)" "$(listed "$WORK/rel-v1" "$ARCHIVE")"
check 'first run: archive and SHA256SUMS were both requested' bash -c "[ \"$(hits "GET /rel/$ARCHIVE")\" -ge 1 ] && [ \"$(hits 'GET /rel/SHA256SUMS')\" -ge 1 ]"
check 'first run: app started exactly once, from the fake folder' opened_once
check 'first run: no temporary files or staging folders left' no_leftovers
check 'first run: no quarantine mark on the installed app' no_quarantine "$APP"

echo '--- first run: other processors'
new_home
use_release rel-v1
run_launcher "$BASE" '' "$WORK/shims-rosetta" SSD_NO_LAUNCH=1
check 'Rosetta (uname says x86_64, machine is Apple silicon): arm64 payload installed' \
  eq "$(cat "$APP/Contents/Resources/arch.txt" 2>/dev/null)" aarch64
new_home
run_launcher "$BASE" '' "$WORK/shims-intel" SSD_NO_LAUNCH=1
check 'Intel Mac: x86_64 payload installed' eq "$(cat "$APP/Contents/Resources/arch.txt" 2>/dev/null)" x86_64
if arch -x86_64 /usr/bin/true >/dev/null 2>&1; then
  new_home
  LAST_OUT="$WORK/out-rosetta.txt"
  OPEN_LOG="$WORK/open-rosetta.log"
  : >"$OPEN_LOG"
  (
    cd "$WORK/elsewhere" || exit 99
    env HOME="$FAKE_HOME" TMPDIR="$WORK/tmp" PATH="$WORK/shims:$PATH" SSD_RELEASE_BASE_URL="$BASE" \
      SSD_INSTALL_DIR="$INSTALL" STAND_OPEN_LOG="$OPEN_LOG" SSD_NO_LAUNCH=1 \
      arch -x86_64 /bin/bash "$SCRIPT_DIR/start.command" </dev/null >"$LAST_OUT" 2>&1
  )
  check 'real Rosetta run (arch -x86_64 /bin/bash): exit 0 and arm64 payload' \
    arch_of "$APP" aarch64
else
  skip 'real Rosetta run: Rosetta is not installed on this machine'
fi
new_home
run_launcher "$BASE" '' "$WORK/shims" SSD_NO_LAUNCH=1 SSD_ARCH=riscv
check 'unknown processor type: exit code 6, no install' bash -c "[ $RUN_RC = 6 ] && [ ! -e \"$APP\" ]"

echo '--- no launch mode'
new_home
run_launcher "$BASE" '' "$WORK/shims" SSD_NO_LAUNCH=1
check 'SSD_NO_LAUNCH: installed, exit 0' bash -c "[ $RUN_RC = 0 ] && [ -f \"$APP/Contents/Info.plist\" ]"
check 'SSD_NO_LAUNCH: app was not started' not_opened

echo '--- checksum mismatch'
new_home
use_release rel-bad
before=$(hits "GET /rel/$ARCHIVE")
run_launcher "$BASE" ''
check 'mismatch (first run): exit code 4' eq "$RUN_RC" 4
check 'mismatch (first run): the archive was downloaded (so deleting it is real)' bash -c "[ \"$(hits "GET /rel/$ARCHIVE")\" -gt \"$before\" ]"
check 'mismatch (first run): downloaded file deleted, nothing left over' no_leftovers
check 'mismatch (first run): app not installed' neither_exists "$APP" "$RECEIPT"
check 'mismatch (first run): app not started' not_opened
check 'mismatch (first run): message says why (does not match its checksum)' out_has 'does not match its checksum'
check 'mismatch (first run): message says nothing was installed and the app was not started' out_has 'NOT started'
new_home
use_release rel-nolist
run_launcher "$BASE" ''
check 'archive missing from SHA256SUMS: exit code 4, nothing installed or started' bash -c "[ $RUN_RC = 4 ] && [ ! -e \"$APP\" ] && [ ! -s \"$OPEN_LOG\" ]"
check 'archive missing from SHA256SUMS: message explains' out_has 'does not mention'
# Update with a bad archive or a bad list: the update is dropped, the installed version is started.
install_v1
use_release rel-v2bad
fp_before=$(app_fingerprint)
before=$(hits "GET /rel/$ARCHIVE")
run_launcher "$BASE" 'y
'
check 'mismatch (update): exit code 4' eq "$RUN_RC" 4
check 'mismatch (update): the new archive was downloaded (so deleting it is real)' bash -c "[ \"$(hits "GET /rel/$ARCHIVE")\" -gt \"$before\" ]"
check 'mismatch (update): new version not installed, installed version is still 0.1.0' eq "$(version_of)" 0.1.0
check 'mismatch (update): installed app identical by content to before' eq "$(app_fingerprint)" "$fp_before"
check 'mismatch (update): checksum record untouched' eq "$(cat "$RECEIPT")" "$(listed "$WORK/rel-v1" "$ARCHIVE")"
check 'mismatch (update): the OLD app was started, once' opened_once
check 'mismatch (update): message says the update failed the check and your version is unchanged' bash -c "grep -q 'did not pass the checksum check' \"$LAST_OUT\" && grep -q 'Your version was not changed' \"$LAST_OUT\""
check 'mismatch (update): message says the old version is being started, not "NOT started"' bash -c "grep -q 'Starting the version you have' \"$LAST_OUT\" && ! grep -q 'NOT started' \"$LAST_OUT\""
check 'mismatch (update): downloaded file deleted, no leftovers' no_leftovers
check 'mismatch (update): only one app in the folder' eq "$(visible_entries "$INSTALL")" 1
install_v1
use_release rel-v2nolist
fp_before=$(app_fingerprint)
run_launcher "$BASE" 'y
'
check 'archive missing from SHA256SUMS (update): exit code 4' eq "$RUN_RC" 4
check 'archive missing from SHA256SUMS (update): installed version untouched (0.1.0, same content, same record)' \
  bash -c "[ \"$(version_of)\" = 0.1.0 ] && [ \"$(app_fingerprint)\" = \"$fp_before\" ] && [ \"\$(cat \"$RECEIPT\")\" = \"$(listed "$WORK/rel-v1" "$ARCHIVE")\" ]"
check 'archive missing from SHA256SUMS (update): the OLD app was started, once' opened_once
check 'archive missing from SHA256SUMS (update): message explains, says your version is unchanged' bash -c "grep -q 'does not mention' \"$LAST_OUT\" && grep -q 'Your version was not changed' \"$LAST_OUT\" && ! grep -q 'NOT started' \"$LAST_OUT\""
check 'archive missing from SHA256SUMS (update): no leftovers' no_leftovers
# The old version cannot be started: same exit code 4 is not enough, it must be the "installed but could not start" code 1.
install_v1
use_release rel-v2bad
mkdir -p "$WORK/shims-openfail"
printf '#!/bin/bash\nexit 1\n' >"$WORK/shims-openfail/open"
chmod +x "$WORK/shims-openfail/open"
run_launcher "$BASE" 'y
' "$WORK/shims-openfail"
check 'mismatch (update), old app cannot be started: exit code 1 and the "could not be started" message' bash -c "[ $RUN_RC = 1 ] && grep -q 'could not be started' \"$LAST_OUT\" && [ \"$(version_of)\" = 0.1.0 ]"

echo '--- damaged app inside an archive with a correct checksum'
new_home
use_release rel-sigbad
before=$(hits "GET /rel/$ARCHIVE")
run_launcher "$BASE" ''
check 'bad signature (first run): the archive was downloaded and its checksum is correct' bash -c "[ \"$(hits "GET /rel/$ARCHIVE")\" -gt \"$before\" ] && [ \"$(listed "$WORK/rel-sigbad" "$ARCHIVE")\" = \"$(shasum -a 256 "$WORK/rel-sigbad/$ARCHIVE" | cut -d' ' -f1)\" ]"
check 'bad signature (first run): exit code 5' eq "$RUN_RC" 5
check 'bad signature (first run): app not installed, no checksum record' neither_exists "$APP" "$RECEIPT"
check 'bad signature (first run): app not started' not_opened
check 'bad signature (first run): message says the app could not be installed, damaged' bash -c "grep -q 'could not be installed' \"$LAST_OUT\" && grep -q 'is damaged' \"$LAST_OUT\""
check 'bad signature (first run): no staging folders or temporary files left' no_leftovers
install_v1
use_release rel-v2sigbad
fp_before=$(app_fingerprint)
run_launcher "$BASE" 'y
'
check 'bad signature (update): exit code 5 (the reason stays visible)' eq "$RUN_RC" 5
check 'bad signature (update): the archive was downloaded and its checksum is correct' bash -c "[ \"$(listed "$WORK/rel-v2sigbad" "$ARCHIVE")\" = \"$(shasum -a 256 "$WORK/rel-v2sigbad/$ARCHIVE" | cut -d' ' -f1)\" ]"
check 'bad signature (update): installed app still 0.1.0, identical by content' bash -c "[ \"$(version_of)\" = 0.1.0 ] && [ \"$(app_fingerprint)\" = \"$fp_before\" ]"
check 'bad signature (update): installed app signature is still valid' codesign --verify --deep --strict "$APP"
check 'bad signature (update): checksum record untouched' eq "$(cat "$RECEIPT")" "$(listed "$WORK/rel-v1" "$ARCHIVE")"
check 'bad signature (update): message says the update was not installed (damaged) and your version is unchanged' bash -c "grep -q 'update could not be installed' \"$LAST_OUT\" && grep -q 'is damaged' \"$LAST_OUT\" && grep -q 'Your version was not changed' \"$LAST_OUT\""
check 'bad signature (update): message says the old version is being started, not "NOT started"' bash -c "grep -q 'Starting the version you have' \"$LAST_OUT\" && ! grep -q 'NOT started' \"$LAST_OUT\""
check 'bad signature (update): no staging folders or temporary files left' no_leftovers
check 'bad signature (update): only one app in the folder' eq "$(visible_entries "$INSTALL")" 1
# Owner decision (SSD-142): a failed install of an UPDATE starts the version you have, like a checksum mismatch does.
check 'bad signature (update): the OLD app was started, once' opened_once
new_home
use_release rel-noplist
run_launcher "$BASE" ''
check 'no Info.plist (first run): exit code 5' eq "$RUN_RC" 5
check 'no Info.plist (first run): app not installed, no checksum record' neither_exists "$APP" "$RECEIPT"
check 'no Info.plist (first run): app not started' not_opened
check 'no Info.plist (first run): message says the app could not be installed, damaged' bash -c "grep -q 'could not be installed' \"$LAST_OUT\" && grep -q 'is damaged' \"$LAST_OUT\""
check 'no Info.plist (first run): no staging folders or temporary files left' no_leftovers
install_v1
use_release rel-noplist
fp_before=$(app_fingerprint)
run_launcher "$BASE" 'y
'
check 'no Info.plist (update): exit code 5, installed app untouched, record untouched, no leftovers' \
  bash -c "[ $RUN_RC = 5 ] && [ \"$(version_of)\" = 0.1.0 ] && [ \"$(app_fingerprint)\" = \"$fp_before\" ] && [ \"\$(cat \"$RECEIPT\")\" = \"$(listed "$WORK/rel-v1" "$ARCHIVE")\" ]"
check 'no Info.plist (update): the OLD app was started, once' opened_once
check 'no Info.plist (update): message says the update was not installed, version unchanged' bash -c "grep -q 'update could not be installed' \"$LAST_OUT\" && grep -q 'Your version was not changed' \"$LAST_OUT\""
check 'no Info.plist (update): no staging folders or temporary files left' no_leftovers
# The archive cannot be unpacked at all (checksum fine).
new_home
use_release rel-garbled
run_launcher "$BASE" ''
check 'unpack failure (first run): exit code 5, nothing installed or started, no leftovers' \
  bash -c "[ $RUN_RC = 5 ] && [ ! -e \"$APP\" ] && [ ! -e \"$RECEIPT\" ] && [ ! -s \"$OPEN_LOG\" ]"
check 'unpack failure (first run): message says the archive could not be unpacked' out_has 'could not be unpacked'
check 'unpack failure (first run): no staging folders or temporary files left' no_leftovers
install_v1
use_release rel-garbled
fp_before=$(app_fingerprint)
run_launcher "$BASE" 'y
'
check 'unpack failure (update): exit code 5, installed app untouched, record untouched' \
  bash -c "[ $RUN_RC = 5 ] && [ \"$(version_of)\" = 0.1.0 ] && [ \"$(app_fingerprint)\" = \"$fp_before\" ] && [ \"\$(cat \"$RECEIPT\")\" = \"$(listed "$WORK/rel-v1" "$ARCHIVE")\" ]"
check 'unpack failure (update): the OLD app was started, once, message says so' bash -c "grep -q 'could not be unpacked' \"$LAST_OUT\" && grep -q 'Starting the version you have' \"$LAST_OUT\""
check 'unpack failure (update): old app started once' opened_once
check 'unpack failure (update): no staging folders or temporary files left' no_leftovers
# Update whose install fails and the old app cannot be started either: the "could not be started" code 1 wins.
install_v1
use_release rel-v2sigbad
run_launcher "$BASE" 'y
' "$WORK/shims-openfail"
check 'bad signature (update), old app cannot be started: exit code 1 and the "could not be started" message' bash -c "[ $RUN_RC = 1 ] && grep -q 'could not be started' \"$LAST_OUT\" && [ \"$(version_of)\" = 0.1.0 ]"
# Update with the app running: refused (code 7) before anything is downloaded, so a damaged update is never reached.
install_v1
use_release rel-v2sigbad
before=$(hits "GET /rel/$ARCHIVE")
fp_before=$(app_fingerprint)
run_launcher "$BASE" 'y
' "$WORK/shims-running"
check 'damaged update while the app is running: exit code 7, not downloaded, nothing started, app untouched' \
  bash -c "[ $RUN_RC = 7 ] && [ \"$(hits "GET /rel/$ARCHIVE")\" = \"$before\" ] && [ ! -s \"$OPEN_LOG\" ] && [ \"$(app_fingerprint)\" = \"$fp_before\" ]"
# The swap itself fails after the old app was moved aside.
install_v1
use_release rel-v2
fp_before=$(app_fingerprint)
run_launcher "$BASE" 'y
' "$WORK/shims-mv-restoreok"
check 'swap fails, old app put back (update): exit code 5, old app back byte for byte, record untouched' \
  bash -c "[ $RUN_RC = 5 ] && [ \"$(version_of)\" = 0.1.0 ] && [ \"$(app_fingerprint)\" = \"$fp_before\" ] && [ \"\$(cat \"$RECEIPT\")\" = \"$(listed "$WORK/rel-v1" "$ARCHIVE")\" ]"
check 'swap fails, old app put back (update): the OLD app was started, once, message says so' bash -c "grep -q 'could not be put in place' \"$LAST_OUT\" && grep -q 'Starting the version you have' \"$LAST_OUT\""
check 'swap fails, old app put back (update): old app started once' opened_once
check 'swap fails, old app put back (update): no staging folders or temporary files left' no_leftovers
install_v1
use_release rel-v2
run_launcher "$BASE" 'y
' "$WORK/shims-mv-restorebad"
check 'swap fails, old app NOT put back (update): exit code 5, nothing started' bash -c "[ $RUN_RC = 5 ] && [ ! -s \"$OPEN_LOG\" ]"
check 'swap fails, old app NOT put back (update): message says where the old version is kept' bash -c "grep -q 'could not be put back' \"$LAST_OUT\" && grep -q 'previous.app' \"$LAST_OUT\" && ! grep -q 'Starting' \"$LAST_OUT\""
check 'swap fails, old app NOT put back (update): the old version is still on disk (not deleted)' bash -c "[ -f \"$INSTALL\"/.ssd-stage.*/previous.app/Contents/Info.plist ]"

echo '--- no network'
new_home
run_launcher "$DEAD_BASE" ''
check 'offline (first run): exit code 2' eq "$RUN_RC" 2
check 'offline (first run): message explains and says what to do' bash -c "grep -q 'no Internet connection' \"$LAST_OUT\" && grep -q 'What to do' \"$LAST_OUT\""
check 'offline (first run): nothing installed or started' bash -c "[ ! -e \"$APP\" ] && [ ! -s \"$OPEN_LOG\" ]"
check 'offline (first run): message has no raw curl text' out_lacks 'curl'
check 'offline (first run): no leftovers' no_leftovers
new_home
start=$SECONDS
run_launcher "$HANG_BASE" '' "$WORK/shims" SSD_NET_TIMEOUT=2
check 'network hangs (first run): gives up with exit code 2 in bounded time' bash -c "[ $RUN_RC = 2 ] && [ $((SECONDS - start)) -le 15 ]"
install_v1
run_launcher "$DEAD_BASE" ''
check 'offline (installed): exit code 0' eq "$RUN_RC" 0
check 'offline (installed): the installed app is started' opened_once
check 'offline (installed): one-line notice that update check failed' out_has 'Could not check for updates'
check 'offline (installed): installed app untouched' eq "$(version_of)" 0.1.0
run_launcher "$HANG_BASE" '' "$WORK/shims" SSD_NET_TIMEOUT=2
check 'network hangs (installed): app started, exit 0' bash -c "[ $RUN_RC = 0 ] && [ -s \"$OPEN_LOG\" ]"

echo '--- no release published (404)'
new_home
run_launcher "$NONE_BASE" ''
check '404 (first run): exit code 3' eq "$RUN_RC" 3
check '404 (first run): message says there is no published version' out_has 'no published version'
check '404 (first run): nothing installed or started' bash -c "[ ! -e \"$APP\" ] && [ ! -s \"$OPEN_LOG\" ]"
install_v1
run_launcher "$NONE_BASE" ''
check '404 (installed): exit 0, installed app started, notice shown' bash -c "[ $RUN_RC = 0 ] && [ -s \"$OPEN_LOG\" ] && grep -q 'Could not check for updates' \"$LAST_OUT\""

echo '--- second run, nothing new'
install_v1
before=$(hits "GET /rel/$ARCHIVE")
run_launcher "$BASE" ''
check 'repeat run: exit 0, app started' bash -c "[ $RUN_RC = 0 ] && [ -s \"$OPEN_LOG\" ]"
check 'repeat run: says it is the latest version, no question asked' bash -c "grep -q 'latest version' \"$LAST_OUT\" && ! grep -q 'Update now' \"$LAST_OUT\""
check 'repeat run: the archive was not downloaded again' bash -c "[ \"$(hits "GET /rel/$ARCHIVE")\" = \"$before\" ]"

echo '--- second run, newer version'
install_v1
use_release rel-v2
run_launcher "$BASE" 'y
'
check 'update, answer y: exit 0' eq "$RUN_RC" 0
check 'update, answer y: version is now 0.2.0' eq "$(version_of)" 0.2.0
check 'update, answer y: checksum record updated' eq "$(cat "$RECEIPT")" "$(listed "$WORK/rel-v2" "$ARCHIVE")"
check 'update, answer y: updated app started once' opened_once
check 'update, answer y: old version gone, no leftovers' no_leftovers
check 'update, answer y: only one app in the folder' eq "$(visible_entries "$INSTALL")" 1
install_v1
use_release rel-v2
before=$(hits "GET /rel/$ARCHIVE")
run_launcher "$BASE" 'n
'
check 'update, answer n: exit 0, version stays 0.1.0' bash -c "[ $RUN_RC = 0 ] && [ \"$(version_of)\" = 0.1.0 ]"
check 'update, answer n: old app started, archive not downloaded' bash -c "[ -s \"$OPEN_LOG\" ] && [ \"$(hits "GET /rel/$ARCHIVE")\" = \"$before\" ]"
check 'update, answer n: the question was shown with a default' out_has '\[Y/n\]'
install_v1
use_release rel-v2
run_launcher "$BASE" '
'
check 'update, just Enter: default is yes (updated to 0.2.0)' eq "$(version_of)" 0.2.0
install_v1
use_release rel-v2
run_launcher "$BASE" ''
check 'update, no keyboard (end of input): not updated, app started' bash -c "[ $RUN_RC = 0 ] && [ \"$(version_of)\" = 0.1.0 ] && [ -s \"$OPEN_LOG\" ]"
install_v1
use_release rel-v2
run_launcher "$BASE" 'y
' "$WORK/shims-running"
check 'update while the app is running: exit code 7, nothing replaced or started' \
  bash -c "[ $RUN_RC = 7 ] && [ \"$(version_of)\" = 0.1.0 ] && [ ! -s \"$OPEN_LOG\" ]"
check 'update while the app is running: message tells to quit it' out_has 'is running'
install_v1
rm -f "$RECEIPT"
use_release rel-v1
run_launcher "$BASE" 'n
'
check 'app without checksum record: update is offered, with an explanation' out_has 'not installed by this launcher'

echo '--- install folder problems'
new_home
mkdir -p "$INSTALL"
chmod 555 "$INSTALL"
use_release rel-v1
run_launcher "$BASE" ''
chmod 755 "$INSTALL"
check 'install folder not writable: exit code 5, nothing started' bash -c "[ $RUN_RC = 5 ] && [ ! -s \"$OPEN_LOG\" ]"
check 'install folder not writable: message names the folder' out_has 'not writable'
# The same on an update: the folder cannot get a staging folder; the installed app is still there.
install_v1
use_release rel-v2
fp_before=$(app_fingerprint)
chmod 555 "$INSTALL"
run_launcher "$BASE" 'y
'
chmod 755 "$INSTALL"
check 'install folder not writable (update): exit code 5, old app untouched and started once' \
  bash -c "[ $RUN_RC = 5 ] && [ \"$(version_of)\" = 0.1.0 ] && [ \"$(app_fingerprint)\" = \"$fp_before\" ] && [ \"\$(wc -l <\"$OPEN_LOG\" | tr -d ' ')\" = 1 ]"
check 'install folder not writable (update): message names the folder and says the old version is started' bash -c "grep -q 'not writable' \"$LAST_OUT\" && grep -q 'Starting the version you have' \"$LAST_OUT\""

# ---------------------------------------------------------------- optional: real release files
if [ -n "$REAL_RELEASE" ]; then
  echo '--- real release files'
  rm -rf "$WORK/rel-real"
  mkdir -p "$WORK/rel-real"
  cp "$REAL_RELEASE/SHA256SUMS" "$REAL_RELEASE/$PREFIX"-macos-*.app.tar.gz "$WORK/rel-real/"
  new_home
  use_release rel-real
  run_launcher "$BASE" '' "$WORK/shims" SSD_NO_LAUNCH=1
  check 'real files: exit 0 and app unpacked' bash -c "[ $RUN_RC = 0 ] && [ -f \"$APP/Contents/Info.plist\" ]"
  check 'real files: version read from the real Info.plist' bash -c "[ -n \"$(version_of)\" ] && [ \"$(version_of)\" != unknown ]"
  check 'real files: real signature verifies' codesign --verify --deep --strict "$APP"
  check 'real files: checksum record equals the real SHA256SUMS entry' eq "$(cat "$RECEIPT")" "$(listed "$WORK/rel-real" "$ARCHIVE")"
  check 'real files: no quarantine mark' no_quarantine "$APP"
  echo "       (installed real version: $(version_of))"
  run_launcher "$BASE" '' "$WORK/shims"
  check 'real files: repeat run says latest, starts the stub' bash -c "[ $RUN_RC = 0 ] && grep -q 'latest version' \"$LAST_OUT\" && [ -s \"$OPEN_LOG\" ]"
fi

# ---------------------------------------------------------------- the real home is untouched
LAST_OUT=''
REAL_AFTER=$(real_apps_snapshot)
check 'the real ~/Applications and /Applications were not changed' eq "$REAL_BEFORE" "$REAL_AFTER"
check 'no ssd-launcher temporary folders left in the stand temp dir' bash -c "[ -z \"\$(ls -A \"$WORK/tmp\")\" ]"

echo "--- result: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]

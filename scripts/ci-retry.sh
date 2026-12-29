#!/usr/bin/env bash
# Usage: ci-retry.sh <seconds per attempt> <command> [args...]
# A slow package mirror can hold an install for many minutes, so an attempt is cut off and started again. The last
# attempt is not cut off: a mirror that is slow but alive still gets there, and the job's timeout-minutes bounds it.
set -uo pipefail

limit=$1
shift
attempts=3
grace=10
mirrors=/etc/apt/apt-mirrors.txt
child=''

# apt and dpkg run as root, so the runner user cannot signal them without sudo.
as_root() {
  if sudo -n true 2>/dev/null; then sudo -n "$@"; else "$@"; fi
}

# Live processes of the attempt: its process group and every descendant, also one that left the group.
attempt_pids() {
  ps -A -o pid= -o ppid= -o pgid= -o stat= | awk -v root="$child" '
    $4 !~ /^Z/ { parent[$1] = $2; if ($1 == root || $3 == root) found[$1] = 1 }
    END {
      do {
        more = 0
        for (pid in parent)
          if (!(pid in found) && (parent[pid] in found)) { found[pid] = 1; more = 1 }
      } while (more)
      for (pid in found) printf "%s ", pid
    }'
}

stop_attempt() {
  local pids left waited=0
  pids=$(attempt_pids)
  [[ -z $pids ]] && return
  # shellcheck disable=SC2086 # a list of process ids
  as_root kill -s TERM $pids 2>/dev/null
  while ((waited < grace)); do
    # shellcheck disable=SC2086
    left=$(ps -o stat= -p $pids 2>/dev/null | grep -v '^Z')
    [[ -z $left ]] && return
    sleep 1
    waited=$((waited + 1))
  done
  # shellcheck disable=SC2046,SC2086
  as_root kill -s KILL $pids $(attempt_pids) 2>/dev/null
}

# apt keeps to the first mirror of the list while it answers, however slowly, so the next attempt goes without it.
drop_first_mirror() {
  [[ -f $mirrors ]] || return 0
  (($(grep -cv '^[[:space:]]*\(#\|$\)' "$mirrors") > 1)) || return 0
  local first
  first=$(grep -nv -m 1 '^[[:space:]]*\(#\|$\)' "$mirrors")
  echo "::warning::going on without the mirror ${first#*:}"
  as_root sed -i "${first%%:*}d" "$mirrors"
}

# run_limited <seconds, 0 for no limit> <command> [args...]
# Status of the command, or 124 when it ran out of time.
run_limited() {
  local seconds=$1 deadline=$((SECONDS + $1))
  shift
  set -m # the command gets a process group of its own
  "$@" </dev/null &
  child=$!
  set +m
  while [[ -n $(jobs -pr) ]]; do
    if ((seconds > 0 && SECONDS >= deadline)); then
      stop_attempt
      wait "$child" 2>/dev/null
      return 124
    fi
    sleep 1
  done
  wait "$child"
}

# A cancelled job must not leave the attempt behind.
trap 'stop_attempt; exit 130' INT TERM

status=1
for ((attempt = 1; attempt <= attempts; attempt++)); do
  ((attempt == 2)) && drop_first_mirror
  # An install that was cut off leaves packages half configured, and apt refuses to go on.
  if ((attempt > 1)) && command -v dpkg >/dev/null; then
    run_limited "$limit" as_root dpkg --configure -a
  fi
  run_limited $((attempt < attempts ? limit : 0)) "$@"
  status=$?
  ((status == 0)) && exit 0
  if ((status == 124)); then
    echo "::warning::attempt $attempt of $attempts was cut off after ${limit}s"
  else
    echo "::warning::attempt $attempt of $attempts failed with status $status"
  fi
done
echo "::error::all $attempts attempts failed: $*"
exit "$status"

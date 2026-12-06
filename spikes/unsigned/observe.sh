#!/bin/bash
# Наблюдение после open: процесс, окна, системные диалоги, журнал syspolicyd, снимок.
# Аргументы: метка случая, момент запуска в формате "YYYY-MM-DD HH:MM:SS" (для журнала).
label="$1"; since="$2"
here="$(cd "$(dirname "$0")" && pwd)"
shots=/private/tmp/claude-501/s/708203671154/scratchpad/ssd-11
sleep 8
echo "--- экран заблокирован?"; ioreg -n Root -d1 -a | grep -A1 ScreenIsLocked | tail -1
echo "--- pgrep приложения"; pgrep -fl "MacOS/singularity-system-design" || echo "(процесса нет)"
echo "--- системные агенты диалогов"; pgrep -fl "CoreServicesUIAgent|UserNotificationCenter|SecurityAgent" || echo "(нет)"
echo "--- окна (layer>=0, без служебных)"; swift "$here/windows.swift" 2>&1 | grep -v "loginwindow\|Window Server\|Control Center\|Dock" | head -20
echo "--- журнал syspolicyd/Gatekeeper"
/usr/bin/log show --start "$since" --style compact --predicate 'process == "syspolicyd" AND (eventMessage CONTAINS[c] "singularity" OR eventMessage CONTAINS[c] "quarantine" OR eventMessage CONTAINS[c] "Gatekeeper")' 2>&1 | grep -v "^Timestamp\|^Filtering" | cut -c1-260 | head -12
echo "--- снимок"; screencapture -x "$shots/$label.png"; echo "screencapture EXIT=$?"

# Запуск неподписанной сборки на macOS (SSD-11)

Дата: 2026-12-06. Машина: macOS 26.6 (сборка 25G72), arm64.
Проверялась сборка `Singularity System Design.app` версии 0.1.0 (`src-tauri/target/release/bundle/macos`, образ `…_0.1.0_aarch64.dmg` рядом).

```
$ codesign -dv --verbose=2 "Singularity System Design.app"
CodeDirectory v=20500 … flags=0x10002(adhoc,runtime)
Signature=adhoc
TeamIdentifier=not set
```

Подпись ad-hoc (без Apple Developer ID, без нотаризации). У оригинала есть только метка `com.apple.provenance` (её ставит система сама, к карантину она не относится).
`codesign --verify --deep --strict` на копии после curl и распаковки: код выхода 0, подпись цела.
Образ `.dmg` не подписан вообще (`code object is not signed at all`).

## Главное ограничение прогона

Во время проверки экран машины был заблокирован (`CGSSessionScreenIsLocked = true`): `screencapture` вернул код 0, но снимок — только обои, ни одного окна пользователя. Окна приложения я не видел ни в одном случае, в том числе в «чистом» (без карантина). Поэтому по приложению сужу по четырём признакам: процесс (`pgrep`), окна с владельцем (`windows.swift`), появление окна `CoreServicesUIAgent` (системный диалог), записи журнала `syspolicyd`. Тексты диалогов и их кнопки не видел.

## Таблица случаев

| №   | Путь                                                                                   | Метка quarantine                 | `spctl -a -vv`  | Что произошло при `open`                                                                                                               | Итог                                                                    |
| --- | -------------------------------------------------------------------------------------- | -------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1а  | curl, zip (`ditto`), распаковка `ditto -x -k`                                          | нет (только provenance)          | rejected, код 3 | код 0, процесс живёт, диалога нет                                                                                                      | запускается сразу                                                       |
| 1б  | curl, tar.gz, `tar -x`                                                                 | нет                              | rejected, код 3 | то же                                                                                                                                  | запускается сразу                                                       |
| 1в  | curl, dmg, монтирование `hdiutil attach` в папку проверки, запуск из образа            | нет                              | rejected, код 3 | то же                                                                                                                                  | запускается сразу                                                       |
| 2   | копия с меткой `0083;…;Safari;`                                                        | есть (на всех 9 объектах бандла) | rejected, код 3 | код 0; в журнале `Prompt shown … waiting for response`, окно `CoreServicesUIAgent` слой 8; приложение стартовало из `AppTranslocation` | требует подтверждения (предварительно, см. ниже)                        |
| 4   | то же, затем `xattr -dr com.apple.quarantine`                                          | снята (0 записей)                | rejected, код 3 | код 0, процесс живёт, нового диалога нет                                                                                               | запускается сразу                                                       |
| 3а  | `start.command` из git-клона, +x, без метки                                            | нет                              | rejected, код 3 | Terminal выполнил скрипт (`ran.log` записан)                                                                                           | запускается сразу                                                       |
| 3б  | `start.command` с меткой                                                               | есть                             | rejected, код 3 | `open` не вернулся за 2 мин, скрипт не выполнился, появился второй диалог `CoreServicesUIAgent`, журнал: `GKQuarantineResolver`        | требует подтверждения или блокируется (по диалогу, см. шаг 1 владельца) |
| 3в  | `start.command` с меткой, запуск из терминала `./start.command` и `bash start.command` | есть                             | —               | код 0, скрипт выполнен                                                                                                                 | запускается сразу                                                       |

Ограничение итога «требует подтверждения» для случаев 2 и 3б: журнал показывает, что система выдала диалог и ждёт решения пользователя. Есть ли в нём кнопка «Открыть» или только «Готово» / «В корзину» (а «Всё равно открыть» живёт в Системные настройки → Конфиденциальность и безопасность), без экрана установить нельзя. Если кнопки «Открыть» нет — итог по этим случаям «блокируется».

В случае 2 процесс приложения существовал (из `AppTranslocation`) при невыбранном диалоге. Что он делал, не выяснено. Окон у него не было ни разу — как и в случае 1а.

После появления диалога из случая 3б запуск через `open` перестал работать даже для скриптов без метки (см. раздел про `start.command`), поэтому строк 3г и далее в таблице нет: эти случаи не проверены.

## Метки: что именно записано

```
xattr -rw com.apple.quarantine "0083;$(printf %x $(date +%s));Safari;" <app>
```

Формат: `флаги;время в hex;приложение;`. Флаги `0083` — типичное значение Safari для скачанного файла (в младших битах: файл скачан из сети / проверка нужна; бит `0x40` «пользователь одобрил» не стоит, иначе диалога не было бы). Расшифровку битов Apple не документирует, это по публичным описаниям. `-r` нужен, потому что распаковщик (Архиватор) ставит метку на каждый файл внутри бандла, и `xattr -lr` показал 9 записей из 9 объектов. Оговорка: ручная метка — не настоящая загрузка браузером; проверялась только реакция системы на запуск помеченного файла.

## Команды и вывод

Сервер и сборка архивов (порт 8765, адрес 127.0.0.1, раздаётся папка `work/serve`):

```
$ ditto -c -k --keepParent "<app>" serve/app.zip           # EXIT=0
$ tar -czf serve/app.tar.gz -C <bundle/macos> "Singularity System Design.app"   # EXIT=0
$ cp <bundle/dmg>/*.dmg serve/app.dmg
$ python3 -m http.server 8765 --bind 127.0.0.1 --directory serve &   # PID записан в work/server.pid
```

### Путь 1: curl

```
$ curl -fsS -o app.zip    http://127.0.0.1:8765/app.zip      # EXIT=0
$ curl -fsS -o app.tar.gz http://127.0.0.1:8765/app.tar.gz   # EXIT=0
$ curl -fsS -o app.dmg    http://127.0.0.1:8765/app.dmg      # EXIT=0
$ xattr -l app.zip app.tar.gz app.dmg
com.apple.provenance:            (у каждого; com.apple.quarantine нет)
$ ditto -x -k app.zip zip; tar -xzf app.tar.gz -C tgz        # EXIT=0 оба
$ xattr -lr "zip/Singularity System Design.app"              # только com.apple.provenance
$ spctl -a -vv "zip/Singularity System Design.app"
zip/Singularity System Design.app: rejected
                                                             # EXIT=3
$ codesign -dv --verbose=2 …  →  Signature=adhoc, flags=0x10002(adhoc,runtime), TeamIdentifier=not set
$ open "zip/Singularity System Design.app"                   # EXIT=0
--- через 8 с (observe.sh): pgrep показал процесс …/zip/…/MacOS/singularity-system-design; окон приложения нет;
    новых окон CoreServicesUIAgent нет.
```

tar.gz (`tgz/…`): то же, `spctl` rejected, код 3, `open` код 0, процесс есть. В журнале `syspolicyd` для запуска без метки:

```
Error Domain=GatekeeperPolicyScanError Code=-67018 "Code did not match any currently allowed policy"
GK evaluateScanResult: 2 … id: com.singularity.systemdesign …
```

Это оценка без блокировки: диалога (`Prompt shown`) нет.

dmg:

```
$ spctl -a -vv -t open --context context:primary-signature app.dmg
app.dmg: rejected
source=no usable signature                                   # EXIT=3
$ codesign -dv app.dmg  →  code object is not signed at all
$ hdiutil attach -nobrowse -readonly -mountpoint "$PWD/mnt" app.dmg    # EXIT=0
$ ls mnt
Applications -> /Applications        (символическая ссылка; я в неё ничего не клал)
Singularity System Design.app
$ xattr -l mnt/*.app  →  только com.apple.provenance
$ spctl -a -vv "mnt/Singularity System Design.app"  →  rejected, EXIT=3
$ open "mnt/Singularity System Design.app"                   # EXIT=0, процесс есть, диалога нет
$ hdiutil detach "$PWD/mnt"                                  # "disk6" ejected, EXIT=0
```

Побочное наблюдение: `unzip` (не `ditto`) распаковал архив `ditto` с лишними файлами `._Contents`, `._icon.icns` и т. п.; на подпись этой копии я не проверял.

### Путь 2: метка как у браузера

```
$ ditto "<оригинал>.app" "p2/Singularity System Design.app"
$ xattr -rw com.apple.quarantine "0083;6b155094;Safari;" "Singularity System Design.app"   # EXIT=0
$ xattr -l "Singularity System Design.app"
com.apple.provenance:
com.apple.quarantine: 0083;6b155094;Safari;
$ xattr -lr … | grep -c quarantine      →  9
$ spctl -a -vv "Singularity System Design.app"
Singularity System Design.app: rejected                      # EXIT=3
$ open "Singularity System Design.app"                       # EXIT=0
--- через 8 с:
pgrep: …/AppTranslocation/<UUID>/d/Singularity System Design.app/Contents/MacOS/singularity-system-design
окно: pid=12256 layer=8 owner=CoreServicesUIAgent title=       (раньше его не было)
журнал syspolicyd:
  GK evaluateScanResult: 0 …
  Prompt shown (6, 0), waiting for response: … id: com.singularity.systemdesign
журнал CoreServicesUIAgent: present code-evaluation prompt
```

Приложение завершено по PID (`pkill`), диалог при этом остался на экране.

### Случай 4: снятие метки

```
$ (копия с меткой, 9 записей)
$ xattr -dr com.apple.quarantine "Singularity System Design.app"   # EXIT=0
quarantine entries left: 0 ;  остаётся com.apple.provenance
$ spctl -a -vv …  →  rejected, EXIT=3      (spctl отвечает «rejected» и без метки — он не показывает, будет ли блокировка)
$ open …                                   # EXIT=0
--- через 8 с: процесс …/p4/…/MacOS/singularity-system-design есть, не из AppTranslocation;
    новых диалогов нет (окон CoreServicesUIAgent по-прежнему 1, от случая 2); в журнале нет «Prompt shown».
```

Вывод: после `xattr -dr com.apple.quarantine` блокировка не возникает: запуск идёт, как у копии, скачанной через curl.

### Файл запуска `start.command`

Пробный файл — `spikes/unsigned/start.command` (две строки: запись в `ran.log` и `exit 0`).

```
$ git init src && cp start.command src && git add && git commit
$ git ls-files -s start.command   →  100755 …              (режим +x записан в репозитории)
$ git clone src clone; ls -l clone/start.command  →  -rwxr-xr-x
$ ditto -c -k start.command c.zip; ditto -x -k c.zip z1; ls -l z1/start.command  →  -rwxr-xr-x
$ (cd src && zip -q ../c2.zip start.command); unzip -q c2.zip -d z2   →  -rwxr-xr-x
```

Права на исполнение после git-клона и после распаковки zip (`ditto`/`zip`+`unzip`) сохраняются. Они теряются, если файл положили в архив с потерей прав (в обычном случае — другой упаковщик) или пользователь скачал отдельный файл; в проверке это смоделировано через `chmod -x` (`-rw-r--r--`).
Git-клон и распаковка не ставят `com.apple.quarantine` (только `com.apple.provenance`).

```
$ spctl -a -vv -t open --context context:primary-signature clone/start.command
clone/start.command: rejected
source=no usable signature                                   # EXIT=3
$ spctl -a -vv -t execute clone/start.command  →  то же, EXIT=3
```

`spctl` по скрипту без подписи всегда «rejected» и не показывает, будет ли блокировка: блокирует метка, а не этот ответ.

```
# А: без метки, +x
$ open clone/start.command   # EXIT=0
ran.log: start.command выполнен: 14:11:02          → выполнен через Terminal
журнал: GK evaluateScanResult: 2 … bundle_id: NOT_A_BUNDLE (без Prompt)

# Б: с меткой
$ xattr -w com.apple.quarantine "0083;6b1550dc;Safari;" cq/start.command
$ open cq/start.command      # не вернулся за 2 мин (я оборвал процесс open по PID)
ran.log: нет; окон CoreServicesUIAgent стало 2; журнал: GKQuarantineResolver initWithProperties

# В: с меткой, но из терминала
$ ./q/start.command ; bash q/start.command    # оба EXIT=0, ran.log записан
```

Продолжение (после диалога из Б, диалог не закрыт):

```
# xattr -d com.apple.quarantine cq/start.command; open cq/start.command   # open EXIT=0, ran.log: НЕТ
# chmod -x копия без метки; open z2/start.command                          # open EXIT=0, ran.log: НЕТ
# распаковка zip (+x, без метки); open z1/start.command                    # open EXIT=0, ran.log: НЕТ
# другой текст скрипта в новой папке; open n/start.command                 # open EXIT=0, ran.log: НЕТ
```

Эти четыре результата загрязнены: сразу после диалога из случая Б `open` вообще перестал запускать скрипты, и я не могу отделить «без +x не запускается» или «после снятия метки запускается» от помехи (невыбранный диалог, возможно, держит запрос в LaunchServices). Считать их не проверенными (см. ниже). Хвосты: в Terminal на момент проверки было 5 окон, какие из них мои — не знаю, я их не закрывал.

## Вывод для `start.command`

1. Скрипт скачивает сборку через `curl` → метки quarantine у архива и распакованного приложения нет → macOS не показывает диалога, приложение запускается сразу (случаи 1а–1в, эквивалентно случаю 4). Снимать метку для сборки, скачанной самим скриптом, не требуется. `xattr -dr com.apple.quarantine <app>` перед запуском безвреден и защищает от случая, когда архив положили рядом руками из браузера (случай 2 → 4); но это обход проверки системы, решение за владельцем.
2. Самого `start.command` метка касается так: из git-клона (или `git pull`) метки нет, режим +x сохраняется → двойной щелчок работает (случай 3а). Если репозиторий скачан браузером как zip или файл переслан через мессенджер/браузер, `start.command` получит метку, система покажет диалог и скрипт не выполнится (случай 3б). Снять метку скрипт с самого себя не может: он не запустится. Тогда пользователю нужен один из путей: подтвердить в диалоге (если кнопка есть, см. шаг 1), либо в терминале `xattr -dr com.apple.quarantine <папка>` и `./start.command`, либо `bash start.command` (случай 3в, метка не мешает).
3. Что видит пользователь: путь curl — окон/диалогов нет, приложение стартует; путь «браузер» — системный диалог (тексты не видел), без решения приложение не запускается.

## Проверить глазами владельцу

1. Разблокировать экран и найти два оставшихся системных окна `CoreServicesUIAgent` (случай 2 — про приложение, случай 3б — про `start.command`). Записать текст и кнопки каждого, затем закрыть («Готово»). Отсюда итог «подтверждение» или «блокируется».
2. Открыть Системные настройки → Конфиденциальность и безопасность, найти строку про «Singularity System Design» или `start.command` и проверить, есть ли «Всё равно открыть». Нажимать — решение владельца (ничего не менять не требовалось).
3. Дважды щёлкнуть в Finder `spikes/unsigned/work/p1/zip/Singularity System Design.app` (копия без метки): должно открыться окно приложения. У меня окон не было ни разу (экран был заблокирован), нужно убедиться, что окно есть.
4. После закрытия диалогов дважды щёлкнуть `spikes/unsigned/work/p3/z1/start.command` (должен выполниться) и `…/z2/start.command` (без +x; что скажет Terminal), затем `…/cq/start.command` (метка снята) — это заново проверит загрязнённые случаи.
5. Если нужна уверенность по настоящему браузеру: скачать zip из локального сервера (`cd spikes/unsigned/work/serve && python3 -m http.server 8765 --bind 127.0.0.1`) в Safari/Chrome, распаковать двойным щелчком и открыть — убедиться, что диалог тот же, что в случае 2. Остановить сервер после.

## Не проверено и почему

- Тексты и кнопки диалогов, видны ли окна приложения: экран заблокирован, снимок пустой (обои).
- Настоящая загрузка браузером: метку ставил вручную; других браузеров не пробовал.
- Загрязнённые случаи `start.command` (после снятия метки, без +x, из zip, новый скрипт): `open` не сработал после невыбранного диалога; не повторял, чтобы не плодить диалоги. Что Terminal говорит про файл без +x, не выяснено.
- Случай «пользователь подтвердил диалог» (Открыть / Open Anyway) и что бывает потом (метка, изменяется ли — флаг `0x40`): подтверждение — решение владельца, настройки системы не менял.
- Windows, настоящие релизы, подписанная сборка — вне рамок тикета.
- Другие версии macOS: только 26.6.

## Повторить

Команды выше; вспомогательные скрипты — `spikes/unsigned/windows.swift` и `observe.sh`. Папку `spikes/unsigned/work/` можно удалить целиком после проверки (в git она не попадает).

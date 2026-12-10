# План рефакторинга SSD-207 (сводка четырёх ревью: SSD-208…SSD-211)

Срез: `082daf5`. Входы: R1 `review-data.md` (26 находок), R2 `review-editor-canvas.md` (21), R3 `review-ui-app.md` (26), R4 `review-rust.md` (17). Всего 90 находок.

## Решения (2026-12-10)

- **Владелец:** объём — весь план W0–W7.
  - Q1 = b: кодер не правит `tests/**` даже ради путей импорта. Правки в `tests/**` делает только тестер (RF-12 и парные тестерские тикеты). До этого старые пути живут через реэкспорт.
  - SSD-212: смена типа узла на заметку удаляет все его связи одним шагом отмены; `addEdge` к заметке запрещён в модели. SSD-212 стоит после RF-08 и RF-10 и перед RF-13.
- **Лид:**
  - Q2 нет; Q3 нет; Q4 как сейчас; Q6 = a.
  - Q7: рефакторинг сохраняет оба входа.
  - Q14: точная фиксация версий.
  - Q15: `max_width` 100.
  - Q17: JS самопроверки в игнор eslint/prettier.
  - Q18: R4-08 после SSD-163.
  - Остальные вопросы (Q5, Q8–Q13, Q16) открыты.
- **Таблица соответствия RF → тикет:**

| RF    | Тикет   | RF    | Тикет   |
| ----- | ------- | ----- | ------- |
| RF-01 | SSD-214 | RF-14 | SSD-231 |
| RF-02 | SSD-215 | RF-15 | SSD-232 |
| RF-03 | SSD-216 | RF-R5 | SSD-233 |
| RF-R1 | SSD-217 | RF-16 | SSD-234 |
| RF-04 | SSD-218 | RF-17 | SSD-235 |
| RF-05 | SSD-219 | RF-18 | SSD-236 |
| RF-06 | SSD-220 | RF-19 | SSD-237 |
| RF-R2 | SSD-221 | RF-20 | SSD-238 |
| RF-07 | SSD-222 | RF-21 | SSD-239 |
| RF-08 | SSD-223 | RF-22 | SSD-240 |
| RF-09 | SSD-224 | RF-23 | SSD-241 |
| RF-R3 | SSD-225 | RF-R6 | SSD-242 |
| RF-10 | SSD-226 |       |         |
| RF-11 | SSD-227 |       |         |
| RF-12 | SSD-228 |       |         |
| RF-R4 | SSD-229 |       |         |
| RF-13 | SSD-230 |       |         |

## 0. Базовая линия и общие правила

- **Перед стартом.** `npm run format:check` сейчас завершается с кодом 1. Причина только одна: Prettier не принимает `docs/refactoring/review-rust.md` (проверено через `prettier --list-different .`). Каталог `docs/refactoring/` в git не добавлен. Это исправляет RF-01.
- **Базовые числа:** canvas+editor/core — 617 тестов, data-зона — 22 файла и 1120 тестов, Rust — 89 passed. `lint:deps` — 268 модулей, 0 нарушений.
- **Роли (process.md §1).** Кодер не трогает `tests/**`. Перенос, при котором меняются пути импорта в `tests/**`, требует ответа на Q1. Единственный тикет тестера — RF-12.
- **Уровни проверки.** Обозначения: **B** — по отдельности `npm run typecheck`, `npm run lint`, `npm run lint:deps`, `npm run format:check`, `npm test`; код выхода берётся от каждой команды. Число тестов и `skipped` должно совпасть с прогоном до шага. **I** — `npm run test:integration`. **E(…)** — `npm run test:e2e -- <спеки>`, снимки только на darwin. **R** — `~/.cargo/bin/cargo test|clippy --all-targets -- -D warnings|fmt --check --manifest-path src-tauri/Cargo.toml` плюс построчное сравнение `cargo test -- --list` до и после. **S** — самопроверка окна (test-plan §7.3). **M** — ручной чек-лист закрытия окна F1–F14 (SSD-180) и `tests/manual/desktop.md`. **P** — подсадка лида.
  - **T0** = B (+I, если затронуты model/storage/export/editor). Тесты меняются только в путях импорта и при переносе без правки тела.
  - **T-lite** = T0 + целевые e2e + юнит-тесты на выделенные модули.
  - **T-full** = T-lite + I + целевые или полные e2e + B×3 на гонки + M/S/R по зоне.
- **Сквозные контракты, которые обязательны для всех тикетов:**
  - Пути `vi.mock`:
    - `session-view.test.tsx`: `'../../../canvas'`, `'../top-bar'`, `'./left-column'`, `'../status-bar'`, `'../inspector'`, `'../../export'`;
    - `editor-screen.test.tsx`: `'../../../canvas'`;
    - `App.test.tsx`: `'../features/projects'`, `'../canvas'`;
    - `canvas-redraw.test.tsx`: `'./flow-edge'`, `'./self-loop-edge'`, `'./edge-label'`, `'../ui/components/icon/icon'`. Компоненты обёрнуты через `importOriginal` и считают отрисовки, поэтому `FlowEdge`, `SelfLoopEdge`, `EdgeLabel` и `Icon` остаются экспортами этих модулей;
    - `parse-targets.test.ts`: `'../migrations'`;
    - `sheet-image.test.tsx`: `'../../export/image'`;
    - `tests/export/edge-waypoints-image.test.tsx`: `'../../src/export/image'`.
  - Глубокие импорты из `tests/**`: `src/canvas/edge-path` (`orthogonalPath`), `src/canvas/metrics` (`EDGE_CORNER_RADIUS`), `src/canvas/fixtures` (`sampleSchema`).
  - Все `data-testid`, тексты на трёх языках, тексты ошибок Rust и `handlers.test.ts:288` (`dispatch` с одним аргументом).
  - Разделы «Что не трогать» всех четырёх отчётов действуют целиком.

## 1. Дедупликация межзонных находок

| X   | Каноническая находка                                                                                                  | Источники                                   | Куда                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------- |
| X1  | «Отправить команду и сообщить об отказе» написано трижды, `DispatchOptions` не экспортирован                          | R2-01, R3-05 (часть), R2 §3, R3 §3          | RF-16 (runner), RF-20 (переход на него)                         |
| X2  | `persistence` узнаёт о `replaceSchema` по форме стора                                                                 | R1-11, R1-26, R1 §3                         | RF-14 (`schemaEpoch`), RF-18                                    |
| X3  | Ошибки Rust приходят строками, в TS всё становится `StorageError('io')`, перед записью IPC-предпроверки и окно TOCTOU | R1-18, R1-20 (часть), R4-04, R4 §3.1–3.3    | RF-R4 (только внутри крейта, тексты прежние); контракт IPC — Q6 |
| X4  | Копия `isOverlayOpen`                                                                                                 | R3-09, R2 §5                                | RF-16 (экспорт из листа), RF-20 (удаление копии)                |
| X5  | Тип точки описан 5 раз, сравнение списков точек — 3 раза                                                              | R2-03, R3-22 (`Point`), R2 §3               | RF-08 (`samePoints`), RF-10, RF-14, RF-20                       |
| X6  | Рамка листа и готовность к снимку в `sheet-image`                                                                     | R3-08, R2 §3 (`sheetBounds`), R2-10 (часть) | RF-22                                                           |
| X7  | Известные ключи узла/связи через `NodeSchema.shape` и сериализатор                                                    | R1-10, R1 §3                                | RF-08, RF-15                                                    |
| X8  | Префиксы id строками в трёх слоях                                                                                     | R1-21, R2-21б, R3 §3                        | RF-05, RF-19, RF-20                                             |
| X9  | Нет закреплённого публичного API у model/storage                                                                      | R1-08, R1-09, R2-19                         | RF-02                                                           |
| X10 | Формула места нового узла и сборка `addNode`                                                                          | R2-09, R3-05 (часть)                        | RF-16, RF-20; вопрос Q7                                         |
| X11 | Заглушки jsdom для React Flow скопированы в 6 файлов                                                                  | R2-20, R2 §3                                | RF-03, RF-07, RF-12                                             |
| X12 | Самописные двойники хранилища и `unwrap`                                                                              | R1-13, R1-14, R1-15, R1 §3                  | RF-04, RF-07, RF-12                                             |
| X13 | `SaveState` повторяет `PersistenceStatus`                                                                             | R1 §3, R3 §3                                | RF-20                                                           |
| X14 | Очередь записи и `trackProjectWrite` из хука UI                                                                       | R1-03, R3-01, R1 §3, R3 §3                  | RF-23; R1-03 отклонена                                          |
| X15 | Список языков и `isLanguage` повторены                                                                                | R1-16, R3-21, R1 §3                         | RF-06, RF-09                                                    |
| X16 | Ошибка проекта превращается в текст в 5 местах                                                                        | R3-03, R3 §3                                | RF-11                                                           |
| X17 | `pickDirectory` и `toSlashes`                                                                                         | R1-19, R1 §3                                | RF-09                                                           |
| X18 | Собственные ключи, `RESERVED_IDS`, `hasOwn`                                                                           | R1-01, R2-10, R1-24                         | RF-05, RF-08                                                    |
| X19 | «Заметку не связывать»                                                                                                | R2-04, R2 Q1                                | SSD-212 (вне плана)                                             |
| X20 | `.gitkeep` и мёртвые экспорты                                                                                         | R1-23, R2-11, R3-22                         | RF-02                                                           |
| X21 | Язык комментариев                                                                                                     | R1-24, R3-24                                | Q11                                                             |
| X22 | Штамп листа: место и размер                                                                                           | R3-07, R3-08                                | RF-11                                                           |
| X23 | Схемы-фикстуры и пустая схема                                                                                         | R2-20, R1-25                                | RF-04, RF-05                                                    |
| X24 | `ensureSaved` как знание сохранения                                                                                   | R3 §3                                       | RF-23                                                           |
| X25 | JS самопроверки под eslint/prettier                                                                                   | R4-05, R4 §3.5                              | RF-R5; вопрос Q17                                               |

## 2. Тикеты

Формат заголовка: размер · уровень · волна · blocked_by.

#### RF-01. Документы и базовая линия · S · T0 · W0 · —

- **Цель.** Вернуть `format:check` в зелёное, закоммитить `docs/refactoring/**`, убрать устаревшие места (R4 §3.6: concept:70, test-plan:189). В `process.md` записать правило «адаптеры и операции модели бросают, сценарии возвращают Result» (R1-06, шаг 1) и ответ на Q1.
- **owns.** `docs/refactoring/**`, `docs/process.md`, `docs/concept-and-poc-plan.md`, `docs/test-plan.md`.
- **contracts.** Содержание отчётов не меняется, правится только форматирование.
- **Приёмка.** `npm run format:check` код 0; дифф только в `docs/`.

#### RF-02. Мёртвый код и точки входа слоёв · M · T0 · W0 · —

- **Цель.** Убрать экспорты без потребителей и закрепить существующие точки входа правилом depcruise, не меняя путей импорта. Находки: R1-08, R1-09 (только правило; 12 правок импорта `memory-storage` — YAGNI), R2-19, R1-23 (без `backgroundColor`, Q5), R2-11, R3-22 (`sameIds`, экспорты `export-files.ts`, `FOLDER_TAIL_LENGTH`).
- **owns.**
  - `.dependency-cruiser.cjs`;
  - `src/model/index.ts` — явный список вместо `export *`;
  - `src/storage/adapter.ts`, `src/storage/migrations/index.ts` — только `export`;
  - `src/{canvas,editor,export,features}/.gitkeep`;
  - `src/canvas/handlers.ts` — реэкспорт `DeleteTarget`, `NEW_EDGE_TYPE`;
  - `src/canvas/flow-nodes.ts` — `NODE_HANDLES`; `toFlow*` остаются с пометкой «для тестов»;
  - `src/editor/index.ts`;
  - `src/features/editor/inspector/inspector-view.ts`, `src/features/export/export-files.ts`, `src/features/projects/same-names.ts`.
- **contracts.**
  - Разрешённые точки входа вне слоя: model — `index.ts`, `ops/index.ts`, `registry/index.ts`; storage — `adapter.ts`, `errors.ts`, `*/index.ts`, `adapters/memory/memory-storage.ts`, `adapters/tauri/index.ts`; export — `image/index.ts`, `markdown/index.ts`.
  - Сразу добавить правила «только для тестов» для `^src/model/fixtures` и `^src/storage/testing/`. Импорт разрешён из `*.test.ts(x)`, `src/canvas/fixtures*` и `*/test-support.ts`.
  - Ни один существующий импорт не меняется.
- **Приёмка.** B; P: глубокий импорт `model/schema/format` из `src/features` → `lint:deps` красный.

#### RF-03. Тестовая обвязка листа для jsdom · M · T0 · W0 · —

- **Цель.** Одна копия заглушек React Flow, `mountSheet`, мока с захватом props и `at(x,y,side)` (R2-20, DOM-часть).
- **owns.** `src/canvas/fixtures-dom.tsx` (новый); `src/canvas/{canvas,canvas-waypoints,canvas-redraw,canvas-connection-end,canvas-fresh-schema}.test.tsx`; `src/canvas/{edge-path,waypoint-edit}.test.ts`.
- **contracts.** Имя файла подпадает под `^src/canvas/fixtures[^/]*$`. Вызовы `vi.mock` остаются в тест-файлах (hoisting). Счётчики `canvas-redraw` прежние.
- **Приёмка.** B; 617 тестов, `skipped` как до; `grep -rn "stubGlobal('ResizeObserver'" src/canvas` → только `fixtures-dom.tsx`; P: сломать заглушку → тесты листа красные.

#### RF-04. Общие фикстуры: схемы и двойники хранилища · L · T0 · W1 · RF-02

- **Цель.** Схемы-фикстуры живут в модели. Вместо ~12 обёрток один декоратор `ScriptedStorage` и общие `unwrap`/`codeOf`. Находки: R2-20 (схемы), R1-25 (тестовые копии), R1-13 (src), R1-15 (только `failOn('remove')` → `'remove_entry'`).
- **owns.**
  - новые: `src/model/fixtures.ts`, `src/storage/testing/**`;
  - `src/canvas/fixtures.ts` (реэкспорт);
  - `src/editor/core/{store,react,remove-undo-bytes,commands,history-patches}.test.ts(x)`, `src/editor/persistence/persistence.test.ts`;
  - `src/model/ops/ops.test.ts`, `src/export/markdown/export-markdown.test.ts`;
  - `src/storage/projects/{projects,projects-tauri,write-queue}.test.ts`, `src/storage/settings/settings.test.ts`;
  - `src/storage/adapters/{contract.ts,tauri/fake-plugin-fs.ts,tauri/tauri-storage.test.ts}`.
- **contracts.** `canvas/fixtures.ts` по-прежнему экспортирует `sampleSchema` и `bigSchema`. `ops.prototype-keys.*` не трогать: это независимый оракул. `failNextWrite`/`setDelay` остаются в `MemoryStorage`. Сигнатура `describeStorageContract` прежняя.
- **Приёмка.** B + I; `grep -rn "extends MemoryStorage\|function unwrap" src/storage` → только `testing/`; P: импорт `model/fixtures` из прод-кода → `lint:deps` красный.

#### RF-05. Модель — единый источник инвариантов · M · T0 · W1 · RF-02, Q1

- **Цель.** Зарезервированные id, версии формата, префиксы id, коды ошибок формата и пустая схема объявлены один раз. Находки: R1-01, R1-04 (без настроек), R1-05, R1-07, R1-21, R1-25 (фабрика `emptySchema` и `createSchemaNow`), R1-24 (`hasOwn` в `registry.ts`).
- **owns.**
  - `src/model/{ids.ts,ids.test.ts,index.ts}`;
  - `src/model/schema/{format.ts,parse.ts,empty-schema.ts}` с тестом;
  - `src/model/ops/ops.ts`, `src/model/registry/registry.ts`;
  - `src/storage/migrations/**`, `src/storage/serialization/{types.ts,parse.ts,parse-targets.test.ts}`;
  - `src/storage/projects/projects.ts` (только литералы версии, `newId`, `createSchemaNow`);
  - `tests/format/reject.test.ts` (только импорт, если Q1 = a; иначе `CURRENT_FORMAT_VERSION` живёт до RF-12).
- **contracts.** Значения прежние. Оракул `ops.prototype-keys.globals.ts` не импортирует `RESERVED_IDS`. Сигнатура `newId(prefix)` прежняя. `ID_PREFIX = {project:'prj', schema:'sch', node:'n', edge:'e', gesture:'g'}`.
- **Приёмка.** B + I; `npm run gen:schema` без диффа; `grep -rn "formatVersion: 1\|newId('" src/storage` → пусто; `RESERVED_IDS` объявлен в одном месте.

#### RF-06. Экраны проектов и настроек, помощники i18n · M · T-lite · W1 · RF-02

- **Цель.** Разнести экран проектов по файлам, вынести смену папки в один хук, поставить помощники языка и даты в i18n. Находки: R3-12, R3-15, R3-19 (запасное значение передаётся параметром, Q10), R3-20, R3-21, R3-24 (экран в `<name>-screen.tsx`), R1 §3 (тест равенства списков языков).
- **owns.**
  - `src/features/projects/**`, `src/features/settings/**` (без их `*.test.tsx`);
  - `src/features/app-context/use-change-projects-folder.ts` с тестом;
  - `src/i18n/**`, `src/features/editor/title-block/title-block.tsx`;
  - только ключ перевода: `src/features/editor/{screen/no-session.tsx,top-bar/top-bar.tsx}`, `src/app/screen-boundary.tsx`;
  - `src/app/languages.test.ts` (новый).
- **contracts.** `features/projects` и `features/settings` экспортируют то же, что и сейчас. Видимые тексты прежние. `formatModified` по-прежнему экспортируется из `title-block`.
- **Приёмка.** B; E(`tests/e2e/projects`, `tests/e2e/editor/settings-entry.spec.ts`); `pickDirectory` в `src/features` вызывается из одного файла.

#### RF-07. Тестовая поддержка app и features · M · T0 · W2 · RF-03, RF-04

- **Цель.** Типизированный `fakeAppContext(overrides)` и общие `deferred`/`drain`/`makePlatform`. Тесты переходят на `fixtures-dom` и `ScriptedStorage`. Находки: R3-16, R2-20, R1 §3 (`RefusingStorage`, `DiskStorage`, `LoggingStorage`, `GatedStorage`).
- **owns.**
  - `src/features/app-context/test-support.ts` (новый);
  - `src/app/{App,close-guard-dialog}.test.tsx`, `src/app/{boot,close-guard}.test.ts`;
  - `src/features/{settings/settings,projects/projects,export/export-dialog,export/sheet-image}.test.tsx`;
  - `src/features/editor/screen/{session-view,editor-screen,use-editor-session}.test.tsx`.
- **contracts.** Пути `vi.mock` прежние. Фейк сохраняет семантику `updateSettings`: «сначала применить, потом записать».
- **Приёмка.** B; `grep -rn "as unknown as AppContextValue" src` → пусто; P: добавить член в `AppContextValue` → `typecheck` красный.

#### RF-08. Модель — ключи формата и чтение раскладки · M · T-full · W2 · RF-05

- **Цель.** Кортежи `NODE_KEYS`/`EDGE_KEYS`/… и помощники `nodePosition`, `edgeWaypoints`, `samePoints` (только собственные ключи) живут в модели. Сериализатор берёт ключи оттуда. Находки: R1-10, R2-10 (модель), R2-03 (`samePoints`).
- **owns.** `src/model/schema/format.ts` с тестом «кортеж = `Object.keys(X.shape)`»; `src/model/layout.ts` с тестом; `src/model/ops/ops.ts`; `src/model/index.ts`; `src/storage/serialization/serialize.ts`.
- **contracts.** Порядок записи элемента `schemas` — отдельный список, не выводится из `.shape` (R1 §5). Байты всех файлов прежние.
- **Приёмка.** B + I (`stable-write`, `roundtrip`, `unknown`, `reserved-ids*`); `serialize.test.ts` без правок; E(`tests/e2e/save`); P: переставить ключи в `NODE_KEYS` → тест красный.

#### RF-09. Хранилище — разрезать `projects.ts`, выровнять настройки и адаптеры · L · T0 · W2 · RF-04, RF-05

- **Цель.** Чистый перенос: `write-queue`, `manifest`, `leftovers`, `schema-path`, `result`. Плюс мелкое выравнивание. Находки: R1-02; R1-24 (`ProjectListing`, `compareCodeUnits`, `Object.hasOwn`, `tauri/index.ts` → `tauri-storage.ts`); R1-04 (`SETTINGS_FORMAT_VERSION`); R1-16 (без zod, Q3); R1-17; R1-19.
- **owns.**
  - `src/storage/projects/{projects,write-queue,manifest,leftovers,schema-path,result,types}.ts`;
  - `src/storage/settings/settings.ts`, `src/storage/adapter.ts`, `src/storage/adapters/memory/memory-storage.ts`;
  - `src/storage/adapters/tauri/{index.ts,tauri-storage.ts,tauri-storage.test.ts}`;
  - `src/app/{platform.ts,platform.test.ts}`, `src/export/markdown/export-markdown.ts`.
- **contracts.** `storage/projects/index.ts` экспортирует тот же список, включая `trackProjectWrite`. Состояние на `WeakMap` остаётся. `import('../storage/adapters/tauri')` работает. `pickDirectory` в `platform.ts` грузит `@tauri-apps/plugin-dialog` динамически. Байты `settings.json` прежние.
- **Приёмка.** B + I; тесты хранения без правок, кроме переноса тестов `pickDirectory`; `projects.ts` не больше 300 строк; `npm run build:web` код 0; E(`tests/e2e/save`, `tests/e2e/projects`).

#### RF-10. Лист — геометрия, единая точка, адаптер xyflow · L · T-lite · W3 · RF-02, RF-03, RF-08

- **Цель.** `geometry.ts` с типом `Point = Position`, раскладка читается через модель, разбор пути `getSmoothStepPath` живёт в `xyflow-adapter.ts`. Находки: R2-02 (геометрия), R2-03, R2-10, R2-14 (только `NO_DRAG`), R2-16, R2-17, R2-21а.
- **owns.**
  - новые с тестами: `src/canvas/{geometry,xyflow-adapter}.ts`;
  - `src/canvas/{flow-nodes,flow-edges,edge-path,waypoint-edit,metrics,connection-end}.ts`, `src/canvas/{canvas-api,flow-edge,self-loop-edge}.tsx`;
  - только импорты: `src/canvas/{handlers.ts,canvas.tsx,index.ts}` и тесты `flow-*`, `edge-path`, `waypoint-edit`, `metrics`, `connection-end`.
- **contracts.** Имена в `canvas/index.ts` прежние. `orthogonalPath` и `EDGE_CORNER_RADIUS` остаются на своих путях. Кэш конвертеров не обобщать.
- **Приёмка.** B; `lint:deps` без циклов; E(`tests/e2e/editor/{edge-waypoints-snapshot,waypoint-routing,waypoints-shape,performance}.spec.ts`), снимки без изменений; `grep "interface Point\|interface PathPoint" src/canvas` → пусто.

#### RF-11. Фичи — тип проекта, тексты ошибок, границы фич · M · T-lite · W3 · RF-06, RF-07

- **Цель.** Один `projectErrorText` и `errorReason` через `instanceof`. `Project` из storage вместо трёх копий, `EditorScreen` получает `dir`. Штамп переезжает в `features/sheet-stamp`, добавляется правило «фича → фича только через index». Находки: R3-03, R3-04, R3-07, R3-08 (константы штампа), R3-24 (`index.tsx` → `index.ts`).
- **owns.**
  - `src/features/app-context/project-error-text.ts` с тестом;
  - `src/features/editor/screen/{errors.ts,editor-screen.tsx}`, строка импорта в `session-view.tsx`;
  - `src/features/editor/index.ts(x)`, `src/features/editor/title-block/**` → `src/features/sheet-stamp/**`;
  - `src/features/export/{index.ts(x),export-dialog.tsx,export-files.ts,sheet-image.tsx}`, `src/features/projects/*.tsx`;
  - `src/app/{App.tsx,close-guard-dialog.tsx}`, `.dependency-cruiser.cjs`;
  - пропы и пути в тестах `editor-screen.test.tsx`, `App.test.tsx`, `title-block.test.tsx`.
- **contracts.** Ключ текста для каждой пары `ProjectError.code` × фаза прежний (закрепить тестом-таблицей). Пути `vi.mock` и `data-testid` прежние.
- **Приёмка.** B; `grep -rn "projectError?: unknown" src` → пусто; P: глубокий импорт между фичами → `lint:deps` красный; E(`tests/e2e/save`, `tests/e2e/projects`, `tests/e2e/export`).

#### RF-12. `tests/**` — общие двойники и заглушки (тестер) · M · T0 · W3 · RF-03, RF-04

- **Цель.** `tests/storage` и `tests/export` переходят на `ScriptedStorage`, `fixtures-dom` и общий `unwrap`. `node-fs-adapter` склеивает пути через `joinPath`. Находки: R1-13 (tests), R1-14, R2-20.
- **owns.** `tests/storage/**`, `tests/export/edge-waypoints-image.test.tsx`; при Q1 = b ещё `tests/format/reject.test.ts`.
- **contracts.** `src/**` не трогается; `vi.mock('../../src/export/image')` прежний.
- **Приёмка.** I: число тестов и `skipped` как до; `grep "implements StorageAdapter" tests/storage` → только `node-fs-adapter.ts`.

#### RF-13. Лист — вид узла, стиль связи, озвучивание, контексты · M · T-lite · W4 · RF-10

- **Цель.** В `flow-nodes` и `flow-edges` остаются только конвертеры. Находки: R2-02 (остальное), R2-12, R2-13, R2-15.
- **owns.** Новые `src/canvas/{node-look,edge-style,spoken-names,sheet-context}.ts`; `src/canvas/{flow-nodes,flow-edges}.ts`; `src/canvas/{canvas,flow-edge,self-loop-edge,schema-node,waypoint-handles,edge-label}.tsx`; импорты в тестах `flow-*`.
- **contracts.** Три контекста остаются раздельными. Идентичность `spoken` зависит только от `t`. Тела `takesEdges` и `lookOf` не меняются: правило заметки решает SSD-212.
- **Приёмка.** B; счётчики `canvas-redraw` прежние; E(`tests/e2e/editor/{pseudo-lang,edge-labels,performance}.spec.ts`).

#### RF-14. Ядро редактора — история отдельным модулем · L · T-full · W4 · RF-04, RF-08

- **Цель.** Чистая `history.ts` и одна `mergePolicy`. Стор получает `schemaEpoch`, который растёт только в `replaceSchema`. Находки: R2-07, R2-08, R2-21в/г/д, R1-11 (часть стора), R2-03 и R2-10 в `commands.ts`.
- **owns.** `src/editor/core/{store.ts,history.ts,history.test.ts,commands.ts}`.
- **contracts.** `EditorState` только получает новое поле `schemaEpoch`. Сохраняются:
  - жест переживает `markSaved`;
  - `undo` сбрасывает цель слияния;
  - штампы не переиспользуются;
  - защиты от пустых операций (R2 §5);
  - стрелки на ручке — отдельные шаги (SSD-195).
- **Приёмка.** B×3 + I (`tests/storage/edge-*`, `tests/format/reserved-ids-*`); `store.test.ts`, `remove-undo-bytes`, `history-patches` без правок; E(`history.spec.ts`, `performance.spec.ts`); P: убрать сброс цели слияния → `store.test.ts` красный.

#### RF-15. Инспектор — разрезать файл · M · T0 · W4 · RF-02, RF-08

- **Цель.** `inspector.tsx` (517 строк) → `fields`, `panel-parts`, `node-panel`, `edge-panel`. Известные ключи берутся из модели, а не из `.shape`. Находки: R3-17, R1-10 (инспектор).
- **owns.** `src/features/editor/inspector/**`.
- **contracts.** `inspector/index.ts` экспортирует то же; `useDraft` остаётся; общий «скелет» панелей не вводить; выбор типа не фильтровать (SSD-212).
- **Приёмка.** B; тесты инспектора без правок; `grep "\.shape" src/features` → пусто; E(`operations.spec.ts`).

#### RF-16. Лист — команды и жесты · L · T-lite · W5 · RF-13

- **Цель.** `createCommandRunner` и экспорт `DispatchOptions`. `handlers.ts` разрезается на `selection-changes`, `node-moves`, `palette-drop`, `connect`, `delete`. `nodeCornerAt` и `newNodeCommand`. Публичный `isOverlayOpen`. Находки: R2-01, R2-05, R2-09, R2-18, R3-09 (экспорт).
- **owns.** `src/editor/core/command-runner.ts` с тестом; `src/editor/index.ts`; `src/canvas/handlers.ts` → 5 модулей и разрезанный `handlers.test.ts`; `src/canvas/{geometry.ts,index.ts,canvas.tsx,waypoint-handles.tsx,delete-keys.ts}`.
- **contracts.** Если `options === undefined`, `dispatch` вызывается с одним аргументом. Входы формулы не меняются: палитра даёт точку без привязки, Enter — привязанную (Q7). `NODE_TYPE_MIME` экспортируется через index.
- **Приёмка.** B; сумма тестов из `handlers.test.ts` после разреза совпадает с исходной; E(`tests/e2e/editor/{operations,modal-keys,performance}.spec.ts`).

#### RF-17. Дизайн-система — стили, варианты, `TypeTile` · L · T-lite · W5 · RF-06, RF-11, RF-13, RF-15

- **Цель.** `ui/components/styles.ts` (`focusRing`, `fieldClass`, `labelledRowClass`, `cx`). Обобщённые `RadioCard` и `SegmentedControl` с `data-testid` у опций. Варианты `size="xs"` вместо `!`. `TypeTile` для палитры, инспектора и узла. Находки: R3-10, R3-11, R3-14, R3-24 (варианты).
- **owns.**
  - `src/ui/components/**`, `src/ui/gallery/**`, `src/canvas/schema-node.tsx`;
  - `src/features/editor/left-panel/{palette,schema-list}.tsx`, `src/features/editor/inspector/panel-parts.tsx`;
  - `src/features/editor/{status-bar/status-bar,top-bar/top-bar}.tsx`;
  - `src/features/export/export-dialog.tsx`, `src/features/settings/settings-screen.tsx`, `src/features/projects/*.tsx` (импорт).
- **contracts.** Итоговые классы байт-в-байт. `Icon` берётся из `ui/components/icon/icon` и рисуется один раз на узел. `ui` не знает реестр.
- **Приёмка.** B; E(`tests/e2e/design-system/snapshots.spec.ts`, `tests/e2e/export/export.spec.ts`, `edge-waypoints-snapshot.spec.ts`), без пиксельных отличий; `grep "as ExportFormat\|as ExportScope\|as Theme\|button/button'" src/features` → пусто.

#### RF-18. Сохранение — эпоха вместо формы стора · M · T-full · W5 · RF-14

- **Цель.** Защита от устаревшей записи сравнивает `schemaEpoch`. Узкий `PersistableStore`, чистая `deriveStatus`, писатель отделён от планировщика. Находки: R1-11, R1-26, R1-12 (только шаг 1).
- **owns.** `src/editor/persistence/**`.
- **contracts.** Сигнатуры `createPersistence`, `Persistence`, `PersistenceStatus`, `AUTOSAVE_DELAY_MS` прежние. Порядок записи при закрытии (SSD-131/147/178) прежний.
- **Приёмка.** B×3 + I (`edge-drag-autosave`, `edge-waypoints-write-race`); `persistence.test.ts` без правок; E(`tests/e2e/save`); M; P: не увеличивать эпоху в `replaceSchema` → тест гонки красный.

#### RF-19. Лист — контроллер `Sheet` · M · T-lite · W6 · RF-05, RF-16

- **Цель.** Хук `useSheetController`; `useLatest` вместо пар ref+effect; `ID_PREFIX`; функция `focusAfterRemoval`. Находки: R2-06, R2-21б, R2-21е.
- **owns.** `src/canvas/{canvas.tsx,sheet-controller.ts,waypoint-handles.tsx}`.
- **contracts.** Идентичность обработчиков стабильна. `draggedRef` с синхронной записью остаётся. В `handleDrop` точка без привязки.
- **Приёмка.** B; `canvas-redraw`, `flow-cache`, `canvas-fresh-schema` без правок; E(`performance`, `waypoints`, `operations`), пороги прежние; `grep "newId('" src/canvas` → пусто.

#### RF-20. Экран редактора — каркас и команды сессии · M · T-lite · W6 · RF-05, RF-11, RF-16, RF-17

- **Цель.** `EditorLayout`, `useSessionCommands`, `addNode` через лист. Удаляются копии `run`, `isOverlayOpen`, `Point`, `SaveState`. Находки: R3-05, R3-06; принятие R2-01, R2-09, R3-09, R1-21; R3-22 (`enabled`, `onCreateFirst`, `Point`); X13.
- **owns.** `src/features/editor/screen/{session-view,editor-screen,editor-layout,no-session}.tsx`; `src/features/editor/screen/{use-session-commands,add-node,shortcuts}.ts` с тестами `add-node` и `shortcuts`; `src/features/editor/status-bar/status-bar.tsx` (только тип).
- **contracts.** Пути импорта, которые мокает `session-view.test.tsx`, прежние. `memo` у `InspectorPane` и `NEVER_CHANGES` у `ExportHost` остаются.
- **Приёмка.** B; счётчики отрисовок в `session-view.test.tsx` прежние; E(`operations`, `modal-keys`, `history`, `performance`).

#### RF-21. Оболочка приложения — разнести `AppShell` · M · T-full · W6 · RF-06, RF-07, RF-09, RF-11

- **Цель.** Выделить `useSettingsStore`, `useUnsavedWorkRegistry`, `useCloseGuard` и `LeftoverDialog`. i18n инициализируется при импорте `src/i18n/i18n.ts` (`initI18n(null)` в конце модуля) до первого рендера; `boot` только переключает язык (решение лида в SSD-239: `App.test` и `boot.test` работают без `main.tsx`). Находки: R3-02, R3-23, R3-24 (комментарий `Platform`).
- **owns.** `src/app/{App.tsx,main.tsx,boot.ts,platform.ts}`; новые `src/app/{use-settings-store,use-unsaved-work-registry,use-close-guard}.ts` и `leftover-dialog.tsx` с тестами; `src/i18n/i18n.ts`.
- **contracts.** `createCloseGuard` не меняется. Геттеры читают ref в момент запроса. `__SSD_TEST__` и `?storage=session` прежние.
- **Приёмка.** B×3; `App.test.tsx`, `close-guard*`, `boot.test.ts` без правок; новые тесты: порядок записей настроек и `whenIdle` ждёт записи, поставленные во время ожидания; E(`tests/e2e/save`, `tests/e2e/projects`); M.

#### RF-22. Экспорт — имена файлов и готовность листа · M · T-full · W7 · RF-09, RF-11, RF-19

- **Цель.** `sheetBounds(schema)` и сигнал готовности считает лист, а не опрос `data-testid`. Имя файла строится от `schemaFileStem`. Находки: R3-08, R2 §3, R2-10 (`sheet-image`), R3-18.
- **owns.** `src/features/export/{sheet-image.tsx,export-files.ts}` с тестами; `src/canvas/{geometry.ts,canvas.tsx,canvas-api.tsx,index.ts}`; `src/export/markdown/{export-markdown.ts,index.ts}` с тестом.
- **contracts.** Имена файлов, PNG и SVG байт-в-байт, в том числе для схемы вне манифеста. `SETTLE_TIMEOUT_MS` прежний.
- **Приёмка.** B + I (`tests/export/**`); E(`tests/e2e/export/**`, `self-loop-export.spec.ts`); P: не подать сигнал готовности → `sheet-image.test.tsx` красный.

#### RF-23. Сессия редактора — контроллер без React · L · T-full · W7 · RF-18, RF-20, RF-21

- **Цель.** `createProjectSession` с очередью записи, монопольной операцией и жизненным циклом. Хук становится обёрткой над `useSyncExternalStore`. `ensureSaved` → `Persistence.saveAll()`. Находки: R3-01, R3 §3 (X24). `trackProjectWrite` остаётся контрактом.
- **owns.** `src/features/editor/screen/{use-editor-session,project-session,project-write-queue}.ts` с юнит-тестами; `src/editor/persistence/persistence.ts` (`saveAll`).
- **contracts.** Порядок «операция → очередь → flush» и цепочка `close()`/`flush()` прежние. Незаконченное перетаскивание записывается при уходе и закрытии.
- **Приёмка.** B×3 + I; `use-editor-session.test.tsx` без правок; E(`tests/e2e/save`, `tests/e2e/editor`); M; P: поменять местами `await operation` и `await queue` → красный `project-session.test.ts` «a close waits for the write of the replaced session that was queued while the operation ran» (тест закрытия во время переименования не краснеет: `rename` ставит запись в очередь синхронно; уточнено в SSD-241).

#### RF-R1. Rust — форматирование, видимость, версии · S · T0 · W0 · Q14, Q15

- **Цель.** `rustfmt.toml`, один коммит только с форматированием, `pub` → `pub(crate)`, закрепление версий. Находки: R4-13, R4-07.
- **owns.** `src-tauri/{rustfmt.toml,build.rs,Cargo.toml,Cargo.lock}`, `src-tauri/src/**`.
- **Приёмка.** R: fmt 0, clippy 0, 89 passed, `--list` совпадает; `git diff -w` показывает только видимость и `Cargo.toml`; `cargo tree -i tauri-plugin-fs` = 2.8.0.

#### RF-R2. Rust — общая тестовая обвязка и снимок текстов ошибок · M · T0 · W1 · RF-R1

- **Цель.** Общий `test_support` и тест-снимок текстов ошибок. Находки: R4-02, R4-04 (страховка).
- **owns.** `src-tauri/src/test_support.rs` (новый); `lib.rs` (строка `mod`); тестовые модули `atomic_write.rs` и `remove_entry.rs`.
- **contracts.** Боевой код не меняется. Снимок фиксирует точные строки: `forbidden path`, `protected path`, `io_error`, `no file name in path`, `missing file path`, `unexpected invoke body`, `bad percent escape in the path`, `path is not a valid UTF-8`.
- **Приёмка.** R; P: изменить символ в `forbidden` → снимок красный; `grep "atomic_write::tests" src-tauri/src` → пусто.

#### RF-R3. Rust — разнести `atomic_write.rs` на модули · L · T-full · W2 · RF-R2

- **Цель.** Политика путей и область прав переезжают в `fs_scope/`, сброс на диск — в `durable.rs` (шпионы в `#[cfg(test)] mod spy`). Поля `Policy` становятся приватными. Находки: R4-01, R4-03, R4-09, R4-10 (`match_options`, обе свёртки), R4-12.
- **owns.** `src-tauri/src/{fs_scope/**,durable.rs,atomic_write.rs,remove_entry.rs,lib.rs}`.
- **contracts.** R4 §5 действует целиком. Пару `temp_name_of` ↔ `temp-file-name.ts` не разрывать. Трейт `PathPolicy` не вводить.
- **Приёмка.** R; снимок RF-R2 без правок; `crate::atomic_write` в `remove_entry.rs` отсутствует; `policy.runtime` и `policy.granted` встречаются только в `fs_scope`; S.

#### RF-R4. Rust — типизированная ошибка внутри крейта · M · T-full · W3 · RF-R3

- **Цель.** `enum CommandError` с `Display` байт-в-байт и `Serialize` строкой; `safe_path`; стадии в `remove_checked_with`. Находки: R4-04, R4-10 (остальное), R4-11.
- **owns.** `src-tauri/src/{error.rs,lib.rs,fs_scope/**,atomic_write.rs,remove_entry.rs}`.
- **contracts.** Строка ошибки в IPC прежняя (TS не меняется, Q6). Порядок проверок прежний. `thiserror` не добавлять.
- **Приёмка.** R; снимок без правок; 25 тестов `remove_entry` проходят; S: `via` как до шага.

#### RF-R5. Rust — точка сборки, меню macOS, самопроверка · L · T-full · W4 · RF-R4, Q17

- **Цель.** Меню и `terminate_guard` переезжают в `macos/`, самопроверка — в `selfcheck/` (JS через `include_str!`). Один список команд, `ExtraMode`, суженный `unsafe`. Находки: R4-05, R4-06, R4-15, R4-16.
- **owns.** `src-tauri/src/{lib.rs,macos/**,selfcheck/**}`, `eslint.config.js`, `.prettierignore`.
- **contracts.** JS байт-в-байт (сравнить хэш до переноса). Отладочные права только под `debug_assertions`. `terminate_guard` отвечает `Cancel`.
- **Приёмка.** R + `cargo build --release`, в релизной сборке нет `ssd_selfcheck`; `npm run lint` и `npm run format:check` код 0; S: `pass: true`; M: Cmd+Q и Dock → «Завершить».

**Отложено:** RF-R6 — платформенные ветки в `platform/` (R4-08) · M · T-full · blocked_by SSD-163, Q18.

## 3. Волны (owns в каждой волне сверены попарно)

| Волна | TS                           | Rust  | На что смотрели при сверке                                                                        |
| ----- | ---------------------------- | ----- | ------------------------------------------------------------------------------------------------- |
| W0    | RF-01, RF-02, RF-03          | RF-R1 | RF-02 трогает прод-код листа, RF-03 — только тесты листа                                          |
| W1    | RF-04, RF-05, RF-06          | RF-R2 | Тесты хранения в RF-04 перечислены явно; `migrations/**` и `parse-targets.test` принадлежат RF-05 |
| W2    | RF-07, RF-08, RF-09          | RF-R3 | `platform.test.ts` у RF-09, не у RF-07; `serialize.ts` только у RF-08                             |
| W3    | RF-10, RF-11, RF-12 (тестер) | RF-R4 | RF-11 трогает `sheet-image` только в импорте штампа, лист не трогает                              |
| W4    | RF-13, RF-14, RF-15          | RF-R5 | Зоны canvas, editor/core и inspector не пересекаются                                              |
| W5    | RF-16, RF-17, RF-18          | —     | `schema-node.tsx` только у RF-17; `editor/index.ts` только у RF-16                                |
| W6    | RF-19, RF-20, RF-21          | —     | `canvas.tsx`, `features/editor/screen` и `src/app` принадлежат разным тикетам                     |
| W7    | RF-22, RF-23                 | —     | `persistence.ts` (`saveAll`) только у RF-23                                                       |

Логика порядка: W0–W1 — механика и фикстуры; W1–W3 — единые типы и выделение модулей; W4–W7 — перестройка состояния (история, сохранение, контроллеры, оболочка, сессия). Rust идёт отдельной последовательной полосой, потому что каждый тикет трогает `lib.rs`.

## 4. Таблица соответствия: находка → тикет или причина

- **R1.** 01→RF-05 · 02→RF-09 · 03→откл.(a) · 04→RF-05 + RF-09 · 05→RF-05 · 06→RF-01 (шаг 1), шаги 2–3 → Q2 · 07→RF-05 · 08→RF-02 · 09→RF-02 (только правило) · 10→RF-08 + RF-15 · 11→RF-14 + RF-18 · 12→RF-18 (шаг 1), остальное откл.(b) · 13→RF-04, RF-07, RF-12 · 14→RF-12, новый кейс `//` в контракте откл.(j) · 15→RF-04 (переименование), `InMemoryTree` откл.(c) · 16→RF-09, zod → Q3 · 17→RF-09 · 18→Q6 · 19→RF-09 · 20→Q4 · 21→RF-05, RF-19, RF-20 · 22→откл.(d) · 23→RF-02, `backgroundColor` → Q5 · 24→RF-05 + RF-09, язык комментариев → Q11 · 25→RF-05 + RF-04 · 26→RF-18.
- **R2.** 01→RF-16 + RF-20 · 02→RF-10 + RF-13 · 03→RF-08, RF-10, RF-14, RF-20 · 04→SSD-212 (см. ниже) · 05→RF-16 · 06→RF-19 · 07→RF-14 · 08→RF-14 · 09→RF-16 + RF-20, вопрос Q7 · 10→RF-08, RF-10, RF-14, RF-22 · 11→RF-02 · 12→RF-13 · 13→RF-13 · 14→RF-10 (`NO_DRAG`), обобщённый кэш откл.(e) · 15→RF-13 · 16→RF-10 · 17→RF-10 · 18→RF-16 · 19→RF-02 · 20→RF-03, RF-04, RF-07, RF-12 · 21→а RF-10, б RF-05/RF-19/RF-20, в/г/д RF-14, е RF-19, ж откл.(f).
- **R3.** 01→RF-23 · 02→RF-21 · 03→RF-11 · 04→RF-11 · 05→RF-20 · 06→RF-20 · 07→RF-11 · 08→RF-22 + RF-11 · 09→RF-16 + RF-20 · 10→RF-17 · 11→RF-17 · 12→RF-06 · 13→разделение контекста откл.(g), `settingsWarnings` → Q8 · 14→RF-17 · 15→RF-06 · 16→RF-07 · 17→RF-15 · 18→RF-22 · 19→RF-06, вопрос Q10 · 20→RF-06 · 21→RF-06 · 22→RF-02 + RF-20 · 23→RF-21 · 24→RF-06/RF-11/RF-17/RF-21, язык → Q11 · 25→это поведение, Q13 · 26→Q12.
- **R4.** 01→RF-R3 · 02→RF-R2 · 03→RF-R3 · 04→RF-R2 + RF-R4, различение в TS → Q6 · 05→RF-R5 (Q17) · 06→RF-R5 · 07→RF-R1 (Q14) · 08→RF-R6, отложено (SSD-163, Q18) · 09→RF-R3 · 10→RF-R3 + RF-R4 · 11→RF-R4 · 12→RF-R3 · 13→RF-R1 (Q15) · 14→Q16 · 15→RF-R5 · 16→RF-R5 · 17→откл.(h).
- **Наблюдения без ID.** R2 §3 «идемпотентность пустых операций» → откл.(i). Остальные распределены через X1–X25.

**Причины отказа:**

- **(a) R1-03.** `WeakMap` уже и есть «один экземпляр на адаптер». Явный объект потребовал бы того же механизма плюс протаскивания через app, features и close-guard (больше 10 файлов). Второго потребителя нет.
- **(b) R1-12, автомат или класс.** Высокий риск конкурентности. После шага 1 выигрыш мал.
- **(c) `InMemoryTree`.** Две подделки намеренно с разной семантикой ошибок, и это только тесты.
- **(d) R1-22.** Много правок в `tests/format` (зона тестера) ради имён. Псевдонимы при импорте допустимы.
- **(e) Обобщённый кэш.** R2 §5: без замера производительности не трогать.
- **(f) R2-21ж.** Меняет DOM, то есть поведение.
- **(g) R3-13.** Замера перерисовок нет, настройки меняются редко, а правка затрагивает все экраны.
- **(h) R4-17.** Без замера не трогать, так предлагает сам отчёт.
- **(i) Идемпотентность операций.** R2 §5: защиты в `applyCommand` сознательные.
- **(j) Кейс `//` в `contract.ts`.** Покраснит дисковый контракт до правки тестера, а ценность низкая.

**High-находки.** Все в тикетах, кроме R2-04. Почему R2-04 отдельно не делаем: если перенести в реестр признак `connectable` до решения SSD-212, закрепится форма, которую SSD-212 может поменять (проверка в модели, новая ошибка, судьба связей при смене типа). Перенос делается внутри SSD-212.

## 5. Вопросы владельцу

| Q   | Вопрос (источники)                                                                                                                      | Варианты                                                                         | Рекомендация                                                                                          | Блокирует                              |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Q1  | Можно ли кодеру в рефакторинге править в `tests/**` только пути и имена импорта (process §1)                                            | a — да, лид сверяет дифф; b — каждый раз парный тестер                           | a                                                                                                     | RF-05 (часть R1-05)                    |
| Q2  | Выравнивать поля Result (`data`→`value`, `errors`→`error`) (R1-06, шаги 2–3)                                                            | нет / да, отдельный L-тикет                                                      | нет                                                                                                   | —                                      |
| Q3  | Переводить настройки на zod и JSON Schema (R1-16)                                                                                       | нет / да                                                                         | нет: байты свои, сериализатор свой                                                                    | —                                      |
| Q4  | Где убирать `.tmp` (R1-20)                                                                                                              | как сейчас / метод адаптера / Rust                                               | как сейчас                                                                                            | —                                      |
| Q5  | Нужна ли опция `ImageExportOptions.backgroundColor` (R1-23)                                                                             | убрать / оставить для прозрачного PNG                                            | убрать, если прозрачный PNG не в планах                                                               | часть RF-02 (при «убрать» — в RF-22)   |
| Q6  | Типизированные ошибки Rust через IPC, отказ от предпроверок, различать в UI «защищённый корень» и «вне области» (R1-18, R4-04, R4 §3.1) | a — только внутри крейта; b — отдельный тикет с изменением поведения после RF-R4 | a сейчас, b позже отдельным тикетом                                                                   | будущий тикет                          |
| Q7  | Двойная привязка к сетке при добавлении по Enter против палитры — задумано? (R2 Q2)                                                     | задумано / унифицировать                                                         | рефакторинг сохраняет оба входа; унификация — отдельный тикет                                         | —                                      |
| Q8  | `settingsWarnings`: показывать или убрать (R3 Q1)                                                                                       | показать (поведение) / убрать (S)                                                | убрать, если показ не планируется                                                                     | будущий тикет                          |
| Q9  | Защита от двойного создания проекта (R3 Q2)                                                                                             | да (баг-тикет) / нет                                                             | да, отдельным исправлением по образцу SSD-212                                                         | —                                      |
| Q10 | Запасной вид некорректной даты: `—` или ISO (R3-19)                                                                                     | оставить оба / единый `—`                                                        | в RF-06 оставить параметр                                                                             | будущий тикет                          |
| Q11 | Язык комментариев в коде (R1-24, R3-24)                                                                                                 | EN / RU                                                                          | EN (сейчас в коде большинство)                                                                        | будущий тикет на комментарии, после W7 |
| Q12 | Галерея в релизной сборке (R3-26)                                                                                                       | оставить / `lazy` / только dev                                                   | `lazy`                                                                                                | будущий S-тикет                        |
| Q13 | Общий `TooltipProvider` — меняет задержку показа (R3-25)                                                                                | оставить / изменить                                                              | изменить отдельным тикетом с изменением поведения                                                     | —                                      |
| Q14 | Политика версий Rust (R4-07)                                                                                                            | `=2.8.0` и `~0.3.4` / тест-сторож на `Cargo.lock`                                | точная фиксация                                                                                       | RF-R1                                  |
| Q15 | `rustfmt` `max_width` (R4-13)                                                                                                           | 100 / 120                                                                        | 100                                                                                                   | RF-R1                                  |
| Q16 | Нужны ли мобильные сборки (R4-14)                                                                                                       | нет → убрать `staticlib`/`cdylib` / да                                           | нет, после проверки упаковки в SSD-163                                                                | будущий S-тикет                        |
| Q17 | JS самопроверки: проверять линтером или в игнор (R4-05)                                                                                 | игнор / линт с глобалами                                                         | игнор: байты прежние, код только для отладки                                                          | RF-R5                                  |
| Q18 | Делать R4-08 до SSD-163                                                                                                                 | нет / да                                                                         | нет                                                                                                   | RF-R6                                  |
| Q19 | Диалог создания проекта: что показывать при ошибке (SSD-227)                                                                            | текст по коду ошибки / текст по действию                                         | текст по коду ошибки (projectErrorText, фаза write), как сейчас; решил владелец, 2026-12-10, SSD-227  | —                                      |
| Q20 | Исключение test-support в `lint:deps` (RF-02)                                                                                           | для всех файлов / только для `*.test.ts(x)`                                      | только для тестовых файлов; решил лид, SSD-268                                                        | —                                      |
| Q21 | Связи у заметок в старом файле при открытии схемы (SSD-266)                                                                             | отказ открыть / убрать при открытии                                              | убирать при открытии с сообщением о числе; решил владелец, SSD-266                                    | —                                      |
| Q22 | Текст отказа `note_edge` (SSD-266)                                                                                                      | общий `rejected` / свой                                                          | свой текст en/ru/uk; решил владелец, SSD-266                                                          | —                                      |
| Q23 | Смена типа узла со связями на заметку (SSD-267)                                                                                         | молча / подтверждение                                                            | подтверждение «Изменить/Отмена»; решил владелец, SSD-267                                              | —                                      |
| Q24 | Неизвестный `SSD_FS_SELFCHECK_EXTRA_MODE` (SSD-269)                                                                                     | игнор / громкий отказ                                                            | громкий отказ самопроверки; решил лид, SSD-269                                                        | —                                      |
| Q25 | Смысл `replaceSchema` (SSD-273)                                                                                                         | «любая замена» / «только что прочитано с диска»                                  | «схема только что прочитана с диска»; отличие SSD-236 для того же объекта принято; решил лид, SSD-276 | —                                      |

Вопрос о заметке и связях (R2 Q1) уже вынесен в SSD-212, здесь не повторяется.

## 6. Оценка

- **Тикетов в волнах:** 28 (23 TS, из них 1 тестерский, и 5 Rust). Плюс 1 отложенный (RF-R6) и до 7 условных по ответам Q6, Q8, Q9, Q10, Q11, Q12, Q13 и Q16.
- **По размерам:** S — 2, M — 17, L — 9.
- **По уровням проверки:** T0 — 11 (RF-01/02/03/04/05/07/09/12/15, R1, R2); T-lite — 8 (RF-06/10/11/13/16/17/19/20); T-full — 9 (RF-08/14/18/21/22/23, R3, R4, R5).
- **Охват:** 79 находок из 90 в тикетах целиком или частично, 4 отклонены, 5 ушли в вопросы, 1 передана в SSD-212, 1 отложена.

## Сводка

1. Из 90 находок получилось 25 канонических межзонных групп и 28 тикетов в 8 волнах (W0–W7), по 3 TS-исполнителя на волну плюс отдельная Rust-полоса.
2. Порядок такой: механика и фикстуры (W0–W1) → единые типы и модули (W1–W3) → история, сохранение, контроллеры, оболочка и сессия (W4–W7).
3. 4 находки отклонены как YAGNI или риск, 5 ждут ответа владельца, R2-04 передана в SSD-212, R4-08 ждёт SSD-163.
4. Из 25 вопросов решены Q1–Q4, Q6, Q7, Q14, Q15, Q17–Q25; открыты Q5, Q8–Q13, Q16 — работу они не блокируют, открывают будущие тикеты.
5. `format:check` сейчас красный из-за `docs/refactoring/review-rust.md`, его чинит RF-01. Пути `vi.mock` и глубокие импорты из `tests/**` зафиксированы как обязательные контракты.

### Critical Files for Implementation

- /Users/konstantingritsuk/projects/sys-design-app/.dependency-cruiser.cjs
- /Users/konstantingritsuk/projects/sys-design-app/src/editor/core/store.ts
- /Users/konstantingritsuk/projects/sys-design-app/src/canvas/canvas.tsx
- /Users/konstantingritsuk/projects/sys-design-app/src/features/editor/screen/session-view.tsx
- /Users/konstantingritsuk/projects/sys-design-app/src-tauri/src/atomic_write.rs

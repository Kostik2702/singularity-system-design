/* global module */
/**
 * Границы слоёв из docs/process.md §2. Все нарушения - error.
 * Каждый слой описан правилом "из src/<слой> нельзя в src/ вне разрешённого списка";
 * файлы в корне src (vite-env.d.ts) считаются внешними для любого слоя.
 * Типы слоя лежат в src/common/types/<слой>, константы - в src/common/constants/<слой>: и те и другие
 * подчиняются тем же правилам, что и src/<слой>. Типы и константы, общие для нескольких слоёв, лежат в
 * src/common/types/shared и src/common/constants/shared: их берёт любой слой, а сами они из проекта берут только
 * друг друга.
 */

/** Код слоя, его типы и константы. */
const layerPath = (layer) => `^src/(common/(?:types|constants)/)?${layer}/`;

/** Типы и константы, общие для всех слоёв. */
const SHARED = '^src/common/(?:types|constants)/shared/';

/** Правило: слой `layer` может импортировать из проекта только `allowed` (и себя). */
const onlyLayers = (layer, allowed, exempt = []) => ({
  name: `layer-${layer}-allowed-imports`,
  severity: 'error',
  comment: `src/${layer}, src/common/types/${layer} и src/common/constants/${layer} импортируют из проекта только: ${allowed.join(', ') || 'ничего'} (docs/process.md §2)`,
  from: { path: layerPath(layer) },
  to: {
    path: '^src/',
    pathNot: [layerPath(layer), SHARED, ...allowed.map(layerPath), ...exempt],
  },
});

/**
 * Правило: из src/** вне слоя `layer` в него входят только через `entryPoints` (регулярные выражения
 * путей). Тестовые каталоги слоя (`testOnly`) здесь не проверяются: за них отвечают правила
 * "только для тестов" ниже.
 */
const onlyEntryPoints = (layer, entryPoints, testOnly = []) => ({
  name: `${layer}-only-through-entry-points`,
  severity: 'error',
  comment: `Из src/** вне src/${layer} слой берётся только через разрешённые точки входа, не по глубоким путям (docs/refactoring, R1-08, R1-09, R2-19).`,
  // the types of the layer are a part of it: they may name its values through `import type`
  from: { path: '^src/', pathNot: layerPath(layer) },
  to: {
    path: `^src/${layer}/`,
    pathNot: [...entryPoints, ...testOnly],
  },
});

/** Правило: тестовые данные `testPath` импортируют только тесты, поддержка тестов и фикстуры листа. */
const onlyForTests = (name, testPath) => ({
  name,
  severity: 'error',
  comment: `${testPath} - тестовые данные: импорт разрешён только из *.test.ts(x), src/canvas/fixtures* и */test-support.ts (и из самого каталога).`,
  from: {
    path: '^src/',
    pathNot: [testPath, '\\.test\\.tsx?$', '^src/canvas/fixtures[^/]*$', '(^|/)test-support\\.ts$'],
  },
  to: { path: testPath },
});

/**
 * Правило: фича берёт другую фичу только через её index.ts (docs/process.md §2). Общее тело правил
 * "через index" для продуктового кода и для тестов; `allowed` - дополнительные разрешённые пути.
 */
const featureOnlyThroughIndex = ({ name, comment, from, allowed }) => ({
  name,
  severity: 'error',
  comment,
  from,
  to: {
    path: '^src/features/[^/]+/',
    pathNot: [
      '^src/features/$1/',
      '^src/features/[^/]+/index\\.ts$',
      ...allowed,
      '^src/features/app-context/use-change-projects-folder\\.ts$',
    ],
  },
});

const EXPORT_LABELS_FIXTURE = '^src/export/contracts/labels\\.fixture\\.ts$';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    onlyLayers('model', []),
    {
      name: 'common-shared-imports-nothing',
      severity: 'error',
      comment:
        'src/common/types/shared и src/common/constants/shared берут все слои, поэтому из проекта они берут только друг друга (docs/process.md §2).',
      from: { path: SHARED },
      to: { path: '^src/', pathNot: SHARED },
    },
    {
      name: 'common-types-import-type-only',
      severity: 'error',
      comment:
        'Типы не тянут код: из src/common/types всё берётся только через import type (docs/process.md §2).',
      from: { path: '^src/common/types/' },
      // `type-import` is `typeof import('…')` in a type: the build erases it as well
      to: { dependencyTypesNot: ['type-only', 'type-import'] },
    },
    {
      name: 'common-constants-import-type-only',
      severity: 'error',
      comment:
        'Константы не импортируют код: в src/common/constants допустим только import type (docs/process.md §2).',
      from: { path: '^src/common/constants/' },
      to: { dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'model-no-ui-or-platform-packages',
      severity: 'error',
      comment:
        'src/model - чистый TypeScript: без react, react-dom, zustand, @xyflow/*, @radix-ui/*, i18next, react-i18next, @tauri-apps/*, html-to-image. zod, nanoid, immer разрешены.',
      from: { path: layerPath('model') },
      to: {
        path: '(^|/)node_modules/(react|react-dom|zustand|@xyflow|@radix-ui|i18next|react-i18next|@tauri-apps|html-to-image)/',
      },
    },
    {
      name: 'storage-export-no-ui-packages',
      severity: 'error',
      comment:
        'src/storage и src/export не знают про интерфейс: без react, react-dom, @xyflow/*, @radix-ui/*, i18next, react-i18next. @tauri-apps/* в storage и html-to-image в export разрешены.',
      from: { path: layerPath('(storage|export)') },
      to: {
        path: '(^|/)node_modules/(react|react-dom|@xyflow|@radix-ui|i18next|react-i18next)/',
      },
    },
    {
      name: 'no-node-builtins-in-src',
      severity: 'error',
      comment:
        'Встроенные модули Node (fs, node:fs, path и т.п.) запрещены в src/**, кроме тестов (*.test.ts, *.test.tsx). Исключение по точному пути - src/ui/tokens/read-tokens.ts: читает tokens.css через node:fs и используется только тестами.',
      from: {
        path: '^src/',
        pathNot: ['\\.test\\.tsx?$', '^src/ui/tokens/read-tokens\\.ts$'],
      },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'xyflow-only-in-canvas',
      severity: 'error',
      comment:
        '@xyflow/* знает только лист: импортируется из src/canvas/** и src/common/types/canvas/**, нигде больше в src/**. React Flow - сменный адаптер (решение владельца).',
      from: { path: '^src/', pathNot: layerPath('canvas') },
      to: { path: '(^|/)node_modules/@xyflow/' },
    },
    {
      name: 'canvas-only-through-index',
      severity: 'error',
      comment:
        'Из src/** вне src/canvas лист берётся только через src/canvas/index.ts, не по глубоким путям. Тестовые данные листа (src/canvas/fixtures*) - исключение, и только для *.test.ts(x). Типы листа (src/common/types/canvas) - часть листа.',
      from: { path: '^src/', pathNot: layerPath('canvas') },
      to: {
        path: '^src/canvas/',
        pathNot: ['^src/canvas/index\\.ts$', '^src/canvas/fixtures[^/]*$'],
      },
    },
    {
      name: 'canvas-fixtures-only-for-tests',
      severity: 'error',
      comment:
        'src/canvas/fixtures* - тестовые данные: из src/** вне src/canvas их берут только *.test.ts(x).',
      from: { path: '^src/', pathNot: ['^src/canvas/', '\\.test\\.tsx?$'] },
      to: { path: '^src/canvas/fixtures[^/]*$' },
    },
    onlyEntryPoints(
      'model',
      [
        '^src/model/index\\.ts$',
        '^src/model/ops/index\\.ts$',
        '^src/model/registry/index\\.ts$',
        // Контракты: лёгкая точка входа первой загрузки (light), полная (index: плюс операции, очередь, цепочка,
        // обязательность - для ленивых частей и тестов) и тяжёлая (Zod форм), docs/contracts/architecture.md §3.7.
        '^src/model/contracts/index\\.ts$',
        '^src/model/contracts/light\\.ts$',
        '^src/model/contracts/forms/index\\.ts$',
      ],
      ['^src/model/fixtures'],
    ),
    onlyEntryPoints(
      'storage',
      [
        '^src/storage/adapter\\.ts$',
        '^src/storage/errors\\.ts$',
        '^src/storage/[^/]+/index\\.ts$',
        '^src/storage/adapters/memory/memory-storage\\.ts$',
        '^src/storage/adapters/tauri/index\\.ts$',
      ],
      ['^src/storage/testing/'],
    ),
    onlyEntryPoints(
      'export',
      [
        '^src/export/image/index\\.ts$',
        '^src/export/markdown/index\\.ts$',
        '^src/export/contracts/index\\.ts$',
      ],
      [EXPORT_LABELS_FIXTURE],
    ),
    {
      // SSD-550: тест ключей локалей берёт список ключей ContractsMarkdownLabels из эталона экспорта, а не
      // держит его литералом. Исключение узкое: обе общие проверки (layer-i18n-allowed-imports и
      // export-only-through-entry-points) пропускают только этот файл, а кто его может импортировать, решает
      // это правило: тесты src/i18n и сам src/export.
      name: 'export-labels-fixture-only-from-i18n-tests',
      severity: 'error',
      comment:
        'src/export/contracts/labels.fixture.ts - тестовые данные: импорт разрешён только из тестов src/i18n (*.test.ts(x)) и из самого src/export (SSD-550).',
      from: { path: '^src/', pathNot: ['^src/export/', '^src/i18n/.*\\.test\\.tsx?$'] },
      to: { path: EXPORT_LABELS_FIXTURE },
    },
    onlyForTests('model-fixtures-only-for-tests', '^src/model/fixtures'),
    onlyForTests('storage-testing-only-for-tests', '^src/storage/testing/'),
    onlyLayers('storage', ['model']),
    onlyLayers('export', ['model']),
    onlyLayers('editor', ['model', 'storage']),
    onlyLayers('ui', []),
    onlyLayers('i18n', [], [EXPORT_LABELS_FIXTURE]),
    onlyLayers('canvas', ['model', 'editor', 'ui', 'i18n']),
    {
      name: 'layer-features-not-app',
      severity: 'error',
      comment: 'src/features импортирует всё, кроме src/app (docs/process.md §2)',
      from: { path: layerPath('features') },
      to: { path: layerPath('app') },
    },
    featureOnlyThroughIndex({
      name: 'feature-only-through-index',
      comment:
        'Фича берёт другую фичу (src/features/<другая>/) только через её src/features/<другая>/index.ts, не по глубоким путям. Исключение: use-change-projects-folder.ts (он сам импортирует useAppContext из index.ts app-context, так что экспорт через index дал бы цикл; уйдёт вместе с разделением контекста приложения). Чужой */test-support.ts продуктовому коду не разрешён - см. feature-only-through-index-tests.',
      from: { path: '^src/features/([^/]+)/', pathNot: '\\.test\\.tsx?$' },
      allowed: [],
    }),
    featureOnlyThroughIndex({
      name: 'feature-only-through-index-tests',
      comment:
        'То же правило для тестов (*.test.ts(x)): им дополнительно разрешена тестовая поддержка другой фичи, */test-support.ts (решение Q20); исключение use-change-projects-folder.ts действует так же.',
      from: { path: '^src/features/([^/]+)/.*\\.test\\.tsx?$' },
      allowed: ['(^|/)test-support\\.ts$'],
    }),
    {
      name: 'contracts-view-no-canvas',
      severity: 'error',
      comment:
        'Вид контрактов не рисует лист: src/features/contracts не импортирует src/canvas (FR-123, docs/contracts/architecture.md §3.7). Статическое доказательство лёгкости вида.',
      from: { path: '^src/features/contracts/' },
      to: { path: '^src/canvas/' },
    },
    {
      name: 'contracts-lazy-part-not-in-first-load',
      severity: 'error',
      comment:
        'Операции, очередь, цепочка и обязательность контрактов (src/model/contracts/{index,ops,queue,chain,required}.ts) берут только ленивые части: фича и экспорт контрактов, чанки сессии контрактов и тесты. Без `sideEffects: false` любое статическое ребро из начального бандла втягивает их в index (NFR-07, SSD-553, SSD-554): начальная загрузка берёт src/model/contracts/light.ts.',
      from: {
        path: '^src/',
        pathNot: [
          '^src/model/contracts/',
          '^src/features/contracts/',
          '^src/export/contracts/',
          '^src/features/editor/screen/(session-contracts|contracts-branch)(\\.|/)',
          '^src/editor/core/contract-commands\\.ts$',
          '\\.test\\.tsx?$',
          '(^|/)test-support\\.tsx?$',
        ],
      },
      to: {
        path: '^src/model/contracts/(index|ops|queue|chain|required)\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'contracts-export-lazy',
      severity: 'error',
      comment:
        'Рендер Markdown контрактов (src/export/contracts) подключается только динамическим import() (и import type): он берёт полный баррель model/contracts, а правило contracts-lazy-part-not-in-first-load изнутри export/contracts его не видит - статический импорт из начальной загрузки держал lint:deps зелёным при index 324-328 КБ gzip (NFR-07, SSD-562). Размер index проверяет npm run check:size.',
      from: {
        path: '^src/',
        pathNot: ['^src/export/contracts/', '\\.test\\.tsx?$', '(^|/)test-support\\.tsx?$'],
      },
      to: {
        path: '^src/export/contracts/',
        dependencyTypesNot: ['dynamic-import', 'type-only'],
      },
    },
    {
      name: 'contracts-feature-lazy',
      severity: 'error',
      comment:
        'Фича контрактов подключается только динамическим import() (и import type): статический импорт втянул бы её в начальный бандл (FR-125, NFR-07).',
      from: { path: '^src/', pathNot: '^src/features/contracts/' },
      to: {
        path: '^src/features/contracts/',
        dependencyTypesNot: ['dynamic-import', 'type-only'],
      },
    },
    {
      name: 'export-settings-windows-lazy',
      severity: 'error',
      comment:
        'Окна «Экспорт» и «Настройки» (src/features/export и src/features/settings, через index.ts и мимо него) берутся только динамическим import() (и import type): статический импорт вернул бы их в первую загрузку (SSD-920). Размер проверяет npm run check:size.',
      from: {
        path: '^src/',
        pathNot: [
          '^src/features/(export|settings)/',
          '\\.test\\.tsx?$',
          '(^|/)test-support\\.tsx?$',
        ],
      },
      to: {
        path: '^src/features/(export|settings)/',
        dependencyTypesNot: ['dynamic-import', 'type-only'],
      },
    },
    {
      name: 'storage-light-contracts',
      severity: 'error',
      comment:
        'Хранилище и ядро редактора знают только лёгкую точку входа контрактов: src/storage и src/editor не импортируют src/model/contracts/forms, иначе Zod форм попадёт в начальный бандл (docs/contracts/architecture.md §3.7; SSD-516, ревью SSD-512 F6). Тесты src/editor (*.test.ts(x)) - исключение: они сверяют таблицу значений с формами.',
      from: { path: '^src/(storage|editor)/', pathNot: '^src/editor/.*\\.test\\.tsx?$' },
      to: { path: '^src/model/contracts/forms/' },
    },
    {
      name: 'contracts-feature-no-editor',
      severity: 'error',
      comment:
        'Фича контрактов не импортирует src/features/editor: типы рамки (TrailItem, ContractsFrameParts) объявлены в фиче контрактов, редактор берёт их import type; иначе no-circular сработает на паре фич.',
      from: { path: '^src/features/contracts/' },
      to: { path: '^src/features/editor/' },
    },
    {
      name: 'src-not-import-tests',
      severity: 'error',
      comment: 'src/** не импортирует tests/** (docs/process.md §2)',
      from: { path: '^src/' },
      to: { path: '^tests/' },
    },
    // no-circular lives in .dependency-cruiser.cycles.cjs: it needs a graph without src/common/types.
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Видеть import type: берём зависимости до компиляции TypeScript.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    // "main" не нужен для разбора, но "exports" нужен для пакетов вроде @radix-ui/*.
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
  },
};

/* global module */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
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
      name: 'contracts-screen-parts-lazy',
      severity: 'error',
      comment:
        'Ленивые части экрана редактора для контрактов (screen/session-contracts.ts и screen/contracts-branch/) подключаются только динамическим import() (и import type): им разрешён полный баррель model/contracts, поэтому статический импорт из первой загрузки правило contracts-lazy-part-not-in-first-load не увидит (NFR-07).',
      from: {
        path: '^src/',
        pathNot: [
          '^src/features/editor/screen/(session-contracts\\.ts$|contracts-branch/)',
          '\\.test\\.tsx?$',
          '(^|/)test-support\\.tsx?$',
        ],
      },
      to: {
        path: '^src/features/editor/screen/(session-contracts\\.ts$|contracts-branch/)',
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
  ],
};

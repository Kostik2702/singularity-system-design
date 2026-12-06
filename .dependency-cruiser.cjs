/* global module */
/**
 * Границы слоёв из docs/process.md §2. Все нарушения - error.
 * Каждый слой описан правилом "из src/<слой> нельзя в src/ вне разрешённого списка";
 * файлы в корне src (vite-env.d.ts) считаются внешними для любого слоя.
 */

/** Правило: слой `layer` может импортировать из проекта только `allowed` (и себя). */
const onlyLayers = (layer, allowed) => ({
  name: `layer-${layer}-allowed-imports`,
  severity: 'error',
  comment: `src/${layer} импортирует из проекта только: ${allowed.join(', ') || 'ничего'} (docs/process.md §2)`,
  from: { path: `^src/${layer}/` },
  to: {
    path: '^src/',
    pathNot: [`^src/${layer}/`, ...allowed.map((a) => `^src/${a}/`)],
  },
});

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    onlyLayers('model', []),
    {
      name: 'model-no-ui-or-platform-packages',
      severity: 'error',
      comment:
        'src/model - чистый TypeScript: без react, react-dom, zustand, @xyflow/*, @radix-ui/*, i18next, react-i18next, @tauri-apps/*, html-to-image. zod, nanoid, immer разрешены.',
      from: { path: '^src/model/' },
      to: {
        path: '(^|/)node_modules/(react|react-dom|zustand|@xyflow|@radix-ui|i18next|react-i18next|@tauri-apps|html-to-image)/',
      },
    },
    onlyLayers('storage', ['model']),
    onlyLayers('export', ['model']),
    onlyLayers('editor', ['model', 'storage']),
    onlyLayers('ui', []),
    onlyLayers('i18n', []),
    onlyLayers('canvas', ['model', 'editor', 'ui', 'i18n']),
    {
      name: 'layer-features-not-app',
      severity: 'error',
      comment: 'src/features импортирует всё, кроме src/app (docs/process.md §2)',
      from: { path: '^src/features/' },
      to: { path: '^src/app/' },
    },
    {
      name: 'src-not-import-tests',
      severity: 'error',
      comment: 'src/** не импортирует tests/** (docs/process.md §2)',
      from: { path: '^src/' },
      to: { path: '^tests/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Циклические зависимости запрещены',
      from: {},
      to: { circular: true },
    },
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

/* global module */
/**
 * Layer boundaries, see docs/process.md; every violation is an error. Types and constants of a layer
 * follow its rules, the shared ones take only each other; files in the root of src are outside every layer.
 */

function layerPath(layer) {
  return `^src/(common/(?:types|constants)/)?${layer}/`;
}

const SHARED = '^src/common/(?:types|constants)/shared/';

const TESTING_AT_ANY_DEPTH = '(testing/|.*/testing/)';
/** Helpers of tests: a `testing/` folder of any layer. */
const TESTING = `^src/${TESTING_AT_ANY_DEPTH}`;
const TESTING_FOLDER = '(^|/)testing/';
const TEST_SUPPORT = '(^|/)test-support\\.tsx?$';

function testingOf(layer) {
  return `^src/${layer}/${TESTING_AT_ANY_DEPTH}`;
}

function onlyLayers(layer, allowed, exempt = []) {
  return {
    name: `layer-${layer}-allowed-imports`,
    severity: 'error',
    comment: `src/${layer}, src/common/types/${layer} and src/common/constants/${layer} import from the project only: ${allowed.join(', ') || 'nothing'} (docs/process.md)`,
    from: { path: layerPath(layer) },
    to: {
      path: '^src/',
      pathNot: [layerPath(layer), SHARED, ...allowed.map(layerPath), ...exempt],
    },
  };
}

/**
 * `entryPoints` and `testOnly` are regexps of paths. The `testOnly` folders are let through here:
 * the "only for tests" rules below guard them.
 */
function onlyEntryPoints(layer, entryPoints, testOnly = []) {
  return {
    name: `${layer}-only-through-entry-points`,
    severity: 'error',
    comment: `Outside src/${layer}, src/** imports the layer only through its entry points, not by deep paths.`,
    // The types of the layer are a part of it: they may name its values through `import type`
    from: { path: '^src/', pathNot: layerPath(layer) },
    to: {
      path: `^src/${layer}/`,
      pathNot: [...entryPoints, ...testOnly],
    },
  };
}

function onlyForTests(name, testPath, testData = []) {
  return {
    name,
    severity: 'error',
    comment: `${testPath} is test data: only *.test.ts(x), */test-support.ts(x), a testing/ folder, ${['the folder itself', ...testData].join(', ')} import it.`,
    from: {
      path: '^src/',
      pathNot: [testPath, '\\.test\\.tsx?$', TESTING, TEST_SUPPORT, ...testData],
    },
    to: { path: testPath },
  };
}

/** The shared body of the "through index" rules for product code and for tests. */
function featureOnlyThroughIndex({ name, comment, from, allowed }) {
  return {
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
  };
}

const EXPORT_LABELS_FIXTURE = '^src/export/contracts/labels\\.fixture\\.ts$';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  // These rules come after the ones below: the tool appends those of the extended file
  extends: './.dependency-cruiser.contracts.cjs',
  forbidden: [
    onlyLayers('model', []),
    {
      name: 'common-shared-imports-nothing',
      severity: 'error',
      comment:
        'Every layer takes src/common/types/shared and src/common/constants/shared, so from the project they take only each other (docs/process.md).',
      from: { path: SHARED },
      to: { path: '^src/', pathNot: SHARED },
    },
    {
      name: 'common-types-import-type-only',
      severity: 'error',
      comment:
        'Types bring no code: everything is taken from src/common/types through import type only (docs/process.md).',
      from: { path: '^src/common/types/' },
      // `type-import` is `typeof import('…')` in a type: the build erases it as well
      to: { dependencyTypesNot: ['type-only', 'type-import'] },
    },
    {
      name: 'common-constants-import-type-only',
      severity: 'error',
      comment:
        'Constants import no code: src/common/constants allows import type only (docs/process.md).',
      from: { path: '^src/common/constants/' },
      to: { dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'model-no-ui-or-platform-packages',
      severity: 'error',
      comment:
        'src/model is pure TypeScript: no react, react-dom, zustand, @xyflow/*, @radix-ui/*, i18next, react-i18next, @tauri-apps/*, html-to-image. zod, nanoid, immer are allowed.',
      from: { path: layerPath('model') },
      to: {
        path: '(^|/)node_modules/(react|react-dom|zustand|@xyflow|@radix-ui|i18next|react-i18next|@tauri-apps|html-to-image)/',
      },
    },
    {
      name: 'storage-export-no-ui-packages',
      severity: 'error',
      comment:
        'src/storage and src/export know nothing about the interface: no react, react-dom, @xyflow/*, @radix-ui/*, i18next, react-i18next. @tauri-apps/* in storage and html-to-image in export are allowed.',
      from: { path: layerPath('(storage|export)') },
      to: {
        path: '(^|/)node_modules/(react|react-dom|@xyflow|@radix-ui|i18next|react-i18next)/',
      },
    },
    {
      name: 'no-node-builtins-in-src',
      severity: 'error',
      comment:
        'No Node builtins (fs, node:fs, path) in src/** except tests. The one exact exception is src/ui/tokens/read-tokens.ts: it reads tokens.css and only tests use it.',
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
        'Only the canvas knows @xyflow/*: src/canvas/** and src/common/types/canvas/** import it, nothing else in src/**. React Flow is a replaceable adapter.',
      from: { path: '^src/', pathNot: layerPath('canvas') },
      to: { path: '(^|/)node_modules/@xyflow/' },
    },
    {
      name: 'canvas-only-through-index',
      severity: 'error',
      comment:
        'Outside src/canvas, src/** imports the canvas only through src/canvas/index.ts and its testing/ folders (see testing-only-for-tests). src/common/types/canvas is a part of the canvas.',
      from: { path: '^src/', pathNot: layerPath('canvas') },
      to: {
        path: '^src/canvas/',
        pathNot: ['^src/canvas/index\\.ts$', testingOf('canvas')],
      },
    },
    onlyEntryPoints(
      'model',
      [
        '^src/model/index\\.ts$',
        '^src/model/ops/index\\.ts$',
        '^src/model/registry/index\\.ts$',
        // Three entry points of contracts: light for the first load, index for lazy parts and tests, forms
        // for the Zod schemas. See docs/contracts/architecture.md.
        '^src/model/contracts/index\\.ts$',
        '^src/model/contracts/light\\.ts$',
        '^src/model/contracts/forms/index\\.ts$',
      ],
      ['^src/model/fixtures', testingOf('model')],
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
      [testingOf('storage')],
    ),
    onlyEntryPoints(
      'export',
      [
        '^src/export/image/index\\.ts$',
        '^src/export/markdown/index\\.ts$',
        '^src/export/contracts/index\\.ts$',
      ],
      [EXPORT_LABELS_FIXTURE, testingOf('export')],
    ),
    {
      // The locale test takes the label keys from the export fixture, not from a literal list. The layer and
      // entry point rules let this one file through; who may import it is decided here.
      name: 'export-labels-fixture-only-from-i18n-tests',
      severity: 'error',
      comment:
        'src/export/contracts/labels.fixture.ts is test data: only the tests of src/i18n and src/export itself import it.',
      from: { path: '^src/', pathNot: ['^src/export/', '^src/i18n/.*\\.test\\.tsx?$'] },
      to: { path: EXPORT_LABELS_FIXTURE },
    },
    onlyForTests('model-fixtures-only-for-tests', '^src/model/fixtures'),
    onlyForTests('testing-only-for-tests', TESTING, ['^src/model/fixtures', '\\.fixture\\.tsx?$']),
    {
      ...onlyForTests('test-support-only-for-tests', TEST_SUPPORT),
      comment:
        'A test-support.ts(x) holds helpers of tests: only *.test.ts(x), another test-support.ts(x) and a testing/ folder import it.',
    },
    onlyLayers('storage', ['model']),
    onlyLayers('export', ['model']),
    onlyLayers('editor', ['model', 'storage']),
    onlyLayers('ui', []),
    onlyLayers('i18n', [], [EXPORT_LABELS_FIXTURE]),
    onlyLayers('canvas', ['model', 'editor', 'ui', 'i18n']),
    {
      name: 'layer-features-not-app',
      severity: 'error',
      comment: 'src/features imports everything except src/app (docs/process.md).',
      from: { path: layerPath('features') },
      to: { path: layerPath('app') },
    },
    featureOnlyThroughIndex({
      name: 'feature-only-through-index',
      comment:
        'A feature takes another one only through its index.ts. The exception use-change-projects-folder.ts imports app-context itself, so an export through index would be a cycle. For *.test.ts(x), */test-support.ts(x) and */testing/ see feature-only-through-index-tests.',
      from: {
        path: '^src/features/([^/]+)/',
        pathNot: ['\\.test\\.tsx?$', TESTING_FOLDER, TEST_SUPPORT],
      },
      allowed: [],
    }),
    featureOnlyThroughIndex({
      name: 'feature-only-through-index-tests',
      comment:
        'The same rule for the code of tests (*.test.ts(x), */test-support.ts(x), */testing/), which may also take */test-support.ts(x) and */testing/ of another feature; use-change-projects-folder.ts is excepted here too.',
      // Without an optional group around `.*`: dependency-cruiser refuses such a pattern as unsafe
      from: {
        path: '^src/features/([^/]+)/(.*\\.test\\.tsx?$|testing/|.*/testing/|test-support\\.tsx?$|.*/test-support\\.tsx?$)',
      },
      allowed: [TEST_SUPPORT, TESTING_FOLDER],
    }),
    // `no-circular` lives in `.dependency-cruiser.cycles.cjs`: it needs a graph without `src/common/types`.
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Dependencies are read before TypeScript compiles, so that `import type` is seen.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    // Packages like @radix-ui/* are resolved only through "exports".
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
  },
};

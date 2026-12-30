/* global module */
const TESTING_FOLDER = '(^|/)testing/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'contracts-view-no-canvas',
      severity: 'error',
      comment:
        'The contracts view draws no canvas: src/features/contracts does not import src/canvas. A static proof that the view is light (docs/contracts/architecture.md).',
      from: { path: '^src/features/contracts/' },
      to: { path: '^src/canvas/' },
    },
    {
      name: 'contracts-lazy-part-not-in-first-load',
      severity: 'error',
      comment:
        'Only lazy parts and tests take the operations, queue, chain and required modules of contracts. Without `sideEffects: false` any static edge from the initial bundle pulls them into index: the first load takes src/model/contracts/light.ts.',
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
          TESTING_FOLDER,
        ],
      },
      to: {
        path: '^src/model/contracts/(index|ops/ops|queue|chain|required)\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'contracts-export-lazy',
      severity: 'error',
      comment:
        'The Markdown renderer of contracts (src/export/contracts) is loaded only by dynamic import() (and import type): it takes the full model/contracts barrel. npm run check:size checks the size of index.',
      from: {
        path: '^src/',
        pathNot: [
          '^src/export/contracts/',
          '\\.test\\.tsx?$',
          '(^|/)test-support\\.tsx?$',
          TESTING_FOLDER,
        ],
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
        'The contracts feature is loaded only by dynamic import() (and import type): a static import would pull it into the initial bundle.',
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
        'The lazy contract parts of the editor screen are loaded only by dynamic import() (and import type): they may take the full model/contracts barrel, which contracts-lazy-part-not-in-first-load would not see.',
      from: {
        path: '^src/',
        pathNot: [
          '^src/features/editor/screen/(session-contracts\\.ts$|contracts-branch/)',
          '\\.test\\.tsx?$',
          '(^|/)test-support\\.tsx?$',
          TESTING_FOLDER,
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
        'The Export and Settings windows are loaded only by dynamic import() (and import type): a static import would return them to the first load. npm run check:size checks the size.',
      from: {
        path: '^src/',
        pathNot: [
          '^src/features/(export|settings)/',
          '\\.test\\.tsx?$',
          '(^|/)test-support\\.tsx?$',
          TESTING_FOLDER,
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
        'src/storage and src/editor know only the light entry of contracts: importing src/model/contracts/forms would put the Zod forms into the initial bundle. Tests of src/editor compare the value table with the forms.',
      from: { path: '^src/(storage|editor)/', pathNot: '^src/editor/.*\\.test\\.tsx?$' },
      to: { path: '^src/model/contracts/forms/' },
    },
    {
      name: 'contracts-feature-no-editor',
      severity: 'error',
      comment:
        'The contracts feature does not import src/features/editor: it declares the frame types and the editor takes them with import type, otherwise no-circular fires on the pair.',
      from: { path: '^src/features/contracts/' },
      to: { path: '^src/features/editor/' },
    },
    {
      name: 'src-not-import-tests',
      severity: 'error',
      comment: 'src/** does not import tests/** (docs/process.md).',
      from: { path: '^src/' },
      to: { path: '^tests/' },
    },
  ],
};

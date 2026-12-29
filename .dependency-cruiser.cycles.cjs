/* global module, require */
/**
 * Циклы между файлами с кодом. Отдельный прогон по графу без src/common/types: оттуда всё берётся только
 * через import type (правило common-types-import-type-only), так что цикл через типы при выполнении не
 * существует. Одним правилом с `viaOnly` этого не выразить: dependency-cruiser находит на ребро один цикл,
 * и если первым нашёлся путь через типы, настоящий цикл кода остаётся незамеченным.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a CommonJS config reads another one
const base = require('./.dependency-cruiser.cjs');

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Циклические зависимости запрещены',
      from: {},
      to: { circular: true },
    },
  ],
  options: { ...base.options, exclude: { path: '^src/common/types/' } },
};

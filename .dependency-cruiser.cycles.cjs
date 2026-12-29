/* global module, require */
/**
 * Cycles between files of code, on a graph without src/common/types: types do not exist at run time.
 * `viaOnly` cannot say this: the tool finds one cycle per edge, and one through types would hide a real one.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a CommonJS config reads another one
const base = require('./.dependency-cruiser.cjs');

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies are forbidden.',
      from: {},
      to: { circular: true },
    },
  ],
  options: { ...base.options, exclude: { path: '^src/common/types/' } },
};

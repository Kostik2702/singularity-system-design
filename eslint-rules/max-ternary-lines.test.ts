// @vitest-environment node
import type { Rule } from 'eslint';
import rule from './max-ternary-lines.js';
import { ruleTester } from './rule-tester.js';

const fiveLines = 'const x = isA\n  ? call(\n      a,\n    )\n  : b;';
const sixLines = 'const x = isA\n  ? call(\n      a,\n      b,\n    )\n  : c;';

ruleTester.run('max-ternary-lines', rule as Rule.RuleModule, {
  valid: ['const x = isA ? a : b;', fiveLines],
  invalid: [{ code: sixLines, errors: [{ messageId: 'tooLong', data: { count: 6, max: 5 } }] }],
});

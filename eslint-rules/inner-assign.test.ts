// @vitest-environment node
import type { Rule } from 'eslint';
import rule from './inner-assign.js';
import { ruleTester } from './rule-tester.js';

const inner = [{ messageId: 'inner' }];

ruleTester.run('no-inner-assign', rule as Rule.RuleModule, {
  valid: [
    'total = 0;',
    'cache ??= build();',
    'for (i = 0; i < 2; i += 1) {}',
    'first = 1, second = 2;',
    // what `no-return-assign`, `no-multi-assign` and `no-cond-assign` report is theirs
    'function f() { return (cache ??= build()); }',
    'const run = () => (total = 0);',
    'first = second = 0;',
    'const copy = (total = 0);',
    'if ((match = next())) {}',
    'while (read((chunk = next()))) {}',
  ],
  invalid: [
    { code: '(point = next()).x;', errors: inner },
    { code: 'send((total = count));', errors: inner },
    { code: 'const list = [(total = count)];', errors: inner },
    { code: 'if (isReady) { send((total += 1)); }', errors: inner },
    { code: 'if (isReady) { function f() { use((total = 1)); } }', errors: inner },
  ],
});

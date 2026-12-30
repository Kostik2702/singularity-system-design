// @vitest-environment node
import type { Rule } from 'eslint';
import rule from './nested-ternary.js';
import { ruleTester } from './rule-tester.js';

const nested = [{ messageId: 'nested' }];

ruleTester.run('no-nested-ternary', rule as Rule.RuleModule, {
  valid: [
    'const x = isA ? first : second;',
    'const x = (isA ? 1 : 2) + (isB ? 3 : 4);',
    'const x = isA ? () => (isB ? 1 : 2) : other;',
    'const x = isA ? list.map((x) => (x ? 1 : 2)) : [];',
    'const x = <Row name={isA ? one : two} title={isB ? one : two} />;',
    // a direct branch is what the ready rule reports
    'const x = isA ? (isB ? 1 : 2) : 3;',
    'const x = isA ? 1 : isB ? 2 : 3;',
  ],
  invalid: [
    'const x = isA ? one : (two ?? (isB ? three : null) ?? four);',
    'const x = isA ? isC && (isB ? 1 : 2) : 3;',
    'const x = isA ? isC || (isB ? 1 : 2) : 3;',
    'const x = isA ? 1 + (isB ? 1 : 2) : 3;',
    'const x = isA ? !(isB ? isC : isD) : false;',
    'const x = isA ? ((isB ? 1 : 2) as Side) : 3;',
    'const x = isA ? { side: isB ? 1 : 2 } : none;',
    'const x = isA ? [isB ? 1 : 2] : none;',
    'const x = isA ? [...(isB ? one : two)] : none;',
    'const x = isA ? `at ${isB ? 1 : 2}` : none;',
    'const x = (isA ? isB : isC) ? 1 : 2;',
    'const x = (isA ? 1 : 2) > 1 ? one : two;',
    'const x = isA ? <Row name={isB ? one : two} /> : null;',
    'const x = isA ? <Row>{isB ? one : two}</Row> : null;',
    'const x = isA ? call(isB ? 1 : 2) : other;',
    'const x = isA ? (isB ? one : two).name : other;',
    'const x = call(isA ? isB : isC) ? 1 : 2;',
  ].map((code) => ({ code, errors: nested })),
});

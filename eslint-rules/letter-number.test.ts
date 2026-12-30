// @vitest-environment node
import type { Rule } from 'eslint';
import letterNumber from './letter-number.js';
import { ruleTester } from './rule-tester.js';

function word(code: string, count = 1) {
  return { code, errors: Array.from({ length: count }, () => ({ messageId: 'word' })) };
}

ruleTester.run('letter-number', letterNumber as Rule.RuleModule, {
  valid: [
    'const startedAt = 1; const sha256 = 2; const base64 = 3; const abc1 = 4;',
    'const p95 = 1;',
    'class Matrix { m22 = 1; }',
    "const T0 = '2026-01-01'; const T9 = '2026-01-09';",
    "const e1 = find('e1');",
    "const e2 = find('e_2');",
    'const E1 = { id: `e1` };',
    'const n3 = nodes.n3;\nsend({ n3: 1 });',
    'function f(e1) { return { e1: e1 }; }',
    'const { s1: first } = state;',
    'interface Edges { e1: string }\nconst ids = ["e1"];',
  ],
  invalid: [
    word('const s1 = 1;'),
    word('const s1 = 1; send({ s1 });'),
    word('function f(t0) {}'),
    word('const { b0 } = state;'),
    word('const [x0, y0] = point;', 2),
    word('function p2() {}'),
    word('interface Clock { t1?: number }'),
    word("const S4 = ['S-4'];"),
    word('const T10 = 1;'),
    word("const e1 = find('e10');"),
  ],
});

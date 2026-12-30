// @vitest-environment node
import type { Rule } from 'eslint';
import { ruleTester } from './rule-tester.js';
import rules from './test-size-rules.js';

function statements(count: number) {
  return Array.from({ length: count }, (_, i) => `  step(${i});`).join('\n');
}

function checks(count: number) {
  return Array.from({ length: count }, (_, i) => `  expect(${i}).toBe(${i});`).join('\n');
}

function testOf(body: string, name = 'it') {
  return `${name}('works', async () => {\n${body}\n});`;
}

const tooLong = [{ messageId: 'tooLong', data: { count: 41, max: 40 } }];
const tooMany = [{ messageId: 'tooMany', data: { count: 11, max: 10 } }];

ruleTester.run('max-test-lines', rules['max-test-lines'] as Rule.RuleModule, {
  valid: [
    testOf(statements(40)),
    // Blank lines and comments are no code
    testOf(`${statements(20)}\n\n  // act\n${statements(20)}`),
    `describe('a', () => {\n${statements(41)}\n});`,
    `test.describe('a', () => {\n${statements(41)}\n});`,
  ],
  invalid: [
    { code: testOf(statements(41)), errors: tooLong },
    { code: testOf(statements(41), 'test'), errors: tooLong },
    { code: testOf(statements(41), 'it.only'), errors: tooLong },
    { code: testOf(statements(41), 'it.each(rows)'), errors: tooLong },
    { code: testOf(statements(41), 'test.skipIf(isSlow)'), errors: tooLong },
  ],
});

ruleTester.run('max-test-expects', rules['max-test-expects'] as Rule.RuleModule, {
  valid: [
    testOf(checks(10)),
    testOf(`${checks(10)}\n  expectSaved(expect.any(String));`),
    `${testOf(checks(6))}\n${testOf(checks(6))}`,
    `function verify() {\n${checks(11)}\n}`,
  ],
  invalid: [
    { code: testOf(checks(11)), errors: tooMany },
    {
      code: testOf(`${checks(9)}\n  expect.soft(a).toBe(1);\n  await expect.poll(b).toBe(1);`),
      errors: tooMany,
    },
    { code: testOf(`  rows.forEach(() => {\n${checks(11)}\n  });`), errors: tooMany },
  ],
});

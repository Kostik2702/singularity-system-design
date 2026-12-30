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

/** A function of `count` lines of code: its first and last line and the calls between them. */
function helper(count: number) {
  return `function build() {\n${statements(count - 2)}\n}`;
}

/** A long function given to `call`, after `before` among the arguments. */
function given(call: string, before = "'works', ") {
  return `${call}(${before}async () => {\n${statements(99)}\n});`;
}

function inside(name: string, body: string) {
  return `function ${name}() {\n${body}\n}`;
}

function long(count: number) {
  return { messageId: 'tooLong', data: { count, max: 100 } };
}

const script = `  await page.addInitScript(() => {\n${statements(150)}\n  });`;

ruleTester.run('max-helper-lines', rules['max-helper-lines'] as Rule.RuleModule, {
  valid: [
    helper(100),
    // Blank lines and comments are no code
    inside('build', `${statements(49)}\n\n  // Why\n  /*\n   * More\n   */\n\n${statements(49)}`),
    inside(
      'View',
      `  return (\n    <ul>\n      {/*\n        Why\n      */}\n${'      <li />\n'.repeat(94)}    </ul>\n  );`,
    ),
    ...['describe', 'it', 'test', 'it.only', 'it.skip', 'test.fixme', 'test.fail'].map((call) =>
      given(call),
    ),
    ...['describe.each(rows)', 'it.each(rows)', 'it.each`a|b`', 'test.skipIf(isSlow)'].map((call) =>
      given(call),
    ),
    ...['test.describe', 'test.describe.serial', 'describe.skip'].map((call) => given(call)),
    ...['beforeEach', 'afterEach', 'beforeAll', 'afterAll', 'test.beforeEach'].map((call) =>
      given(call, ''),
    ),
    // A set of tests calls `describe` itself
    ...['describe', 'describe.each(rows)', 'test.describe'].map((call) =>
      inside('contract', `${statements(99)}\n  ${call}('a', run);`),
    ),
    inside('contract', `${statements(99)}\n  if (isFull) {\n    describe('a', run);\n  }`),
    // The page runs its script apart
    ...[
      'page.addInitScript',
      'page.evaluate',
      'rows.evaluateAll',
      'page.evaluateHandle',
      'page.waitForFunction',
    ].map((call) => given(call, '')),
    inside('fake', `${statements(96)}\n${script}`),
  ],
  invalid: [
    { code: helper(101), errors: [long(101)] },
    { code: `const build = () => {\n${statements(99)}\n};`, errors: [long(101)] },
    { code: `const world = {\n  build() {\n${statements(99)}\n  },\n};`, errors: [long(101)] },
    { code: given('test.step'), errors: [long(101)] },
    { code: given('run'), errors: [long(101)] },
    { code: given('evaluate', ''), errors: [long(101)] },
    // A `describe` of a nested function does not make the outer one a set
    {
      code: inside(
        'build',
        `${statements(96)}\n  rows.forEach(() => {\n    describe('a', run);\n  });`,
      ),
      errors: [long(101)],
    },
    // The lines of the call of a page script are those of the helper
    { code: inside('fake', `${statements(98)}\n${script}`), errors: [long(102)] },
    { code: inside('outer', helper(101)), errors: [long(103), long(101)] },
    { code: `describe('a', () => {\n${helper(101)}\n});`, errors: [long(101)] },
    { code: inside('outer', `${helper(101)}\n  describe('a', run);`), errors: [long(101)] },
  ],
});

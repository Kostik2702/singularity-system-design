// @vitest-environment node
import type { Rule } from 'eslint';
import rules from './comment-rules.js';
import { ruleTester } from './rule-tester.js';

const found = [{ messageId: 'found' }];

function run(name: keyof typeof rules, valid: string[], invalid: string[]) {
  ruleTester.run(name, rules[name] as Rule.RuleModule, {
    valid,
    invalid: invalid.map((code) => ({ code, errors: found })),
  });
}

run(
  'no-ticket-in-comment',
  [
    '// the server counts attempts from one',
    "const id = 'SSD-1';",
    '// text is UTF-8, the order is that of UTF-16',
    '// contrast (WCAG 2.5.3) and the label',
    '// decided 19.12.2026 by the owner (measured 19.12.2026)',
    '// since (0.1.0) the file carries a version',
    '// Ctrl+C and Shift+F10, the V8 heap, "C" and `S0` as names',
    '// dimmed (0.5), contrast 4.5:1 (WCAG 1.4.3), since v1.2',
  ],
  [
    '// SSD-1',
    '/* FR-1 */',
    '// NFR-06',
    '// see G-5',
    '// С-07',
    '// К-03',
    '/** Д-06: the name */',
    '// S-09.1',
    '// AC-1',
    '// the answer of Q17',
    '// UX-02 and CT-05',
    '// the layout of ux.md §2.3',
    '// the current one (3.2.7)',
    '// never over a file (3.2.2, the safe side)',
    '// the table of K-2',
    '// Cases B2 write a file',
    '// see the table 3.2.6',
    '// the rules of R-A',
    '// C is not written',
    '// the wiring of the export (3.6)',
    '// what every form promises (ux.md 2.2)',
    '// limits of docs/contracts/architecture.md 5.1',
  ],
);

run(
  'no-russian-comment',
  ['// in English', "const title = 'Схема';"],
  ['// по-русски', '/** Тело окна. */', '// the letter ё'],
);

/** A line of exactly `width` characters: the head, a run of short words, the tail. */
function lineOf(width: number, head: string, tail = '') {
  const filler = 'ab '.repeat(width).slice(0, width - head.length - tail.length - 1);

  return `${head}${filler}z${tail}`;
}

const link = `https://example.com/${'a'.repeat(180)}`;

run(
  'max-comment-lines',
  [
    lineOf(120, '// '),
    lineOf(120, '/** ', ' */'),
    lineOf(120, 'f(); // '),
    `// ${link}`,
    `// see ${link}`,
    `// ${'c'.repeat(118)}`,
    `  // ${'c'.repeat(116)}`,
    `/**\n * ${link}\n */`,
    `const value = '${'ab '.repeat(70)}';`,
    '// one\n// two\n// three',
    '/**\n * one\n * two\n * three\n */',
    '// one\n// two\n// three\n\n// four',
    'a(); // one\nb(); // two\nc(); // three\nd(); // four',
    '// one\n// two\n// three\nf(); // four',
    '/// <reference types="vite/client" />\n// one\n// two\n// three',
    '// @vitest-environment node\n// one\n// two\n// three',
    '// one\n// two\n// three\n// eslint-disable-next-line no-console',
    '// @ts-expect-error: why\n// one\n// two\n// three',
    '// one\n// two\n// three\n/* @vite-ignore */',
    '// prettier-ignore\n// one\n// two\n// three',
  ],
  [
    '// one\n// two\n// three\n// four',
    '// @vitest-environment node\n// one\n// two\n// three\n// four',
    '// one\n// two\n// the eslint-disable above\n// four',
    '/**\n * one\n * two\n * three\n * four\n */',
    '/** one\n * two\n * three\n * four */',
    '/*\n one\n\n three\n four\n*/',
    lineOf(121, '// '),
    lineOf(121, '/** ', ' */'),
    lineOf(121, 'f(); // '),
    lineOf(121, '  // '),
    `// short\n${lineOf(121, '// ')}`,
    `/**\n${lineOf(121, ' * ')}\n */`,
    `${lineOf(130, '// ')} ${link}`,
    `// ${'ab '.repeat(30)}${'c'.repeat(40)}`,
  ],
);

ruleTester.run('block-comment-shape', rules['block-comment-shape'] as Rule.RuleModule, {
  valid: [
    '/**\n * one\n * two\n */',
    '/*\n one\n two\n*/',
    '/** one line */',
    'f(/* one */ 1); /* two */',
    "const text = '/* one\\n two */';",
    'const text = `/* one\n two */`;',
    '// @vitest-environment node',
    '/* eslint-disable no-console,\n   no-alert */',
  ],
  invalid: [
    {
      code: '/** one\n * two */',
      output: '/**\n * one\n * two\n */',
      errors: found,
    },
    {
      code: '  /** one\n   * two\n   */\n  f();',
      output: '  /**\n   * one\n   * two\n   */\n  f();',
      errors: found,
    },
    {
      code: '/**\n * one\n * two */',
      output: '/**\n * one\n * two\n */',
      errors: found,
    },
    {
      code: '/* one\n two */',
      output: '/*\n  one\n two\n*/',
      errors: found,
    },
  ],
});

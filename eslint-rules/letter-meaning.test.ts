// @vitest-environment node
import path from 'node:path';
import type { Rule } from 'eslint';
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { vi } from 'vitest';
import letterMeaning from './letter-meaning.js';
import { TYPED_LINT_TIMEOUT } from './rule-tester.js';

vi.setConfig({ testTimeout: TYPED_LINT_TIMEOUT });

// the rule reads types, so the probes are files of a project of their own
const typed = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      projectService: { allowDefaultProject: ['*.ts'] },
      tsconfigRootDir: path.resolve(import.meta.dirname, '..'),
    },
  },
});
const filename = path.resolve(import.meta.dirname, '..', 'letters.ts');

function number(code: string) {
  return { code, filename, errors: [{ messageId: 'number' }] };
}

function translate(code: string) {
  return { code, filename, errors: [{ messageId: 'translate' }] };
}

typed.run('letter-meaning', letterMeaning as Rule.RuleModule, {
  valid: [
    'const x = 1; const y: number | undefined = undefined;',
    'for (let i = 0; i < 3; i += 1) {}',
    '[1, 2].map((x, i) => x + i);',
    'function t(key: string): string { return key; } function f(t: (key: string) => string) {}',
    'declare const hook: { t: ((key: string) => string) | undefined }; const { t } = hook;',
    "const item = 'first';",
  ].map((code) => ({ code, filename })),
  invalid: [
    number("const i = 'first';"),
    number('[{ id: 1 }].find((x) => x.id);'),
    number('function f(y: string | number) {}'),
    number('type Run = (i: string) => void;'),
    number("const { x } = { x: 'left' };"),
    translate('const t = 0.5;'),
    translate("[''].map((t) => t);"),
    translate('function f(t: object) {}'),
  ],
});

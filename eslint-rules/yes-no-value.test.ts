// @vitest-environment node
import path from 'node:path';
import type { Rule } from 'eslint';
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { vi } from 'vitest';
import { TYPED_LINT_TIMEOUT } from './rule-tester.js';
import yesNoValue from './yes-no-value.js';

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
const filename = path.resolve(import.meta.dirname, '..', 'answers.ts');

function found(code: string, ...names: string[]) {
  const errors = names.map((name) => ({ messageId: 'found', data: { name } }));

  return { code, filename, errors };
}

const LOCATOR = "import type { Locator } from '@playwright/test'; declare const row: Locator;";

typed.run('yes-no-value', yesNoValue as Rule.RuleModule, {
  valid: [
    'const isOwn = true; let hasRow: boolean | null = null; let canGo: false | undefined;',
    'function isReady() { return true; } async function hasFile() { return false; }',
    'const isSame = (a: number) => a === 1; const canSave: (() => boolean) | null = null;',
    'interface Row { isOpen?: boolean; shouldWait(): Promise<boolean> }',
    'class Box { isEmpty = true; get hasRows() { return true; } canFit() { return false; } }',
    'declare const isRead: any; declare const hasRead: unknown; declare const canRead: never;',
    'function f<Value>(isAny: Value) {}',
    'declare const isGone: undefined; declare const hasNone: null;',
    'interface Refs { isMounted: { current: boolean }; hasRun: { readonly current: boolean | null } }',
    'declare const source: { isName: any }; const { isName } = source;',
    "const SIGN = { isLost: 'isLost', hasMoved: 'hasMoved' } as const;",
    'const data = { hasOwnProperty: 1 }; interface Data { isPrototypeOf: string }',
    `${LOCATOR} row.locator('a', { hasText: 'x', hasNotText: 'y' });`,
    'const island = 1; const issue = 2; const has = 3;',
  ].map((code) => ({ code, filename })),
  invalid: [
    found('const isVisible: string[] = [];', 'isVisible'),
    found('function f(hasRow: number) {}', 'hasRow'),
    found('let isActive: string | null = null;', 'isActive'),
    found('function hasCheck() { return { id: 1 }; }', 'hasCheck'),
    found('function isOpen() {} const canRun = async () => {};', 'isOpen', 'canRun'),
    found('interface Row { isKind: string; hasSize(): number }', 'isKind', 'hasSize'),
    found('class Box { isCount = 0; canName() { return ""; } }', 'isCount', 'canName'),
    found('const box = { isWide: 3, hasName() { return ""; } };', 'isWide', 'hasName'),
    found('declare const pair: [number, number]; const [isFirst] = pair;', 'isFirst'),
    found('declare const source: { wide: number }; const { wide: isWide } = source;', 'isWide'),
    found('interface Refs { isBox: { current: number } }', 'isBox'),
    // not a map of constants: the string is another one
    found("const SIGN = { isLost: 'lost' };", 'isLost'),
    // the key belongs to the project, so its name is ours
    found(
      "declare function f(options: { isName: string }): void; f({ isName: 'a' });",
      'isName',
      'isName',
    ),
    found(`${LOCATOR} const isRow = row;`, 'isRow'),
  ],
});

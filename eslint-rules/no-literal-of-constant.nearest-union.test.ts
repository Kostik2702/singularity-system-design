// @vitest-environment node
import path from 'node:path';
import { RuleTester, type Rule } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it, vi } from 'vitest';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import rule from './no-literal-of-constant.js';

RuleTester.describe = describe;
RuleTester.it = it;

// the first case builds the type program of the project, which takes seconds on a busy machine
const TYPED_LINT_TIMEOUT = 60_000;

vi.setConfig({ testTimeout: TYPED_LINT_TIMEOUT });

const ROOT = path.resolve(import.meta.dirname, '..');
const PHASE_FILE = 'src/common/constants/editor/contracts-phase';
const PHASE_TYPE_IMPORT = `import type { CONTRACTS_PHASE } from './${PHASE_FILE}';`;

const OPTIONS = {
  maps: [
    {
      name: 'CONTRACTS_PHASE',
      file: path.join(ROOT, `${PHASE_FILE}.ts`),
      entries: CONTRACTS_PHASE,
    },
  ],
  places: [],
  valueOf: path.join(ROOT, 'src/common/types/shared/value-of.ts'),
};

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      projectService: { allowDefaultProject: ['*.ts'], defaultProject: 'tsconfig.json' },
      tsconfigRootDir: ROOT,
    },
  },
});

/** The variant `Loading` under its own «or», with another one higher up that borrows it. */
function twoUnionsAbove(kind: string): string {
  return `${PHASE_TYPE_IMPORT}
export type Borrowing = Loading | { kind: 'undo' };
export type State = Loading | Unloaded;
export interface Loading {
  kind: ${kind};
}
export interface Unloaded {
  kind: typeof CONTRACTS_PHASE.unloaded;
}`;
}

tester.run('no-literal-of-constant: two «or»s above one variant', rule as Rule.RuleModule, {
  valid: [],
  invalid: [
    {
      code: twoUnionsAbove(`'loading'`),
      filename: path.join(ROOT, 'rule-case.ts'),
      options: [OPTIONS],
      output: twoUnionsAbove('typeof CONTRACTS_PHASE.loading'),
      errors: [{ messageId: 'useConstant' }],
    },
  ],
});

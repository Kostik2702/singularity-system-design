// @vitest-environment node
import path from 'node:path';
import { RuleTester, type Rule } from 'eslint';
import tseslint from 'typescript-eslint';
import { vi } from 'vitest';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import rule from './no-literal-of-constant/index.js';
import { TYPED_LINT_TIMEOUT } from './rule-tester.js';

vi.setConfig({ testTimeout: TYPED_LINT_TIMEOUT });

const ROOT = path.resolve(import.meta.dirname, '..');
const PHASE_FILE = 'src/common/constants/editor/contracts-phase';
const PHASE_IMPORT = `import type { CONTRACTS_PHASE } from './${PHASE_FILE}';`;

const OPTIONS = {
  maps: [
    // The rule only reads the entries: the file of the second map stands for any file of numbers
    {
      name: 'SIZE_PX',
      file: path.join(ROOT, 'src/common/constants/size.ts'),
      entries: { row: 30 },
    },
    {
      name: 'CONTRACTS_PHASE',
      file: path.join(ROOT, `${PHASE_FILE}.ts`),
      entries: CONTRACTS_PHASE,
    },
  ],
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

function phaseVariant(kind: string): string {
  return `${PHASE_IMPORT}
export interface Loading {
  kind: ${kind};
}`;
}

tester.run('no-literal-of-constant: a map of numbers among the maps', rule as Rule.RuleModule, {
  valid: [
    {
      code: 'export const ROW = 30;',
      filename: path.join(ROOT, 'rule-case.ts'),
      options: [OPTIONS],
    },
  ],
  invalid: [
    {
      code: phaseVariant(`'loading'`),
      filename: path.join(ROOT, 'rule-case.ts'),
      options: [OPTIONS],
      output: phaseVariant('typeof CONTRACTS_PHASE.loading'),
      errors: [{ messageId: 'useConstant' }],
    },
  ],
});

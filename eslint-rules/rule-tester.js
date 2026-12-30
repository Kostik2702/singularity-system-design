/** One setup of `RuleTester` for the tests of the rules: TypeScript and JSX, reported through vitest. */
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

export const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

/** The first case of a typed rule builds the type program of the project: seconds on a busy machine. */
export const TYPED_LINT_TIMEOUT = 60_000;

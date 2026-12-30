// @vitest-environment node
import type { Rule } from 'eslint';
import rule from './named-argument.js';
import { ruleTester } from './rule-tester.js';

const options = [{ foreign: ['toggle', 'JSON.stringify'] }];
const bare = { messageId: 'bare' };

ruleTester.run('named-argument', rule as Rule.RuleModule, {
  valid: [
    { code: 'setOpen(true);', options },
    { code: 'open(next, { isQuiet: true });', options },
    { code: "classList.toggle('a', true);", options },
    { code: 'JSON.stringify(value, undefined, 2);', options },
    { code: 'open(next, null, 0);', options },
  ],
  invalid: [
    { code: 'open(next, false, true);', options, errors: [bare, bare] },
    { code: 'open(undefined, next);', options, errors: [bare] },
    { code: 'new Sheet(next, true);', options, errors: [bare] },
    { code: 'text.stringify(value, undefined);', options, errors: [bare] },
    { code: 'store?.open(next, true);', options, errors: [bare] },
  ],
});

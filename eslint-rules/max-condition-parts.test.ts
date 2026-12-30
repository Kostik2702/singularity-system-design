// @vitest-environment node
import { RuleTester, type Rule } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule from './max-condition-parts.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

function tooMany(count: number) {
  return { messageId: 'tooManyParts', data: { count, max: 3 } };
}

const ruleTester = new RuleTester({ languageOptions: { parser: tseslint.parser } });

ruleTester.run('max-condition-parts', rule as Rule.RuleModule, {
  valid: [
    'if (a) {}',
    'if (a && b && c) {}',
    'if (a || b || c) {}',
    'if ((a && b) || c) {}',
    'if (!(a && b) && c) {}',
    // `??` picks a value: it joins no parts
    'const x = a ?? b ?? c ?? d;',
    'const x = a && b && (c ?? d);',
    // Two expressions of three parts each, not one of six
    'if (a && b && f(c && d && e)) {}',
    'const x = a && b && (c ? d && e && f : g);',
    'const x = (a && b && c) ?? (d && e && f);',
  ],
  invalid: [
    { code: 'if (a && b && c && d) {}', errors: [tooMany(4)] },
    { code: 'if (a || b || c || d) {}', errors: [tooMany(4)] },
    { code: 'const x = a && b && (c || d);', errors: [tooMany(4)] },
    { code: 'if ((a && b) || (c && d)) {}', errors: [tooMany(4)] },
    { code: 'if (a && !(b || c || d)) {}', errors: [tooMany(4)] },
    { code: 'if (!!(a && b) && (c && d && e)) {}', errors: [tooMany(5)] },
    { code: 'if (a && b && ((c || d) as boolean)) {}', errors: [tooMany(4)] },
    { code: 'if (a && b && (c || d)!) {}', errors: [tooMany(4)] },
    // Inside `??` the expression is still counted on its own
    { code: 'const x = (a && b && c && d) ?? e;', errors: [tooMany(4)] },
    { code: 'if (a && f(b || c || d || e)) {}', errors: [tooMany(4)] },
  ],
});

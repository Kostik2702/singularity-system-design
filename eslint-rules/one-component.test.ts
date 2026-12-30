// @vitest-environment node
import type { Rule } from 'eslint';
import rule from './one-component.js';
import { ruleTester } from './rule-tester.js';

function another(name: string) {
  return { messageId: 'another', data: { name } };
}

ruleTester.run('one-component', rule as Rule.RuleModule, {
  valid: [
    'export function Row() { return null; }\nfunction toLabel() {}',
    'export function Row() {}\nconst MAX_ROWS = () => 1;',
    'const Context = createContext(null);\nexport function Provider() {}',
    'export function Row() {}\nclass SaveError extends Error {}',
    'export function Row() { function Cell() {} return null; }',
    // A wrapped component of the same file is that component
    'function Row() {}\nexport const Table = memo(Row);',
    'export function Row() {}\nconst Sizes = Object.freeze({ small: 1 });',
  ],
  invalid: [
    { code: 'function Row() {}\nexport function Table() {}', errors: [another('Table')] },
    { code: 'const Row = () => null;\nexport default function Table() {}', errors: 1 },
    { code: 'function Row() {}\nexport const Table = memo(function Table() {});', errors: 1 },
    { code: 'function Row() {}\nconst Table = React.forwardRef((props, ref) => null);', errors: 1 },
    { code: 'function Row() {}\nconst Table = memoByValue(function Table() {});', errors: 1 },
    { code: 'function Row() {}\nconst Table = memo(forwardRef(() => null));', errors: 1 },
    { code: "function Row() {}\nconst Table = lazy(() => import('./table'));", errors: 1 },
    { code: 'function Row() {}\nclass Boundary extends Component {}', errors: 1 },
    {
      code: 'function Row() {}\nfunction Cell() {}\nfunction Head() {}',
      errors: [another('Cell'), another('Head')],
    },
  ],
});

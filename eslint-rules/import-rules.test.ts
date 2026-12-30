// @vitest-environment node
import type { Rule } from 'eslint';
import rules from './import-rules.js';
import { ruleTester } from './rule-tester.js';

const order = [{ messageId: 'order' }];
const parent = [{ messageId: 'parent' }];

ruleTester.run('import-groups', rules['import-groups'] as Rule.RuleModule, {
  valid: [
    "import a from 'a';\nimport b from '@/b';\nimport c from '@tests/c';\nimport d from './d';",
    "import a from '@radix-ui/a';\nimport b from '@/b';",
    // an import for its side effect is a wall
    "import a from './a';\nimport './a.css';\nimport b from 'b';",
    "import './register';\nimport b from 'b';",
    // imports that are not neighbours are not compared
    "import a from './a';\nconst x = 1;\nimport b from 'b';",
  ],
  invalid: [
    { code: "import a from '@/a';\nimport b from 'b';", errors: order },
    { code: "import a from './a';\nimport b from '@/b';", errors: order },
    { code: "import type { A } from './a';\nimport type { B } from '@tests/b';", errors: order },
    // one report for a run, however many imports are out of place
    { code: "import a from './a';\nimport b from 'b';\nimport c from 'c';", errors: order },
  ],
});

ruleTester.run('no-parent-module', rules['no-parent-module'] as Rule.RuleModule, {
  valid: [
    "await import('@/a');",
    "vi.mock('./a');",
    "let a: typeof import('@/a');",
    "await import('../../../schema/project.schema.json?raw');",
    "readFile('../a');",
    'await import(path);',
  ],
  invalid: [
    { code: "await import('../a');", errors: parent },
    { code: "let a: typeof import('../../a');", errors: parent },
    { code: "vi.mock('../a');", errors: parent },
    { code: "vi.doMock('..', factory);", errors: parent },
    { code: "await vi.importActual('../a');", errors: parent },
    { code: "await import('../schema/parse');", errors: parent },
  ],
});

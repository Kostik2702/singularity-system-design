// @vitest-environment node
import type { Rule } from 'eslint';
import rule from './blank-around-block-call.js';
import { ruleTester } from './rule-tester.js';

const glued = { messageId: 'glued' };
const BLOCK = 'run(() => {\n  go();\n});';

/** One report, and the code the fix gives. */
function fixed(code: string, output: string) {
  return { code, output, errors: [glued] };
}

ruleTester.run('blank-around-block-call', rule as Rule.RuleModule, {
  valid: [
    BLOCK,
    `one();\n\n${BLOCK}\n\ntwo();`,
    `one();\n\n// why\n${BLOCK}`,
    `one(); // about one\n\n${BLOCK}`,
    // a comment of its own, set apart from the call
    `one();\n// section\n\n${BLOCK}`,
    `function f() {\n  ${BLOCK}\n}`,
    'one();\nrun(() => { go(); });\ntwo();',
    'one();\nsend({\n  first,\n  second,\n});',
    'one();\nrun(() =>\n  go(),\n);',
    'one();\nconst shown = useMemo(() => {\n  return 1;\n}, []);',
    'one();\nif (isReady) {\n  run(() => go());\n}',
    'one();\ntotal = sum(\n  first,\n);',
  ],
  invalid: [
    fixed(`one();\n${BLOCK}`, `one();\n\n${BLOCK}`),
    fixed(`${BLOCK}\ntwo();`, `${BLOCK}\n\ntwo();`),
    fixed(`${BLOCK}\n${BLOCK}`, `${BLOCK}\n\n${BLOCK}`),
    fixed(`const one = 1;\n${BLOCK}`, `const one = 1;\n\n${BLOCK}`),
    fixed(`one();\n// why\n${BLOCK}`, `one();\n\n// why\n${BLOCK}`),
    fixed(`one(); // about one\n${BLOCK}`, `one(); // about one\n\n${BLOCK}`),
    fixed(`${BLOCK} // about run\ntwo();`, `${BLOCK} // about run\n\ntwo();`),
    fixed(`one(); ${BLOCK}`, `one();\n\n ${BLOCK}`),
    fixed(
      'async function f() {\n  one();\n  await act(async () => {\n    go();\n  });\n}',
      'async function f() {\n  one();\n\n  await act(async () => {\n    go();\n  });\n}',
    ),
    fixed(
      'one();\nvoid load().then(function () {\n  go();\n});',
      'one();\n\nvoid load().then(function () {\n  go();\n});',
    ),
    fixed(
      'one();\nsend([\n  { run: wrap(() => {\n    go();\n  }) },\n]);',
      'one();\n\nsend([\n  { run: wrap(() => {\n    go();\n  }) },\n]);',
    ),
    fixed(
      'one();\nwindow.onerror = () => {\n  go();\n};',
      'one();\n\nwindow.onerror = () => {\n  go();\n};',
    ),
    fixed(
      `switch (side) {\n  case 'left':\n    one();\n    ${BLOCK}\n}`,
      `switch (side) {\n  case 'left':\n    one();\n\n    ${BLOCK}\n}`,
    ),
  ],
});

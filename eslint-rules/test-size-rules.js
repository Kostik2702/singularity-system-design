/**
 * A test checks one behaviour: a body of up to 40 lines of code and up to ten `expect`. The other
 * functions of the tests and their support have up to 100 lines of code.
 */
const MAX_LINES = 40;
const MAX_EXPECTS = 10;
const MAX_HELPER_LINES = 100;
const TEST_NAMES = new Set(['it', 'test']);
const EXPECT_MODIFIERS = new Set(['soft', 'poll']);
const TEST_MODIFIERS = new Set([
  'only',
  'skip',
  'each',
  'for',
  'fails',
  'fixme',
  'slow',
  'concurrent',
  'sequential',
  'skipIf',
  'runIf',
]);
const HOOK_NAMES = ['beforeEach', 'afterEach', 'beforeAll', 'afterAll'];
const CASE_NAMES = new Set([...TEST_NAMES, 'describe', ...HOOK_NAMES]);
/** What suites and hooks add to the modifiers of a test: `test.describe.serial`, `test.beforeEach`. */
const CASE_MODIFIERS = new Set([
  ...TEST_MODIFIERS,
  'describe',
  'serial',
  'parallel',
  'shuffle',
  'fail',
  ...HOOK_NAMES,
]);
/** The calls of Playwright that run a function inside the page, apart from the file it is written in. */
const PAGE_CALLS = new Set([
  'addInitScript',
  'evaluate',
  'evaluateAll',
  'evaluateHandle',
  'waitForFunction',
]);

/** `it`, `it.only`, `it.each(rows)` and `it.skipIf(flag)` all name a test. */
function baseName(callee, modifiers = TEST_MODIFIERS) {
  if (callee.type === 'MemberExpression') {
    return modifiers.has(callee.property.name) ? baseName(callee.object, modifiers) : undefined;
  }

  if (callee.type === 'CallExpression') {
    return baseName(callee.callee, modifiers);
  }

  return callee.type === 'TaggedTemplateExpression' ? baseName(callee.tag, modifiers) : callee.name;
}

function bodyOfTest(node) {
  if (node.arguments.length < 2 || !TEST_NAMES.has(baseName(node.callee))) {
    return undefined;
  }

  return node.arguments.findLast((argument) => argument.type.endsWith('FunctionExpression'))?.body;
}

function linesOf(tokens) {
  const lines = new Set();

  for (const { loc } of tokens) {
    for (let line = loc.start.line; line <= loc.end.line; line += 1) {
      lines.add(line);
    }
  }

  return lines;
}

function countCodeLines(sourceCode, body) {
  const tokens = sourceCode.getTokens(body);
  const inner = body.type === 'BlockStatement' ? tokens.slice(1, -1) : tokens;

  return linesOf(inner).size;
}

function isExpect({ callee }) {
  if (callee.type === 'MemberExpression') {
    return callee.object.name === 'expect' && EXPECT_MODIFIERS.has(callee.property.name);
  }

  return callee.name === 'expect';
}

const maxTestLines = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { tooLong: 'The test has {{count}} lines of code, at most {{max}}.' },
  },
  create(context) {
    return {
      CallExpression(node) {
        const body = bodyOfTest(node);
        const count = body ? countCodeLines(context.sourceCode, body) : 0;

        if (count > MAX_LINES) {
          const data = { count, max: MAX_LINES };

          context.report({ node: node.callee, messageId: 'tooLong', data });
        }
      },
    };
  },
};

function enterCall(tests, node) {
  if (bodyOfTest(node)) {
    tests.push({ node, count: 0 });
  } else if (tests.length > 0 && isExpect(node)) {
    tests.at(-1).count += 1;
  }
}

function leaveCall(context, tests, node) {
  if (tests.at(-1)?.node !== node) {
    return;
  }

  const { count } = tests.pop();

  if (count > MAX_EXPECTS) {
    const data = { count, max: MAX_EXPECTS };

    context.report({ node: node.callee, messageId: 'tooMany', data });
  }
}

const maxTestExpects = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { tooMany: 'The test has {{count}} checks, at most {{max}}.' },
  },
  create(context) {
    const tests = [];

    return {
      CallExpression: (node) => enterCall(tests, node),
      'CallExpression:exit': (node) => leaveCall(context, tests, node),
    };
  },
};

function isFunctionNode({ type }) {
  return type === 'FunctionDeclaration' || type.endsWith('FunctionExpression');
}

function isArgument(node) {
  return node.parent.type === 'CallExpression' && node.parent.arguments.includes(node);
}

/** The function of a `describe`, a test or a hook: a list of cases or a body with its own limit. */
function isCaseBody(node) {
  return isArgument(node) && CASE_NAMES.has(baseName(node.parent.callee, CASE_MODIFIERS));
}

function isPageScript(node) {
  return isArgument(node) && PAGE_CALLS.has(node.parent.callee.property?.name);
}

function namesDescribe(callee) {
  if (callee.type === 'MemberExpression') {
    return callee.property.name === 'describe' || namesDescribe(callee.object);
  }

  if (callee.type === 'CallExpression') {
    return namesDescribe(callee.callee);
  }

  return callee.type === 'TaggedTemplateExpression'
    ? namesDescribe(callee.tag)
    : callee.name === 'describe';
}

function isSuiteCall({ callee }) {
  return CASE_NAMES.has(baseName(callee, CASE_MODIFIERS)) && namesDescribe(callee);
}

/** A method starts at its name, not at its parameters. */
function wholeOf(node) {
  const { parent } = node;
  const isMember = parent.type === 'Property' && (parent.method || parent.kind !== 'init');

  return isMember || parent.type === 'MethodDefinition' ? parent : node;
}

/** Lines with code, as `max-lines-per-function` counts them, without the tokens of `apart`. */
function countHelperLines(sourceCode, node, apart) {
  const skipped = new Set(
    apart.flatMap((part) => sourceCode.getTokens(part)).map((token) => token.range[0]),
  );
  // The space between two JSX tags is a token that reaches the lines around it
  const tokens = sourceCode
    .getTokens(node)
    .filter((token) => !skipped.has(token.range[0]) && token.value.trim() !== '');

  return [...linesOf(tokens)].filter((line) => sourceCode.lines[line - 1].trim() !== '').length;
}

function checkHelper(context, node, { suites, apart }) {
  if (isPageScript(node)) {
    // Its lines do not count for the functions around it either
    apart.push(node);
  } else if (!suites.has(node) && !isCaseBody(node)) {
    const count = countHelperLines(context.sourceCode, wholeOf(node), apart);

    if (count > MAX_HELPER_LINES) {
      const data = { count, max: MAX_HELPER_LINES };

      context.report({ node, messageId: 'tooLong', data });
    }
  }
}

const maxHelperLines = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { tooLong: 'The function has {{count}} lines of code, at most {{max}}.' },
  },
  create(context) {
    // A function that calls `describe` itself is a set of tests; a JSX comment is no code
    const found = { suites: new Set(), apart: [] };

    return {
      CallExpression(node) {
        if (isSuiteCall(node)) {
          found.suites.add(context.sourceCode.getAncestors(node).findLast(isFunctionNode));
        }
      },
      JSXEmptyExpression: (node) => found.apart.push(node.parent),
      ':function:exit': (node) => checkHelper(context, node, found),
    };
  },
};

export default {
  'max-test-lines': maxTestLines,
  'max-test-expects': maxTestExpects,
  'max-helper-lines': maxHelperLines,
};

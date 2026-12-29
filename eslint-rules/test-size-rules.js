/** A test checks one behaviour: a body of up to 40 lines of code and up to ten `expect`. */
const MAX_LINES = 40;
const MAX_EXPECTS = 10;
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

/** `it`, `it.only`, `it.each(rows)` and `it.skipIf(flag)` all name a test. */
function baseName(callee) {
  if (callee.type === 'MemberExpression') {
    return TEST_MODIFIERS.has(callee.property.name) ? baseName(callee.object) : undefined;
  }

  if (callee.type === 'CallExpression') {
    return baseName(callee.callee);
  }

  return callee.type === 'TaggedTemplateExpression' ? baseName(callee.tag) : callee.name;
}

function bodyOfTest(node) {
  if (node.arguments.length < 2 || !TEST_NAMES.has(baseName(node.callee))) {
    return undefined;
  }

  return node.arguments.findLast((argument) => argument.type.endsWith('FunctionExpression'))?.body;
}

function countCodeLines(sourceCode, body) {
  const tokens = sourceCode.getTokens(body);
  const inner = body.type === 'BlockStatement' ? tokens.slice(1, -1) : tokens;
  const lines = new Set();

  for (const { loc } of inner) {
    for (let line = loc.start.line; line <= loc.end.line; line += 1) {
      lines.add(line);
    }
  }

  return lines.size;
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

export default { 'max-test-lines': maxTestLines, 'max-test-expects': maxTestExpects };

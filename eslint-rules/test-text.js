/**
 * What a run of the tests prints is read by people: titles, steps, messages of checks and of errors are in
 * English and carry no numbers of tasks. A label that reaches a title through a variable is not followed.
 */
import {
  hasGuillemets,
  hasInnerCode,
  hasLeadingCode,
  hasNumber,
  hasOpeningMark,
  hasRussian,
} from './text-marks.js';

const TITLE_ROOTS = new Set(['it', 'test', 'describe']);
/** Members of `it`, `test` and `describe` whose first argument is not a title. */
const NOT_TITLED = new Set(['each', 'for', 'skipIf', 'runIf', 'extend', 'use', 'setTimeout']);
/** Members that either declare a test with a title or switch one off with a reason. */
const WITH_REASON = new Set(['skip', 'fixme', 'slow', 'fail']);

function partsOf(node) {
  if (node.type === 'MemberExpression') {
    return [...partsOf(node.object), node.property.name];
  }

  if (node.type === 'CallExpression') {
    return partsOf(node.callee);
  }

  if (node.type === 'TaggedTemplateExpression') {
    return partsOf(node.tag);
  }

  return [node.name];
}

function isTitled(callee) {
  const parts = partsOf(callee);

  if (!TITLE_ROOTS.has(parts[0])) {
    return false;
  }

  // `it.each(table)` takes the table, the call of its result takes the title
  return callee.type !== 'MemberExpression' || !NOT_TITLED.has(parts.at(-1));
}

/** The texts a node may give: the parts of a template and of a sum together, each branch apart. */
function textsOf(node) {
  if (node.type === 'Literal') {
    return typeof node.value === 'string' ? [node.value] : [];
  }

  if (node.type === 'TemplateLiteral') {
    return [node.quasis.map((quasi) => quasi.value.cooked).join('${}')];
  }

  if (node.type === 'ConditionalExpression') {
    return [...textsOf(node.consequent), ...textsOf(node.alternate)];
  }

  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return [[...textsOf(node.left), ...textsOf(node.right)].join('')];
  }

  return [];
}

function messageOptionOf(node) {
  if (node.type !== 'ObjectExpression') {
    return node;
  }

  return node.properties.find((property) => property.key?.name === 'message')?.value;
}

function isExpect(callee) {
  const name = partsOf(callee).join('.');

  return name === 'expect' || name === 'expect.soft' || name === 'expect.poll';
}

/** `test.skip(isSlow, 'why')` or `it.skip('why')`: a title is a text with the body of the test after it. */
function isSwitchOff(callee, passed) {
  const parts = partsOf(callee);

  if (!TITLE_ROOTS.has(parts[0]) || !WITH_REASON.has(parts.at(-1))) {
    return false;
  }

  const hasBody = passed.slice(1).some((node) => /FunctionExpression$/u.test(node.type));

  return !hasBody || textsOf(passed[0]).length === 0;
}

/** The node of a call that is printed by a run, and whether it is a title. */
function printedBy({ callee, arguments: passed }) {
  if (partsOf(callee).join('.') === 'Error') {
    return { node: passed[0], isTitle: false };
  }

  if (isExpect(callee)) {
    return { node: passed[1] && messageOptionOf(passed[1]), isTitle: false };
  }

  if (isSwitchOff(callee, passed)) {
    return { node: passed[1] ?? passed[0], isTitle: false };
  }

  return { node: isTitled(callee) ? passed[0] : undefined, isTitle: true };
}

function faultOf(text, isTitle) {
  if (hasRussian(text)) {
    return 'russian';
  }

  if (hasGuillemets(text)) {
    return 'guillemets';
  }

  const isNumbered = hasNumber(text) || hasInnerCode(text);

  if (isNumbered || (isTitle && hasLeadingCode(text))) {
    return 'number';
  }

  if (isTitle && hasOpeningMark(text)) {
    return 'opening';
  }

  return null;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      russian: 'Write the title or the message of a test in English.',
      guillemets: 'Quote a label or a piece of data in "…", not in «…».',
      number:
        'No number of a task or a case and no letter for a file in a title or a message: use words.',
      opening:
        'Start a title with a word, not with a bracket, a dash, a plus or №: say a condition in words; marks of a test plan are not needed.',
    },
  },
  create(context) {
    function check(call) {
      const { node, isTitle } = printedBy(call);

      if (!node) {
        return;
      }

      const messageId = textsOf(node)
        .map((text) => faultOf(text, isTitle))
        .find(Boolean);

      if (messageId) {
        context.report({ node, messageId });
      }
    }

    return { CallExpression: check, NewExpression: check };
  },
};

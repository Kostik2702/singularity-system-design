/**
 * A ternary anywhere inside another is as hard to read as a direct one, which alone `no-nested-ternary`
 * sees: in markup and in an argument of a call too. A function inside is a body of its own.
 */
const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);

/** `no-nested-ternary` reports a ternary that is itself a branch of another. */
function isDirectBranch(node) {
  const { parent } = node;

  if (parent.type !== 'ConditionalExpression') {
    return false;
  }

  return parent.consequent === node || parent.alternate === node;
}

function isInsideTernary(node) {
  let { parent } = node;

  while (parent !== null && !FUNCTIONS.has(parent.type)) {
    if (parent.type === 'ConditionalExpression') {
      return true;
    }

    parent = parent.parent;
  }

  return false;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { nested: 'No ternary inside a ternary: use `if`, a map or a named function.' },
  },
  create(context) {
    return {
      ConditionalExpression(node) {
        if (!isDirectBranch(node) && isInsideTernary(node)) {
          context.report({ node, messageId: 'nested' });
        }
      },
    };
  },
};

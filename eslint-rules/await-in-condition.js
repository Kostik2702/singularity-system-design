/**
 * A wait hidden in a condition is easy to miss: it goes to a line of its own. A condition is the test of
 * `if`, a loop or a ternary, the value of `switch`, and an `&&` or `||`; one place is reported once.
 */
const TESTED = new Set([
  'IfStatement',
  'WhileStatement',
  'DoWhileStatement',
  'ForStatement',
  'ConditionalExpression',
]);

const JOINS = new Set(['&&', '||']);

function isCondition(node) {
  const { parent } = node;

  if (node.type === 'LogicalExpression' && JOINS.has(node.operator)) {
    return true;
  }

  if (parent.type === 'SwitchStatement') {
    return parent.discriminant === node;
  }

  return TESTED.has(parent.type) && parent.test === node;
}

/** The widest condition of this function around the node. */
function outermostCondition(node) {
  let found;

  for (let child = node; child.parent; child = child.parent) {
    if (child.type.includes('Function')) {
      break;
    }

    if (isCondition(child)) {
      found = child;
    }
  }

  return found;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { hidden: 'Await on a line of its own, before the condition.' },
  },
  create(context) {
    const reported = new Set();

    return {
      AwaitExpression(node) {
        const condition = outermostCondition(node);

        if (condition && !reported.has(condition)) {
          reported.add(condition);
          context.report({ node: condition, messageId: 'hidden' });
        }
      },
    };
  },
};

/**
 * An assignment stands on a line of its own. This rule reports only what `no-multi-assign`,
 * `no-return-assign` and `no-cond-assign` leave unnoticed, so one place is not counted twice.
 */
const CONDITIONS = new Set([
  'IfStatement',
  'WhileStatement',
  'DoWhileStatement',
  'ForStatement',
  'ConditionalExpression',
]);

const RETURNS = new Set(['ReturnStatement', 'ArrowFunctionExpression']);
const CHAINS = new Set(['AssignmentExpression', 'VariableDeclarator', 'PropertyDefinition']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression']);

function isStatementPosition(node) {
  const { parent } = node;

  if (parent.type === 'SequenceExpression') {
    return isStatementPosition(parent);
  }

  if (parent.type === 'ForStatement') {
    return parent.test !== node;
  }

  return parent.type === 'ExpressionStatement';
}

/** Whether one of the three ready rules reports this assignment. */
function isReportedByOthers(node) {
  if (CHAINS.has(node.parent.type)) {
    return true;
  }

  for (let child = node; child.parent; child = child.parent) {
    const { parent } = child;

    if (RETURNS.has(parent.type) || (CONDITIONS.has(parent.type) && parent.test === child)) {
      return true;
    }

    if (FUNCTIONS.has(parent.type)) {
      return false;
    }
  }

  return false;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { inner: 'Assign on a line of its own, not inside another expression.' },
  },
  create(context) {
    return {
      AssignmentExpression(node) {
        if (!isStatementPosition(node) && !isReportedByOthers(node)) {
          context.report({ node, messageId: 'inner' });
        }
      },
    };
  },
};

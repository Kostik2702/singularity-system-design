/**
 * A call that carries a function body is a block of its own, like `if` or a loop: an `it`, an effect or an
 * assigned handler is told apart from its neighbours by a blank line.
 */

function isMultiline(node) {
  return node.loc.start.line !== node.loc.end.line;
}

/** Whether this step up hands the value over: an argument of a call or the value of an assignment. */
function isHandedOver(child) {
  const { parent } = child;

  if (parent.type === 'CallExpression' || parent.type === 'NewExpression') {
    return parent.arguments.includes(child);
  }

  return parent.type === 'AssignmentExpression' && parent.right === child;
}

/** The expression statement that hands this function over, or nothing. */
function carrierOf(body) {
  let isCarried = false;

  for (let child = body; child.parent; child = child.parent) {
    isCarried ||= isHandedOver(child);

    const { type } = child.parent;

    if (type === 'ExpressionStatement') {
      return isCarried ? child.parent : undefined;
    }

    // Another statement or a declaration between them: the function belongs to that one
    if (type.endsWith('Statement') || type.endsWith('Declaration')) {
      return undefined;
    }
  }

  return undefined;
}

/** The end of the line of a statement: a comment that stands there stays with it. */
function lineEndOf(sourceCode, statement) {
  let last = sourceCode.getLastToken(statement);

  for (const comment of sourceCode.getCommentsAfter(last)) {
    if (comment.loc.start.line !== last.loc.end.line) {
      break;
    }

    last = comment;
  }

  return last;
}

/** Whether an empty line stands anywhere between a token and the statement, comments included. */
function hasBlankLine(sourceCode, last, next) {
  let current = last;

  for (const following of [...sourceCode.getCommentsBefore(next), next]) {
    if (following.range[0] < current.range[1]) {
      continue;
    }

    if (following.loc.start.line - current.loc.end.line > 1) {
      return true;
    }

    current = following;
  }

  return false;
}

/** A comment above a statement belongs to it, so the blank line goes above the comment. */
function checkPair(context, { previous, next, carrier }) {
  const { sourceCode } = context;
  const last = lineEndOf(sourceCode, previous);

  if (hasBlankLine(sourceCode, last, next)) {
    return;
  }

  const following = sourceCode.getTokenAfter(last, { includeComments: true });
  const isSameLine = following.loc.start.line === last.loc.end.line;

  context.report({
    node: carrier,
    messageId: 'glued',
    fix: (fixer) => fixer.insertTextAfter(last, isSameLine ? '\n\n' : '\n'),
  });
}

function checkList(context, statements, carriers) {
  for (let i = 1; i < statements.length; i += 1) {
    const previous = statements[i - 1];
    const next = statements[i];
    // One report for a pair, also when both of its statements are blocks
    const carrier = [next, previous].find((statement) => carriers.has(statement));

    if (carrier !== undefined) {
      checkPair(context, { previous, next, carrier });
    }
  }
}

export default {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: [],
    messages: { glued: 'Leave a blank line around a call that carries a function body' },
  },
  create(context) {
    const carriers = new Set();
    const lists = [];

    function collectCarrier(node) {
      const carrier = node.body.type === 'BlockStatement' ? carrierOf(node) : undefined;

      if (carrier !== undefined && isMultiline(carrier)) {
        carriers.add(carrier);
      }
    }

    return {
      ':function': collectCarrier,
      'Program, BlockStatement, StaticBlock, TSModuleBlock'(node) {
        lists.push(node.body);
      },
      SwitchCase(node) {
        lists.push(node.consequent);
      },
      'Program:exit'() {
        for (const statements of lists) {
          checkList(context, statements, carriers);
        }
      },
    };
  },
};

/**
 * A call that carries a function body is a block of its own, like `if` or a loop: an `it`, an effect or an
 * assigned handler is told apart from its neighbours by a blank line.
 */
import { requireBlankLine } from './blank-lines.js';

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

function checkList(context, statements, carriers) {
  for (let i = 1; i < statements.length; i += 1) {
    const previous = statements[i - 1];
    const next = statements[i];
    // One report for a pair, also when both of its statements are blocks
    const carrier = [next, previous].find((statement) => carriers.has(statement));

    if (carrier !== undefined) {
      requireBlankLine(context, { previous, next, node: carrier });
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

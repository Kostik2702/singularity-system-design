/**
 * A condition of many parts has to be worked out in the reader's head (SSD-998): at most three parts
 * are joined by `&&` and `||` in one expression, a longer check gets a name. Brackets and `!` do not
 * hide parts. `??` picks a value and checks nothing, so it joins no parts.
 */
const MAX_PARTS = 3;

/** Wrappers that leave the parts of the expression inside them in the same condition. */
const TRANSPARENT = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
]);

function isJoin(node) {
  return node.type === 'LogicalExpression' && node.operator !== '??';
}

function isTransparent(node) {
  return TRANSPARENT.has(node.type) || (node.type === 'UnaryExpression' && node.operator === '!');
}

function unwrap(node) {
  return isTransparent(node) ? unwrap(node.argument ?? node.expression) : node;
}

function countParts(node) {
  const bare = unwrap(node);

  return isJoin(bare) ? countParts(bare.left) + countParts(bare.right) : 1;
}

/** Whether a longer expression counts the parts of this one among its own. */
function isInsideJoin(node) {
  let parent = node.parent;

  while (isTransparent(parent)) {
    parent = parent.parent;
  }

  return isJoin(parent);
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      tooManyParts:
        '{{count}} parts are joined by && and ||, at most {{max}}: name the check as a function or a variable.',
    },
  },
  create(context) {
    return {
      LogicalExpression(node) {
        if (!isJoin(node) || isInsideJoin(node)) {
          return;
        }

        const count = countParts(node);

        if (count > MAX_PARTS) {
          context.report({ node, messageId: 'tooManyParts', data: { count, max: MAX_PARTS } });
        }
      },
    };
  },
};

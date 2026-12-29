/** The second branch of a long ternary is out of sight: make it a component or a function. */
const MAX_LINES = 5;

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      tooLong: 'The ternary takes {{count}} lines, at most {{max}}.',
    },
  },
  create(context) {
    return {
      ConditionalExpression(node) {
        const count = node.loc.end.line - node.loc.start.line + 1;

        if (count > MAX_LINES) {
          context.report({ node, messageId: 'tooLong', data: { count, max: MAX_LINES } });
        }
      },
    };
  },
};

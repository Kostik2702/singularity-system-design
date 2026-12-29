/**
 * A string that a map of src/common/constants holds is not written again (SSD-995): it is taken from the
 * map. The option is the maps themselves by their names, so there is no second list of the strings.
 */
export default {
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        additionalProperties: { type: 'object', additionalProperties: { type: 'string' } },
      },
    ],
    messages: { useConstant: "Write {{reference}} instead of '{{value}}'." },
  },
  create(context) {
    const references = new Map(
      Object.entries(context.options[0]).flatMap(([name, map]) =>
        Object.entries(map).map(([key, value]) => [value, `${name}.${key}`]),
      ),
    );
    const check = (node, value) => {
      const reference = references.get(value);

      if (reference === undefined) {
        return;
      }

      // in a type the value of a map is taken with `typeof`
      const written = node.parent.type === 'TSLiteralType' ? `typeof ${reference}` : reference;

      context.report({ node, messageId: 'useConstant', data: { reference: written, value } });
    };

    return {
      Literal: (node) => check(node, node.value),
      TemplateLiteral: (node) => {
        if (node.expressions.length === 0) {
          check(node, node.quasis[0].value.cooked);
        }
      },
    };
  },
};

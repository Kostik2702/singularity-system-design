/** `x`, `y` and `i` are numbers and `t` translates: any other value gets a word. */
import ts from 'typescript';
import { valueNames } from './declared-names.js';

const NUMBERS = new Set(['x', 'y', 'i']);
const TRANSLATE = 't';
const NUMBER_OR_NOTHING =
  ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null;

function isNumber(type) {
  const parts = type.isUnion() ? type.types : [type];

  return parts.every((part) => (part.flags & NUMBER_OR_NOTHING) !== 0);
}

function typesOf(context) {
  const services = context.sourceCode.parserServices;

  // without types the rule would pass everything, so it fails instead
  if (!services?.program) {
    throw new Error('local/letter-meaning needs types: set `parserOptions.projectService`.');
  }

  return services;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      number: '`{{name}}` is a number; give this value a word.',
      translate: '`t` is the translate function; give this value a word.',
    },
  },
  create(context) {
    const services = typesOf(context);
    const checker = services.program.getTypeChecker();

    return valueNames(({ node, name }) => {
      if (!NUMBERS.has(name) && name !== TRANSLATE) {
        return;
      }

      const type = services.getTypeAtLocation(node);

      if (NUMBERS.has(name) && !isNumber(type)) {
        context.report({ node, messageId: 'number', data: { name } });
      }

      if (name === TRANSLATE && checker.getNonNullableType(type).getCallSignatures().length === 0) {
        context.report({ node, messageId: 'translate' });
      }
    });
  },
};

/** A name that asks a yes/no question holds a yes or a no, or a function that answers one. */
import ts from 'typescript';
import { valueNames } from './declared-names.js';

const QUESTION = /^(is|has|can|should)[A-Z]/;
/** Types that say nothing about the value, so there is nothing to hold the name to. */
const UNTOLD =
  ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.TypeParameter;
const NOTHING = ts.TypeFlags.Undefined | ts.TypeFlags.Null;
const PROMISES = new Set(['Promise', 'PromiseLike']);
/** A type that leads back to itself ends here. */
const MAX_DEPTH = 4;

const MEMBERS = [
  'MethodDefinition',
  'PropertyDefinition',
  'TSAbstractMethodDefinition',
  'TSAbstractPropertyDefinition',
  'TSMethodSignature',
  'TSPropertySignature',
];

/** A React ref, or any object that holds nothing but `current`. */
function isYesNoRef(checker, type, depth) {
  const [current, ...others] = checker.getPropertiesOfType(type);

  if (current?.name !== 'current' || others.length > 0) {
    return false;
  }

  return isYesNo(checker, checker.getTypeOfSymbol(current), depth);
}

function isYesNoObject(checker, type, depth) {
  const calls = type.getCallSignatures();

  if (calls.length > 0) {
    return calls.every((call) => isYesNo(checker, call.getReturnType(), depth));
  }

  if (PROMISES.has(type.getSymbol()?.name)) {
    return checker.getTypeArguments(type).every((answer) => isYesNo(checker, answer, depth));
  }

  return isYesNoRef(checker, type, depth);
}

/** `null` and `undefined` pass: a value narrowed to them is still the value the name was given for. */
function isYesNo(checker, type, depth = 0) {
  if (depth > MAX_DEPTH || (type.flags & (UNTOLD | NOTHING | ts.TypeFlags.BooleanLike)) !== 0) {
    return true;
  }

  if (type.isUnion()) {
    return type.types.every((part) => isYesNo(checker, part, depth + 1));
  }

  // A branded yes/no is still one
  if (type.isIntersection()) {
    return type.types.some((part) => isYesNo(checker, part, depth + 1));
  }

  return isYesNoObject(checker, type, depth + 1);
}

/** A library reads this key, so the name is not ours: `hasText` of a Playwright locator. */
function isForeignKey(services, property) {
  const checker = services.program.getTypeChecker();
  const literal = services.esTreeNodeToTSNodeMap.get(property.parent);
  const expected = checker.getContextualType(literal);

  if (expected === undefined) {
    return false;
  }

  const object = checker.getNonNullableType(expected);
  const shapes = object.isUnion() ? object.types : [object];

  return shapes
    .flatMap((shape) => checker.getPropertyOfType(shape, property.key.name)?.declarations ?? [])
    .some((declaration) => declaration.getSourceFile().fileName.includes('/node_modules/'));
}

/** A map of constants names each string by itself: `{ isSchemaLost: 'isSchemaLost' }`. */
function namesItself({ key, value }) {
  return value.type === 'Literal' && value.value === key.name;
}

function typesOf(context) {
  const services = context.sourceCode.parserServices;

  // Without types the rule would pass everything, so it fails instead
  if (!services?.program) {
    throw new Error('local/yes-no-value needs types: set `parserOptions.projectService`.');
  }

  return services;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { found: '`{{name}}` is not a yes/no: give this value another name.' },
  },
  create(context) {
    const services = typesOf(context);
    const checker = services.program.getTypeChecker();

    function check(node, name, holder = node) {
      if (!QUESTION.test(name) || isYesNo(checker, services.getTypeAtLocation(holder))) {
        return;
      }

      context.report({ node, messageId: 'found', data: { name } });
    }

    // A key of data may repeat a name of `Object.prototype`: the language chose it
    function checkKey(key, holder) {
      if (!(key.name in Object.prototype)) {
        check(key, key.name, holder);
      }
    }

    function checkMember({ key, computed }) {
      if (!computed && key.type === 'Identifier') {
        checkKey(key);
      }
    }

    // A shorthand key repeats a name that is checked where it is declared
    function checkProperty(property) {
      const { key, value, computed, shorthand } = property;
      const isOwnName = !computed && !shorthand && key.type === 'Identifier';

      if (!isOwnName || !QUESTION.test(key.name)) {
        return;
      }

      if (!namesItself(property) && !isForeignKey(services, property)) {
        checkKey(key, value);
      }
    }

    return {
      // A destructured field keeps its name, which is checked where the field is declared
      ...valueNames(({ node, name, isField }) => {
        if (!isField) {
          check(node, name);
        }
      }),
      'FunctionDeclaration[id], FunctionExpression[id], TSDeclareFunction[id]': ({ id }) =>
        check(id, id.name),
      [MEMBERS.join(', ')]: checkMember,
      'ObjectExpression > Property': checkProperty,
    };
  },
};

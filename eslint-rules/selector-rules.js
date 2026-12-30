/** Small checks, most described by one selector: each is a rule of its own, so old code is counted apart. */
import { declaredNames } from './declared-names.js';

/** An action that answers whether it worked keeps its verb: a question would hide what it does. */
const ACTION_VERBS = ['add', 'dispatch', 'finish', 'release', 'remove', 'run', 'skip', 'tell'];
const QUESTION = '(is|has|can|should)($|[A-Z])';
/** A hook starts with `use`, so its question comes second. */
const HOOK_QUESTION = 'use(Is|Has|Can|Should)[A-Z]';
const YES_NO = `/^(${QUESTION}|${HOOK_QUESTION}|(${ACTION_VERBS.join('|')})($|[A-Z]))/`;
const RETURNS_BOOLEAN = 'returnType.typeAnnotation.type="TSBooleanKeyword"';

/** A ref that holds a yes or a no: by its first value or by its written type, alone or in a union. */
const YES_NO_REF = 'CallExpression.init[callee.name="useRef"]';
const BOOLEAN_REF = [
  '[arguments.0.raw=/^(true|false)$/]',
  '[typeArguments.params.0.type="TSBooleanKeyword"]',
  '[typeArguments.params.0.types.0.type="TSBooleanKeyword"]',
].map((condition) => `${YES_NO_REF}${condition}`);

/** Every node that has parameters and no body. */
const SIGNATURES =
  ':matches(TSFunctionType, TSConstructorType, TSMethodSignature, TSCallSignatureDeclaration, TSConstructSignatureDeclaration, TSEmptyBodyFunctionExpression, TSDeclareFunction)';
const LETTER = '/^[^ixyt_]$/';

/** A top statement that may not stand above an import: all but the substitutions of `vi`, which belong there. */
const NOT_ABOVE_IMPORTS = `:not(${[
  'ImportDeclaration',
  'ExpressionStatement[expression.callee.object.name="vi"]',
  'VariableDeclaration[declarations.0.init.callee.object.name="vi"]',
].join(', ')})`;

const CHECKS = {
  'yes-no-function': {
    message: 'The name of a yes/no function asks a question: is, has, can or should.',
    selector: [
      `FunctionDeclaration[${RETURNS_BOOLEAN}]:not([id.name=${YES_NO}])`,
      `:matches(MethodDefinition, TSAbstractMethodDefinition, Property[method=true], Property[kind="get"])[computed=false][value.${RETURNS_BOOLEAN}]:not([key.name=${YES_NO}])`,
    ].join(', '),
  },
  'yes-no-ref': {
    message: 'The name of a yes/no ref asks a question: is, has, can or should.',
    selector: BOOLEAN_REF.map(
      (ref) => `VariableDeclarator:not([id.name=/^${QUESTION}/]) > ${ref}`,
    ).join(', '),
  },
  'type-parameter-name': {
    message: 'A type parameter is named with a whole word.',
    selector: 'TSTypeParameter[name.name=/^.$/]',
  },
  'type-signature-parameter-name': {
    // `id-length` does not look into a signature without a body
    message: 'A parameter of a type is named with a whole word.',
    selector: [
      `${SIGNATURES} > Identifier.params[name=${LETTER}]`,
      `${SIGNATURES} > RestElement.params[argument.name=${LETTER}]`,
    ].join(', '),
  },
  'no-void-arrow': {
    message: 'No `() => void act()` and no `return void act()`: give the action a line of its own.',
    selector:
      ':matches(ArrowFunctionExpression, ReturnStatement) > UnaryExpression[operator="void"]',
  },
  'no-condition-in-spread': {
    message: 'No condition inside `...`: add the field with an `if`.',
    selector:
      ':matches(SpreadElement, JSXSpreadAttribute) > :matches(ConditionalExpression, LogicalExpression[operator="&&"]).argument',
  },
  'no-inline-handler': {
    message: 'Markup only names a handler: move the body above `return`.',
    selector: [
      ...[
        'JSXAttribute[name.name=/^on[A-Z]/] > JSXExpressionContainer',
        'JSXAttribute[name.name=/^on[A-Z]/] > JSXExpressionContainer > :matches(ConditionalExpression, LogicalExpression)',
      ].map(
        (holder) =>
          `${holder} > :matches(FunctionExpression, ArrowFunctionExpression[body.type=/^(BlockStatement|LogicalExpression|ConditionalExpression)$/])`,
      ),
      // a handler handed over inside an object of a prop
      'JSXExpressionContainer Property[key.name=/^on[A-Z]/] > :matches(FunctionExpression, ArrowFunctionExpression[body.type="BlockStatement"]).value',
    ].join(', '),
  },
  'function-declaration': {
    message: 'Declare a function of a file with `function`.',
    selector: [
      ':matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression).init',
      'ExportDefaultDeclaration > ArrowFunctionExpression.declaration',
    ].join(', '),
  },
  'no-reduce': {
    message: 'Use a loop or a named function instead of `reduce`.',
    selector: 'CallExpression[callee.property.name=/^reduce(Right)?$/]',
  },
  'imports-first': {
    message: 'Imports stand first: move the code below them.',
    // only the first import after such code: one report for a file
    selector: `${NOT_ABOVE_IMPORTS} ~ ImportDeclaration:not(${NOT_ABOVE_IMPORTS} ~ ImportDeclaration ~ ImportDeclaration)`,
  },
  'no-error-assign': {
    message: 'Declare the field in the error class instead of assigning it to the error.',
    selector:
      'CallExpression[callee.object.name="Object"][callee.property.name="assign"] > NewExpression.arguments[callee.name=/Error$/]',
  },
};

function selectorRule({ message, selector }) {
  return {
    meta: { type: 'suggestion', schema: [], messages: { found: message } },
    create(context) {
      return { [selector]: (node) => context.report({ node, messageId: 'found' }) };
    },
  };
}

/** One `_` or `$` after a letter or a digit: what is left of a clash of names. `_`, `$name` and `__PROBE__` pass. */
const TRAILING_MARK = /[\p{L}\p{N}][_$]$/u;

/** A selector cannot tell a declared name from its use, so this check walks the declarations. */
const noTrailingUnderscore = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { found: '`{{name}}` ends with `_` or `$`: give the name a word.' },
  },
  create(context) {
    return declaredNames(({ node, name }) => {
      if (TRAILING_MARK.test(name)) {
        context.report({ node, messageId: 'found', data: { name } });
      }
    });
  },
};

const rules = Object.fromEntries(
  Object.entries(CHECKS).map(([name, check]) => [name, selectorRule(check)]),
);

rules['no-trailing-underscore'] = noTrailingUnderscore;

export default rules;

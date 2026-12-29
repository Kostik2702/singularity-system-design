/**
 * A file has one component: each further one declared at the top of the file is reported. A component is
 * a PascalCase function, a class of React, or a PascalCase constant made by a call that takes a function.
 */
const COMPONENT_NAME = /^[A-Z].*[a-z]/;
const REACT_CLASSES = new Set(['Component', 'PureComponent']);
const FUNCTION_VALUES = new Set(['ArrowFunctionExpression', 'FunctionExpression']);

function nameOf(node) {
  return node?.property?.name ?? node?.name;
}

/** `memo(function Row() {})`, a wrapper of the project around it, `lazy(() => import(…))`. */
function isComponentValue(value) {
  if (value?.type === 'CallExpression') {
    return isComponentValue(value.arguments[0]);
  }

  return FUNCTION_VALUES.has(value?.type);
}

function componentsOf(statement) {
  const node = statement.declaration ?? statement;

  if (node.type === 'VariableDeclaration') {
    return node.declarations.filter(
      (item) => COMPONENT_NAME.test(item.id.name) && isComponentValue(item.init),
    );
  }

  if (node.type === 'ClassDeclaration') {
    return REACT_CLASSES.has(nameOf(node.superClass)) ? [node] : [];
  }

  const isFunction = node.type === 'FunctionDeclaration' && COMPONENT_NAME.test(node.id?.name);

  return isFunction ? [node] : [];
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { another: 'One component in a file: move {{name}} to a file of its own.' },
  },
  create(context) {
    return {
      Program(program) {
        for (const component of program.body.flatMap(componentsOf).slice(1)) {
          const { name } = component.id;

          context.report({ node: component.id, messageId: 'another', data: { name } });
        }
      },
    };
  },
};

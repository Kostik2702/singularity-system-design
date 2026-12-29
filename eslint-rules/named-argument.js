/**
 * Nobody can tell what `true` means in `open(next, false, true)`. A call that a library or the browser
 * wrote that way is listed in the option `foreign`, as `method` or `object.method`.
 */
function isBareValue(node) {
  if (node.type === 'Literal') {
    return typeof node.value === 'boolean';
  }

  return node.type === 'Identifier' && node.name === 'undefined';
}

function namesOfCallee(callee) {
  if (callee.type !== 'MemberExpression') {
    return [callee.name];
  }

  const method = callee.property.name;

  return [method, `${callee.object.name}.${method}`];
}

function checkArguments(context, node) {
  const [{ foreign }] = context.options;

  if (node.arguments.length < 2 || namesOfCallee(node.callee).some((name) => foreign.has(name))) {
    return;
  }

  for (const argument of node.arguments.filter(isBareValue)) {
    context.report({ node: argument, messageId: 'bare' });
  }
}

export default {
  meta: {
    type: 'suggestion',
    schema: [{ type: 'object' }],
    defaultOptions: [{ foreign: [] }],
    messages: { bare: 'Name the argument: a bare value among several says nothing.' },
  },
  create(context) {
    const [{ foreign }] = context.options;
    const scope = { options: [{ foreign: new Set(foreign) }], report: context.report };

    return {
      CallExpression: (node) => checkArguments(scope, node),
      NewExpression: (node) => checkArguments(scope, node),
    };
  },
};

// What a node of the syntax tree declares and holds: an imported map is hidden where its name is declared again.
import type { ESTree } from 'vite';

/** The names that `node` declares for its inside, where they hide the imported ones. */
export function localNames(node: ESTree.Node): string[] {
  switch (node.type) {
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return functionNames(node);
    case 'ClassDeclaration':
    case 'ClassExpression':
      return node.id ? [node.id.name] : [];
    default:
      return statementNames(node);
  }
}

/** The names that a block, a loop or a `catch` declares for its inside. */
function statementNames(node: ESTree.Node): string[] {
  switch (node.type) {
    case 'BlockStatement':
      return node.body.flatMap(declaredNames);
    case 'StaticBlock':
      return [...node.body.flatMap(declaredNames), ...node.body.flatMap(variableNames)];
    case 'SwitchStatement':
      return node.cases.flatMap((branch) => branch.consequent.flatMap(declaredNames));
    case 'ForStatement':
      return node.init ? declaredNames(node.init) : [];
    case 'ForInStatement':
    case 'ForOfStatement':
      return declaredNames(node.left);
    case 'CatchClause':
      return node.param ? patternNames(node.param) : [];
    default:
      return [];
  }
}

function functionNames(node: ESTree.Function | ESTree.ArrowFunctionExpression): string[] {
  const own = node.id ? [node.id.name] : [];
  const params = node.params.flatMap(patternNames);
  const hoisted = node.body ? variableNames(node.body) : [];

  return [...own, ...params, ...hoisted];
}

/** What a statement declares in the block it stands in. */
function declaredNames(statement: ESTree.Node): string[] {
  if (statement.type === 'VariableDeclaration') {
    return statement.declarations.flatMap(({ id }) => patternNames(id));
  }

  if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') {
    return statement.id ? [statement.id.name] : [];
  }

  return [];
}

function isFunction(node: ESTree.Node): boolean {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  );
}

/** A `var` belongs to the whole function, however deep in it it is written. */
function variableNames(node: ESTree.Node): string[] {
  if (isFunction(node)) {
    return [];
  }

  if (node.type === 'VariableDeclaration' && node.kind === 'var') {
    return declaredNames(node);
  }

  return childrenOf(node).flatMap(variableNames);
}

export function patternNames(pattern: ESTree.Node): string[] {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name];
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        patternNames(property.type === 'RestElement' ? property : property.value),
      );
    case 'ArrayPattern':
      return pattern.elements.flatMap((element) => (element ? patternNames(element) : []));
    case 'RestElement':
      return patternNames(pattern.argument);
    case 'AssignmentPattern':
      return patternNames(pattern.left);
    default:
      return [];
  }
}

export function childrenOf(node: ESTree.Node): ESTree.Node[] {
  return Object.values(node).flat().filter(isNode);
}

function isNode(value: unknown): value is ESTree.Node {
  return typeof value === 'object' && value !== null && 'type' in value;
}

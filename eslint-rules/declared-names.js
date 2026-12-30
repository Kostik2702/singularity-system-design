/** Every name a file chooses itself: what the rules about names look at. */

/** Nodes with parameters, with a body and without one. */
const WITH_PARAMETERS = [
  'ArrowFunctionExpression',
  'FunctionDeclaration',
  'FunctionExpression',
  'TSCallSignatureDeclaration',
  'TSConstructorType',
  'TSConstructSignatureDeclaration',
  'TSDeclareFunction',
  'TSEmptyBodyFunctionExpression',
  'TSFunctionType',
  'TSMethodSignature',
];

const WITH_ID = [
  'ClassDeclaration',
  'ClassExpression',
  'FunctionDeclaration',
  'FunctionExpression',
  'TSDeclareFunction',
  'TSEnumDeclaration',
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
];

const MEMBERS = [
  'MethodDefinition',
  'PropertyDefinition',
  'TSAbstractMethodDefinition',
  'TSAbstractPropertyDefinition',
  'TSMethodSignature',
  'TSPropertySignature',
];

/**
 * `isField` marks a name that is also a name of the value it comes from: `{ lang }`. `isUnseen` marks a place
 * that `id-length` does not look into.
 */
function inObject(property) {
  if (property.type === 'RestElement') {
    return inPattern(property.argument);
  }

  return inPattern(property.value).map((name) => ({
    ...name,
    isField: property.shorthand,
    isUnseen: true,
  }));
}

function inPattern(pattern) {
  switch (pattern?.type) {
    case 'Identifier':
      return [{ node: pattern, name: pattern.name }];
    case 'ObjectPattern':
      return pattern.properties.flatMap(inObject);
    case 'ArrayPattern':
      return pattern.elements.flatMap(inPattern);
    case 'AssignmentPattern':
      return inPattern(pattern.left);
    case 'RestElement':
      return inPattern(pattern.argument);
    case 'TSParameterProperty':
      return inPattern(pattern.parameter);
    default:
      return [];
  }
}

function listener(types, read, check) {
  return Object.fromEntries(types.map((type) => [type, (node) => read(node).forEach(check)]));
}

function merged(listeners) {
  const byType = new Map();

  for (const [type, handle] of listeners.flatMap(Object.entries)) {
    byType.set(type, [...(byType.get(type) ?? []), handle]);
  }

  return Object.fromEntries(
    [...byType].map(([type, handles]) => [type, (node) => handles.forEach((run) => run(node))]),
  );
}

/** A name of an import or of a re-export is the file's own only when it differs from the source. */
function renamed(local, other) {
  return local.name === other.name ? [] : inPattern(local);
}

function memberName({ key, computed }) {
  if (computed || key.type !== 'Identifier') {
    return [];
  }

  return [{ node: key, name: key.name, isField: true, isUnseen: true }];
}

function mappedKey({ key }) {
  return inPattern(key).map((name) => ({ ...name, isUnseen: true }));
}

/** Names bound by variables and parameters, the parameters of types included. */
export function valueNames(check) {
  return merged([
    listener(['VariableDeclarator'], (node) => inPattern(node.id), check),
    listener(WITH_PARAMETERS, (node) => node.params.flatMap(inPattern), check),
    listener(['CatchClause'], (node) => inPattern(node.param), check),
  ]);
}

export function declaredNames(check) {
  return merged([
    valueNames(check),
    listener(WITH_ID, (node) => inPattern(node.id), check),
    listener(MEMBERS, memberName, check),
    listener(['TSTypeParameter'], (node) => inPattern(node.name), check),
    listener(['TSMappedType'], mappedKey, check),
    listener(['ImportSpecifier'], (node) => renamed(node.local, node.imported), check),
    listener(
      ['ImportDefaultSpecifier', 'ImportNamespaceSpecifier'],
      (node) => inPattern(node.local),
      check,
    ),
    listener(['ExportSpecifier'], (node) => renamed(node.exported, node.local), check),
  ]);
}

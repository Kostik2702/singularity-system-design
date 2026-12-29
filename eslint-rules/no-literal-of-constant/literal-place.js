import { outermostUnion } from './syntax.js';

/** Type helpers whose second argument names fields, not values. */
const FIELD_PICKERS = new Set(['Pick', 'Omit']);
/** Type helpers whose argument names a component or a tag. */
const TAG_PICKERS = new Set([
  'ComponentProps',
  'ComponentPropsWithRef',
  'ComponentPropsWithoutRef',
]);

export function stringValue(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }

  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }

  return null;
}

function isNameOfField(node) {
  const { parent } = node;

  if (parent.type === 'MemberExpression') {
    return parent.property === node;
  }

  if (parent.type === 'TSEnumMember') {
    return true;
  }

  return parent.key === node && parent.computed !== true;
}

function isModulePath(node) {
  const { parent } = node;

  if (parent.type === 'TSImportType' || parent.type === 'ImportExpression') {
    return true;
  }

  return parent.source === node;
}

function isTypeofCheck(node) {
  const { parent } = node;

  if (parent.type !== 'BinaryExpression') {
    return false;
  }

  return [parent.left, parent.right].some((side) => side.operator === 'typeof');
}

/** A property of a component or of an element, or a text between the tags. */
function isWrittenInMarkup(node) {
  let current = node;

  while (['ConditionalExpression', 'LogicalExpression'].includes(current.parent.type)) {
    current = current.parent;
  }

  const { parent } = current;

  if (parent.type === 'JSXExpressionContainer') {
    return ['JSXAttribute', 'JSXElement', 'JSXFragment'].includes(parent.parent.type);
  }

  return parent.type === 'JSXAttribute';
}

/** A literal type that names fields: `X['name']`, `Pick<X, 'name'>`, `keyof`. */
export function namesFieldsInType(literalType) {
  const current = outermostUnion(literalType);
  const { parent } = current;

  if (parent.type === 'TSIndexedAccessType') {
    return parent.indexType === current;
  }

  if (parent.type !== 'TSTypeParameterInstantiation') {
    return false;
  }

  // `extends Omit<…>` of an interface holds its name as an expression, not as a type reference
  const helper = (parent.parent.typeName ?? parent.parent.expression)?.name;

  if (TAG_PICKERS.has(helper)) {
    return true;
  }

  return FIELD_PICKERS.has(helper) && parent.params[1] === current;
}

/**
 * A place of a tuple that can hold one word only is not a choice of values: it is a segment of a path,
 * like `['replies', step, 'fields']`.
 */
export function isFixedSegment(node, values) {
  const holder = node.parent.type === 'TSLiteralType' ? node.parent.parent : node.parent;
  const isElement = ['ArrayExpression', 'TSTupleType', 'TSNamedTupleMember'].includes(holder.type);

  return isElement && values.size === 1;
}

export function isNeverTouched(node) {
  if (node.parent.type === 'TSLiteralType') {
    return namesFieldsInType(node.parent);
  }

  return [isNameOfField, isModulePath, isTypeofCheck, isWrittenInMarkup].some((check) =>
    check(node),
  );
}

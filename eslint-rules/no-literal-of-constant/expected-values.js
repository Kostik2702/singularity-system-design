import ts from 'typescript';
import { stringValue } from './literal-place.js';
import { isSameSet } from './maps.js';
import { isAsConst } from './syntax.js';

const EQUALITY = new Set(['===', '!==', '==', '!=']);

/** The string values of the types, or null when some of them takes any string. */
export function literalValues(checker, types) {
  const values = new Set();
  const queue = [...types];

  while (queue.length > 0) {
    const type = queue.pop();

    if (type.isUnion()) {
      queue.push(...type.types);
      continue;
    }

    if (type.isStringLiteral()) {
      values.add(type.value);
      continue;
    }

    if (type.flags & ts.TypeFlags.TypeParameter) {
      const constraint = checker.getBaseConstraintOfType(type);

      if (constraint === undefined) {
        return null;
      }

      queue.push(constraint);
      continue;
    }

    if (takesAnyString(type)) {
      return null;
    }
  }

  return values.size === 0 ? null : values;
}

function takesAnyString(type) {
  const open =
    ts.TypeFlags.Any |
    ts.TypeFlags.Unknown |
    ts.TypeFlags.String |
    ts.TypeFlags.TemplateLiteral |
    ts.TypeFlags.StringMapping;

  if (type.flags & open) {
    return true;
  }

  return type.isIntersection() && type.types.some(takesAnyString);
}

/** The types of a property in the declared types of its object: narrowing inside `if` is not seen. */
function declaredPropertyTypes(checker, access) {
  const name = access.name.text;
  const objects = declaredTypes(checker, access.expression).flatMap((type) => {
    const present = checker.getNonNullableType(type);

    return present.isUnion() ? present.types : [present];
  });
  const properties = objects.map((type) => checker.getPropertyOfType(type, name));

  if (properties.some((property) => property === undefined)) {
    return [checker.getTypeAtLocation(access)];
  }

  return properties.map((property) => checker.getTypeOfSymbol(property));
}

export function declaredTypes(checker, expression) {
  if (ts.isParenthesizedExpression(expression) || ts.isNonNullExpression(expression)) {
    return declaredTypes(checker, expression.expression);
  }

  if (ts.isPropertyAccessExpression(expression)) {
    return declaredPropertyTypes(checker, expression);
  }

  if (ts.isIdentifier(expression)) {
    const symbol = checker.getSymbolAtLocation(expression);

    if (symbol !== undefined) {
      return [checker.getTypeOfSymbol(symbol)];
    }
  }

  return [checker.getTypeAtLocation(expression)];
}

/** The other side of a comparison or the value that a `case` is compared with. */
export function comparedWith(node) {
  const { parent } = node;

  if (parent.type === 'BinaryExpression' && EQUALITY.has(parent.operator)) {
    return parent.left === node ? parent.right : parent.left;
  }

  if (parent.type === 'SwitchCase' && parent.test === node) {
    return parent.parent.discriminant;
  }

  return null;
}

/** `value ?? 'a'`: the fallback is one of the values of `value`, narrowed or not. */
function fallbackOf(node) {
  const { parent } = node;
  const isFallback = parent.type === 'LogicalExpression' && parent.right === node;

  return isFallback && parent.operator !== '&&' ? parent.left : null;
}

/** `['a', 'b'].includes(value)`: the list holds values of the type of `value`. */
function searchedInList(node) {
  const list = node.parent;

  if (list.type !== 'ArrayExpression') {
    return null;
  }

  const member = list.parent.type === 'TSAsExpression' ? list.parent.parent : list.parent;

  if (member.type !== 'MemberExpression' || member.property.name !== 'includes') {
    return null;
  }

  return member.parent.arguments?.[0] ?? null;
}

/**
 * The words of a list, read from the types of its elements: an element that a fix has already written as
 * `MAP.key` still counts.
 */
export function listValues({ checker, services }, list) {
  if (list.type !== 'ArrayExpression') {
    return null;
  }

  const types = list.elements.map((element) => {
    if (element === null) {
      return null;
    }

    return checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(element));
  });
  const isWordList = types.every((type) => type?.isStringLiteral());

  return isWordList ? new Set(types.map((type) => type.value)) : null;
}

/** `[…] as const` with no expected type: the list itself is the choice of values. */
function constListValues(typed, node) {
  return isAsConst(node.parent.parent ?? node) ? listValues(typed, node.parent) : null;
}

/**
 * `z.enum(['a', 'b'])`: each word is expected to be itself only, so the list is the choice when it is the
 * whole of a map.
 */
export function wholeListValues({ types, visible }, node, values) {
  const list = values?.size === 1 ? listValues(types, node.parent) : null;
  const isWholeMap = list !== null && visible.some((map) => isSameSet(map, list));

  return isWholeMap ? list : values;
}

/** The string values that the property has over the variants of the type. */
export function propertyValues(checker, type, name) {
  const present = checker.getNonNullableType(type);
  const variants = present.isUnion() ? present.types : [present];
  const types = variants
    // A function has a `name` of its own: `useState` takes a value or a function that makes one
    .filter((variant) => variant.getCallSignatures().length === 0)
    .map((variant) => checker.getPropertyOfType(variant, name))
    .filter((property) => property !== undefined)
    .map((property) => checker.getTypeOfSymbol(property));

  return literalValues(checker, types);
}

/** The property whose value the literal is, also through `?:`, `??` and `as const`. */
function propertyHolding(node) {
  let current = node;
  const passes = (parent) =>
    ['ConditionalExpression', 'LogicalExpression'].includes(parent.type) || isAsConst(parent);

  while (passes(current.parent)) {
    current = current.parent;
  }

  const { parent } = current;
  const isValue = parent.type === 'Property' && parent.value === current && !parent.computed;

  return isValue && parent.parent.type === 'ObjectExpression' ? parent : null;
}

/**
 * `{ kind: 'ready' }` where one of several variants is expected: the compiler narrows the expected type
 * to the written word, so the choice is read from all the variants.
 */
function discriminantValues({ checker, services }, node) {
  const property = propertyHolding(node);

  if (property === null) {
    return null;
  }

  const object = services.esTreeNodeToTSNodeMap.get(property.parent);
  const expected = checker.getContextualType(object);

  if (expected === undefined) {
    return null;
  }

  return propertyValues(checker, expected, property.key.name ?? property.key.value);
}

export function expectedValues({ checker, services }, node) {
  const other = comparedWith(node) ?? searchedInList(node);

  if (other !== null) {
    const expression = services.esTreeNodeToTSNodeMap.get(other);

    return literalValues(checker, declaredTypes(checker, expression));
  }

  const fallback = fallbackOf(node);

  if (fallback !== null) {
    const expression = services.esTreeNodeToTSNodeMap.get(fallback);
    const declared = literalValues(checker, declaredTypes(checker, expression));

    // `x ?? 'other'` may also add a word of its own
    if (declared?.has(stringValue(node))) {
      return declared;
    }
  }

  const discriminant = discriminantValues({ checker, services }, node);

  if (discriminant !== null) {
    return discriminant;
  }

  const contextual = checker.getContextualType(services.esTreeNodeToTSNodeMap.get(node));

  if (contextual === undefined) {
    return constListValues({ checker, services }, node);
  }

  return literalValues(checker, [contextual]);
}

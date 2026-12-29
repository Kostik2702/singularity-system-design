import { comparedWith } from './expected-values.js';

function calledName(call) {
  const { callee } = call;

  return callee.type === 'MemberExpression' ? callee.property.name : callee.name;
}

function isFirstArgumentOf(node, names) {
  const { parent } = node;

  if (parent.type !== 'CallExpression' || parent.arguments[0] !== node) {
    return false;
  }

  return names.includes(calledName(parent));
}

/** The name of `x.name` and of `x['name']`. */
function propertyName(expression) {
  if (expression.type !== 'MemberExpression') {
    return null;
  }

  return expression.property.name ?? expression.property.value;
}

function comparedExpression(node) {
  const other = comparedWith(node);

  return other?.type === 'ChainExpression' ? other.expression : other;
}

function isComparedWithProperty(node, names) {
  const expression = comparedExpression(node);

  return expression !== null && names.includes(propertyName(expression));
}

function isComparedWithVariable(node, names) {
  const expression = comparedExpression(node);

  return expression?.type === 'Identifier' && names.includes(expression.name);
}

/** `{ name: 'a' }` and `x.name = 'a'`. */
function isValueOfProperty(node, names) {
  const { parent } = node;

  if (parent.type === 'Property' && parent.value === node) {
    return names.includes(parent.key.name ?? parent.key.value);
  }

  const isWritten = parent.type === 'AssignmentExpression' && parent.right === node;

  return isWritten && names.includes(propertyName(parent.left));
}

/** A function is told by its first argument, whatever the compiler knows about it. */
export function isCalledPlace(node, place) {
  return isFirstArgumentOf(node, place.firstArgumentOf ?? []);
}

/** The other places count only where the compiler takes any string. */
export function isOpenPlace(node, place) {
  if (isValueOfProperty(node, place.valueOfProperty ?? [])) {
    return true;
  }

  if (isComparedWithVariable(node, place.comparedWithVariable ?? [])) {
    return true;
  }

  return isComparedWithProperty(node, place.comparedWithProperty ?? []);
}

export function isAsConst(node) {
  return node.type === 'TSAsExpression' && node.typeAnnotation.typeName?.name === 'const';
}

export function outermostUnion(node) {
  let current = node;

  while (current.parent.type === 'TSUnionType') {
    current = current.parent;
  }

  return current;
}

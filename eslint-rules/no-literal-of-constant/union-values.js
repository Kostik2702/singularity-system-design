import ts from 'typescript';
import { literalValues, propertyValues } from './expected-values.js';
import { stringValue } from './literal-place.js';
import { outermostUnion } from './syntax.js';

/** The types that a variant of an «or» names, also through brackets and `&`. */
function namedByVariant(node) {
  if (ts.isTypeReferenceNode(node)) {
    return [node.typeName];
  }

  if (ts.isParenthesizedTypeNode(node)) {
    return namedByVariant(node.type);
  }

  return ts.isIntersectionTypeNode(node) ? node.types.flatMap(namedByVariant) : [];
}

function addUnionsOfFile(checker, sourceFile, byVariant) {
  const visit = (node) => {
    if (ts.isUnionTypeNode(node)) {
      for (const name of node.types.flatMap(namedByVariant)) {
        const symbol = checker.getSymbolAtLocation(name);

        if (symbol === undefined) {
          continue;
        }

        const isAlias = (symbol.flags & ts.SymbolFlags.Alias) !== 0;
        const declared = isAlias ? checker.getAliasedSymbol(symbol) : symbol;

        byVariant.set(declared, [...(byVariant.get(declared) ?? []), node]);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
}

const unionsOfProgram = new WeakMap();

/**
 * The «or»s that name an interface: those of src/common/types, where a variant may stand in another file than
 * its «or», and those of the linted file.
 */
function unionsNaming({ checker, services }, program, owner) {
  const own = services.esTreeNodeToTSNodeMap.get(program).getSourceFile();
  let shared = unionsOfProgram.get(services.program);

  if (shared === undefined) {
    shared = new Map();

    for (const sourceFile of services.program.getSourceFiles()) {
      if (sourceFile.fileName.includes('/src/common/types/')) {
        addUnionsOfFile(checker, sourceFile, shared);
      }
    }

    unionsOfProgram.set(services.program, shared);
  }

  const local = new Map();

  if (!own.fileName.includes('/src/common/types/')) {
    addUnionsOfFile(checker, own, local);
  }

  const declaration = services.esTreeNodeToTSNodeMap.get(owner);
  const symbol = checker.getSymbolAtLocation(declaration.name);
  const unions = [...(shared.get(symbol) ?? []), ...(local.get(symbol) ?? [])];

  return homeUnion(unions, declaration) ?? unions;
}

/**
 * A variant stands under its «or»: the nearest one above it in its file is its own, and another «or» that
 * takes the same variant borrows it.
 */
function homeUnion(unions, declaration) {
  const file = declaration.getSourceFile();
  const above = unions.filter(
    (union) => union.getSourceFile() === file && union.pos < declaration.pos,
  );

  const nearest = lastOfFile(above);

  return nearest === null ? null : [nearest];
}

function lastOfFile(unions) {
  let last = null;

  for (const union of unions) {
    if (last === null || union.pos > last.pos) {
      last = union;
    }
  }

  return last;
}

/** The «or»s of the variants that the declaration of a property belongs to. */
function variantsOf(typed, program, owner) {
  const { services } = typed;

  if (owner.type === 'TSTypeLiteral') {
    const union = outermostUnion(owner);

    return union.type === 'TSUnionType' ? [services.esTreeNodeToTSNodeMap.get(union)] : [];
  }

  return owner.type === 'TSInterfaceBody' ? unionsNaming(typed, program, owner.parent) : [];
}

/** `{ kind: 'a' } | { kind: 'b' }`: the choice of `kind` is over all the variants. */
export function declaredDiscriminantValues(typed, program, literalType) {
  const { checker } = typed;
  const annotation = outermostUnion(literalType).parent;
  const signature = annotation.parent;

  if (annotation.type !== 'TSTypeAnnotation' || signature.type !== 'TSPropertySignature') {
    return null;
  }

  const name = signature.key.name ?? signature.key.value;
  const choices = variantsOf(typed, program, signature.parent)
    .map((union) => propertyValues(checker, checker.getTypeFromTypeNode(union), name))
    .filter((values) => values !== null);

  return choices.length === 0 ? null : new Set(choices.flatMap((values) => [...values]));
}

/**
 * The values of the «or» that the literal type stands in, read from its type: a member that a fix has
 * already written as `typeof MAP.key` still counts.
 */
export function unionValues({ checker, services }, literalType) {
  const union = outermostUnion(literalType);

  if (union.type !== 'TSUnionType') {
    return new Set([stringValue(literalType.literal)]);
  }

  const type = checker.getTypeFromTypeNode(services.esTreeNodeToTSNodeMap.get(union));

  return literalValues(checker, [type]);
}

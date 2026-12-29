/**
 * A string that a map of constants holds is not written again (SSD-995, SSD-1007): it is taken from the
 * map. Which map a string belongs to is decided by the type expected at its place, so the same word in an
 * unrelated list of values, a name of a field or a text stays as it is. The maps are those of the options
 * (the files of src/common/constants) and the `const NAME = { … } as const` maps of the linted file.
 *
 * Needs type information: `languageOptions.parserOptions.projectService`.
 */
import path from 'node:path';
import ts from 'typescript';

const EQUALITY = new Set(['===', '!==', '==', '!=']);
const MAP_NAME = /^[A-Z][A-Z0-9_]*$/;
/** Type helpers whose second argument names fields, not values. */
const FIELD_PICKERS = new Set(['Pick', 'Omit']);
/** Type helpers whose argument names a component or a tag. */
const TAG_PICKERS = new Set([
  'ComponentProps',
  'ComponentPropsWithRef',
  'ComponentPropsWithoutRef',
]);

const STRING_MAP = {
  type: 'object',
  additionalProperties: { type: 'string' },
};

const SCHEMA = [
  {
    type: 'object',
    additionalProperties: false,
    required: ['maps'],
    properties: {
      /** The global maps: the name of the export, the absolute path of its file and its entries. */
      maps: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'file', 'entries'],
          properties: { name: { type: 'string' }, file: { type: 'string' }, entries: STRING_MAP },
        },
      },
      /** The places where the compiler only knows `string`, by the map whose values are written there. */
      places: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['map'],
          properties: {
            map: { type: 'string' },
            firstArgumentOf: { type: 'array', items: { type: 'string' } },
            comparedWithProperty: { type: 'array', items: { type: 'string' } },
            comparedWithVariable: { type: 'array', items: { type: 'string' } },
            valueOfProperty: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      /**
       * The layers that do not take every file: a file matching `from` takes the maps of the files matching
       * one of `to`. Without it every map is seen from everywhere.
       */
      layers: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['from', 'to'],
          properties: {
            from: { type: 'string' },
            to: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      /** For moving a tree once: the files of each map, to choose between equal candidates. */
      prefer: {
        type: 'object',
        additionalProperties: { type: 'array', items: { type: 'string' } },
      },
      /** For moving a tree once: the words that no type and no place tells, named by hand. */
      byHand: {
        type: 'array',
        items: {
          type: 'object',
          required: ['file', 'line', 'map', 'values'],
          properties: {
            file: { type: 'string' },
            line: { type: 'string' },
            map: { type: 'string' },
            values: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      /** The file of the `ValueOf` type, absolute. */
      valueOf: { type: 'string' },
    },
  },
];

/* ---------------------------------------------------------------- where a literal stands */

function stringValue(node) {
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
function namesFieldsInType(literalType) {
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
function isFixedSegment(node, values) {
  const holder = node.parent.type === 'TSLiteralType' ? node.parent.parent : node.parent;
  const isElement = ['ArrayExpression', 'TSTupleType', 'TSNamedTupleMember'].includes(holder.type);

  return isElement && values.size === 1;
}

function isNeverTouched(node) {
  if (node.parent.type === 'TSLiteralType') {
    return namesFieldsInType(node.parent);
  }

  return [isNameOfField, isModulePath, isTypeofCheck, isWrittenInMarkup].some((check) =>
    check(node),
  );
}

/* ---------------------------------------------------------------- the values expected at a place */

/** The string values of the types, or null when some of them takes any string. */
function literalValues(checker, types) {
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

function declaredTypes(checker, expression) {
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
function comparedWith(node) {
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
function listValues({ checker, services }, list) {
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
function wholeListValues(typed, node, values, maps) {
  const list = values?.size === 1 ? listValues(typed, node.parent) : null;
  const isWholeMap = list !== null && maps.some((map) => isSameSet(map, list));

  return isWholeMap ? list : values;
}

function isAsConst(node) {
  return node.type === 'TSAsExpression' && node.typeAnnotation.typeName?.name === 'const';
}

/** The string values that the property has over the variants of the type. */
function propertyValues(checker, type, name) {
  const present = checker.getNonNullableType(type);
  const variants = present.isUnion() ? present.types : [present];
  const types = variants
    // a function has a `name` of its own: `useState` takes a value or a function that makes one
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

function outermostUnion(node) {
  let current = node;

  while (current.parent.type === 'TSUnionType') {
    current = current.parent;
  }

  return current;
}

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

  return above.length === 0 ? null : [above.reduce((a, b) => (b.pos > a.pos ? b : a))];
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
function declaredDiscriminantValues(typed, program, literalType) {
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

function expectedValues({ checker, services }, node) {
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

/**
 * The values of the «or» that the literal type stands in, read from its type: a member that a fix has
 * already written as `typeof MAP.key` still counts.
 */
function unionValues({ checker, services }, literalType) {
  const union = outermostUnion(literalType);

  if (union.type !== 'TSUnionType') {
    return new Set([stringValue(literalType.literal)]);
  }

  const type = checker.getTypeFromTypeNode(services.esTreeNodeToTSNodeMap.get(union));

  return literalValues(checker, [type]);
}

/* ---------------------------------------------------------------- the maps */

function buildMap({ name, file, entries }) {
  const keys = new Map(Object.entries(entries).map(([key, value]) => [value, key]));

  return { name, file, keys };
}

function holdsAll(map, values) {
  return [...values].every((value) => map.keys.has(value));
}

function isSameSet(map, values) {
  return map.keys.size === values.size && holdsAll(map, values);
}

/** An expected type that joins several maps, like the kinds of all commands. */
function partsOfJoinedType(maps, values) {
  const parts = maps.filter((map) => [...map.keys.keys()].every((value) => values.has(value)));
  const covered = new Set(parts.flatMap((map) => [...map.keys.keys()]));
  const isWhole = [...values].every((value) => covered.has(value));

  return isWhole ? parts : [];
}

function candidateMaps(maps, values, value) {
  let fitting = maps.filter((map) => holdsAll(map, values));

  if (fitting.length === 0) {
    fitting = partsOfJoinedType(maps, values);
  }

  return fitting.filter((map) => map.keys.has(value));
}

/** One map, or several when nothing tells them apart. */
function chooseMaps(candidates, values, isPreferred) {
  if (candidates.length <= 1) {
    return candidates;
  }

  const exact = candidates.filter((map) => isSameSet(map, values));

  if (exact.length === 1) {
    return exact;
  }

  const narrowed = exact.length > 1 ? exact : candidates;
  const preferred = narrowed.filter(isPreferred);

  return preferred.length === 1 ? preferred : narrowed;
}

function localMapEntries(init) {
  if (init === null || !isAsConst(init) || init.expression.type !== 'ObjectExpression') {
    return null;
  }

  const entries = {};

  for (const property of init.expression.properties) {
    const value = property.value && stringValue(property.value);

    if (typeof value !== 'string' || property.computed) {
      return null;
    }

    entries[property.key.name ?? property.key.value] = value;
  }

  return entries;
}

/** The `const NAME = { … } as const` maps of strings at the top of the file. */
function localMapsOf(program) {
  const declarators = program.body
    .map((statement) => statement.declaration ?? statement)
    .filter((statement) => statement.type === 'VariableDeclaration' && statement.kind === 'const')
    .flatMap((statement) => statement.declarations);

  return declarators.flatMap((declarator) => {
    const entries = localMapEntries(declarator.init);

    if (entries === null || !MAP_NAME.test(declarator.id.name)) {
      return [];
    }

    return [{ ...buildMap({ name: declarator.id.name, file: null, entries }), node: declarator }];
  });
}

function projectPath(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

/** Whether the layer rules let the file import the map. */
function isTaken(layers, file, mapFile) {
  return layers
    .filter((layer) => new RegExp(layer.from).test(file))
    .every((layer) => layer.to.some((pattern) => new RegExp(pattern).test(mapFile)));
}

/* ---------------------------------------------------------------- places of plain strings */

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
function isCalledPlace(node, place) {
  return isFirstArgumentOf(node, place.firstArgumentOf ?? []);
}

/** The other places count only where the compiler takes any string. */
function isOpenPlace(node, place) {
  if (isValueOfProperty(node, place.valueOfProperty ?? [])) {
    return true;
  }

  if (isComparedWithVariable(node, place.comparedWithVariable ?? [])) {
    return true;
  }

  return isComparedWithProperty(node, place.comparedWithProperty ?? []);
}

/* ---------------------------------------------------------------- the fix */

function importPath(fromFile, toFile) {
  const relative = path
    .relative(path.dirname(fromFile), toFile)
    .split(path.sep)
    .join('/')
    .replace(/\.ts$/, '');

  return relative.startsWith('.') ? relative : `./${relative}`;
}

function importDeclarations(program) {
  return program.body.filter((statement) => statement.type === 'ImportDeclaration');
}

function findImport(program, name) {
  for (const declaration of importDeclarations(program)) {
    const specifier = declaration.specifiers.find((one) => one.local.name === name);

    if (specifier !== undefined) {
      return { declaration, specifier };
    }
  }

  return null;
}

/** What the imports of the file lack for the names that the fixes of this pass write. */
function missingImports(program, needed) {
  return needed.filter((one) => {
    const found = findImport(program, one.name);

    if (found === null) {
      return true;
    }

    return !one.isTypeOnly && isTypeImport(found);
  });
}

function isTypeImport({ declaration, specifier }) {
  return declaration.importKind === 'type' || specifier.importKind === 'type';
}

function importLine(filename, { name, file, isTypeOnly }) {
  const keyword = isTypeOnly ? 'import type' : 'import';

  return `${keyword} { ${name} } from '${importPath(filename, file)}';`;
}

function isFromCommon(filename, declaration) {
  const source = declaration.source.value;

  if (!source.startsWith('.')) {
    return false;
  }

  return path.resolve(path.dirname(filename), source).split(path.sep).includes('common');
}

function isFromPackage(declaration) {
  return !declaration.source.value.startsWith('.');
}

/**
 * New imports stand with those from common/; without one, after the imports of packages; without these too,
 * before the first import.
 */
function insertImports(fixer, { sourceCode, filename }, text) {
  const imports = importDeclarations(sourceCode.ast);

  if (imports.length === 0) {
    return fixer.insertTextBeforeRange([0, 0], `${text}\n\n`);
  }

  const above =
    imports.findLast((one) => isFromCommon(filename, one)) ?? imports.findLast(isFromPackage);

  if (above === undefined) {
    return fixer.insertTextBefore(imports[0], `${text}\n`);
  }

  return fixer.insertTextAfter(above, `\n${text}`);
}

function importFixes(fixer, context, missing) {
  const { sourceCode, filename } = context;
  const program = sourceCode.ast;
  const fixes = [];
  const lines = [];

  for (const one of missing) {
    const found = findImport(program, one.name);

    if (found === null) {
      lines.push(importLine(filename, one));
      continue;
    }

    // the name is imported as a type and is now read as a value
    const text = sourceCode.getText(found.declaration).replace(/\btype\s+/, '');

    fixes.push(fixer.replaceText(found.declaration, text));
  }

  if (lines.length === 0) {
    return fixes;
  }

  return [...fixes, insertImports(fixer, context, lines.join('\n'))];
}

function reference(map, value) {
  return `${map.name}.${map.keys.get(value)}`;
}

/** What is written instead of the literal and which names it takes. */
function literalReplacement(node, value, map) {
  const isType = node.parent.type === 'TSLiteralType';
  const written = reference(map, value);
  const needs = map.file === null ? [] : [{ name: map.name, file: map.file, isTypeOnly: isType }];

  // `'a' as const` is written `MAP.a` alone: the constant has the type of the literal already
  const replaced = isType || isAsConst(node.parent) ? node.parent : node;

  return {
    node: replaced,
    text: isType ? `typeof ${written}` : written,
    value,
    map,
    needs,
    count: 1,
  };
}

/** `'a' | 'b'` that is the whole of a map is written as `ValueOf<typeof MAP>`. */
function wholeMapUnion(sourceCode, union, maps, valueOfFile, isPreferred) {
  const isEmptyMember = (member) => ['TSNullKeyword', 'TSUndefinedKeyword'].includes(member.type);
  const literals = union.types.filter((member) => !isEmptyMember(member));
  const values = literals.map((member) => member.literal && stringValue(member.literal));

  if (values.length < 2 || values.some((value) => typeof value !== 'string')) {
    return null;
  }

  if (sourceCode.getCommentsInside(union).length > 0) {
    return null;
  }

  const set = new Set(values);
  const whole = maps.filter((map) => isSameSet(map, set));
  const [map, ...others] = chooseMaps(whole, set, isPreferred);

  if (map === undefined || others.length > 0) {
    return null;
  }

  const rest = union.types.filter(isEmptyMember).map((member) => sourceCode.getText(member));
  const needs = [{ name: 'ValueOf', file: valueOfFile, isTypeOnly: true }];

  if (map.file !== null) {
    needs.push({ name: map.name, file: map.file, isTypeOnly: true });
  }

  return {
    node: union,
    text: [`ValueOf<typeof ${map.name}>`, ...rest].join(' | '),
    value: values.join("' | '"),
    map,
    needs,
    count: values.length,
  };
}

/** Each name once; a value import covers the type ones. */
function mergeNeeds(found) {
  const byName = new Map();

  for (const need of found.flatMap((one) => one.needs)) {
    const known = byName.get(need.name);
    const isTypeOnly = need.isTypeOnly && (known?.isTypeOnly ?? true);

    byName.set(need.name, { ...need, isTypeOnly });
  }

  return [...byName.values()];
}

/* ---------------------------------------------------------------- the rule */

function typeServices(context) {
  const services = context.sourceCode.parserServices;

  if (!services?.program) {
    throw new Error(
      'no-literal-of-constant needs type information: set parserOptions.projectService',
    );
  }

  return { services, checker: services.program.getTypeChecker() };
}

/** What the rule knows about the linted file. */
function fileState(context) {
  const { sourceCode, filename } = context;
  const { maps, places = [], layers = [], prefer = {}, byHand = [], valueOf } = context.options[0];
  const relative = projectPath(context.cwd, filename);
  const local = localMapsOf(sourceCode.ast);
  const taken = maps.filter((map) => isTaken(layers, relative, projectPath(context.cwd, map.file)));

  return {
    sourceCode,
    places,
    valueOf,
    types: typeServices(context),
    local,
    visible: [...local, ...taken.map(buildMap)],
    named: byHand.filter((one) => one.file === relative),
    isPreferred: (map) => prefer[map.name]?.includes(relative) === true,
    found: [],
    unclear: [],
    unions: new Set(),
  };
}

function isInLocalMap({ local }, node) {
  return local.some(
    ({ node: map }) => node.range[0] >= map.range[0] && node.range[1] <= map.range[1],
  );
}

function valuesByType(state, node) {
  const { types, sourceCode, visible } = state;

  if (node.parent.type !== 'TSLiteralType') {
    return wholeListValues(types, node, expectedValues(types, node), visible);
  }

  return (
    declaredDiscriminantValues(types, sourceCode.ast, node.parent) ??
    unionValues(types, node.parent)
  );
}

function mapsByType({ visible, isPreferred }, node, values) {
  const value = stringValue(node);

  if (values === null || !values.has(value) || isFixedSegment(node, values)) {
    return [];
  }

  return chooseMaps(candidateMaps(visible, values, value), values, isPreferred);
}

function mapsByHand({ sourceCode, named, visible }, node) {
  const value = stringValue(node);
  const line = sourceCode.lines[node.loc.start.line - 1];
  const names = named
    .filter((one) => one.values.includes(value) && line.includes(one.line))
    .map((one) => one.map);

  return visible.filter((map) => names.includes(map.name) && map.keys.has(value));
}

function mapsByPlace({ places, visible }, node, values) {
  const value = stringValue(node);
  const isHere = (place) =>
    isCalledPlace(node, place) || (values === null && isOpenPlace(node, place));
  const names = places.filter(isHere).map((place) => place.map);

  return visible.filter((map) => names.includes(map.name) && map.keys.has(value));
}

/** By hand first, then by the type of the place, then by the place itself. */
function mapsOf(state, node) {
  const values = valuesByType(state, node);
  const byHand = mapsByHand(state, node);

  if (byHand.length > 0) {
    return byHand;
  }

  const byType = mapsByType(state, node, values);

  return byType.length > 0 ? byType : mapsByPlace(state, node, values);
}

function isLeftAlone(state, node) {
  if (stringValue(node) === null || isInLocalMap(state, node) || isNeverTouched(node)) {
    return true;
  }

  return state.unions.has(node.parent.parent);
}

function checkLiteral(state, node) {
  if (isLeftAlone(state, node)) {
    return;
  }

  const value = stringValue(node);
  const chosen = mapsOf(state, node);

  if (chosen.length === 1) {
    state.found.push(literalReplacement(node, value, chosen[0]));

    return;
  }

  if (chosen.length > 1) {
    state.unclear.push({ node, value, maps: chosen });
  }
}

function checkUnion(state, node) {
  const { sourceCode, visible, valueOf, isPreferred } = state;

  if (namesFieldsInType(node)) {
    return;
  }

  const replacement = wholeMapUnion(sourceCode, node, visible, valueOf, isPreferred);

  if (replacement === null || valueOf === undefined) {
    return;
  }

  state.unions.add(node);
  state.found.push(replacement);
}

function reportUnclear(context, { node, value, maps: candidates }) {
  const names = candidates.map((map) => reference(map, value)).join(', ');

  context.report({ node, messageId: 'severalMaps', data: { value, candidates: names } });
}

function reportFound(context, { found }) {
  const { sourceCode, filename } = context;
  const missing = missingImports(sourceCode.ast, mergeNeeds(found));

  for (const one of found) {
    const writes = missing.some((need) => one.needs.some((own) => own.name === need.name));

    context.report({
      node: one.node,
      messageId: 'useConstant',
      data: { reference: one.text, value: one.value, map: one.map.name, count: one.count },
      fix: (fixer) => {
        const own = fixer.replaceText(one.node, one.text);

        if (!writes) {
          return own;
        }

        // every import of the file comes with one fix: the others follow in the next pass
        return [own, ...importFixes(fixer, { sourceCode, filename }, missing)];
      },
    });
  }
}

function createRule(context) {
  const state = fileState(context);

  return {
    Literal: (node) => checkLiteral(state, node),
    TemplateLiteral: (node) => checkLiteral(state, node),
    TSUnionType: (node) => checkUnion(state, node),
    'Program:exit': () => {
      reportFound(context, state);
      state.unclear.forEach((one) => reportUnclear(context, one));
    },
  };
}

export default {
  meta: {
    type: 'problem',
    fixable: 'code',
    schema: SCHEMA,
    messages: {
      useConstant: "Write {{reference}} instead of '{{value}}'.",
      severalMaps:
        "'{{value}}' is a value of several maps ({{candidates}}): take it from the one that fits.",
    },
  },
  create: createRule,
};

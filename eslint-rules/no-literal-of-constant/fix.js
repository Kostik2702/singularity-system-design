import path from 'node:path';
import { stringValue } from './literal-place.js';
import { chooseMaps, isSameSet, projectPath } from './maps.js';
import { isAsConst } from './syntax.js';

const SOURCE_FOLDER = 'src/';
const ROOT_ALIAS = '@/';

/** From another folder of src/ the path starts at the root, as `@/…`. */
function importPath(fromFile, toFile, cwd) {
  const relative = path
    .relative(path.dirname(fromFile), toFile)
    .split(path.sep)
    .join('/')
    .replace(/\.ts$/, '');

  if (!relative.startsWith('..')) {
    return `./${relative}`;
  }

  const inProject = projectPath(cwd, toFile).replace(/\.ts$/, '');

  if (!inProject.startsWith(SOURCE_FOLDER)) {
    return relative;
  }

  return `${ROOT_ALIAS}${inProject.slice(SOURCE_FOLDER.length)}`;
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
export function missingImports(program, needed) {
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

function importLine({ filename, cwd }, { name, file, isTypeOnly }) {
  const keyword = isTypeOnly ? 'import type' : 'import';

  return `${keyword} { ${name} } from '${importPath(filename, file, cwd)}';`;
}

function isFromCommon(filename, declaration) {
  const source = declaration.source.value;

  if (isFromRoot(source)) {
    return source.split('/').includes('common');
  }

  if (!source.startsWith('.')) {
    return false;
  }

  return path.resolve(path.dirname(filename), source).split(path.sep).includes('common');
}

function isFromRoot(source) {
  return source.startsWith(ROOT_ALIAS);
}

function isFromPackage(declaration) {
  const source = declaration.source.value;

  return !source.startsWith('.') && !isFromRoot(source);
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

export function importFixes(fixer, context, missing) {
  const { sourceCode } = context;
  const program = sourceCode.ast;
  const fixes = [];
  const lines = [];

  for (const one of missing) {
    const found = findImport(program, one.name);

    if (found === null) {
      lines.push(importLine(context, one));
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

export function reference(map, value) {
  return `${map.name}.${map.keys.get(value)}`;
}

/** What is written instead of the literal and which names it takes. */
export function literalReplacement(node, value, map) {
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
export function wholeMapUnion({ sourceCode, visible, valueOf, isPreferred }, union) {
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
  const whole = visible.filter((map) => isSameSet(map, set));
  const [map, ...others] = chooseMaps(whole, set, isPreferred);

  if (map === undefined || others.length > 0) {
    return null;
  }

  const rest = union.types.filter(isEmptyMember).map((member) => sourceCode.getText(member));
  const needs = [{ name: 'ValueOf', file: valueOf, isTypeOnly: true }];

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
export function mergeNeeds(found) {
  const byName = new Map();

  for (const need of found.flatMap((one) => one.needs)) {
    const known = byName.get(need.name);
    const isTypeOnly = need.isTypeOnly && (known?.isTypeOnly ?? true);

    byName.set(need.name, { ...need, isTypeOnly });
  }

  return [...byName.values()];
}

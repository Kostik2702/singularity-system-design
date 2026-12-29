// Puts the value in place of `NAME.key` for the maps of src/common/constants when the app is built, so that
// naming a string costs no bytes of the page (SSD-1006). Code that needs a map as a whole keeps the map.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePath, parseSync, type ESTree, type Plugin } from 'vite';
import { childrenOf, localNames, patternNames } from './inline-constants-scope.ts';

export type ConstantMap = Map<string, string | number>;

/** File path → export name → the entries of that map. */
export type ConstantFiles = Map<string, Map<string, ConstantMap>>;

/** Where an import leads: the path of the file, if there is one. */
export type ResolveImport = (source: string) => Promise<string | undefined>;

interface ImportedMap {
  name: string;
  entries: ConstantMap;
}

/** The constant maps that are visible at a place of a module, by the local name of each. */
type Visible = Map<string, ImportedMap>;

interface Replacement {
  start: number;
  end: number;
  text: string;
}

export function inlineConstantsPlugin(dir: string): Plugin {
  let files: ConstantFiles = new Map();

  return {
    name: 'inline-constants',
    apply: 'build',
    buildStart() {
      files = readConstantFiles(dir);
    },
    transform: {
      filter: { id: /\.tsx?$/, code: 'constants' },
      async handler(code, id) {
        const resolveImport = async (source: string) => (await this.resolve(source, id))?.id;

        return inlineConstants(code, id, files, resolveImport);
      },
    },
  };
}

export function readConstantFiles(dir: string): ConstantFiles {
  const paths = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => normalizePath(join(dir, name)));

  return new Map(paths.map((path) => [path, readMaps(path, readFileSync(path, 'utf8'))]));
}

/** The module with the values written in place, or null when there is nothing to write. */
export async function inlineConstants(
  code: string,
  id: string,
  files: ConstantFiles,
  resolveImport: ResolveImport,
) {
  const { program } = parseSync(id, code);
  const imported = await importedMaps(program, files, resolveImport);

  if (imported.size === 0) {
    return null;
  }

  const replacements = findReplacements(program, imported);

  if (replacements.length === 0) {
    return null;
  }

  return writeReplacements(code, replacements);
}

/** The maps that one file of constants exports, by their names. */
export function readMaps(path: string, code: string): Map<string, ConstantMap> {
  const { program } = parseSync(path, code);
  const declarators = program.body.flatMap(exportedDeclarators);

  return new Map(
    declarators.flatMap(({ id, init }) =>
      patternNames(id).map((name) => [name, readMap(init, `${name} in ${path}`)]),
    ),
  );
}

function exportedDeclarators(statement: ESTree.Program['body'][number]) {
  if (statement.type !== 'ExportNamedDeclaration') {
    return [];
  }

  if (statement.declaration?.type !== 'VariableDeclaration') {
    return [];
  }

  return statement.declaration.declarations;
}

function readMap(init: ESTree.Expression | null, where: string): ConstantMap {
  const object = withoutTypeAssertions(init);

  if (object?.type !== 'ObjectExpression') {
    throw new Error(`${where}: a constant is written as \`{ key: value } as const\`.`);
  }

  return new Map(object.properties.map((property) => readEntry(property, where)));
}

function withoutTypeAssertions(node: ESTree.Expression | null) {
  let inner = node;

  while (inner?.type === 'TSAsExpression' || inner?.type === 'TSSatisfiesExpression') {
    inner = inner.expression;
  }

  return inner;
}

function readEntry(property: ESTree.ObjectPropertyKind, where: string): [string, string | number] {
  if (property.type === 'Property') {
    const key = writtenKey(property.key, property.computed);
    const value = literalValue(property.value);

    if (key !== undefined && value !== undefined) {
      return [key, value];
    }
  }

  throw new Error(`${where}: every entry is written as \`key: 'string'\` or \`key: number\`.`);
}

function literalValue(node: ESTree.Node): string | number | undefined {
  if (node.type === 'UnaryExpression' && node.operator === '-') {
    const positive = literalValue(node.argument);

    return typeof positive === 'number' ? -positive : undefined;
  }

  if (node.type !== 'Literal') {
    return undefined;
  }

  if (typeof node.value !== 'string' && typeof node.value !== 'number') {
    return undefined;
  }

  return node.value;
}

/** The word that a node spells: the text of a literal or the name of an identifier. */
function spelledName(node: ESTree.Node): string | undefined {
  if (node.type === 'Literal') {
    return String(node.value);
  }

  if (node.type === 'Identifier') {
    return node.name;
  }

  return undefined;
}

/** The key as the code spells it out; undefined when it is computed at run time, as in `NAME[key]`. */
function writtenKey(node: ESTree.Node, computed: boolean): string | undefined {
  return computed && node.type === 'Identifier' ? undefined : spelledName(node);
}

async function importedMaps(
  program: ESTree.Program,
  files: ConstantFiles,
  resolveImport: ResolveImport,
): Promise<Visible> {
  const imported: Visible = new Map();

  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') {
      continue;
    }

    const path = await resolveImport(statement.source.value);
    const maps = path === undefined ? undefined : files.get(path);

    if (maps) {
      addSpecifiers(imported, statement, maps);
    }
  }

  return imported;
}

function addSpecifiers(
  imported: Visible,
  statement: ESTree.ImportDeclaration,
  maps: Map<string, ConstantMap>,
) {
  for (const specifier of statement.specifiers) {
    if (specifier.type !== 'ImportSpecifier') {
      continue;
    }

    const name = spelledName(specifier.imported) ?? '';
    const entries = maps.get(name);

    if (entries) {
      imported.set(specifier.local.name, { name, entries });
    }
  }
}

function findReplacements(node: ESTree.Node, outer: Visible): Replacement[] {
  const visible = withoutHidden(outer, localNames(node));

  const replacement = replacementOf(node, visible);

  if (replacement) {
    return [replacement];
  }

  return childrenOf(node).flatMap((child) => findReplacements(child, visible));
}

function replacementOf(node: ESTree.Node, visible: Visible): Replacement | null {
  if (node.type !== 'MemberExpression' || node.object.type !== 'Identifier') {
    return null;
  }

  const map = visible.get(node.object.name);
  const key = writtenKey(node.property, node.computed);

  if (!map || key === undefined) {
    return null;
  }

  const value = map.entries.get(key);

  if (value === undefined) {
    throw new Error(`Unknown key '${key}' of the constant ${map.name}.`);
  }

  return { start: node.start, end: node.end, text: asCode(value) };
}

/** A number is wrapped, so that neither `-1 ** 2` nor `1.toString()` can come out of it. */
function asCode(value: string | number): string {
  if (typeof value === 'number') {
    return `(${value})`;
  }

  return JSON.stringify(value);
}

function withoutHidden(visible: Visible, hidden: string[]): Visible {
  if (!hidden.some((name) => visible.has(name))) {
    return visible;
  }

  return new Map([...visible].filter(([name]) => !hidden.includes(name)));
}

/** `map: null`: the build writes no source maps, and no replacement changes the number of lines. */
function writeReplacements(code: string, replacements: Replacement[]) {
  const inOrder = [...replacements].sort((a, b) => a.start - b.start);

  let written = '';
  let copied = 0;

  for (const { start, end, text } of inOrder) {
    written += code.slice(copied, start) + text;
    copied = end;
  }

  return { code: written + code.slice(copied), map: null };
}

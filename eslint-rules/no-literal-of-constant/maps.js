import path from 'node:path';
import { stringValue } from './literal-place.js';
import { isAsConst } from './syntax.js';

const MAP_NAME = /^[A-Z][A-Z0-9_]*$/;

export function buildMap({ name, file, entries }) {
  // A number is left to @typescript-eslint/no-magic-numbers
  const strings = Object.entries(entries).filter(([, value]) => typeof value === 'string');
  const keys = new Map(strings.map(([key, value]) => [value, key]));

  return { name, file, keys };
}

function holdsAll(map, values) {
  return [...values].every((value) => map.keys.has(value));
}

export function isSameSet(map, values) {
  return map.keys.size === values.size && holdsAll(map, values);
}

/** An expected type that joins several maps, like the kinds of all commands. */
function partsOfJoinedType(maps, values) {
  const parts = maps.filter((map) => [...map.keys.keys()].every((value) => values.has(value)));
  const covered = new Set(parts.flatMap((map) => [...map.keys.keys()]));
  const isWhole = [...values].every((value) => covered.has(value));

  return isWhole ? parts : [];
}

export function candidateMaps(maps, values, value) {
  let fitting = maps.filter((map) => holdsAll(map, values));

  if (fitting.length === 0) {
    fitting = partsOfJoinedType(maps, values);
  }

  return fitting.filter((map) => map.keys.has(value));
}

/** One map, or several when nothing tells them apart. */
export function chooseMaps(candidates, values, isPreferred) {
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
export function localMapsOf(program) {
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

export function projectPath(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

/** Whether the layer rules let the file import the map. */
export function isTaken(layers, file, mapFile) {
  return layers
    .filter((layer) => new RegExp(layer.from).test(file))
    .every((layer) => layer.to.some((pattern) => new RegExp(pattern).test(mapFile)));
}

/**
 * A string that a map of constants holds is not written again (SSD-995, SSD-1007): it is taken from the
 * map. Which map a string belongs to is decided by the type expected at its place, so the same word in an
 * unrelated list of values, a name of a field or a text stays as it is. The maps are those of the options
 * (the files of src/common/constants) and the `const NAME = { … } as const` maps of the linted file.
 *
 * Needs type information: `languageOptions.parserOptions.projectService`.
 */
import { wholeListValues, expectedValues } from './no-literal-of-constant/expected-values.js';
import {
  literalReplacement,
  mergeNeeds,
  missingImports,
  importFixes,
  reference,
  wholeMapUnion,
} from './no-literal-of-constant/fix.js';
import {
  isFixedSegment,
  isNeverTouched,
  namesFieldsInType,
  stringValue,
} from './no-literal-of-constant/literal-place.js';
import {
  buildMap,
  candidateMaps,
  chooseMaps,
  isTaken,
  localMapsOf,
  projectPath,
} from './no-literal-of-constant/maps.js';
import { isCalledPlace, isOpenPlace } from './no-literal-of-constant/places.js';
import { SCHEMA } from './no-literal-of-constant/schema.js';
import { declaredDiscriminantValues, unionValues } from './no-literal-of-constant/union-values.js';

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
  const { types, sourceCode } = state;

  if (node.parent.type !== 'TSLiteralType') {
    return wholeListValues(state, node, expectedValues(types, node));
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
  if (namesFieldsInType(node)) {
    return;
  }

  const replacement = wholeMapUnion(state, node);

  if (replacement === null || state.valueOf === undefined) {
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
  const { sourceCode, filename, cwd } = context;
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
        return [own, ...importFixes(fixer, { sourceCode, filename, cwd }, missing)];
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

/** Where imports lead and in what order they stand: libraries, then the root (`@/`), then the own folder. */

/** A path into a parent folder; the published schemas in schema/ lie outside src and have no `@/` path. */
export const PARENT_PATH = '^\\.\\.(?!(/\\.\\.)*/schema/[^/]+\\.json)(/|$)';

const PARENT = new RegExp(PARENT_PATH);
const FROM_ROOT = /^@(tests)?\//;
const VI_CALLS = ['mock', 'doMock', 'unmock', 'doUnmock', 'importActual', 'importMock'];

function groupOf(declaration) {
  const source = declaration.source.value;

  if (source.startsWith('.')) {
    return 2;
  }

  return FROM_ROOT.test(source) ? 1 : 0;
}

/** An import for its side effect is a wall: moving another one across it would change what runs first. */
function runsOfImports(statements) {
  const runs = [[]];

  for (const statement of statements) {
    if (statement.type === 'ImportDeclaration' && statement.specifiers.length > 0) {
      runs.at(-1).push(statement);
    } else {
      runs.push([]);
    }
  }

  return runs;
}

function firstOutOfPlace(run) {
  let highest = 0;

  return run.find((declaration) => {
    const group = groupOf(declaration);
    const isOutOfPlace = group < highest;

    highest = Math.max(highest, group);

    return isOutOfPlace;
  });
}

const importGroups = {
  meta: {
    type: 'layout',
    schema: [],
    messages: { order: 'Imports go in groups: libraries, then `@/`, then `./`.' },
  },
  create(context) {
    return {
      Program(program) {
        for (const run of runsOfImports(program.body)) {
          const node = firstOutOfPlace(run);

          if (node !== undefined) {
            context.report({ node, messageId: 'order' });
          }
        }
      },
    };
  },
};

function isViCall({ callee }) {
  return callee.object?.name === 'vi' && VI_CALLS.includes(callee.property.name);
}

/** `no-restricted-imports` reads declarations only: these are the other places that name a module. */
const noParentModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { parent: 'Start the path at the root (`@/…`), not at a parent folder.' },
  },
  create(context) {
    function check(source) {
      if (typeof source?.value === 'string' && PARENT.test(source.value)) {
        context.report({ node: source, messageId: 'parent' });
      }
    }

    return {
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source),
      CallExpression(node) {
        if (isViCall(node)) {
          check(node.arguments[0]);
        }
      },
    };
  },
};

export default { 'import-groups': importGroups, 'no-parent-module': noParentModule };

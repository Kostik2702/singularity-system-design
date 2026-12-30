/**
 * A function, a class, an interface, an enum and a type of several lines at the top of a module stand apart
 * from their neighbours, exported or not: the built-in rule reads `export function` as an `export`.
 */
import { requireBlankLine } from './blank-lines.js';

const FUNCTIONS = new Set(['FunctionDeclaration', 'TSDeclareFunction']);

const LARGE = new Set([
  ...FUNCTIONS,
  'ClassDeclaration',
  'TSInterfaceDeclaration',
  'TSEnumDeclaration',
]);

/** What a statement declares, with or without `export` in front of it. */
function declarationOf(statement) {
  return statement.type.startsWith('Export') ? (statement.declaration ?? statement) : statement;
}

function isLarge(statement) {
  const { type } = declarationOf(statement);

  if (type === 'TSTypeAliasDeclaration') {
    return statement.loc.start.line !== statement.loc.end.line;
  }

  return LARGE.has(type);
}

/** A signature of an overload stays with the next one and with the function itself. */
function isOverloadOf(previous, next) {
  const signature = declarationOf(previous);
  const following = declarationOf(next);

  return (
    signature.type === 'TSDeclareFunction' &&
    FUNCTIONS.has(following.type) &&
    signature.id?.name === following.id?.name
  );
}

function checkList(context, statements) {
  for (let i = 1; i < statements.length; i += 1) {
    const previous = statements[i - 1];
    const next = statements[i];
    // One report for a pair, also when both of its statements are large
    const large = [next, previous].find(isLarge);

    if (large !== undefined && previous.directive === undefined && !isOverloadOf(previous, next)) {
      requireBlankLine(context, { previous, next, node: large });
    }
  }
}

export default {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: [],
    messages: { glued: 'Leave a blank line around a declaration of a module' },
  },
  create(context) {
    return {
      'Program, TSModuleBlock'(node) {
        checkList(context, node.body);
      },
    };
  },
};

/** What the rules of blank lines between statements share: where one ends and how two are set apart. */

/** The end of the line of a statement: a comment that stands there stays with it. */
function lineEndOf(sourceCode, statement) {
  let last = sourceCode.getLastToken(statement);

  for (const comment of sourceCode.getCommentsAfter(last)) {
    if (comment.loc.start.line !== last.loc.end.line) {
      break;
    }

    last = comment;
  }

  return last;
}

/** Whether an empty line stands anywhere between a token and the statement, comments included. */
function hasBlankLine(sourceCode, last, next) {
  let current = last;

  for (const following of [...sourceCode.getCommentsBefore(next), next]) {
    if (following.range[0] < current.range[1]) {
      continue;
    }

    if (following.loc.start.line - current.loc.end.line > 1) {
      return true;
    }

    current = following;
  }

  return false;
}

/**
 * Reports two neighbouring statements with no empty line between them. A comment above a statement
 * belongs to it, so the fix puts the line above the comment.
 */
export function requireBlankLine(context, { previous, next, node }) {
  const { sourceCode } = context;
  const last = lineEndOf(sourceCode, previous);

  if (hasBlankLine(sourceCode, last, next)) {
    return;
  }

  const following = sourceCode.getTokenAfter(last, { includeComments: true });
  const isSameLine = following.loc.start.line === last.loc.end.line;

  context.report({
    node,
    messageId: 'glued',
    fix: (fixer) => fixer.insertTextAfter(last, isSameLine ? '\n\n' : '\n'),
  });
}

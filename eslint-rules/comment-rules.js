/**
 * A comment gives a reason: in English, without numbers of tasks and requirements, up to three lines.
 * Consecutive `//` lines are one comment; the lines that hold only `/**` or the closing mark do not count.
 */
const MAX_LINES = 3;

// identifiers of the tickets and documents of this project; a date or a version is not a section number
const REFERENCE = new RegExp(
  [
    String.raw`\b(?:SSD|FR|NFR|AC|UX|US|CT|G|S)-\d`,
    String.raw`(?<![а-яёА-ЯЁ])[А-ЯЁ]{1,3}-\d`,
    String.raw`\bQ\d+\b`,
    String.raw`§\s*\d`,
    String.raw`\((?:[^()]*[\s,;])?(?<!WCAG )[1-9]\d?\.\d{1,2}\.\d{1,2}(?!\d)[^()]*\)`,
  ].join('|'),
  'u',
);

const RUSSIAN = /[а-яё]/iu;

/** A line for a tool, not for a reader: `/// <reference>`, the environment of a test, a switch. */
const DIRECTIVE =
  /^(?:\/\s*<|\s*\*?\s*(?:@vitest-environment|eslint-|@ts-|@vite-ignore|prettier-ignore))/u;

function isDirective(comment) {
  return !comment.value.includes('\n') && DIRECTIVE.test(comment.value);
}

function isAlone(sourceCode, comment) {
  const { line, column } = comment.loc.start;

  return sourceCode.lines[line - 1].slice(0, column).trim() === '';
}

function isContinuation(sourceCode, previous, comment) {
  if (previous.type !== 'Line' || comment.type !== 'Line') {
    return false;
  }

  if (isDirective(previous) || isDirective(comment)) {
    return false;
  }

  const isNextLine = comment.loc.start.line === previous.loc.end.line + 1;

  return isNextLine && isAlone(sourceCode, previous) && isAlone(sourceCode, comment);
}

function commentGroups(sourceCode) {
  const groups = [];

  for (const comment of sourceCode.getAllComments()) {
    if (comment.type === 'Shebang') {
      continue;
    }

    const group = groups.at(-1);

    if (group && isContinuation(sourceCode, group.at(-1), comment)) {
      group.push(comment);
    } else {
      groups.push([comment]);
    }
  }

  return groups;
}

function textOf(group) {
  return group.map((comment) => comment.value).join('\n');
}

function countLines(group) {
  const lines = textOf(group).split('\n');
  const isMark = (line) => line.replaceAll('*', '').trim() === '';
  const isBlock = group[0].type === 'Block';
  const start = isBlock && isMark(lines[0]) ? 1 : 0;
  const end = isBlock && isMark(lines.at(-1)) ? lines.length - 1 : lines.length;

  return end - start;
}

function commentRule(message, isBroken) {
  return {
    meta: { type: 'suggestion', schema: [], messages: { found: message } },
    create(context) {
      return {
        Program() {
          for (const group of commentGroups(context.sourceCode).filter(isBroken)) {
            const loc = { start: group[0].loc.start, end: group.at(-1).loc.end };

            context.report({ loc, messageId: 'found' });
          }
        },
      };
    },
  };
}

export default {
  'no-ticket-in-comment': commentRule(
    'No task or requirement number in a comment: give the reason itself.',
    (group) => REFERENCE.test(textOf(group)),
  ),
  'no-russian-comment': commentRule('Write the comment in English.', (group) =>
    RUSSIAN.test(textOf(group)),
  ),
  'max-comment-lines': commentRule(
    `A comment has up to ${MAX_LINES} lines.`,
    (group) => countLines(group) > MAX_LINES,
  ),
};

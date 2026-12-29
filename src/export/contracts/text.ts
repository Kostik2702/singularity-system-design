// The escaping of src/export/markdown/export-markdown.ts (`SPECIAL`, `inline`) plus what multi-line texts need.
// It is a copy on purpose: the markdown module imports this one only as a type, and a cycle is forbidden.

const SPECIAL = /[\\`*_[\]<|]/g;
const LINE_BREAK = /\r\n|[\r\u2028\u2029]/g;
const TERMINAL = /[.!?…]$/;
// The shortest run of backticks that opens a fenced block in Markdown.
const MIN_FENCE_LENGTH = 3;
const HEX_RADIX = 16;

/** One line, escaped: specials and a character that would start a block at the beginning of the line. */
export function escapeLine(line: string): string {
  return line
    .replace(SPECIAL, '\\$&')
    .replace(/^[#>+\-=~]/, '\\$&')
    .replace(/^(\d+)([.)])/, '$1\\$2');
}

/**
 * The text on one line: a whitespace run with a line break in it becomes one space, the ends are trimmed. Whole
 * runs are matched: a pattern with the break between two `\s*` rescans a run from each of its characters.
 */
function flatten(text: string): string {
  return text.replace(/\s+/g, (run) => (/[\r\n\u2028\u2029]/.test(run) ? ' ' : run)).trim();
}

/** One line of Markdown-safe text: line breaks become spaces, specials are escaped. */
export function inline(text: string): string {
  return escapeLine(flatten(text));
}

/** `text` closed with a period unless it already ends with terminal punctuation. */
export function sentence(text: string): string {
  return TERMINAL.test(text) ? text : `${text}.`;
}

/** Text of a table cell: `|` escaped, line breaks as `<br>` (a cell cannot hold a line break). */
export function cell(text: string): string {
  return text
    .replace(LINE_BREAK, '\n')
    .trim()
    .split('\n')
    .map((line) => line.trim().replace(SPECIAL, '\\$&'))
    .join('<br>');
}

/** Paragraphs of a text, one block each; a line break inside a paragraph stays (a backslash at the line end). */
export function paragraphs(text: string): string[][] {
  const blocks: string[][] = [];

  for (const paragraph of text.replace(LINE_BREAK, '\n').split(/\n[ \t]*\n(?:[ \t]*\n)*/)) {
    const lines = paragraph
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .map(escapeLine);

    if (lines.length === 0) {
      continue;
    }

    blocks.push(lines.map((line, i) => (i < lines.length - 1 ? `${line}\\` : line)));
  }

  return blocks;
}

/** A loop, not `Math.max(...runs)`: a long list of arguments overflows the stack. */
function longestRun(text: string): number {
  let longest = 0;

  for (const run of text.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }

  return longest;
}

/** Inline code; empty for a blank text. The fence is longer than any run of backticks inside. */
export function codeSpan(text: string): string {
  const flat = flatten(text);

  if (flat === '') {
    return '';
  }

  const fence = '`'.repeat(longestRun(flat) + 1);
  const pad = flat.startsWith('`') || flat.endsWith('`') ? ' ' : '';

  return `${fence}${pad}${flat}${pad}${fence}`;
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
}

/** A fenced block of an example (FR-104): labelled `json` when it parses as JSON, a longer fence than any backtick run. */
export function codeBlock(example: string): string[] | null {
  const body = example
    .replace(LINE_BREAK, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();

  if (body === '') {
    return null;
  }

  const fence = '`'.repeat(Math.max(MIN_FENCE_LENGTH, longestRun(body) + 1));

  return [`${fence}${isJson(body) ? 'json' : ''}`, body, fence];
}

/** The code point of the character in hex. */
function codePointHex(character: string): string {
  const code = character.codePointAt(0);

  if (code === undefined) {
    throw new Error('Contracts export: an empty match in an id');
  }

  return code.toString(HEX_RADIX);
}

function anchorPart(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/gu, (character) => `.${codePointHex(character)}.`);
}

/**
 * Anchor of a queue message group: the queue and the contract id of the group's first copy, so it does not shift
 * when other groups of the queue merge, split or appear. Characters outside the safe set are written as
 * `.<hex>`: one id for the attribute and the link, always the same bytes.
 */
export function anchorId(queueId: string, contractId: string): string {
  return `msg-${anchorPart(queueId)}-${anchorPart(contractId)}`;
}

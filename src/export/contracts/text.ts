// The escaping of src/export/markdown/export-markdown.ts (`SPECIAL`, `inline`) plus what multi-line texts need.
// It is a copy on purpose: the markdown module imports this one only as a type, and a cycle is forbidden.

const SPECIAL = /[\\`*_[\]<|]/g;
const LINE_BREAK = /\r\n|[\r\u2028\u2029]/g;
const TERMINAL = /[.!?…]$/;
// The shortest run of backticks that opens a fenced block in Markdown.
const MIN_FENCE_LENGTH = 3;
const HEX_RADIX = 16;

/** Specials are escaped, also a character that would start a block at the beginning of the line. */
export function escapeLine(line: string): string {
  return line
    .replace(SPECIAL, '\\$&')
    .replace(/^[#>+\-=~]/, '\\$&')
    .replace(/^(\d+)([.)])/, '$1\\$2');
}

/** Whole whitespace runs are matched: a pattern with the break between two `\s*` rescans a run from each character. */
function flatten(text: string): string {
  return text.replace(/\s+/g, (run) => (/[\r\n\u2028\u2029]/.test(run) ? ' ' : run)).trim();
}

export function inline(text: string): string {
  return escapeLine(flatten(text));
}

export function sentence(text: string): string {
  return TERMINAL.test(text) ? text : `${text}.`;
}

/** A cell cannot hold a line break, so it becomes `<br>`. */
export function cell(text: string): string {
  return text
    .replace(LINE_BREAK, '\n')
    .trim()
    .split('\n')
    .map((line) => line.trim().replace(SPECIAL, '\\$&'))
    .join('<br>');
}

/** A line break inside a paragraph stays, as a backslash at the line end. */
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

/** Empty for a blank text. The fence is longer than any run of backticks inside. */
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

/** Labelled `json` when it parses as JSON; the fence is longer than any backtick run. */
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
 * The queue and the contract id of the group's first copy, so it does not shift when other groups merge or
 * split. Unsafe characters are written as `.<hex>`: one id for the attribute and the link.
 */
export function anchorId(queueId: string, contractId: string): string {
  return `msg-${anchorPart(queueId)}-${anchorPart(contractId)}`;
}

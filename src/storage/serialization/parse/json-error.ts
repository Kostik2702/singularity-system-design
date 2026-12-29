import type { JsonScan } from '../../../common/types/storage/parse';

const BLANK_CHARS = ' \t\n\r';
const CLOSER_BY_OPENER: ReadonlyMap<string, string> = new Map([
  ['{', '}'],
  ['[', ']'],
]);
const ESCAPED_CHARS = '"\\/bfnrt';
const HEX_DIGIT = /[0-9a-fA-F]/;
/** The backslash, the `u` and four hex digits. */
const UNICODE_ESCAPE_CHARS = 6;
const LITERAL_BY_FIRST_CHAR: ReadonlyMap<string, string> = new Map([
  ['t', 'true'],
  ['f', 'false'],
  ['n', 'null'],
]);

class JsonErrorAt {
  constructor(readonly offset: number) {}
}

function failAt(at: number): never {
  throw new JsonErrorAt(at);
}

function isBlank(char: string | undefined): boolean {
  return char !== undefined && BLANK_CHARS.includes(char);
}

function isDigit(char: string | undefined): boolean {
  return char !== undefined && char >= '0' && char <= '9';
}

function skipBlanks(scan: JsonScan): void {
  while (isBlank(scan.text[scan.at])) {
    scan.at++;
  }
}

function skipChar(scan: JsonScan, char: string): void {
  if (scan.text[scan.at] !== char) {
    failAt(scan.at);
  }

  scan.at++;
}

function skipDigits(scan: JsonScan): void {
  if (!isDigit(scan.text[scan.at])) {
    failAt(scan.at);
  }

  while (isDigit(scan.text[scan.at])) {
    scan.at++;
  }
}

function skipUnicodeEscape(scan: JsonScan): void {
  for (let i = 2; i < UNICODE_ESCAPE_CHARS; i++) {
    if (!HEX_DIGIT.test(scan.text[scan.at + i] ?? '')) {
      failAt(scan.at + i);
    }
  }

  scan.at += UNICODE_ESCAPE_CHARS;
}

/** `scan.at` is on the backslash. */
function skipEscape(scan: JsonScan): void {
  const escaped = scan.text[scan.at + 1];

  if (escaped === 'u') {
    skipUnicodeEscape(scan);
  } else if (escaped !== undefined && ESCAPED_CHARS.includes(escaped)) {
    scan.at += 2;
  } else {
    failAt(scan.at + 1);
  }
}

function skipString(scan: JsonScan): void {
  scan.at++;

  for (;;) {
    const char = scan.text[scan.at];

    if (char === undefined || char < ' ') {
      failAt(scan.at);
    }

    if (char === '"') {
      scan.at++;

      return;
    }

    if (char === '\\') {
      skipEscape(scan);
    } else {
      scan.at++;
    }
  }
}

function skipFraction(scan: JsonScan): void {
  if (scan.text[scan.at] !== '.') {
    return;
  }

  scan.at++;
  skipDigits(scan);
}

function skipExponent(scan: JsonScan): void {
  if (scan.text[scan.at] !== 'e' && scan.text[scan.at] !== 'E') {
    return;
  }

  scan.at++;

  if (scan.text[scan.at] === '+' || scan.text[scan.at] === '-') {
    scan.at++;
  }

  skipDigits(scan);
}

function skipNumber(scan: JsonScan): void {
  if (scan.text[scan.at] === '-') {
    scan.at++;
  }

  if (scan.text[scan.at] === '0') {
    scan.at++;
  } else {
    skipDigits(scan);
  }

  skipFraction(scan);
  skipExponent(scan);
}

/** `true`, `false` or `null`; anything else that starts no value fails here. */
function skipLiteral(scan: JsonScan): void {
  const word = LITERAL_BY_FIRST_CHAR.get(scan.text[scan.at] ?? '');

  if (word === undefined) {
    failAt(scan.at);
  }

  for (const char of word) {
    skipChar(scan, char);
  }
}

/** The key of a member and its colon. */
function skipKey(scan: JsonScan): void {
  skipBlanks(scan);

  if (scan.text[scan.at] !== '"') {
    failAt(scan.at);
  }

  skipString(scan);
  skipBlanks(scan);
  skipChar(scan, ':');
}

function skipScalar(scan: JsonScan): void {
  const char = scan.text[scan.at];

  if (char === '"') {
    skipString(scan);
  } else if (char === '-' || isDigit(char)) {
    skipNumber(scan);
  } else {
    skipLiteral(scan);
  }
}

// one stack frame per level of nesting: how deep a broken file still gets its line number depends on it
function skipValue(scan: JsonScan): void {
  skipBlanks(scan);
  const close = CLOSER_BY_OPENER.get(scan.text[scan.at] ?? '');

  if (close === undefined) {
    skipScalar(scan);

    return;
  }

  scan.at++;
  skipBlanks(scan);

  if (scan.text[scan.at] === close) {
    scan.at++;

    return;
  }

  for (;;) {
    if (close === '}') {
      skipKey(scan);
    }

    skipValue(scan);
    skipBlanks(scan);

    if (scan.text[scan.at] !== ',') {
      break;
    }

    scan.at++;
  }

  skipChar(scan, close);
}

/**
 * Offset of the first character that breaks JSON syntax (the text length when the text ends too early), or null when
 * the text is valid. Engines word and locate JSON errors differently (V8 gives a position, WebKit often none), so the
 * line shown to the user is computed here, not read out of `Error.message`.
 */
function jsonErrorOffset(text: string): number | null {
  const scan: JsonScan = { text, at: 0 };

  try {
    skipValue(scan);
    skipBlanks(scan);

    if (scan.at < text.length) {
      failAt(scan.at);
    }

    return null;
  } catch (error) {
    if (error instanceof JsonErrorAt) {
      return error.offset;
    }

    return null;
  }
}

/** 1-based line of `offset`; lines are split by `\n`, so CRLF is one break. */
function lineAt(text: string, offset: number): number {
  let line = 1;

  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
    }
  }

  return line;
}

export { jsonErrorOffset, lineAt };

/** What makes a text of the code unfit for an English reader: Russian letters, numbers and codes. */

// Identifiers of the tickets and documents of this project; a date or a version is not a section number
export const REFERENCE = new RegExp(
  [
    String.raw`\b(?:SSD|FR|NFR|AC|UX|US|CT|G|S)-\d`,
    String.raw`(?<![а-яёА-ЯЁ])[А-ЯЁ]{1,3}-\d`,
    String.raw`\bQ\d+\b`,
    String.raw`§\s*\d`,
    // A section of two numbers, alone in brackets or after its document; from zero it is a ratio
    String.raw`\((?:[\w-]+\.md )?[1-9]\d?\.\d{1,2}\)`,
    String.raw`\.md [1-9]\d?\.\d`,
    String.raw`\((?:[^()]*[\s,;])?(?<!WCAG )[1-9]\d?\.\d{1,2}\.\d{1,2}(?!\d)[^()]*\)`,
  ].join('|'),
  'u',
);

export const RUSSIAN = /[а-яёіїєґ]/iu;

/** A label of the interface or a piece of data: it may stay in its own language. */
const QUOTED = /"[^"]*"/gu;

/** A name of the data or of the code in quotes or backticks: it is read as it is written. */
const CITED = /"[^"]*"|`[^`]*`/gu;

// Real words of the same shape as a code: encodings, hashes, the test schemas, the control characters, the engine
const WORD = String.raw`(?!(?:UTF|SHA|MD|PERF|EDGE|ES)-?\d|C[01] (?:control|character)|V8(?![\d.]))`;

// A letter or two, a number, then letters or parts: `K5.4`, `R-A1`, `S23b`; after `+` or `#` a key or a colour
export const CODE = String.raw`${WORD}(?<![\p{L}\d_+#]|PERF\d{3}-)(?:[A-Z]{1,3}|[А-ЯЁ]{1,3})(?:-[A-ZА-ЯЁ])?-?\d+[a-zа-яё]?(?:\.\d+)*(?:-[A-ZА-ЯЁ\d]+)*(?![\p{L}\d_])`;
export const CRITERION = String.raw`(?<![\p{L}])(?:кр\.|crit\.?|criterion|критерий)\s?\d+`;

// A section of a document without its sign: `table 3.2.6`; a version of the app starts with zero
const SECTION = String.raw`(?<!WCAG )(?<![\d.])[1-9]\d?\.\d{1,2}\.\d{1,2}(?!\.?\d)`;

// A code of letters alone: `R-A`
const LETTERS_CODE = String.raw`(?<![\p{L}\d_-])[A-Z]-[A-Z](?![\p{L}\d_-])`;

// `C` and `S` alone stand for files of a document: a reader needs the words; `Ctrl+C` is a key
const FILE_LETTER = String.raw`(?<![\p{L}\d_+⌘/.-])[CS](?![\p{L}\d_+/-])`;

const INNER_CODE = new RegExp([CODE, CRITERION, SECTION, LETTERS_CODE, FILE_LETTER].join('|'), 'u');

const LEADING_CODE = new RegExp(
  String.raw`^\s*(?:${CODE}|${CRITERION}|\d{1,2}[a-z]?(?=:\s)|[A-ZА-ЯЁ](?=:\s))`,
  'u',
);

// A code or a criterion among other words in brackets, or a bare number of a case: `(crit 1, M5)`, `(1)`
const BRACKETED_CODE = new RegExp(
  String.raw`\((?:[^()]*[\s,;/])?(?:${CODE}|${CRITERION})[^()]*\)|\(\d{1,2}\)`,
  'u',
);

/** A title that opens with a bracket, a dash, a plus or `№`: the mark of a test plan in the place of a word. */
const OPENING_MARK = /^\s*(?:\(|[-+]\s|№)/u;

export function hasOpeningMark(text) {
  return OPENING_MARK.test(text);
}

export function hasRussian(text) {
  return RUSSIAN.test(text.replaceAll(QUOTED, ''));
}

/** Guillemets belong to Russian text, so an English one has them only inside a quoted label. */
export function hasGuillemets(text) {
  return /[«»]/u.test(text.replaceAll(QUOTED, ''));
}

/** A number anywhere in the text: of a task, of a requirement, or a code of a test case in brackets. */
export function hasNumber(text) {
  return REFERENCE.test(text) || BRACKETED_CODE.test(text);
}

/** A code of a case or a section, or a letter for a file, in the middle of a text as well. */
export function hasInnerCode(text) {
  return INNER_CODE.test(text.replaceAll(CITED, ''));
}

export function hasLeadingCode(text) {
  return LEADING_CODE.test(text);
}

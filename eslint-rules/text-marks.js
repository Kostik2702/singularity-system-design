/** What makes a text of the code unfit for an English reader: Russian letters and numbers of tasks. */

// Identifiers of the tickets and documents of this project; a date or a version is not a section number
export const REFERENCE = new RegExp(
  [
    String.raw`\b(?:SSD|FR|NFR|AC|UX|US|CT|G|S)-\d`,
    String.raw`(?<![а-яёА-ЯЁ])[А-ЯЁ]{1,3}-\d`,
    String.raw`\bQ\d+\b`,
    String.raw`§\s*\d`,
    String.raw`\((?:[^()]*[\s,;])?(?<!WCAG )[1-9]\d?\.\d{1,2}\.\d{1,2}(?!\d)[^()]*\)`,
  ].join('|'),
  'u',
);

export const RUSSIAN = /[а-яёіїєґ]/iu;

/** A label of the interface or a piece of data: it may stay in its own language. */
const QUOTED = /"[^"]*"/gu;

// Real words of the same shape as a code: encodings, hashes, the test schemas, the control characters
const WORD = String.raw`(?!(?:UTF|SHA|MD|PERF|EDGE|ES)-?\d|C[01] (?:control|character))`;

// A letter or two, a number, then letters or parts: `K5.4`, `R-A1`, `S23b`
export const CODE = String.raw`${WORD}(?<![\p{L}\d_])(?:[A-Z]{1,3}|[А-ЯЁ]{1,3})(?:-[A-ZА-ЯЁ])?-?\d+[a-zа-яё]?(?:\.\d+)*(?:-[A-ZА-ЯЁ\d]+)*(?![\p{L}\d_])`;
export const CRITERION = String.raw`(?<![\p{L}])(?:кр\.|crit\.?|criterion|критерий)\s?\d+`;

const LEADING_CODE = new RegExp(String.raw`^\s*(?:${CODE}|${CRITERION}|\d{1,2}[a-z]?(?=:\s))`, 'u');

// A code or a criterion among other words in brackets, or a bare number of a case: `(crit 1, M5)`, `(1)`
const BRACKETED_CODE = new RegExp(
  String.raw`\((?:[^()]*[\s,;/])?(?:${CODE}|${CRITERION})[^()]*\)|\(\d{1,2}\)`,
  'u',
);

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

export function hasLeadingCode(text) {
  return LEADING_CODE.test(text);
}

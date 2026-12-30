/** A part of a declared name is a whole word: the reader has nothing to decode. */
import CUT_WORDS from './cut-words.js';
import { declaredNames } from './declared-names.js';

/** Two letters say something in these words only: the everyday ones ... */
const EVERYDAY_PAIRS = 'am an as at be by do go he if in is it me my no of ok on or so to up us we';
/** ... and the agreed ones: units, operations, the screen and its axes, languages, libraries `fs` and `ts`. */
const AGREED_PAIRS = 'dx dy en fs id io kb ms op os px ru ts ui uk vi xs ys';
const TWO_LETTERS = new Set(`${EVERYDAY_PAIRS} ${AGREED_PAIRS}`.split(' '));

/** Fields somebody else named: of HTML, of an image, of i18next, `fs.Stats`, zod. */
const FOREIGN_FIELDS = new Set(['lang', 'src', 'defaultNS', 'mtimeNs', 'def']);
/** A number inside is a part of the word: a hash, a percentile, an encoding, the instants of a measure. */
const WHOLE_WITH_DIGITS = new Set(['md5', 'p95', 'b64', 't0', 't1', 't2']);
/** Words that hold digits or capitals and would fall apart into letters. */
const NUMBERED_WORDS = /i18n|a11y|cp1251|utf16le/gi;
const NAN_SPELLING = /NaN/g;
/** After one of these nouns a capital letter is the label of a sample: `schemaZ`, `ctrlZ`. */
const LABELLED_NOUNS = new Set(
  'ctrl edge entry file id label line meta name node path point schema sheet shift text'.split(' '),
);
/** `x` and `y` are the axes; the other one-letter names are the ones `id-length` allows too. */
const AXES = /^[xy]$/i;
const ALONE = /^([xyit]|_)$/;
const UNUSED_LETTER = /^_[a-z]$/i;
const ANY_TYPE = /^Any[A-Z]/;

function partsOf(name) {
  return name
    .replace(NUMBERED_WORDS, 'Word')
    .replace(NAN_SPELLING, 'Word')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_$]+/)
    .filter(Boolean);
}

/** A part in lower case, without the number of a sample. */
function wordOf(part) {
  const lower = part.toLowerCase();

  return WHOLE_WITH_DIGITS.has(lower) ? lower : lower.replace(/\d+$/, '');
}

function isUnknownPair(word) {
  return /^[a-z]{2}$/.test(word) && !TWO_LETTERS.has(word);
}

/** `schemaZ` and `SCHEMA_Q` mark like samples. */
function isLabel(part, place, parts) {
  return /^[A-Z]$/.test(part) && LABELLED_NOUNS.has(parts[place - 1]?.toLowerCase());
}

/** `A` before a word is the article: `notADirectory`. */
function isArticle(part, place, parts) {
  return part === 'A' && place > 0 && /^[A-Z][a-z]/.test(parts[place + 1] ?? '');
}

/** A letter with a number is an identifier of the data: `e1`, `n_1`. */
function isLetterForWord(part, place, parts) {
  const isAlone = /^[a-z]$/i.test(part) && !/^\d+$/.test(parts[place + 1] ?? '');

  const isMark = isLabel(part, place, parts) || isArticle(part, place, parts);

  return isAlone && !AXES.test(part) && !isMark;
}

/** A field of a type and `{ s }`: elsewhere a lone letter is for `id-length` to report. */
function isLoneLetter(name, isUnseen) {
  return isUnseen && name.length === 1 && !ALONE.test(name);
}

function letterIn({ name, isUnseen }, parts) {
  if (isLoneLetter(name, isUnseen) || UNUSED_LETTER.test(name)) {
    return name;
  }

  return parts.length > 1 ? parts.find(isLetterForWord) : undefined;
}

function isTypeName(node) {
  return /^TS(Interface|TypeAlias)Declaration$/.test(node.parent?.type);
}

function findingOf(declared) {
  const { node, name, isField } = declared;

  if (isField && FOREIGN_FIELDS.has(name)) {
    return null;
  }

  if (isTypeName(node) && ANY_TYPE.test(name)) {
    return { messageId: 'any', data: { name } };
  }

  const parts = partsOf(name);

  return cutIn(name, parts) ?? letterFinding(declared, parts);
}

function cutIn(name, parts) {
  const words = parts.map(wordOf);
  const cut = words.find((word) => Object.hasOwn(CUT_WORDS, word));

  if (cut !== undefined) {
    return { messageId: 'cut', data: { name, part: cut, word: CUT_WORDS[cut] } };
  }

  const pair = words.find(isUnknownPair);

  return pair === undefined ? undefined : { messageId: 'short', data: { name, part: pair } };
}

function letterFinding(declared, parts) {
  const letter = letterIn(declared, parts);

  return letter === undefined
    ? null
    : { messageId: 'letter', data: { name: declared.name, letter } };
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      cut: '`{{name}}`: `{{part}}` is a cut word, write {{word}}.',
      short: '`{{name}}`: `{{part}}` tells nothing, write the word.',
      letter: '`{{name}}`: the letter `{{letter}}` stands for a word, write the word.',
      any: '`{{name}}`: `Any` tells nothing, name what the type holds.',
    },
  },
  create(context) {
    return declaredNames((declared) => {
      const finding = findingOf(declared);

      if (finding !== null) {
        context.report({ node: declared.node, ...finding });
      }
    });
  },
};

// Contracts files where a key is written twice in one object, and files that only look so. Typed by hand from the
// requirement: nothing here is counted or written by the application.
import { OWN, SCHEMA_Z, createCall, fileOf } from '@tests/editor/contracts-outside/support';

const OWN_FILE = fileOf(OWN);
const LOST = JSON.stringify([createCall('lost')]);

/** The text with `from` replaced once; a text without it is a mistake of the test. */
export function swap(text: string, from: string, next: string): string {
  if (!text.includes(from)) {
    throw new Error(`no ${from} in the text`);
  }

  return text.replace(from, () => next);
}

/** `pairs` come right before the first `key` of the file. */
function before(key: string, pairs: string, text = OWN_FILE): string {
  return swap(text, `"${key}":`, `${pairs}, "${key}":`);
}

function inFile(pairs: string): string {
  return before('edges', pairs);
}

function inContract(pairs: string): string {
  return before('title', pairs);
}

/** One more entry of `e1`, with a contract of its own, before the last one. */
export function entryTwice(text = OWN_FILE, lost = LOST): string {
  return before('e1', `"e1": ${lost}`, text);
}

export const TWICE = entryTwice();

export interface RepeatedFile {
  /** The same content with no key twice: what the window knows. */
  clean: string;
  repeated: string;
}

/** `clean` of most of them is the file the application itself has written. */
function repeatOf(repeated: string, clean = OWN_FILE): RepeatedFile {
  return { clean, repeated };
}

export const REPEATS: [string, RepeatedFile][] = [
  ['an edge', repeatOf(TWICE)],
  ['the edges', repeatOf(inFile(`"edges": { "e1": ${LOST} }`))],
  ['a field of a contract', repeatOf(inContract('"title": "lost"'))],
  ['the diagram: another one first', repeatOf(before('schemaId', `"schemaId": "${SCHEMA_Z.id}"`))],
  ['the version: a newer one first', repeatOf(before('formatVersion', '"formatVersion": 2'))],
  ['an unknown field', repeatOf(inFile('"x-a": 1, "x-a": 2'), inFile('"x-a": 2'))],
  ['a key through an escape', repeatOf(inFile(`"\\u0065dges": { "e1": ${LOST} }`))],
  ['the same value', repeatOf(inContract('"title": "c1"'))],
  [
    'a field as long as the zeros a number gets',
    repeatOf(inContract('"x-d": 1, "x-d": 1, "x-n": 1e11'), inContract('"x-d": 1, "x-n": 1e11')),
  ],
  [
    'a field beside a number that is kept as it is written',
    repeatOf(inContract('"x-d": 1, "x-d": 2, "x-n": 1e400'), inContract('"x-d": 2, "x-n": 1e400')),
  ],
  [
    'a key of an object in a list, the lost one holds more keys',
    repeatOf(
      inFile('"x-l": [{ "k": { "a": 1, "b": 2, "c": 3 }, "k": 1 }]'),
      inFile('"x-l": [{ "k": 1 }]'),
    ),
  ],
  ['an empty key', repeatOf(inFile('"": 1, "": 2'), inFile('"": 2'))],
  [
    'a key every object has',
    repeatOf(inFile('"constructor": 1, "constructor": 2'), inFile('"constructor": 2')),
  ],
];

const UNKNOWN_IDS = '"x-f": [{ "id": "f1" }, { "id": "f2", "in": { "id": "f3" } }]';
const PARSED_OWN = JSON.parse(OWN_FILE) as unknown;

export interface SpelledFile {
  /** What another program writes. */
  spelled: string;
  /** The same content as the application spells it. */
  plain: string;
}

function spelledOf(spelled: string, plain = spelled): SpelledFile {
  return { spelled, plain };
}

function titled(json: string): string {
  return swap(OWN_FILE, '"title": "c1"', `"title": ${json}`);
}

export const SPELLINGS: [string, SpelledFile][] = [
  ['1.0, 1e3 and 1E+3', spelledOf(inContract('"x-a": 1.0, "x-b": 1e3, "x-c": 1E+3'))],
  [
    '-0, 1e400 and a whole number of 20 digits',
    spelledOf(inContract('"x-a": -0, "x-b": 1e400, "x-c": 12345678901234567890')),
  ],
  ['escaped characters', spelledOf(titled('"\\u0041\\/\\ud83d\\ude00"'), titled('"A/😀"'))],
  ['BOM and CRLF', spelledOf(`\uFEFF${OWN_FILE.replaceAll('\n', '\r\n')}`, OWN_FILE)],
  ['one line', spelledOf(JSON.stringify(PARSED_OWN), OWN_FILE)],
  ['four spaces', spelledOf(JSON.stringify(PARSED_OWN, null, 4), OWN_FILE)],
  ['tabs', spelledOf(JSON.stringify(PARSED_OWN, null, '\t'), OWN_FILE)],
  ['one key in many objects', spelledOf(inContract(UNKNOWN_IDS))],
  [
    'keys that differ in case or in the form of a letter',
    spelledOf(inFile('"x-a": 1, "X-A": 2, "\u00e9": 3, "e\u0301": 4')),
  ],
  [
    'a key twice inside a string',
    spelledOf(inContract('"example": "{\\"a\\": 1, \\"a\\": 2, \\"b\\": {\\"a\\": 3}}"')),
  ],
  ['punctuation in a title', spelledOf(titled('"\\":{,\\\\"'))],
  ['punctuation in a key', spelledOf(inContract('"x:\\"y": 1, "x:": 2'))],
  [
    'names every object has and the empty one, once each',
    spelledOf(inFile('"constructor": 1, "toString": 2, "": 3')),
  ],
  ['an empty object and an empty list', spelledOf(inFile('"x-o": {}, "x-l": []'))],
];

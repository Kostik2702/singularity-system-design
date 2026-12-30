// @vitest-environment node
import type { Rule } from 'eslint';
import { ruleTester } from './rule-tester.js';
import wholeWords from './whole-words.js';

function cut(code: string, count = 1) {
  return { code, errors: Array.from({ length: count }, () => ({ messageId: 'cut' })) };
}

function short(code: string, count = 1) {
  return { code, errors: Array.from({ length: count }, () => ({ messageId: 'short' })) };
}

function letter(code: string, count = 1) {
  return { code, errors: Array.from({ length: count }, () => ({ messageId: 'letter' })) };
}

ruleTester.run('whole-words', wholeWords as Rule.RuleModule, {
  valid: [
    // the agreed short words
    'const nodeId = 1; const rootRef = 1; const props = 1; const params = 1; const outDir = 1;',
    'const tokenInfo = 1; const listDocs = 1; const maxMs = 1; const charCount = 1;',
    // a word is a whole part of a name, not its letters
    'const element = 1; const context = 1; const strength = 1; const previews = 1;',
    // the letters of the axes, of like samples and the article
    'const labelX = 1; const offY = 1; const schemaA = 1; const schemaB = 1; const openAFile = 1;',
    // digits inside a word and a number of a sample
    'const I18N_NAMESPACE = 1; const md5Hash = 1; const e1 = 1; const a11yName = 1;',
    // two letters: the everyday words and the agreed ones
    'const isOk = 1; const delayMs = 1; function upToGrid() {}',
    'const sizePx = 1; const rowId = 1; const fsExists = 1; const RU_LABELS = 1; const xs = 1;',
    // a number inside is a part of the word
    'const latencyP95 = 1; const toB64 = 1; const atT0 = 1;',
    // one-letter names of `id-length`
    'const i = 1; const x = 1; const y = 1; const t = 1; const _ = 1;',
    'function f(_label: string, _name: string) {}',
    // somebody else chose these names
    'const box = { prev: 1, cwd: 2, s: 3 }; send(t, { a: first.name, n: 1 });',
    'interface Root { lang?: string; src: string }',
    'interface CustomTypeOptions { defaultNS: string }',
    'function f({ lang, src }: Root) {}',
    "import { ns as namespace } from 'library'; import { el } from 'library';",
    'const { b: second } = entry;',
  ],
  invalid: [
    cut('const ctx = 1;'),
    cut('const PREV_ROW = 1; const rowIdx = 1;', 2),
    short('const st = 1; const rowBb = 1; function xcOf() {}', 3),
    short('const edgeEl = 1; const rf2 = 1; interface PjFile { md: string }', 4),
    cut('function str() {} const toStr = function textDef() {};', 3),
    cut('function f(ctx: Context, [prev, next]: Pair, { key: cur }: Entry, ...args_: Arg[]) {}', 3),
    cut('interface NodeDef { btnLabel: string; onPrev(): void }', 3),
    cut('type Run = (ctx: Context) => void; class MsgBox { btn = 1; fmtStr() {} }', 4),
    cut(
      "import * as obj from 'library'; import { value as tmpValue, other as msg } from 'library';",
      3,
    ),
    cut('try {} catch (err) {} const lang = 1;', 2),
    letter('const cPath = 1; const readC = 1; const isC = 1; const aMs = 1; const bName = 1;', 5),
    letter('interface Target { k: string; isOpen: boolean }'),
    letter('const { s } = entry; const [{ a, b }] = list;', 3),
    letter('function f(_l: string) {} type Row = { n(): void };', 2),
    letter('type Table = { [K in Form]: K };'),
    { code: 'interface AnyEntry {}', errors: [{ messageId: 'any' }] },
  ],
});

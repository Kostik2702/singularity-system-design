// @vitest-environment node
import type { Rule } from 'eslint';
import { ruleTester } from './rule-tester.js';
import rules from './selector-rules.js';

const found = [{ messageId: 'found' }];

function run(name: string, valid: string[], invalid: string[]) {
  ruleTester.run(name, rules[name] as Rule.RuleModule, {
    valid,
    invalid: invalid.map((code) => ({ code, errors: found })),
  });
}

run(
  'yes-no-function',
  [
    'function isReady(): boolean { return true; }',
    'function has(key: string): boolean { return true; }',
    'function ready() { return true; }',
    'class Box { get isEmpty(): boolean { return true; } has(key: string): boolean { return true; } }',
    'class Box { ready() { return true; } }',
    'const box = { canFit(): boolean { return true; } };',
    'const box = { [ready](): boolean { return true; } };',
    'function removeContract(id: string): boolean { return true; }',
    'function addLater(): boolean { return true; }',
    'function useIsOverlayOpen(): boolean { return true; }',
  ],
  [
    'function runsOverItself(): boolean { return true; }',
    'function tellsAll(): boolean { return true; }',
    'function useOverlay(): boolean { return true; }',
    'function ready(): boolean { return true; }',
    'function island(): boolean { return true; }',
    'class Box { get empty(): boolean { return true; } }',
    'class Box { cheaper(other: Box): boolean { return true; } }',
    'abstract class Box { abstract ready(): boolean; }',
    'const box = { ready(): boolean { return true; } };',
    'const box = { get empty(): boolean { return true; } };',
  ],
);

run(
  'yes-no-ref',
  [
    'const isMounted = useRef(false);',
    'const shouldSkipRef = useRef(true);',
    'const hasRun = useRef<boolean | null>(null);',
    'const timer = useRef(0);',
    'const box = useRef<HTMLDivElement>(null);',
    'const flags = useRef<boolean[]>([]);',
    'const held = useState(false);',
  ],
  [
    'const alive = useRef(true);',
    'const spent = useRef(false);',
    'const answer = useRef<boolean | null>(null);',
    'const island = useRef<boolean>();',
  ],
);

run(
  'type-parameter-name',
  ['function first<Value>(list: Value[]) {}', 'type Box<Content> = { content: Content };'],
  ['function first<T>(list: T[]) {}', 'type Box<T> = { content: T };'],
);

run(
  'type-signature-parameter-name',
  [
    'type Run = (contract: Contract) => void;',
    'type Move = (x: number, y: number, i: number, t: Translate, _: unknown) => void;',
    'type Log = (...args: string[]) => void;',
    'function read(c: Contract) {}',
    'const read = (c: Contract) => c;',
  ],
  [
    'type Run = (c: Contract) => void;',
    'interface Builder { build(c: Contract): void }',
    'abstract class Box { abstract build(c: Contract): void; }',
    'declare function build(c: Contract): void;',
    'type Make = new (n: number) => Box;',
    'interface Call { (c: Contract): void }',
    'interface Make { new (n: number): Box }',
    'type Log = (...p: string[]) => void;',
  ],
);

run(
  'no-void-arrow',
  ['const run = items.map(() => { void save(); });', 'void save();'],
  [
    'button.onclick = () => void save();',
    'function close() { return void save(); }',
    'const run = () => { return void save(); };',
  ],
);

run(
  'no-condition-in-spread',
  ['const options = { url, ...base };', 'const list = [...(items ?? [])];'],
  [
    'const options = { url, ...(token && { token }) };',
    'const options = { ...(token ? { token } : {}) };',
    'const list = [...(isFull ? all : none)];',
    'const view = <Input {...(isLocked && { disabled })} />;',
  ],
);

run(
  'no-inline-handler',
  [
    'const view = <Dialog onClose={handleClose} />;',
    'const view = <Row onClick={() => remove(id)} />;',
    'const view = <Row render={() => { return null; }} />;',
    'const view = <List items={{ onToggle: () => toggle(id) }} />;',
    'const view = <List items={{ render: () => { return null; } }} />;',
    'const items = { onToggle: () => { toggle(id); } };',
  ],
  [
    'const view = <Dialog onClose={() => { setDraft(null); }} />;',
    'const view = <Dialog onClose={function close() { setDraft(null); }} />;',
    'const view = <Row onClick={isLocked ? undefined : () => { remove(id); }} />;',
    'const view = <Row onClick={(event) => event.detail < 2 && keep()} />;',
    'const view = <Row onClick={() => (isOpen ? close() : open())} />;',
    'const view = <List items={{ onToggle: () => { toggle(id); } }} />;',
    'const view = <List items={[{ onToggle() { toggle(id); } }]} />;',
  ],
);

run(
  'function-declaration',
  [
    'function toLabel(node) { return node.title; }',
    'function outer() { const inner = () => 1; return inner; }',
    'export const handlers = { save: () => 1 };',
  ],
  [
    'const toLabel = (node) => node.title;',
    'export const toLabel = function (node) { return node.title; };',
    'export default () => 1;',
  ],
);

run(
  'no-reduce',
  ['const total = sum(rows);'],
  ['rows.reduce(addRow, table);', 'rows.reduceRight(addRow, table);'],
);

run(
  'no-error-assign',
  ['const copy = Object.assign({}, source);', 'const failure = new SaveError(message, code);'],
  ['const failure = Object.assign(new Error(message), { code });'],
);

run(
  'imports-first',
  [
    "import a from 'a';\nfunction f() {}",
    "// why the file is here\nimport a from 'a';",
    "vi.mock('a');\nimport a from 'a';",
    "const census = vi.hoisted(() => 1);\nimport a from 'a';",
  ],
  [
    "function f() {}\nimport a from 'a';",
    "interface Row { id: string }\nimport a from 'a';",
    "const limit = 1;\nimport a from 'a';",
    "const limit = make();\nimport a from 'a';",
    "save();\nimport a from 'a';",
    // One report for a file
    "const limit = 1;\nimport a from 'a';\nsave();\nimport b from 'b';\nimport c from 'c';",
    "import a from 'a';\nconst limit = 1;\nimport b from 'b';\nimport c from 'c';",
  ],
);

run(
  'no-trailing-underscore',
  [
    'const world = 1; const _ = 2; const _unused = 3; window.__PROBE__ = 4; const __PROBE__ = 5;',
    'const box = { act_: 1 }; box.act_;',
    'const $ = 1; const $name = 2; const pay$load = 3;',
  ],
  [
    'const world_ = 1;',
    'function act_() {}',
    'function f(ids_) {}',
    'const [x_] = list;',
    'class Box { way_ = 1; }',
    'interface Row { within_: string }',
    'type Files_ = string;',
    'const all2_ = 1;',
    'interface Page$ { id: string }',
    'const rows$ = 1;',
  ],
);

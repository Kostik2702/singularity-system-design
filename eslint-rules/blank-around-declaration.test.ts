// @vitest-environment node
import type { Rule } from 'eslint';
import rule from './blank-around-declaration.js';
import { ruleTester } from './rule-tester.js';

const glued = { messageId: 'glued' };

/** One report, and the code the fix gives. */
function fixed(code: string, output: string) {
  return { code, output, errors: [glued] };
}

/** Every large declaration, as it is written with and without `export`. */
const DECLARATIONS = [
  'function f() {}',
  'async function f() {\n  await go();\n}',
  'export function f() {}',
  'export default function f() {}',
  'export default function () {}',
  'declare function f(): void;',
  'export declare function f(): void;',
  'class Row {}',
  'export class Row {}',
  'export default class {}',
  'declare class Row {}',
  'abstract class Row {}',
  'interface Row { id: string }',
  'export interface Row {\n  id: string;\n}',
  'export default interface Row {}',
  'declare interface Row {}',
  'enum Side { left }',
  'export enum Side { left }',
  'declare enum Side { left }',
  'export const enum Side { left }',
  "type Side =\n  | 'left'\n  | 'right';",
  'export type Row = {\n  id: string;\n};',
  'declare type Row = {\n  id: string;\n};',
];

/** Each declaration glued to the statement above it and to the one below it, then set apart. */
const GLUED_DECLARATIONS = DECLARATIONS.flatMap((declaration) => [
  fixed(`one();\n${declaration}`, `one();\n\n${declaration}`),
  fixed(`${declaration}\none();`, `${declaration}\n\none();`),
]);

ruleTester.run('blank-around-declaration', rule as Rule.RuleModule, {
  valid: [
    ...DECLARATIONS,
    ...DECLARATIONS.map((declaration) => `one();\n\n${declaration}\n\ntwo();`),
    'const one = 1;\nconst two = {\n  one,\n};\nlet three;',
    'export const one = {\n  id: 1,\n};\nexport const two = 2;',
    "import a from 'a';\nimport {\n  b,\n} from 'b';\nexport * from 'c';\nexport { d } from 'd';",
    "type Side = 'left';\ntype Row = { id: string };\nexport type { Side, Row };",
    'export default () => {\n  go();\n};\none();',
    "'use strict';\nfunction f() {}",
    // Overloads and the function itself
    'function f(a: string): void;\nfunction f(a: number): void;\nfunction f(a: unknown) {}',
    'export function f(a: string): void;\nexport function f(a: unknown) {}',
    'export default function f(a: string): void;\nexport default function f(a: unknown) {}',
    'declare function f(a: string): void;\ndeclare function f(a: number): void;',
    // A comment above belongs to the declaration, and one set apart from it does not
    'one();\n\n// why\nexport function f() {}',
    'one();\n\n/** What it does. */\nexport interface Row {}',
    'one();\n// section\n\nexport function f() {}',
    'export function f() {}\n// section\n\none();',
    'one(); // about one\n\nfunction f() {}',
    // Code inside a string is not code of the module
    'const text = `one();\nexport function f() {}\ninterface Row {}`;',
    // Only the top of a module
    'function f() {\n  go();\n  function g() {}\n  go();\n}',
    'declare module "a" {\n  const one: 1;\n\n  interface Row {}\n}',
  ],
  invalid: [
    ...GLUED_DECLARATIONS,
    fixed('function f() {}\nfunction g() {}', 'function f() {}\n\nfunction g() {}'),
    fixed('const f = {\n};\nexport function g() {}', 'const f = {\n};\n\nexport function g() {}'),
    fixed(
      'export interface A {}\nexport interface B {}',
      'export interface A {}\n\nexport interface B {}',
    ),
    fixed(
      "import a from 'a';\nexport function f() {}",
      "import a from 'a';\n\nexport function f() {}",
    ),
    fixed("export class Row {}\nexport * from 'a';", "export class Row {}\n\nexport * from 'a';"),
    fixed('one();\n// why\nexport function f() {}', 'one();\n\n// why\nexport function f() {}'),
    fixed(
      'one();\n/** What it does. */\n// more\nexport class Row {}',
      'one();\n\n/** What it does. */\n// more\nexport class Row {}',
    ),
    fixed('one(); // about one\nfunction f() {}', 'one(); // about one\n\nfunction f() {}'),
    fixed('function f() {} // about f\none();', 'function f() {} // about f\n\none();'),
    fixed('one(); export function f() {}', 'one();\n\n export function f() {}'),
    // A function of another name is no overload, and nor is what follows the function itself
    fixed(
      'declare function f(): void;\ndeclare function g(): void;',
      'declare function f(): void;\n\ndeclare function g(): void;',
    ),
    fixed(
      'function f(a: string): void;\nfunction g() {}',
      'function f(a: string): void;\n\nfunction g() {}',
    ),
    fixed('function f() {}\nfunction f() {}', 'function f() {}\n\nfunction f() {}'),
    fixed(
      'declare module "a" {\n  const one: 1;\n  export interface Row {}\n}',
      'declare module "a" {\n  const one: 1;\n\n  export interface Row {}\n}',
    ),
    fixed(
      'namespace Rows {\n  export function f() {}\n  export const one = 1;\n}',
      'namespace Rows {\n  export function f() {}\n\n  export const one = 1;\n}',
    ),
  ],
});

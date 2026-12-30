// @vitest-environment node
import path from 'node:path';
import { RuleTester, type Rule } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it, vi } from 'vitest';
import { LINKED_COMMAND } from '@/common/constants/editor/linked-command';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { HISTORY_STEP } from '@/common/constants/editor/history-step';
import { LOAD_STATUS } from '@/common/constants/features/load-status';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import rule from './no-literal-of-constant.js';

RuleTester.describe = describe;
RuleTester.it = it;

// the first case builds the type program of the project, which takes seconds on a busy machine
const TYPED_LINT_TIMEOUT = 60_000;

vi.setConfig({ testTimeout: TYPED_LINT_TIMEOUT });

const ROOT = path.resolve(import.meta.dirname, '..');

/** A map of the project as the config hands it over. The files are real: the cases take types from them. */
function map(name: string, file: string, entries: Record<string, string>) {
  return {
    name,
    file: path.join(ROOT, file),
    entries,
  };
}

const OPTIONS = {
  maps: [
    map('CONTRACTS_PHASE', 'src/common/constants/editor/contracts-phase.ts', CONTRACTS_PHASE),
    map('LOAD_STATUS', 'src/common/constants/features/load-status.ts', LOAD_STATUS),
    map('HISTORY_STEP', 'src/common/constants/editor/history-step.ts', HISTORY_STEP),
    map('LINKED_COMMAND', 'src/common/constants/editor/linked-command.ts', LINKED_COMMAND),
    map('DOM_EVENT', 'src/common/constants/shared/dom-event.ts', DOM_EVENT),
  ],
  places: [
    { map: 'DOM_EVENT', firstArgumentOf: ['addEventListener'], comparedWithProperty: ['type'] },
  ],
  valueOf: path.join(ROOT, 'src/common/types/shared/value-of.ts'),
};

const PHASE_AT = `'./src/common/constants/editor/contracts-phase'`;
const PHASE_IMPORT = `import { CONTRACTS_PHASE } from ${PHASE_AT};`;
const PHASE_TYPE_IMPORT = `import type { CONTRACTS_PHASE } from ${PHASE_AT};`;
const STEP_AT = `'./src/common/constants/editor/history-step'`;
const EVENT_IMPORT = `import { DOM_EVENT } from './src/common/constants/shared/dom-event';`;
const VALUE_OF_IMPORT = `import type { ValueOf } from './src/common/types/shared/value-of';`;

/** `Phase` is the whole map, taken from the real file, so the declaration itself is not reported. */
const PHASE = `${PHASE_IMPORT}
type Phase = (typeof CONTRACTS_PHASE)[keyof typeof CONTRACTS_PHASE];
`;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      projectService: {
        allowDefaultProject: ['*.ts', '*.tsx'],
        defaultProject: 'tsconfig.json',
      },
      tsconfigRootDir: ROOT,
    },
  },
});

/** A case of the file `rule-case.ts` in the root of the project, with the options of the suite. */
function inFile(code: string, extra: object = {}, filename = 'rule-case.ts') {
  return {
    code,
    filename: path.join(ROOT, filename),
    options: [{ ...OPTIONS, ...extra }],
  };
}

const USE = { messageId: 'useConstant' };
const SEVERAL = { messageId: 'severalMaps' };

tester.run('no-literal-of-constant', rule as Rule.RuleModule, {
  valid: [
    // the same word in another list of values
    inFile(`export const a: 'ready' | 'done' = 'ready';`),
    inFile(`export const a: string = 'ready';`),
    inFile(`export const a = 'ready';`),
    // names of fields
    inFile(`export const a: Record<string, number> = { 'ready': 1 };`),
    inFile(`declare const o: { ready: number };\nexport const a = o['ready'];`),
    inFile(`interface O { undo: number; redo: number }
export type A = Pick<O, 'undo' | 'redo'>;
export interface C extends Omit<O, 'undo'> {
  ready: number;
}
export type B = O['undo'];`),
    inFile(`declare const x: unknown;\nexport const a = typeof x === 'ready';`),
    // a segment of a path: the place of the tuple holds this word only
    inFile(`export const at: ['replies', 'ready'][] = [['replies', 'ready']];`),
    // a property of a component
    inFile(
      `${PHASE}declare function X(p: { kind: Phase }): null;
export const a = <X kind="ready" />;`,
      {},
      'rule-case.tsx',
    ),
    // a layer that does not take the map
    inFile(`export const a: 'undo' | 'redo' = 'undo';`, {
      layers: [{ from: '^rule-case', to: ['^src/common/constants/shared/'] }],
    }),
    // a place of a plain string counts only where the compiler takes any string
    inFile(`declare const e: { type: 'drop' | 'paste' };\nexport const a = e.type === 'drop';`),
  ],
  invalid: [
    {
      ...inFile(`${PHASE}export let phase: Phase = 'ready';`),
      output: `${PHASE}export let phase: Phase = CONTRACTS_PHASE.ready;`,
      errors: [USE],
    },
    // the declared type of the other side, not the narrowed one
    {
      ...inFile(`${PHASE}declare const s: { phase: Phase };
export function f(): boolean {
  if (s.phase !== CONTRACTS_PHASE.ready) {
    return s.phase === 'loading';
  }

  return false;
}`),
      output: `${PHASE}declare const s: { phase: Phase };
export function f(): boolean {
  if (s.phase !== CONTRACTS_PHASE.ready) {
    return s.phase === CONTRACTS_PHASE.loading;
  }

  return false;
}`,
      errors: [USE],
    },
    // a type import that a value needs becomes an import of the value
    {
      ...inFile(`${PHASE_TYPE_IMPORT}
type Phase = (typeof CONTRACTS_PHASE)[keyof typeof CONTRACTS_PHASE];
export const phase: Phase = 'ready';`),
      output: `${PHASE}export const phase: Phase = CONTRACTS_PHASE.ready;`,
      errors: [USE],
    },
    // `as const` has nothing left to say after a constant
    {
      ...inFile(`${PHASE}export const phase: Phase = 'ready' as const;`),
      output: `${PHASE}export const phase: Phase = CONTRACTS_PHASE.ready;`,
      errors: [USE],
    },
    // a whole map in a declaration
    {
      ...inFile(`export type Step = 'undo' | 'redo';`),
      output: `${VALUE_OF_IMPORT}
import type { HISTORY_STEP } from ${STEP_AT};

export type Step = ValueOf<typeof HISTORY_STEP>;`,
      errors: [USE],
    },
    // a part of a map in a declaration: the import comes with the first fix, the rest follow in the next pass
    {
      ...inFile(`export type Settled = 'ready' | 'blocked';`),
      output: `${PHASE_TYPE_IMPORT}

export type Settled = typeof CONTRACTS_PHASE.ready | 'blocked';`,
      errors: [USE, USE],
    },
    // the next pass of a fix: the members and elements already written as a map still tell the choice
    {
      ...inFile(`${PHASE_TYPE_IMPORT}
export type Settled = typeof CONTRACTS_PHASE.blocked | 'ready';`),
      output: `${PHASE_TYPE_IMPORT}
export type Settled = typeof CONTRACTS_PHASE.blocked | typeof CONTRACTS_PHASE.ready;`,
      errors: [USE],
    },
    {
      ...inFile(`${PHASE_IMPORT}
export const settled = [CONTRACTS_PHASE.blocked, 'ready'] as const;`),
      output: `${PHASE_IMPORT}
export const settled = [CONTRACTS_PHASE.blocked, CONTRACTS_PHASE.ready] as const;`,
      errors: [USE],
    },
    // a discriminant in an object: the choice is over all the variants
    {
      ...inFile(`${PHASE}type State = { [K in Phase]: { kind: K } }[Phase];
export const state: State = { kind: 'ready' };`),
      output: `${PHASE}type State = { [K in Phase]: { kind: K } }[Phase];
export const state: State = { kind: CONTRACTS_PHASE.ready };`,
      errors: [USE],
    },
    // variants that have names of their own, under `&`: the choice of `kind` is still over all of them
    {
      ...inFile(`${PHASE_TYPE_IMPORT}
export type State = (Loading | Unloaded) & { at?: number };
export interface Loading {
  kind: 'loading';
}
export interface Unloaded {
  kind: 'unloaded';
}`),
      output: `${PHASE_TYPE_IMPORT}
export type State = (Loading | Unloaded) & { at?: number };
export interface Loading {
  kind: typeof CONTRACTS_PHASE.loading;
}
export interface Unloaded {
  kind: typeof CONTRACTS_PHASE.unloaded;
}`,
      errors: [USE, USE],
    },
    // a variant that a second «or» borrows belongs to the one above it
    {
      ...inFile(`${PHASE_TYPE_IMPORT}
export type State = Loading | Unloaded;
export interface Loading {
  kind: 'loading';
}
export interface Unloaded {
  kind: typeof CONTRACTS_PHASE.unloaded;
}
export type Loaded = Loading | { kind: 'undo' };`),
      output: `${PHASE_TYPE_IMPORT}
export type State = Loading | Unloaded;
export interface Loading {
  kind: typeof CONTRACTS_PHASE.loading;
}
export interface Unloaded {
  kind: typeof CONTRACTS_PHASE.unloaded;
}
export type Loaded = Loading | { kind: 'undo' };`,
      errors: [USE],
    },
    // a discriminant in a declaration
    {
      ...inFile(`${PHASE_TYPE_IMPORT}
export type State = { kind: 'loading' } | { kind: 'unloaded' };`),
      output: `${PHASE_TYPE_IMPORT}
export type State = { kind: typeof CONTRACTS_PHASE.loading } | { kind: typeof CONTRACTS_PHASE.unloaded };`,
      errors: [USE, USE],
    },
    // a template literal without parts is a literal
    {
      ...inFile(`${PHASE}export const phase: Phase = \`ready\`;`),
      output: `${PHASE}export const phase: Phase = CONTRACTS_PHASE.ready;`,
      errors: [USE],
    },
    // several maps hold the expected values and none is exactly them
    {
      ...inFile(`declare function take(value: 'loading' | 'ready'): void;\ntake('ready');`),
      output: null,
      errors: [
        {
          messageId: 'severalMaps',
          data: { value: 'loading', candidates: 'CONTRACTS_PHASE.loading, LOAD_STATUS.loading' },
        },
        SEVERAL,
        SEVERAL,
      ],
    },
    // the hint of the move chooses between them
    {
      ...inFile(
        `import { LOAD_STATUS } from './src/common/constants/features/load-status';
export const a = [LOAD_STATUS.ready, 'loading'] satisfies ('loading' | 'ready')[];`,
        { prefer: { LOAD_STATUS: ['rule-case.ts'] } },
      ),
      output: `import { LOAD_STATUS } from './src/common/constants/features/load-status';
export const a = [LOAD_STATUS.ready, LOAD_STATUS.loading] satisfies (typeof LOAD_STATUS.loading | typeof LOAD_STATUS.ready)[];`,
      errors: 3,
    },
    // a type that joins maps, like the kinds of all commands
    {
      ...inFile(`import { HISTORY_STEP } from ${STEP_AT};
import { LINKED_COMMAND } from './src/common/constants/editor/linked-command';
type Command = (typeof HISTORY_STEP)[keyof typeof HISTORY_STEP] | typeof LINKED_COMMAND.reverseEdge;
declare function send(kind: Command): void;
send('undo');`),
      output: `import { HISTORY_STEP } from ${STEP_AT};
import { LINKED_COMMAND } from './src/common/constants/editor/linked-command';
type Command = (typeof HISTORY_STEP)[keyof typeof HISTORY_STEP] | typeof LINKED_COMMAND.reverseEdge;
declare function send(kind: Command): void;
send(HISTORY_STEP.undo);`,
      errors: [USE],
    },
    // a place where the compiler only knows `string`
    {
      ...inFile(`declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener('keydown', () => undefined);`),
      output: `${EVENT_IMPORT}

declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener(DOM_EVENT.keydown, () => undefined);`,
      errors: [USE],
    },
    // a map at the top of the file itself
    {
      ...inFile(`const ANSWER = { yes: 'yes', no: 'no' } as const;
type Answer = (typeof ANSWER)[keyof typeof ANSWER];
export const a: Answer = Math.random() > 0.5 ? 'yes' : 'no';`),
      output: `const ANSWER = { yes: 'yes', no: 'no' } as const;
type Answer = (typeof ANSWER)[keyof typeof ANSWER];
export const a: Answer = Math.random() > 0.5 ? ANSWER.yes : ANSWER.no;`,
      errors: [USE, USE],
    },
    // the key of a map is in camelCase while its value is not: the fix takes the key
    {
      ...inFile(`const CODE = { notFound: 'not_found', io: 'io' } as const;
type Code = (typeof CODE)[keyof typeof CODE];
export const a: Code = 'not_found';`),
      output: `const CODE = { notFound: 'not_found', io: 'io' } as const;
type Code = (typeof CODE)[keyof typeof CODE];
export const a: Code = CODE.notFound;`,
      errors: [USE],
    },
    // where the new import stands: with the imports from common/
    {
      ...inFile(`import path from 'node:path';
import { LOAD_STATUS } from './src/common/constants/features/load-status';
import { sibling } from './sibling';
declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener('keydown', () => sibling(path, LOAD_STATUS));`),
      output: `import path from 'node:path';
import { LOAD_STATUS } from './src/common/constants/features/load-status';
${EVENT_IMPORT}
import { sibling } from './sibling';
declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener(DOM_EVENT.keydown, () => sibling(path, LOAD_STATUS));`,
      errors: [USE],
    },
    // without one: after the imports of packages
    {
      ...inFile(`import path from 'node:path';
import { sibling } from './sibling';
declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener('keydown', () => sibling(path));`),
      output: `import path from 'node:path';
${EVENT_IMPORT}
import { sibling } from './sibling';
declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener(DOM_EVENT.keydown, () => sibling(path));`,
      errors: [USE],
    },
    // without these too: before the first import
    {
      ...inFile(`import { sibling } from './sibling';
declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener('keydown', () => sibling());`),
      output: `${EVENT_IMPORT}
import { sibling } from './sibling';
declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener(DOM_EVENT.keydown, () => sibling());`,
      errors: [USE],
    },
    // from another folder the new import starts at the root and stands with those from common/
    {
      ...inFile(
        `import { LOAD_STATUS } from '@/common/constants/features/load-status';
import { sibling } from './sibling';
declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener('keydown', () => sibling(LOAD_STATUS));`,
        {},
        'src/app/App/App.tsx',
      ),
      output: `import { LOAD_STATUS } from '@/common/constants/features/load-status';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import { sibling } from './sibling';
declare const node: { addEventListener(type: string, on: () => void): void };
node.addEventListener(DOM_EVENT.keydown, () => sibling(LOAD_STATUS));`,
      errors: [USE],
    },
    // a word named by hand
    {
      ...inFile(`export const events = ['drop'];`, {
        byHand: [{ file: 'rule-case.ts', line: 'events', map: 'DOM_EVENT', values: ['drop'] }],
      }),
      output: `${EVENT_IMPORT}

export const events = [DOM_EVENT.drop];`,
      errors: [USE],
    },
  ],
});

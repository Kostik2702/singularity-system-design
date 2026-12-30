import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as full from './index';
import * as light from './light';

const ROOT = 'src/model';

/**
 * Files reachable from `entry` by imports and re-exports of the project (`./`, `@/`); `runtimeOnly` leaves out the type-only
 * ones (`import type`, `export type`), which the build erases and which put nothing into a bundle.
 */
function reachable(entry: string, runtimeOnly = false): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];

  while (queue.length > 0) {
    const file = queue.pop()!;

    if (seen.has(file)) {
      continue;
    }

    seen.add(file);
    const text = readFileSync(file, 'utf8');
    const source = runtimeOnly ? text.replace(/^(?:import|export)\s+type\s[^;]*;/gm, '') : text;

    for (const match of source.matchAll(/(?:from|import)\s*['"]((?:\.|@\/)[^'"]*)['"]/g)) {
      const spec = match[1]!;
      const base = spec.startsWith('@/')
        ? join('src', spec.slice(2))
        : normalize(join(dirname(file), spec));
      const target = [`${base}.ts`, join(base, 'index.ts')].find((path) => existsSync(path));

      if (target === undefined) {
        throw new Error(`${file}: cannot resolve "${match[1]}"`);
      }

      queue.push(target);
    }
  }

  return seen;
}

const HEAVY = [
  `${ROOT}/contracts/forms/`,
  `${ROOT}/contracts/read.ts`,
  `${ROOT}/contracts/describe.ts`,
];

// What the first load must not carry: the operations, the queue, the chain and the required keys (NFR-07).
const LAZY = ['ops', 'queue', 'chain', 'required'].map((name) => `${ROOT}/contracts/${name}.ts`);

describe('the light entry point of contracts', () => {
  const graph = [...reachable(`${ROOT}/contracts/light.ts`)];

  it('does not reach the forms, the reading or the description (FR-124)', () => {
    expect(graph.filter((file) => HEAVY.some((prefix) => file.startsWith(prefix)))).toEqual([]);
  });

  it('stays inside the model and reaches what it needs (control: the walk finds files)', () => {
    // the types and the constants of the model are a part of it: they live in src/common/{types,constants}/model;
    // shared is taken by every layer
    const inside = [
      `${ROOT}/`,
      'src/common/types/model/',
      'src/common/types/shared/',
      'src/common/constants/model/',
      'src/common/constants/shared/',
    ];

    expect(graph.filter((file) => !inside.some((folder) => file.startsWith(folder)))).toEqual([]);
    expect(graph).toEqual(
      expect.arrayContaining([
        `${ROOT}/contracts/keys.ts`,
        `${ROOT}/contracts/file.ts`,
        `${ROOT}/contracts/envelope.ts`,
        `${ROOT}/schema/parse.ts`,
        // reached by `import type` alone: the walk follows the model into its types
        'src/common/types/model/contracts/contract.ts',
        'src/common/constants/model/edge-type.ts',
      ]),
    );
  });

  it('the model as a whole does not reach the forms either', () => {
    const all = [...reachable(`${ROOT}/index.ts`)];

    expect(all.filter((file) => HEAVY.some((prefix) => file.startsWith(prefix)))).toEqual([]);
    expect(all).toContain(`${ROOT}/contracts/light.ts`);
  });

  it('neither it nor the model as a whole reaches the lazy part at run time (NFR-07)', () => {
    const runtime = (entry: string) => [...reachable(entry, true)];

    expect(runtime(`${ROOT}/contracts/light.ts`).filter((file) => LAZY.includes(file))).toEqual([]);
    expect(runtime(`${ROOT}/index.ts`).filter((file) => LAZY.includes(file))).toEqual([]);
    expect(runtime(`${ROOT}/index.ts`)).not.toContain(`${ROOT}/contracts/index.ts`);
  });

  it('the full entry point does reach it (control: the scanner can say yes)', () => {
    const all = [...reachable(`${ROOT}/contracts/index.ts`, true)];

    expect(all).toEqual(expect.arrayContaining(LAZY));
    expect(all).toContain(`${ROOT}/contracts/light.ts`);
  });

  it('the heavy entry point does reach them (control: the scanner can say yes)', () => {
    const heavy = [...reachable(`${ROOT}/contracts/forms/index.ts`)];

    expect(heavy).toEqual(
      expect.arrayContaining([
        `${ROOT}/contracts/forms/http.ts`,
        `${ROOT}/contracts/read.ts`,
        `${ROOT}/contracts/describe.ts`,
      ]),
    );
  });

  it('exports no function of the heavy entry point', () => {
    for (const name of [
      'readContract',
      'readEdgeContracts',
      'describeContract',
      'CONTRACT_FORMS',
      'ContractDocSchema',
    ]) {
      expect(Object.keys(light), name).not.toContain(name);
    }
  });

  it('exports no function of the lazy part, the full entry point exports them (NFR-07)', () => {
    const names = [
      'setContractValue',
      'joinQueueMessage',
      'queueMessages',
      'queueRole',
      'chainMessages',
      'isRequiredKey',
      'REQUIRED_PART_KEYS',
    ];

    for (const name of names) {
      expect(Object.keys(light), name).not.toContain(name);
      expect(Object.keys(full), name).toContain(name);
    }

    for (const name of Object.keys(light)) {
      expect(Object.keys(full), name).toContain(name);
    }
  });

  it('exports what 7.1 promises', () => {
    for (const name of [
      'CONTRACT_FORM_KEYS',
      'FIELD_TYPES',
      'HTTP_METHODS',
      'GRPC_CALLS',
      'GRPC_STATUSES',
      'DATA_OPERATIONS',
      'CONTRACT_COMMON_KEYS',
      'CONTRACT_FORM_WRITE_KEYS',
      'CONTRACT_PART_KEYS',
      'ContractEnvelopeSchema',
      'formOfEdgeType',
      'CONTRACTS_FORMAT_VERSION',
      'CONTRACTS_FILE_KEYS',
      'ContractsFileSchema',
      'parseContractsFile',
      'emptyContractsFile',
      'contractsOf',
      'contractCount',
    ]) {
      expect(Object.keys(light), name).toContain(name);
    }
  });
});

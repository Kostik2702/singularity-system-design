import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as light from './index';

const ROOT = 'src/model';

/** Files reachable from `entry` by relative imports and re-exports (type-only ones count too). */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?:from|import)\s*['"](\.[^'"]*)['"]/g)) {
      const base = normalize(join(dirname(file), m[1]!));
      const target = [`${base}.ts`, join(base, 'index.ts')].find((p) => existsSync(p));
      if (target === undefined) throw new Error(`${file}: cannot resolve "${m[1]}"`);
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

describe('the light entry point of contracts', () => {
  const graph = [...reachable(`${ROOT}/contracts/index.ts`)];

  it('does not reach the forms, the reading or the description (FR-124)', () => {
    expect(graph.filter((f) => HEAVY.some((h) => f.startsWith(h)))).toEqual([]);
  });

  it('stays inside the model and reaches what it needs (control: the walk finds files)', () => {
    expect(graph.every((f) => f.startsWith(`${ROOT}/`))).toBe(true);
    expect(graph).toEqual(
      expect.arrayContaining([
        `${ROOT}/contracts/keys.ts`,
        `${ROOT}/contracts/file.ts`,
        `${ROOT}/contracts/envelope.ts`,
        `${ROOT}/schema/parse.ts`,
      ]),
    );
  });

  it('the model as a whole does not reach the forms either', () => {
    const all = [...reachable(`${ROOT}/index.ts`)];
    expect(all.filter((f) => HEAVY.some((h) => f.startsWith(h)))).toEqual([]);
    expect(all).toContain(`${ROOT}/contracts/index.ts`);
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
